(function (global) {
  'use strict';

  const SYNC_FILENAME = 'yiciben-sync.json';
  const AUTO_UPLOAD_DEBOUNCE_MS = 2000;
  const MIN_AUTO_PULL_GAP_MS = 4000;

  let debounceTimer = null;
  let inFlightAutoPull = null;
  let lastAutoPullAt = 0;
  let statusListener = null;
  let currentStatus = { state: 'idle', message: '未配置云同步', time: null };
  let memoryConfig = { gistId: '', token: '' };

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

  /**
   * Clean Gist ID:
   * - Trim leading/trailing whitespace & line breaks
   * - Strip URL fragment (#...) and query (?...)
   * - If a full GitHub Gist URL was pasted, extract the segment after the last '/'
   */
  function normalizeGistId(raw) {
    let val = String(raw || '').replace(/[\r\n\t]+/g, '').trim();
    if (!val) return '';
    val = val.split('#')[0].split('?')[0].replace(/\/+$/, '');
    if (val.includes('/')) {
      const parts = val.split('/').filter(Boolean);
      val = parts.length ? parts[parts.length - 1] : '';
    }
    return val.trim();
  }

  /**
   * Clean GitHub Token:
   * - Trim whitespace & line breaks
   * - Strip accidental leading "Bearer " or "token " prefix if pasted with scheme
   */
  function normalizeToken(raw) {
    let val = String(raw || '').replace(/[\r\n\t]+/g, '').trim();
    if (!val) return '';
    val = val.replace(/^(?:bearer|token)\s+/i, '').trim();
    return val;
  }

  function getConfig() {
    const stored = global.CET6Storage.loadGistConfig();
    const gistId = normalizeGistId(stored.gistId || memoryConfig.gistId);
    const token = normalizeToken(stored.token || memoryConfig.token);
    return { gistId: gistId, token: token };
  }

  function saveConfig(gistId, token, silentStatus) {
    const clean = {
      gistId: normalizeGistId(gistId),
      token: normalizeToken(token)
    };
    memoryConfig = Object.assign({}, clean);
    global.CET6Storage.saveGistConfig(clean);
    if (!silentStatus) {
      if (clean.gistId && clean.token) {
        emitStatus('idle', '已保存配置（仅存于本机）');
      } else {
        emitStatus('idle', '未配置云同步');
      }
    }
    return clean;
  }

  function isConfigured() {
    const cfg = getConfig();
    return Boolean(cfg.gistId && cfg.token);
  }

  function buildHeaders(token) {
    return {
      Authorization: 'Bearer ' + token,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json'
    };
  }

  async function extractRealError(res) {
    let serverMsg = '';
    try {
      const rawText = await res.text();
      if (rawText) {
        try {
          const data = JSON.parse(rawText);
          if (data && typeof data.message === 'string' && data.message.trim()) {
            serverMsg = data.message.trim();
          } else {
            serverMsg = rawText.trim().slice(0, 180);
          }
        } catch (parseErr) {
          serverMsg = rawText.trim().slice(0, 180);
        }
      }
    } catch (readErr) {
      // ignore body read error
    }
    const scopes =
      res.headers && typeof res.headers.get === 'function'
        ? res.headers.get('X-OAuth-Scopes')
        : null;
    const scopeSuffix = scopes !== null ? ' (Scopes: ' + (scopes || 'none') + ')' : '';
    return res.status + ': ' + (serverMsg || res.statusText || 'Request failed') + scopeSuffix;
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

  function resolveConfig(overrideCfg) {
    if (overrideCfg && (overrideCfg.gistId !== undefined || overrideCfg.token !== undefined)) {
      return saveConfig(overrideCfg.gistId, overrideCfg.token, true);
    }
    return getConfig();
  }

  async function uploadNow(appState, overrideCfg) {
    cancelScheduledUpload();
    const cfg = resolveConfig(overrideCfg);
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
        headers: buildHeaders(cfg.token),
        body: JSON.stringify({ files: filesObj })
      });

      if (!res.ok) {
        const reason = await extractRealError(res);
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
    const cfg = resolveConfig(opts.config);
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
      if (inFlightAutoPull) {
        return inFlightAutoPull;
      }
      lastAutoPullAt = now;
    }

    emitStatus('syncing', '正在从 GitHub Gist 拉取...');

    const url = 'https://api.github.com/gists/' + encodeURIComponent(cfg.gistId);

    const runPull = (async function () {
      try {
        const res = await fetch(url, {
          method: 'GET',
          cache: 'no-store',
          headers: buildHeaders(cfg.token)
        });

        if (!res.ok) {
          const reason = await extractRealError(res);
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
        if (opts.isAuto) {
          inFlightAutoPull = null;
        }
      }
    })();

    if (opts.isAuto) {
      inFlightAutoPull = runPull;
    }
    return runPull;
  }

  global.CET6Sync = {
    SYNC_FILENAME: SYNC_FILENAME,
    AUTO_UPLOAD_DEBOUNCE_MS: AUTO_UPLOAD_DEBOUNCE_MS,
    normalizeGistId: normalizeGistId,
    normalizeToken: normalizeToken,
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
