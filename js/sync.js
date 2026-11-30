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
   * - Strip whitespace, line breaks, and invisible zero-width characters
   * - Strip URL fragment (#...) and query (?...)
   * - If a full GitHub Gist URL was pasted, extract the pure Gist ID after the last '/'
   */
  function normalizeGistId(raw) {
    let val = String(raw || '').replace(/[\r\n\t\u200B-\u200D\uFEFF\u00A0]+/g, '').trim();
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
   * - Strip whitespace, line breaks, and invisible zero-width characters
   * - Strip accidental leading "Bearer " or "token " prefix if pasted with auth scheme
   */
  function normalizeToken(raw) {
    let val = String(raw || '').replace(/[\r\n\t\u200B-\u200D\uFEFF\u00A0]+/g, '').trim();
    if (!val) return '';
    val = val.replace(/^(?:bearer|token)\s+/i, '').trim();
    return val;
  }

  function readLiveInputsFallback() {
    if (typeof document === 'undefined') return null;
    const idEl = document.getElementById('gist-id-input');
    const tokEl = document.getElementById('gist-token-input');
    if (!idEl && !tokEl) return null;
    return {
      gistId: idEl ? idEl.value : '',
      token: tokEl ? tokEl.value : ''
    };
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
    // Classic PAT (ghp_...) uses canonical 'token <PAT>'; Fine-grained PAT (github_pat_...) uses 'Bearer <PAT>'
    const authScheme = /^github_pat_/i.test(token) ? 'Bearer ' : 'token ';
    return {
      Authorization: authScheme + token,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json'
    };
  }

  async function extractRealError(res) {
    let rawMsg = '';
    try {
      const data = await res.json();
      if (data && typeof data.message === 'string' && data.message.trim()) {
        rawMsg = data.message.trim();
      } else if (data) {
        rawMsg = JSON.stringify(data).slice(0, 180);
      }
    } catch (jsonErr) {
      try {
        const text = await res.text();
        if (text && text.trim()) {
          rawMsg = text.trim().slice(0, 180);
        }
      } catch (textErr) {
        // ignore
      }
    }
    const scopes =
      res.headers && typeof res.headers.get === 'function'
        ? res.headers.get('X-OAuth-Scopes')
        : null;
    const scopeHint = scopes !== null ? ' [X-OAuth-Scopes: ' + (scopes || 'none') + ']' : '';
    return 'HTTP ' + res.status + ' · ' + (rawMsg || res.statusText || 'Request failed') + scopeHint;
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

  function resolveFreshConfig(overrideCfg) {
    if (overrideCfg && (overrideCfg.gistId !== undefined || overrideCfg.token !== undefined)) {
      return saveConfig(overrideCfg.gistId, overrideCfg.token, true);
    }
    const live = readLiveInputsFallback();
    if (live && (live.gistId || live.token)) {
      return saveConfig(live.gistId, live.token, true);
    }
    return getConfig();
  }

  function validateConfigOrError(cfg) {
    if (!cfg.gistId) {
      return '请先填写 Gist ID';
    }
    if (!cfg.token) {
      return '请先填写 Token';
    }
    if (/[^\x21-\x7E]/.test(cfg.token)) {
      return 'Token 包含非法字符或中文/空格，请重新粘贴纯英文数字 Token';
    }
    return '';
  }

  async function uploadNow(appState, overrideCfg) {
    cancelScheduledUpload();
    const cfg = resolveFreshConfig(overrideCfg);
    const validationErr = validateConfigOrError(cfg);
    if (validationErr) {
      emitStatus('error', validationErr);
      return { ok: false, error: validationErr };
    }

    if (!appState.updatedAt) {
      appState.updatedAt = Date.now();
      global.CET6Storage.saveState(appState, false);
    }

    const payload = buildSyncPayload(appState);
    const contentStr = JSON.stringify(payload, null, 2);
    if (!contentStr || !contentStr.trim()) {
      const msg = '同步数据序列化为空，已中止上传';
      emitStatus('error', msg);
      return { ok: false, error: msg };
    }

    emitStatus('syncing', '正在上传至 GitHub Gist...');

    const url = 'https://api.github.com/gists/' + encodeURIComponent(cfg.gistId);
    const filesObj = {};
    filesObj[SYNC_FILENAME] = { content: contentStr };

    try {
      const res = await fetch(url, {
        method: 'PATCH',
        headers: buildHeaders(cfg.token),
        body: JSON.stringify({ files: filesObj })
      });

      if (!res.ok) {
        const realReason = await extractRealError(res);
        emitStatus('error', realReason);
        return { ok: false, status: res.status, error: realReason };
      }

      emitStatus('synced', '已同步 · ' + formatTime());
      return { ok: true, updatedAt: payload.updatedAt };
    } catch (err) {
      const reason = err && err.message ? err.message : '网络连接异常';
      emitStatus('error', '网络错误 · ' + reason);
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
    const cfg = resolveFreshConfig(opts.config);
    const validationErr = validateConfigOrError(cfg);
    if (validationErr) {
      if (!opts.silentIfUnconfigured) {
        emitStatus('error', validationErr);
        return { ok: false, error: validationErr };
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
          const realReason = await extractRealError(res);
          emitStatus('error', realReason);
          return { ok: false, status: res.status, error: realReason };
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
        emitStatus('error', '网络错误 · ' + reason);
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
