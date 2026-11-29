(function (global) {
  'use strict';

  const SYNC_FILENAME = 'yiciben-sync.json';
  const AUTO_UPLOAD_DEBOUNCE_MS = 2000;
  const MIN_AUTO_PULL_GAP_MS = 4000;

  let debounceTimer = null;
  let inFlightPromise = null;
  let lastAutoPullAt = 0;
  let statusListener = null;
  let currentStatus = { state: 'idle', message: '未配置云同步', time: null };

  function pad2(n) {
    return n < 10 ? '0' + n : '' + n;
  }

  function formatTime(ts) {
    const d = ts ? new Date(ts) : new Date();
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
  }

  function emitStatus(state, message) {
    currentStatus = { state: state, message: message, time: Date.now() };
    if (typeof statusListener === 'function') {
      try {
        statusListener(currentStatus);
      } catch (e) {
        // ignore UI listener errors
      }
    }
  }

  function getConfig() {
    return global.CET6Storage.loadGistConfig();
  }

  function saveConfig(gistId, token) {
    const clean = {
      gistId: String(gistId || '').trim(),
      token: String(token || '').trim()
    };
    global.CET6Storage.saveGistConfig(clean);
    if (clean.gistId && clean.token) {
      emitStatus('idle', '已保存配置（仅存于本机）');
    } else {
      emitStatus('idle', '未配置云同步');
    }
    return clean;
  }

  function isConfigured() {
    const cfg = getConfig();
    return Boolean(cfg.gistId && cfg.token);
  }

  function buildHeaders(token, hasJsonBody) {
    const headers = {
      Accept: 'application/vnd.github+json',
      Authorization: 'Bearer ' + token,
      'X-GitHub-Api-Version': '2022-11-28'
    };
    if (hasJsonBody) {
      headers['Content-Type'] = 'application/json';
    }
    return headers;
  }

  function explainHttpError(status) {
    if (status === 401) return '401 Token 无效或已过期';
    if (status === 403) return '403 权限不足（请确认 Token 勾选了 gist 权限）';
    if (status === 404) return '404 未找到该 Gist ID';
    if (status === 422) return '422 Gist 内容校验失败';
    return 'HTTP ' + status + ' 请求失败';
  }

  function buildSyncPayload(appState) {
    const ts = Number(appState.updatedAt) || Date.now();
    // Strictly never include Gist ID / Token in the uploaded JSON
    return {
      app: 'CET6-Words-Yiciben',
      version: 1,
      updatedAt: ts,
      data: {
        version: 1,
        updatedAt: ts,
        settings: appState.settings,
        records: appState.records,
        dailySession: appState.dailySession,
        dailyHistory: appState.dailyHistory,
        totalReviews: appState.totalReviews || 0
      }
    };
  }

  function cancelScheduledUpload() {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
  }

  async function uploadNow(appState) {
    cancelScheduledUpload();
    const cfg = getConfig();
    if (!cfg.gistId || !cfg.token) {
      const msg = '请先填写 Gist ID 和 GitHub Token';
      emitStatus('error', '同步失败：' + msg);
      return { ok: false, error: msg };
    }

    if (!appState.updatedAt) {
      appState.updatedAt = Date.now();
      global.CET6Storage.saveState(appState, false);
    }

    const payload = buildSyncPayload(appState);
    emitStatus('syncing', '正在上传至 GitHub Gist...');

    const url = 'https://api.github.com/gists/' + encodeURIComponent(cfg.gistId);
    const filesObj = {};
    filesObj[SYNC_FILENAME] = {
      content: JSON.stringify(payload, null, 2)
    };

    try {
      const res = await fetch(url, {
        method: 'PATCH',
        headers: buildHeaders(cfg.token, true),
        body: JSON.stringify({ files: filesObj })
      });

      if (!res.ok) {
        const reason = explainHttpError(res.status);
        emitStatus('error', '同步失败：' + reason);
        return { ok: false, status: res.status, error: reason };
      }

      emitStatus('synced', '已同步 · ' + formatTime());
      return { ok: true, updatedAt: payload.updatedAt };
    } catch (err) {
      const reason = err && err.message ? err.message : '网络连接异常';
      emitStatus('error', '同步失败：' + reason);
      return { ok: false, error: reason };
    }
  }

  function scheduleAutoUpload(getAppStateFn) {
    if (!isConfigured()) return;
    cancelScheduledUpload();
    emitStatus('syncing', '待上传（2秒后自动同步）...');
    debounceTimer = setTimeout(function () {
      debounceTimer = null;
      if (!isConfigured()) return;
      const appState = typeof getAppStateFn === 'function' ? getAppStateFn() : null;
      if (!appState) return;
      uploadNow(appState);
    }, AUTO_UPLOAD_DEBOUNCE_MS);
  }

  async function pullNow(localUpdatedAt, options) {
    const opts = options || {};
    const cfg = getConfig();
    if (!cfg.gistId || !cfg.token) {
      if (!opts.silentIfUnconfigured) {
        const msg = '请先填写 Gist ID 和 GitHub Token';
        emitStatus('error', '拉取失败：' + msg);
        return { ok: false, error: msg };
      }
      return { ok: false, skipped: true };
    }

    if (opts.isAuto) {
      const now = Date.now();
      if (now - lastAutoPullAt < MIN_AUTO_PULL_GAP_MS) {
        return { ok: true, action: 'throttled' };
      }
      lastAutoPullAt = now;
    }

    if (inFlightPromise) {
      return inFlightPromise;
    }

    emitStatus('syncing', '正在从 GitHub Gist 拉取...');

    const url = 'https://api.github.com/gists/' + encodeURIComponent(cfg.gistId);

    inFlightPromise = (async function () {
      try {
        const res = await fetch(url, {
          method: 'GET',
          cache: 'no-store',
          headers: buildHeaders(cfg.token, false)
        });

        if (!res.ok) {
          const reason = explainHttpError(res.status);
          emitStatus('error', '同步失败：' + reason);
          return { ok: false, status: res.status, error: reason };
        }

        const gist = await res.json();
        const files = (gist && gist.files) || {};
        const syncFile = files[SYNC_FILENAME];

        if (!syncFile) {
          emitStatus('idle', '云端暂无 ' + SYNC_FILENAME + '，可点击上传初始化');
          return { ok: true, action: 'empty' };
        }

        let rawContent = syncFile.content || '';
        if (syncFile.truncated && syncFile.raw_url) {
          const rawRes = await fetch(syncFile.raw_url, { cache: 'no-store' });
          if (rawRes.ok) {
            rawContent = await rawRes.text();
          }
        }

        const parsedTop = JSON.parse(rawContent);
        const remoteState = global.CET6Storage.parseImportedJson(rawContent);
        const remoteUpdatedAt = Number(parsedTop.updatedAt || remoteState.updatedAt) || 0;
        remoteState.updatedAt = remoteUpdatedAt;

        const localTs = Number(localUpdatedAt) || 0;
        if (remoteUpdatedAt > localTs) {
          emitStatus('synced', '已同步（拉取云端）· ' + formatTime());
          return {
            ok: true,
            action: 'updated',
            remoteState: remoteState,
            remoteUpdatedAt: remoteUpdatedAt
          };
        }

        emitStatus('synced', '已同步（本地最新）· ' + formatTime());
        return {
          ok: true,
          action: 'kept_local',
          remoteUpdatedAt: remoteUpdatedAt,
          localUpdatedAt: localTs
        };
      } catch (err) {
        const reason = err && err.message ? err.message : '网络或 JSON 解析失败';
        emitStatus('error', '同步失败：' + reason);
        return { ok: false, error: reason };
      } finally {
        inFlightPromise = null;
      }
    })();

    return inFlightPromise;
  }

  global.CET6Sync = {
    SYNC_FILENAME: SYNC_FILENAME,
    AUTO_UPLOAD_DEBOUNCE_MS: AUTO_UPLOAD_DEBOUNCE_MS,
    getConfig: getConfig,
    saveConfig: saveConfig,
    isConfigured: isConfigured,
    setStatusListener: function (fn) { statusListener = fn; },
    getStatus: function () { return currentStatus; },
    buildSyncPayload: buildSyncPayload,
    cancelScheduledUpload: cancelScheduledUpload,
    uploadNow: uploadNow,
    scheduleAutoUpload: scheduleAutoUpload,
    pullNow: pullNow
  };
})(window);
