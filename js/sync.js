(function (global) {
  'use strict';

  const SYNC_FILENAME = 'yiciben-sync.json';
  const AUTO_UPLOAD_DEBOUNCE_MS = 15000;      // 15s debounce after learning changes
  const MIN_UPLOAD_COOLDOWN_MS = 20000;       // >= 20s minimum interval between uploads
  const MIN_AUTO_PULL_COOLDOWN_MS = 60000;    // >= 60s cooldown for visibilitychange auto-pulls
  const FALLBACK_RATE_LIMIT_MS = 15 * 60 * 1000;

  let debounceTimer = null;
  let isPulling = false;
  let isUploading = false;
  let isApplyingRemote = false;
  let statusListener = null;
  let currentStatus = { state: 'idle', message: '未配置云同步', time: null };
  let memoryConfig = { gistId: '', token: '', autoSyncEnabled: false };
  let lastSyncedSnapshotStr = '';

  function pad2(n) {
    return n < 10 ? '0' + n : '' + n;
  }

  function formatTime(ts) {
    const d = ts ? new Date(ts) : new Date();
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
  }

  /**
   * Convert Unix ms timestamp strictly to Beijing Time (UTC+8) HH:MM.
   */
  function formatBeijingHHMM(tsMs) {
    const bj = new Date(Number(tsMs) + 8 * 3600 * 1000);
    return pad2(bj.getUTCHours()) + ':' + pad2(bj.getUTCMinutes());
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

  function loadMeta() {
    return global.CET6Storage.loadSyncMeta();
  }

  function patchMeta(patch) {
    const merged = Object.assign(loadMeta(), patch || {});
    global.CET6Storage.saveSyncMeta(merged);
    return merged;
  }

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
    const autoSyncEnabled =
      typeof stored.autoSyncEnabled === 'boolean' ? stored.autoSyncEnabled : memoryConfig.autoSyncEnabled;
    return { gistId: gistId, token: token, autoSyncEnabled: autoSyncEnabled };
  }

  function saveConfig(gistId, token, silentStatus, autoSyncOverride) {
    const prev = getConfig();
    const clean = {
      gistId: gistId !== undefined ? normalizeGistId(gistId) : prev.gistId,
      token: token !== undefined ? normalizeToken(token) : prev.token,
      autoSyncEnabled: typeof autoSyncOverride === 'boolean' ? autoSyncOverride : prev.autoSyncEnabled
    };
    memoryConfig = Object.assign({}, clean);
    global.CET6Storage.saveGistConfig(clean);
    if (!clean.autoSyncEnabled) {
      cancelScheduledUpload();
    }
    if (!silentStatus) {
      const breaker = getActiveRateLimit();
      if (breaker) {
        emitStatus('error', formatRateLimitMessage(breaker.resetAt));
      } else if (clean.gistId && clean.token) {
        emitStatus('idle', clean.autoSyncEnabled ? '已保存配置（自动同步已开）' : '已保存配置（仅手动同步）');
      } else {
        emitStatus('idle', '未配置云同步');
      }
    }
    return clean;
  }

  function setAutoSyncEnabled(enabled) {
    const flag = Boolean(enabled);
    if (!flag) {
      cancelScheduledUpload();
    }
    return saveConfig(undefined, undefined, false, flag);
  }

  function isConfigured() {
    const cfg = getConfig();
    return Boolean(cfg.gistId && cfg.token);
  }

  function isAutoSyncEnabled() {
    return Boolean(getConfig().autoSyncEnabled);
  }

  /**
   * Canonical substantive state snapshot (EXCLUDES updatedAt so timestamp-only touches never cause empty uploads).
   */
  function buildComparableSnapshot(appState) {
    if (!appState) return '';
    return JSON.stringify({
      settings: appState.settings || {},
      records: appState.records || {},
      dailySession: appState.dailySession || null,
      dailyHistory: appState.dailyHistory || {},
      totalReviews: appState.totalReviews || 0
    });
  }

  /**
   * Fast deterministic dual-32bit signature stored in localStorage so unchanged detection survives page reloads.
   */
  function computeSignature(str) {
    let h1 = 0x811c9dc5;
    let h2 = 0x01000193;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      h1 ^= c;
      h1 = Math.imul(h1, 0x01000193);
      h2 = Math.imul(h2 ^ c, 0x85ebca6b);
    }
    return str.length + ':' + (h1 >>> 0).toString(16) + ':' + (h2 >>> 0).toString(16);
  }

  function hasSubstantiveChanges(appState) {
    const snap = buildComparableSnapshot(appState);
    if (!snap) return false;
    if (lastSyncedSnapshotStr && snap === lastSyncedSnapshotStr) {
      return false;
    }
    const meta = loadMeta();
    const sig = computeSignature(snap);
    if (meta.lastSyncedSig && sig === meta.lastSyncedSig) {
      lastSyncedSnapshotStr = snap;
      return false;
    }
    return true;
  }

  function markStateAsSynced(appState) {
    const snap = buildComparableSnapshot(appState);
    lastSyncedSnapshotStr = snap;
    patchMeta({ lastSyncedSig: computeSignature(snap) });
  }

  function beginApplyingRemote() {
    isApplyingRemote = true;
    cancelScheduledUpload();
  }

  function endApplyingRemote(syncedAppState) {
    if (syncedAppState) {
      markStateAsSynced(syncedAppState);
    }
    isApplyingRemote = false;
  }

  // ==================== RATE LIMIT CIRCUIT BREAKER ====================
  function formatRateLimitMessage(resetAtMs) {
    return '已达频率上限，将于 ' + formatBeijingHHMM(resetAtMs) + ' 自动恢复';
  }

  function getActiveRateLimit() {
    const meta = loadMeta();
    if (meta.rateLimitResetAt && meta.rateLimitResetAt > Date.now()) {
      return { resetAt: meta.rateLimitResetAt, reason: meta.rateLimitReason || '' };
    }
    if (meta.rateLimitResetAt && meta.rateLimitResetAt <= Date.now()) {
      patchMeta({ rateLimitResetAt: 0, rateLimitReason: '' });
    }
    return null;
  }

  function clearRateLimit() {
    patchMeta({ rateLimitResetAt: 0, rateLimitReason: '' });
  }

  function triggerRateLimitBreaker(res, rawMsg) {
    const now = Date.now();
    let resetAt = 0;

    const resetHeader =
      res && res.headers && typeof res.headers.get === 'function'
        ? res.headers.get('X-RateLimit-Reset')
        : null;
    const retryAfterHeader =
      res && res.headers && typeof res.headers.get === 'function'
        ? res.headers.get('Retry-After')
        : null;

    const resetSec = Number(resetHeader);
    const retrySec = Number(retryAfterHeader);

    if (Number.isFinite(resetSec) && resetSec * 1000 > now) {
      resetAt = resetSec * 1000 + 2000;
    } else if (Number.isFinite(retrySec) && retrySec > 0) {
      resetAt = now + retrySec * 1000 + 2000;
    } else {
      resetAt = now + FALLBACK_RATE_LIMIT_MS;
    }

    cancelScheduledUpload();
    patchMeta({ rateLimitResetAt: resetAt, rateLimitReason: rawMsg || '' });
    const msg = formatRateLimitMessage(resetAt);
    emitStatus('error', msg);
    return { resetAt: resetAt, message: msg };
  }

  function inspectRateLimitHeaders(res) {
    if (!res || !res.headers || typeof res.headers.get !== 'function') return;
    const remHeader = res.headers.get('X-RateLimit-Remaining');
    if (remHeader !== null && remHeader !== '' && Number(remHeader) === 0) {
      const resetHeader = res.headers.get('X-RateLimit-Reset');
      const resetSec = Number(resetHeader);
      if (Number.isFinite(resetSec) && resetSec * 1000 > Date.now()) {
        // Proactively engage breaker before next request hits 403
        patchMeta({ rateLimitResetAt: resetSec * 1000 + 2000, rateLimitReason: 'X-RateLimit-Remaining: 0' });
      }
    }
  }

  function isRateLimitErrorResponse(res, rawMsg) {
    if (!res) return false;
    if (res.status === 429) return true;
    if (res.status === 403) {
      const rem =
        res.headers && typeof res.headers.get === 'function'
          ? res.headers.get('X-RateLimit-Remaining')
          : null;
      const retryAfter =
        res.headers && typeof res.headers.get === 'function'
          ? res.headers.get('Retry-After')
          : null;
      if (rem === '0' || retryAfter) return true;
      if (/rate\s*limit|abuse|secondary\s+rate/i.test(rawMsg || '')) return true;
    }
    return false;
  }

  function buildHeaders(token) {
    const authScheme = /^github_pat_/i.test(token) ? 'Bearer ' : 'token ';
    return {
      Authorization: authScheme + token,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json'
    };
  }

  async function parseResponseError(res) {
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

    if (isRateLimitErrorResponse(res, rawMsg)) {
      const tripped = triggerRateLimitBreaker(res, rawMsg);
      return { isRateLimit: true, display: tripped.message, resetAt: tripped.resetAt };
    }

    const scopes =
      res.headers && typeof res.headers.get === 'function'
        ? res.headers.get('X-OAuth-Scopes')
        : null;
    const scopeHint = scopes !== null ? ' [X-OAuth-Scopes: ' + (scopes || 'none') + ']' : '';
    return {
      isRateLimit: false,
      display: 'HTTP ' + res.status + ' · ' + (rawMsg || res.statusText || 'Request failed') + scopeHint
    };
  }

  function buildSyncPayload(appState) {
    const ts = Number(appState.updatedAt) || Date.now();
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
    if (!cfg.gistId) return '请先填写 Gist ID';
    if (!cfg.token) return '请先填写 Token';
    if (/[^\x21-\x7E]/.test(cfg.token)) {
      return 'Token 包含非法字符或中文/空格，请重新粘贴纯英文数字 Token';
    }
    return '';
  }

  async function uploadNow(appState, overrideCfg, options) {
    const opts = options || {};
    cancelScheduledUpload();

    // Mutual exclusion: never upload while pulling, applying remote data, or already uploading
    if (isUploading || isPulling || isApplyingRemote) {
      return { ok: false, skipped: true, reason: 'busy' };
    }

    // Circuit breaker check (blocks both auto and accidental retries during rate-limit window)
    const activeBreaker = getActiveRateLimit();
    if (activeBreaker) {
      const msg = formatRateLimitMessage(activeBreaker.resetAt);
      emitStatus('error', msg);
      return { ok: false, rateLimited: true, resetAt: activeBreaker.resetAt, error: msg };
    }

    // Substantive content diff guard for auto-uploads (never send empty/duplicate PATCH)
    if (opts.isAuto && !hasSubstantiveChanges(appState)) {
      return { ok: true, skipped: true, reason: 'unchanged' };
    }

    const cfg = resolveFreshConfig(overrideCfg);
    const validationErr = validateConfigOrError(cfg);
    if (validationErr) {
      if (!opts.isAuto) emitStatus('error', validationErr);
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

    isUploading = true;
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
        const errInfo = await parseResponseError(res);
        emitStatus('error', errInfo.display);
        return { ok: false, status: res.status, rateLimited: errInfo.isRateLimit, error: errInfo.display };
      }

      clearRateLimit();
      inspectRateLimitHeaders(res);
      markStateAsSynced(appState);
      patchMeta({ lastUploadAt: Date.now() });

      const postBreaker = getActiveRateLimit();
      if (postBreaker) {
        emitStatus('error', formatRateLimitMessage(postBreaker.resetAt));
      } else {
        emitStatus('synced', '已同步 · ' + formatTime());
      }
      return { ok: true, updatedAt: payload.updatedAt };
    } catch (err) {
      const reason = err && err.message ? err.message : '网络连接异常';
      emitStatus('error', '网络错误 · ' + reason);
      return { ok: false, error: reason };
    } finally {
      isUploading = false;
    }
  }

  /**
   * Auto-upload scheduler with:
   * - Auto-sync switch check
   * - Mutual exclusion (never schedules while pulling / applying remote data)
   * - Rate-limit circuit breaker check
   * - Substantive diff check (skips identical snapshots)
   * - 15s debounce + >= 20s minimum cooldown since last upload
   */
  function scheduleAutoUpload(getAppStateFn) {
    if (!isAutoSyncEnabled() || !isConfigured()) return;
    if (isPulling || isApplyingRemote) return;

    const breaker = getActiveRateLimit();
    if (breaker) {
      cancelScheduledUpload();
      emitStatus('error', formatRateLimitMessage(breaker.resetAt));
      return;
    }

    const previewState = typeof getAppStateFn === 'function' ? getAppStateFn() : null;
    if (!previewState || !hasSubstantiveChanges(previewState)) {
      return;
    }

    cancelScheduledUpload();

    const meta = loadMeta();
    const elapsedSinceLast = Date.now() - (meta.lastUploadAt || 0);
    const cooldownRemain = Math.max(0, MIN_UPLOAD_COOLDOWN_MS - elapsedSinceLast);
    const delayMs = Math.max(AUTO_UPLOAD_DEBOUNCE_MS, cooldownRemain);

    emitStatus('syncing', '待上传（' + Math.ceil(delayMs / 1000) + '秒后自动同步）...');
    debounceTimer = setTimeout(function () {
      debounceTimer = null;
      if (!isAutoSyncEnabled() || !isConfigured()) return;
      if (isPulling || isUploading || isApplyingRemote) return;
      if (getActiveRateLimit()) return;
      const latestState = typeof getAppStateFn === 'function' ? getAppStateFn() : null;
      if (!latestState || !hasSubstantiveChanges(latestState)) return;
      uploadNow(latestState, null, { isAuto: true });
    }, delayMs);
  }

  async function pullNow(localUpdatedAt, options) {
    const opts = options || {};

    if (opts.isAuto && !isAutoSyncEnabled()) {
      return { ok: false, skipped: true, reason: 'auto_disabled' };
    }

    // Circuit breaker check
    const activeBreaker = getActiveRateLimit();
    if (activeBreaker) {
      const msg = formatRateLimitMessage(activeBreaker.resetAt);
      emitStatus('error', msg);
      return { ok: false, rateLimited: true, resetAt: activeBreaker.resetAt, error: msg };
    }

    // Mutual exclusion
    if (isPulling || isUploading) {
      return { ok: false, skipped: true, reason: 'busy' };
    }

    const cfg = resolveFreshConfig(opts.config);
    const validationErr = validateConfigOrError(cfg);
    if (validationErr) {
      if (!opts.silentIfUnconfigured) {
        emitStatus('error', validationErr);
        return { ok: false, error: validationErr };
      }
      return { ok: false, skipped: true };
    }

    // >= 60s cooldown for visibilitychange / automatic foreground pulls
    if (opts.isAuto && opts.enforceCooldown !== false) {
      const meta = loadMeta();
      const elapsed = Date.now() - (meta.lastAutoPullAt || 0);
      if (elapsed < MIN_AUTO_PULL_COOLDOWN_MS) {
        return { ok: true, action: 'throttled' };
      }
    }

    isPulling = true;
    if (opts.isAuto) {
      patchMeta({ lastAutoPullAt: Date.now() });
    }
    emitStatus('syncing', '正在从 GitHub Gist 拉取...');

    const url = 'https://api.github.com/gists/' + encodeURIComponent(cfg.gistId);

    try {
      const res = await fetch(url, {
        method: 'GET',
        cache: 'no-store',
        headers: buildHeaders(cfg.token)
      });

      if (!res.ok) {
        const errInfo = await parseResponseError(res);
        emitStatus('error', errInfo.display);
        return { ok: false, status: res.status, rateLimited: errInfo.isRateLimit, error: errInfo.display };
      }

      clearRateLimit();
      inspectRateLimitHeaders(res);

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
        // Cancel any pending upload immediately so pulled cloud state never gets overwritten
        cancelScheduledUpload();
        markStateAsSynced(remoteState);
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
      isPulling = false;
    }
  }

  global.CET6Sync = {
    SYNC_FILENAME: SYNC_FILENAME,
    AUTO_UPLOAD_DEBOUNCE_MS: AUTO_UPLOAD_DEBOUNCE_MS,
    MIN_UPLOAD_COOLDOWN_MS: MIN_UPLOAD_COOLDOWN_MS,
    MIN_AUTO_PULL_COOLDOWN_MS: MIN_AUTO_PULL_COOLDOWN_MS,
    normalizeGistId: normalizeGistId,
    normalizeToken: normalizeToken,
    formatBeijingHHMM: formatBeijingHHMM,
    getConfig: getConfig,
    saveConfig: saveConfig,
    setAutoSyncEnabled: setAutoSyncEnabled,
    isConfigured: isConfigured,
    isAutoSyncEnabled: isAutoSyncEnabled,
    getActiveRateLimit: getActiveRateLimit,
    formatRateLimitMessage: formatRateLimitMessage,
    hasSubstantiveChanges: hasSubstantiveChanges,
    markStateAsSynced: markStateAsSynced,
    beginApplyingRemote: beginApplyingRemote,
    endApplyingRemote: endApplyingRemote,
    isBusy: function () { return isPulling || isUploading || isApplyingRemote; },
    setStatusListener: function (fn) { statusListener = fn; },
    getStatus: function () { return currentStatus; },
    buildSyncPayload: buildSyncPayload,
    cancelScheduledUpload: cancelScheduledUpload,
    uploadNow: uploadNow,
    scheduleAutoUpload: scheduleAutoUpload,
    pullNow: pullNow
  };
})(window);
