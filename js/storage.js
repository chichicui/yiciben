(function (global) {
  'use strict';

  const STORAGE_KEY = 'cet6_words_maimemo_state_v1';
  const GIST_CONFIG_KEY = 'cet6_words_gist_config_v1';
  const SYNC_META_KEY = 'cet6_words_sync_meta_v1';

  const DEFAULT_SETTINGS = {
    dailyLimit: 30,
    forgotRequiredPasses: 3,  // 3 | 4 (答错后当日需连续无提示通过次数)
    studyMode: 'dictation',   // 'dictation' | 'flashcard'
    autoSpeak: true,
    speechRate: 0.95,
    theme: 'light'            // 'light' | 'dark'
  };

  function createDefaultState() {
    return {
      version: 1,
      updatedAt: 0,           // ms timestamp for cloud sync conflict resolution
      settings: Object.assign({}, DEFAULT_SETTINGS),
      records: {},            // { [wordId]: FSRSRecord }
      dailySession: null,     // current day's queue & completion state
      dailyHistory: {},       // { 'YYYY-MM-DD': { completed: N, newCount: N, reviewCount: N, knowFirst: N, totalFirst: N } }
      totalReviews: 0
    };
  }

  function loadState() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return createDefaultState();
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return createDefaultState();
      const base = createDefaultState();
      base.updatedAt = Number(parsed.updatedAt) || 0;
      base.settings = Object.assign({}, DEFAULT_SETTINGS, parsed.settings || {});
      base.records = parsed.records && typeof parsed.records === 'object' ? parsed.records : {};
      base.dailySession = parsed.dailySession || null;
      base.dailyHistory = parsed.dailyHistory && typeof parsed.dailyHistory === 'object' ? parsed.dailyHistory : {};
      base.totalReviews = Number(parsed.totalReviews) || 0;
      return base;
    } catch (e) {
      console.warn('Failed to load state from localStorage:', e);
      return createDefaultState();
    }
  }

  function saveState(state, touchUpdatedAt) {
    if (touchUpdatedAt) {
      state.updatedAt = Date.now();
    }
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      return true;
    } catch (e) {
      console.warn('Failed to save state to localStorage:', e);
      return false;
    }
  }

  function loadGistConfig() {
    try {
      const raw = window.localStorage.getItem(GIST_CONFIG_KEY);
      if (!raw) return { gistId: '', token: '', autoSyncEnabled: false };
      const parsed = JSON.parse(raw);
      return {
        gistId: String((parsed && parsed.gistId) || '').trim(),
        token: String((parsed && parsed.token) || '').trim(),
        autoSyncEnabled: parsed && typeof parsed.autoSyncEnabled === 'boolean' ? parsed.autoSyncEnabled : false
      };
    } catch (e) {
      return { gistId: '', token: '', autoSyncEnabled: false };
    }
  }

  function saveGistConfig(cfg) {
    const prev = loadGistConfig();
    const clean = {
      gistId: String((cfg && cfg.gistId !== undefined ? cfg.gistId : prev.gistId) || '').trim(),
      token: String((cfg && cfg.token !== undefined ? cfg.token : prev.token) || '').trim(),
      autoSyncEnabled:
        cfg && typeof cfg.autoSyncEnabled === 'boolean' ? cfg.autoSyncEnabled : prev.autoSyncEnabled
    };
    try {
      window.localStorage.setItem(GIST_CONFIG_KEY, JSON.stringify(clean));
      return true;
    } catch (e) {
      return false;
    }
  }

  function loadSyncMeta() {
    try {
      const raw = window.localStorage.getItem(SYNC_META_KEY);
      if (!raw) {
        return { rateLimitResetAt: 0, rateLimitReason: '', lastUploadAt: 0, lastAutoPullAt: 0, lastSyncedSig: '' };
      }
      const p = JSON.parse(raw);
      return {
        rateLimitResetAt: Number(p && p.rateLimitResetAt) || 0,
        rateLimitReason: String((p && p.rateLimitReason) || ''),
        lastUploadAt: Number(p && p.lastUploadAt) || 0,
        lastAutoPullAt: Number(p && p.lastAutoPullAt) || 0,
        lastSyncedSig: String((p && p.lastSyncedSig) || '')
      };
    } catch (e) {
      return { rateLimitResetAt: 0, rateLimitReason: '', lastUploadAt: 0, lastAutoPullAt: 0, lastSyncedSig: '' };
    }
  }

  function saveSyncMeta(meta) {
    try {
      window.localStorage.setItem(SYNC_META_KEY, JSON.stringify(meta));
      return true;
    } catch (e) {
      return false;
    }
  }

  function exportBackup(state, todayKey) {
    const payload = {
      app: 'CET6-Words-Maimemo',
      version: 1,
      exportedAt: new Date().toISOString(),
      data: state
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'cet6-words-progress-' + (todayKey || 'backup') + '.json';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 100);
  }

  function parseImportedJson(text) {
    const parsed = JSON.parse(text);
    const data = parsed && parsed.data && typeof parsed.data === 'object' ? parsed.data : parsed;
    if (!data || typeof data !== 'object' || typeof data.records !== 'object') {
      throw new Error('JSON 文件格式不正确，未找到学习进度字段 (records)。');
    }
    const clean = createDefaultState();
    clean.updatedAt = Number(parsed.updatedAt || data.updatedAt) || 0;
    clean.settings = Object.assign({}, DEFAULT_SETTINGS, data.settings || {});
    clean.records = data.records || {};
    clean.dailySession = data.dailySession || null;
    clean.dailyHistory = data.dailyHistory || {};
    clean.totalReviews = Number(data.totalReviews) || 0;
    return clean;
  }

  function computeStreak(dailyHistory, todayKey, todayCompletedCount) {
    let streak = 0;
    let cursor = todayKey;
    const FSRS = global.CET6FSRS;
    const hasToday = todayCompletedCount > 0 || (dailyHistory[todayKey] && dailyHistory[todayKey].completed > 0);
    if (!hasToday) {
      cursor = FSRS.addDays(todayKey, -1);
    }
    for (let i = 0; i < 365; i++) {
      const h = dailyHistory[cursor];
      const count = cursor === todayKey ? Math.max(todayCompletedCount, h ? h.completed : 0) : (h ? h.completed : 0);
      if (count > 0) {
        streak++;
        cursor = FSRS.addDays(cursor, -1);
      } else {
        break;
      }
    }
    return streak;
  }

  global.CET6Storage = {
    STORAGE_KEY: STORAGE_KEY,
    GIST_CONFIG_KEY: GIST_CONFIG_KEY,
    SYNC_META_KEY: SYNC_META_KEY,
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    createDefaultState: createDefaultState,
    loadState: loadState,
    saveState: saveState,
    loadGistConfig: loadGistConfig,
    saveGistConfig: saveGistConfig,
    loadSyncMeta: loadSyncMeta,
    saveSyncMeta: saveSyncMeta,
    exportBackup: exportBackup,
    parseImportedJson: parseImportedJson,
    computeStreak: computeStreak
  };
})(window);
