(function () {
  'use strict';

  const WORDS = window.CET6_WORDS || [];
  const WORD_MAP = new Map(WORDS.map(function (w) { return [w.id, w]; }));
  const Matcher = window.CET6Matcher;
  const FSRS = window.CET6FSRS;
  const Speech = window.CET6Speech;
  const Storage = window.CET6Storage;
  const Sync = window.CET6Sync;

  const TIER_SHORT_NAMES = {
    1: '第一梯队 · 传统文化',
    2: '第二梯队 · 发展科技',
    3: '第三梯队 · 地理生态',
    4: '第四梯队 · 社会民生',
    5: '第五梯队 · 高频功能'
  };

  const STATUS_LABELS = {
    new: '未学',
    learning: '学习中',
    review: '复习中',
    mastered: '已掌握'
  };

  let state = Storage.loadState();
  let todayKey = FSRS.getTodayKey();
  let currentView = 'study'; // 'study' | 'stats'

  // Lexicon filter state
  let lexiconTierFilter = 0; // 0 = all, 1..5
  let lexiconStatusFilter = 'all';
  let lexiconSearchText = '';
  let modalWordId = null;

  // Root audio-cut guard tracking the last rendered study card/phase
  let lastRenderedWordId = null;
  let lastRenderedPhase = null;

  // Current card ephemeral turn state
  let cardState = {
    phase: 'front', // 'front' | 'answer'
    hintLevel: 0,   // 0 | 1 | 2
    currentRating: null, // 1 | 2 | 3
    turnOutcome: null,   // 'cleared' | 'progress' | 'hint_hold' | 'vague' | 'forgot'
    nextGap: 0,
    justEarnedPassIndex: -1,
    dictationResult: null,
    undoneFromKnow: false,
    turnSnapshot: null
  };

  // DOM Cache
  const el = {
    // Mobile topbar & drawer
    sidebar: document.getElementById('app-sidebar'),
    sidebarBackdrop: document.getElementById('sidebar-backdrop'),
    btnOpenDrawer: document.getElementById('btn-open-drawer'),
    btnCloseDrawer: document.getElementById('btn-close-drawer'),
    mobileNavStudy: document.getElementById('mobile-nav-study'),
    mobileNavStats: document.getElementById('mobile-nav-stats'),
    mobileSyncDot: document.getElementById('mobile-sync-dot'),
    mobileDoneCount: document.getElementById('mobile-done-count'),
    mobileTargetCount: document.getElementById('mobile-target-count'),
    mobileQueueBrief: document.getElementById('mobile-queue-brief'),
    mobileCardMeta: document.getElementById('mobile-card-meta'),
    mobileExtraTag: document.getElementById('mobile-extra-tag'),
    mobileConDots: document.getElementById('mobile-con-dots'),

    // Sidebar
    navStudy: document.getElementById('nav-study'),
    navStats: document.getElementById('nav-stats'),
    navRemainingBadge: document.getElementById('nav-remaining-badge'),
    navLearnedBadge: document.getElementById('nav-learned-badge'),
    limitInput: document.getElementById('daily-limit-input'),
    limitVal: document.getElementById('daily-limit-val'),
    btnApplyLimit: document.getElementById('btn-apply-limit'),
    limitPresets: document.getElementById('daily-limit-presets'),
    forgotPassesVal: document.getElementById('forgot-passes-val'),
    forgotPassesSwitch: document.getElementById('forgot-passes-switch'),
    studyModeSwitch: document.getElementById('study-mode-switch'),
    autoSpeakToggle: document.getElementById('auto-speak-toggle'),
    speechRateVal: document.getElementById('speech-rate-val'),
    speechRatePills: document.getElementById('speech-rate-pills'),
    gistIdInput: document.getElementById('gist-id-input'),
    gistTokenInput: document.getElementById('gist-token-input'),
    autoSyncToggle: document.getElementById('auto-sync-toggle'),
    btnGistUpload: document.getElementById('btn-gist-upload'),
    btnGistPull: document.getElementById('btn-gist-pull'),
    gistSyncStatus: document.getElementById('gist-sync-status'),
    gistSyncText: document.getElementById('gist-sync-text'),
    btnExport: document.getElementById('btn-export'),
    btnImport: document.getElementById('btn-import'),
    importFileInput: document.getElementById('import-file-input'),
    btnThemeToggle: document.getElementById('btn-theme-toggle'),
    themeIcon: document.getElementById('theme-icon'),
    themeLabel: document.getElementById('theme-label'),

    // Views
    viewStudy: document.getElementById('view-study'),
    viewStats: document.getElementById('view-stats'),

    // Topbar
    topDoneCount: document.getElementById('top-done-count'),
    topTargetCount: document.getElementById('top-target-count'),
    topReviewCount: document.getElementById('top-review-count'),
    topNewCount: document.getElementById('top-new-count'),
    topExtraPill: document.getElementById('top-extra-pill'),
    topExtraCount: document.getElementById('top-extra-count'),
    topDeferPill: document.getElementById('top-defer-pill'),
    topDeferCount: document.getElementById('top-defer-count'),
    barDone: document.getElementById('bar-done'),
    barReview: document.getElementById('bar-review'),
    barNew: document.getElementById('bar-new'),
    barExtra: document.getElementById('bar-extra'),
    topAccuracy: document.getElementById('top-accuracy'),
    topStreak: document.getElementById('top-streak'),

    // Study Card
    studyCard: document.getElementById('study-card'),
    cardTier: document.getElementById('card-tier'),
    cardCategory: document.getElementById('card-category'),
    cardRank: document.getElementById('card-rank'),
    cardFsrsMini: document.getElementById('card-fsrs-mini'),
    cardSourceBadge: document.getElementById('card-source-badge'),
    consolidationStrip: document.getElementById('consolidation-strip'),
    consolidationTitle: document.getElementById('consolidation-title'),
    consolidationDots: document.getElementById('consolidation-dots'),
    consolidationRatio: document.getElementById('consolidation-ratio'),
    consolidationRoadmap: document.getElementById('consolidation-roadmap'),
    cardZh: document.getElementById('card-zh'),
    cardMultiNote: document.getElementById('card-multi-note'),

    frontZone: document.getElementById('front-zone'),
    dictationBox: document.getElementById('dictation-box'),
    dictationInputWrap: document.getElementById('dictation-input-wrap'),
    dictationInput: document.getElementById('dictation-input'),
    btnCheckDictation: document.getElementById('btn-check-dictation'),
    flashcardPrompt: document.getElementById('flashcard-prompt'),

    hint1Card: document.getElementById('hint-1-card'),
    hint1En: document.getElementById('hint-1-en'),
    hint1Zh: document.getElementById('hint-1-zh'),
    hint2Card: document.getElementById('hint-2-card'),
    hint2Letters: document.getElementById('hint-2-letters'),
    btnHint: document.getElementById('btn-hint'),
    btnHintText: document.getElementById('btn-hint-text'),

    answerZone: document.getElementById('answer-zone'),
    feedbackBanner: document.getElementById('feedback-banner'),
    answerEn: document.getElementById('answer-en'),
    answerVariants: document.getElementById('answer-variants'),
    btnSpeakWord: document.getElementById('btn-speak-word'),
    btnSpeakExample: document.getElementById('btn-speak-example'),
    answerExampleEn: document.getElementById('answer-example-en'),
    answerExampleZh: document.getElementById('answer-example-zh'),
    answerScheduleBanner: document.getElementById('answer-schedule-banner'),

    ratingDock: document.getElementById('rating-dock'),
    rateSub1: document.getElementById('rate-sub-1'),
    rateSub2: document.getElementById('rate-sub-2'),
    rateSub3: document.getElementById('rate-sub-3'),
    btnRate1: document.getElementById('btn-rate-1'),
    btnRate2: document.getElementById('btn-rate-2'),
    btnRate3: document.getElementById('btn-rate-3'),

    answerDock: document.getElementById('answer-dock'),
    btnUndoKnow: document.getElementById('btn-undo-know'),
    rerateGroup: document.getElementById('rerate-group'),
    btnReplayAll: document.getElementById('btn-replay-all'),
    btnNextWord: document.getElementById('btn-next-word'),

    // Complete Card
    completeCard: document.getElementById('complete-card'),
    completeSubtitle: document.getElementById('complete-subtitle'),
    completeStatsGrid: document.getElementById('complete-stats-grid'),
    btnAddMore: document.getElementById('btn-add-more'),
    btnGoStats: document.getElementById('btn-go-stats'),

    // Stats View
    btnResetAll: document.getElementById('btn-reset-all'),
    btnBackStudy: document.getElementById('btn-back-study'),
    statsKpiGrid: document.getElementById('stats-kpi-grid'),
    masterySummaryLabel: document.getElementById('mastery-summary-label'),
    masteryStackedBar: document.getElementById('mastery-stacked-bar'),
    masteryLegend: document.getElementById('mastery-legend'),
    tierProgressList: document.getElementById('tier-progress-list'),
    forecastTodayMeta: document.getElementById('forecast-today-meta'),
    forecastChart: document.getElementById('forecast-chart'),
    forecastFootnote: document.getElementById('forecast-footnote'),
    lexiconTierTabs: document.getElementById('lexicon-tier-tabs'),
    lexiconStatusFilter: document.getElementById('lexicon-status-filter'),
    lexiconSearch: document.getElementById('lexicon-search'),
    lexiconSearchClear: document.getElementById('lexicon-search-clear'),
    lexiconCountBar: document.getElementById('lexicon-count-bar'),
    lexiconTbody: document.getElementById('lexicon-tbody'),

    // Word Modal
    modalBackdrop: document.getElementById('word-modal-backdrop'),
    modalTier: document.getElementById('modal-tier'),
    modalCategory: document.getElementById('modal-category'),
    modalRank: document.getElementById('modal-rank'),
    modalCloseBtn: document.getElementById('modal-close-btn'),
    modalWordEn: document.getElementById('modal-word-en'),
    modalSpeakWord: document.getElementById('modal-speak-word'),
    modalWordZh: document.getElementById('modal-word-zh'),
    modalAnswers: document.getElementById('modal-answers'),
    modalSpeakEx: document.getElementById('modal-speak-ex'),
    modalExEn: document.getElementById('modal-ex-en'),
    modalExZh: document.getElementById('modal-ex-zh'),
    modalFsrsGrid: document.getElementById('modal-fsrs-grid'),
    modalResetWord: document.getElementById('modal-reset-word'),
    modalDoneBtn: document.getElementById('modal-done-btn'),

    toastContainer: document.getElementById('toast-container')
  };

  function showToast(msg, type) {
    const t = document.createElement('div');
    t.className = 'toast' + (type ? ' ' + type : '');
    t.textContent = msg;
    el.toastContainer.appendChild(t);
    setTimeout(function () {
      t.style.opacity = '0';
      t.style.transform = 'translateY(-6px)';
      t.style.transition = 'all 0.2s ease';
      setTimeout(function () {
        if (t.parentNode) t.parentNode.removeChild(t);
      }, 220);
    }, 2400);
  }

  function clone(obj) {
    return obj ? JSON.parse(JSON.stringify(obj)) : obj;
  }

  function pad3(n) {
    if (n < 10) return '00' + n;
    if (n < 100) return '0' + n;
    return '' + n;
  }

  function getCurrentQueueItem() {
    if (!state.dailySession || !state.dailySession.queue || !state.dailySession.queue.length) {
      return null;
    }
    return state.dailySession.queue[0];
  }

  function resetCardState() {
    cardState = {
      phase: 'front',
      hintLevel: 0,
      currentRating: null,
      turnOutcome: null,
      nextGap: 0,
      justEarnedPassIndex: -1,
      dictationResult: null,
      undoneFromKnow: false,
      turnSnapshot: null
    };
  }

  function getForgotThreshold() {
    return state.settings.forgotRequiredPasses === 4 ? 4 : 3;
  }

  function advanceCurrentQueueItem() {
    Speech.stopAllAudio();
    const session = state.dailySession;
    if (!session || !session.queue.length) return;
    const head = session.queue.shift();
    session.lastPresentedWordId = head.wordId;
    if (cardState.turnOutcome !== 'cleared') {
      head.reQueuedCount = (head.reQueuedCount || 0) + 1;
      const insertAt = FSRS.getRequeueInsertIndex(session.queue.length, head.passCount);
      session.queue.splice(insertAt, 0, head);
    }
    // Dynamically stream Tier 4 excess words as the queue drains
    FSRS.refillExcessQueue(WORDS, state.records, session);
  }

  function applyTheme(theme) {
    const t = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', t);
    el.themeIcon.textContent = t === 'dark' ? '☀️' : '🌙';
    el.themeLabel.textContent = t === 'dark' ? '切换清爽浅色模式' : '切换深色护眼模式';
  }

  function persistLearningMutation() {
    Storage.saveState(state, true);
    if (Sync && Sync.isConfigured() && Sync.isAutoSyncEnabled()) {
      Sync.scheduleAutoUpload(function () { return state; });
    }
  }

  function syncQueueAndPersist(touchMutation) {
    todayKey = FSRS.getTodayKey();
    state.dailySession = FSRS.syncDailySession(
      WORDS,
      state.records,
      state.dailySession,
      state.settings,
      todayKey
    );
    if (touchMutation) {
      persistLearningMutation();
    } else {
      Storage.saveState(state, false);
    }
  }

  function openMobileDrawer() {
    if (!el.sidebar) return;
    el.sidebar.classList.add('drawer-open');
    el.sidebarBackdrop.classList.remove('hidden');
  }

  function closeMobileDrawer() {
    if (!el.sidebar) return;
    el.sidebar.classList.remove('drawer-open');
    el.sidebarBackdrop.classList.add('hidden');
  }

  function renderSyncStatus(status) {
    if (!status) return;
    el.gistSyncStatus.setAttribute('data-state', status.state || 'idle');
    el.gistSyncText.textContent = status.message || '未配置云同步';

    if (el.mobileSyncDot) {
      if (Sync && Sync.isConfigured()) {
        el.mobileSyncDot.classList.remove('hidden', 'syncing', 'error');
        if (status.state === 'syncing') el.mobileSyncDot.classList.add('syncing');
        else if (status.state === 'error') el.mobileSyncDot.classList.add('error');
      } else {
        el.mobileSyncDot.classList.add('hidden');
      }
    }
  }

  async function pullFromGistIfNewer(isAuto, overrideCfg, enforceCooldown) {
    if (!Sync) return;
    if (isAuto && !Sync.isAutoSyncEnabled()) return;

    const res = await Sync.pullNow(state.updatedAt || 0, {
      isAuto: Boolean(isAuto),
      enforceCooldown: enforceCooldown !== false,
      silentIfUnconfigured: Boolean(isAuto),
      config: overrideCfg
    });
    if (!res || res.skipped || res.action === 'throttled') return;

    if (!res.ok) {
      if (!isAuto) showToast('拉取失败：' + res.error, 'error');
      return;
    }

    if (res.action === 'updated' && res.remoteState) {
      // Strictly guard remote state application so it can NEVER trigger an auto-upload loop
      Sync.beginApplyingRemote();
      try {
        Speech.stopAllSpeech();
        state = res.remoteState;
        resetCardState();
        el.dictationInput.value = '';
        syncQueueAndPersist(false);
        if (currentView === 'study') renderStudyView();
        else renderStatsAndLexicon();
      } finally {
        Sync.endApplyingRemote(state);
      }
      showToast('☁️ 已拉取云端最新进度', 'success');
    } else if (!isAuto) {
      if (res.action === 'empty') {
        showToast('云端尚无 yiciben-sync.json，请先点击「立即上传」', 'warn');
      } else {
        showToast('本地进度已是最新（云端未更新，未覆盖本地）', 'success');
      }
    }
  }

  function finalizePendingAnswerBeforeQueueSync() {
    if (cardState.phase !== 'answer') return;
    Speech.stopAllAudio();
    advanceCurrentQueueItem();
    resetCardState();
  }

  function updateSidebarControls() {
    const s = state.settings;
    const target = FSRS.sanitizeDailyLimit(s.dailyLimit);
    s.dailyLimit = target;

    if (document.activeElement !== el.limitInput) {
      el.limitInput.value = target;
    }
    el.limitVal.textContent = target + ' 词';
    el.limitPresets.querySelectorAll('.preset-btn').forEach(function (btn) {
      btn.classList.toggle('active', Number(btn.dataset.limit) === target);
    });

    const modeButtons = el.studyModeSwitch.querySelectorAll('.seg-btn');
    modeButtons.forEach(function (btn) {
      btn.classList.toggle('active', btn.dataset.mode === s.studyMode);
    });

    const forgotPasses = getForgotThreshold();
    el.forgotPassesVal.textContent = forgotPasses + ' 次过关';
    el.forgotPassesSwitch.querySelectorAll('.seg-btn').forEach(function (btn) {
      btn.classList.toggle('active', Number(btn.dataset.passes) === forgotPasses);
    });

    el.autoSpeakToggle.checked = Boolean(s.autoSpeak);
    el.speechRateVal.textContent = s.speechRate + 'x';
    el.speechRatePills.querySelectorAll('.rate-btn').forEach(function (btn) {
      btn.classList.toggle('active', Number(btn.dataset.rate) === Number(s.speechRate));
    });

    applyTheme(s.theme);

    // Learned count badge
    let learnedCount = 0;
    for (let i = 0; i < WORDS.length; i++) {
      const r = state.records[WORDS[i].id];
      if (r && r.reps > 0) learnedCount++;
    }
    el.navLearnedBadge.textContent = learnedCount + '/' + WORDS.length;
  }

  function updateTopProgressBar() {
    const session = state.dailySession;
    const target = FSRS.sanitizeDailyLimit(state.settings.dailyLimit);
    const doneCount = typeof session.completedCount === 'number' ? session.completedCount : (session.completedIds || []).length;
    const skipHead = cardState.phase === 'answer' && cardState.turnOutcome === 'cleared';

    let pendingDue = 0;
    let pendingNew = 0;
    let pendingEarly = 0;
    let pendingExcessInQueue = 0;

    for (let i = 0; i < session.queue.length; i++) {
      if (i === 0 && skipHead) continue;
      const it = session.queue[i];
      if (it.source === 'review') {
        pendingDue++;
      } else if (it.source === 'new') {
        pendingNew++;
      } else if (it.source === 'early') {
        pendingEarly++;
      } else {
        pendingExcessInQueue++;
      }
    }

    const pendingExcess = pendingExcessInQueue + (session.excessPendingCount || 0);
    const pendingExtra = pendingEarly + pendingExcess;
    const totalRemaining = pendingDue + pendingNew + pendingExtra;
    const totalPool = Math.max(1, target, doneCount + totalRemaining);

    el.topDoneCount.textContent = doneCount;
    el.topTargetCount.textContent = target;
    el.topReviewCount.textContent = pendingDue;
    el.topNewCount.textContent = pendingNew;
    el.topExtraCount.textContent = pendingExtra;
    el.navRemainingBadge.textContent = totalRemaining;

    // Mobile minimal single-line progress bar: show only non-zero categories
    if (el.mobileDoneCount) {
      el.mobileDoneCount.textContent = doneCount;
      el.mobileTargetCount.textContent = target;
      const briefParts = [];
      if (pendingDue > 0) briefParts.push('复 ' + pendingDue);
      if (pendingNew > 0) briefParts.push('新 ' + pendingNew);
      if (pendingExtra > 0) briefParts.push('加 ' + pendingExtra);
      el.mobileQueueBrief.textContent = briefParts.length ? briefParts.join(' · ') : '已完成';
    }

    if (pendingEarly > 0 && pendingExcess > 0) {
      el.topExtraPill.title = '其中：提前复习 ' + pendingEarly + ' 词 · 超额加练 ' + pendingExcess + ' 词';
    } else if (pendingExcess > 0) {
      el.topExtraPill.title = '超额加练池：' + pendingExcess + ' 词（按答错/模糊次数与稳定度动态抽取）';
    } else if (pendingEarly > 0) {
      el.topExtraPill.title = '提前复习：' + pendingEarly + ' 词（按稳定度最低与最近到期排序）';
    } else {
      el.topExtraPill.title = '超出到期与新词后自动装填的提前复习与超额加练';
    }

    if (session.deferredOverdueCount > 0) {
      el.topDeferCount.textContent = session.deferredOverdueCount;
      el.topDeferPill.classList.remove('hidden');
    } else {
      el.topDeferPill.classList.add('hidden');
    }

    el.barDone.style.width = ((doneCount / totalPool) * 100).toFixed(2) + '%';
    el.barReview.style.width = ((pendingDue / totalPool) * 100).toFixed(2) + '%';
    el.barNew.style.width = ((pendingNew / totalPool) * 100).toFixed(2) + '%';
    el.barExtra.style.width = ((pendingExtra / totalPool) * 100).toFixed(2) + '%';

    const firstTotal = (session.firstTryKnow || 0) + (session.firstTryVague || 0) + (session.firstTryForgot || 0);
    if (firstTotal > 0) {
      const acc = Math.round(((session.firstTryKnow || 0) / firstTotal) * 100);
      el.topAccuracy.textContent = acc + '%';
    } else {
      el.topAccuracy.textContent = '—';
    }

    const streak = Storage.computeStreak(state.dailyHistory, todayKey, doneCount);
    el.topStreak.textContent = streak + ' 天';
  }

  function renderSourceBadge(item) {
    const badge = el.cardSourceBadge;
    badge.className = 'source-badge';
    const extraPrefix = item.source === 'excess' ? '超额 · ' : item.source === 'early' ? '提前 · ' : '';
    if (item.requiredPasses > 1) {
      if (item.passCount >= item.requiredPasses) {
        badge.classList.add('src-requeue-progress');
        badge.textContent = extraPrefix + '巩固过关 ' + item.passCount + '/' + item.requiredPasses;
      } else if (item.passCount > 0) {
        badge.classList.add('src-requeue-progress');
        badge.textContent = extraPrefix + '回炉巩固 ' + item.passCount + '/' + item.requiredPasses;
      } else if (item.lastOutcome === 'forgot' || item.firstAttemptOutcome === 'forgot') {
        badge.classList.add('src-requeue-forgot');
        badge.textContent = extraPrefix + '错词回炉 0/' + item.requiredPasses;
      } else {
        badge.classList.add('src-requeue-vague');
        badge.textContent = extraPrefix + '模糊回炉 0/' + item.requiredPasses;
      }
    } else if (item.source === 'review') {
      badge.classList.add('src-review');
      badge.textContent = '到期复习';
    } else if (item.source === 'early') {
      badge.classList.add('src-early');
      badge.textContent = '提前复习';
    } else if (item.source === 'excess') {
      badge.classList.add('src-excess');
      badge.textContent = '超额巩固';
    } else {
      badge.classList.add('src-new');
      badge.textContent = '今日新学';
    }
  }

  function renderConsolidationStrip(item) {
    if (!item || item.requiredPasses <= 1) {
      el.consolidationStrip.classList.add('hidden');
      return;
    }

    const req = item.requiredPasses;
    const passed = Math.min(item.passCount || 0, req);
    const isCleared = passed >= req;
    const isReset = passed === 0 && (item.lastOutcome === 'forgot' || cardState.turnOutcome === 'forgot');

    el.consolidationStrip.className = 'consolidation-strip';
    if (isCleared) {
      el.consolidationStrip.classList.add('state-cleared');
      el.consolidationTitle.textContent = '🎉 本轮巩固已过关';
    } else if (isReset) {
      el.consolidationStrip.classList.add('state-reset');
      el.consolidationTitle.textContent = '🔥 错词渐进巩固';
    } else {
      el.consolidationTitle.textContent = '↻ 回炉巩固进度';
    }

    let dotsHtml = '';
    for (let i = 0; i < req; i++) {
      let cls = 'con-dot';
      if (i < passed) {
        cls += ' passed';
        if (cardState.phase === 'answer' && i === cardState.justEarnedPassIndex) {
          cls += ' just-passed';
        }
      } else if (i === passed) {
        cls += ' next-step';
      }
      dotsHtml += '<span class="' + cls + '" title="第 ' + (i + 1) + ' 次无提示通过"></span>';
    }
    el.consolidationDots.innerHTML = dotsHtml;
    el.consolidationRatio.textContent = passed + ' / ' + req;

    const gaps = FSRS.RETEST_GAPS.slice(0, req).join(' → ');
    if (isCleared) {
      el.consolidationRoadmap.textContent = '已连续无提示通过 ' + req + ' 次，移出今日队列';
    } else {
      const nextStepNum = passed + 1;
      const nextGap = FSRS.getProgressiveGap(passed);
      el.consolidationRoadmap.textContent =
        '当前第 ' + nextStepNum + '/' + req + ' 次无提示重测 · 渐进间隔 ' + gaps + ' 词（下档 ' + nextGap + ' 词）';
    }
  }

  function renderStudyView() {
    // ROOT AUDIO CUT ENTRY: immediately stop all audio whenever the displayed word changes,
    // whenever returning to front/question phase, or whenever entering completion screen.
    const item = getCurrentQueueItem();
    const nextWordId = item ? item.wordId : null;
    const nextPhase = item ? cardState.phase : 'complete';
    if (nextWordId !== lastRenderedWordId || nextPhase === 'front' || nextPhase === 'complete') {
      Speech.stopAllAudio();
    }
    lastRenderedWordId = nextWordId;
    lastRenderedPhase = nextPhase;

    updateSidebarControls();
    updateTopProgressBar();

    if (!item) {
      el.studyCard.classList.add('hidden');
      el.completeCard.classList.remove('hidden');
      renderCompletionCard();
      return;
    }

    el.completeCard.classList.add('hidden');
    el.studyCard.classList.remove('hidden');

    const word = WORD_MAP.get(item.wordId);
    const rec = state.records[word.id];

    // Header metadata
    el.cardTier.textContent = TIER_SHORT_NAMES[word.tier_id] || word.tier;
    el.cardTier.setAttribute('data-tier', String(word.tier_id));
    el.cardCategory.textContent = word.category;
    el.cardRank.textContent = '#' + pad3(word.id) + ' / ' + WORDS.length;
    renderSourceBadge(item);
    renderConsolidationStrip(item);

    // Mobile minimal single-line header: "#073 · Category" + compact ●●●○ dots for re-queued words
    if (el.mobileCardMeta) {
      el.mobileCardMeta.textContent = '#' + pad3(word.id) + ' · ' + word.category;
      if (item.requiredPasses > 1) {
        const req = item.requiredPasses;
        const passed = Math.min(item.passCount || 0, req);
        let mDots = '';
        for (let d = 0; d < req; d++) {
          mDots += '<span class="m-dot' + (d < passed ? ' filled' : '') + '"></span>';
        }
        el.mobileConDots.innerHTML = mDots;
        el.mobileConDots.classList.remove('hidden');
      } else {
        el.mobileConDots.classList.add('hidden');
      }

      if (item.source === 'excess') {
        el.mobileExtraTag.textContent = '超额';
        el.mobileExtraTag.classList.remove('hidden');
      } else if (item.source === 'early') {
        el.mobileExtraTag.textContent = '提前';
        el.mobileExtraTag.classList.remove('hidden');
      } else {
        el.mobileExtraTag.classList.add('hidden');
      }
    }

    if (rec && rec.reps > 0) {
      const R = Math.round(FSRS.getRetrievability(rec, todayKey) * 100);
      el.cardFsrsMini.textContent = '稳定度 ' + rec.stability + '天 · 提取率 ' + R + '% · 阶段 ' + rec.stage;
      el.cardFsrsMini.classList.remove('hidden');
    } else {
      el.cardFsrsMini.classList.add('hidden');
    }

    // Prompt Chinese meaning
    el.cardZh.textContent = word.zh;
    if (word.answers && word.answers.length > 1) {
      el.cardMultiNote.textContent = '包含 ' + word.answers.length + ' 种可接受英文表达，任写其一即可匹配';
      el.cardMultiNote.classList.remove('hidden');
    } else {
      el.cardMultiNote.classList.add('hidden');
    }

    if (cardState.phase === 'front') {
      el.studyCard.classList.toggle('has-split-content', cardState.hintLevel >= 1);
      renderFrontCard(word, item, rec);
    } else {
      el.studyCard.classList.add('has-split-content');
      renderAnswerCard(word, item, rec);
    }
  }

  function renderFrontCard(word, item, rec) {
    el.frontZone.classList.remove('hidden');
    el.answerZone.classList.add('hidden');
    el.ratingDock.classList.remove('hidden');
    el.answerDock.classList.add('hidden');

    const isDictation = state.settings.studyMode === 'dictation';
    el.dictationBox.classList.toggle('hidden', !isDictation);
    el.flashcardPrompt.classList.toggle('hidden', isDictation);

    // Hints display
    if (cardState.hintLevel >= 1) {
      el.hint1En.innerHTML = Matcher.renderBlankedExample(word);
      el.hint1Zh.textContent = word.example_zh;
      el.hint1Card.classList.remove('hidden');
    } else {
      el.hint1Card.classList.add('hidden');
    }

    if (cardState.hintLevel >= 2) {
      const masks = Matcher.buildFirstLetterHint(word);
      el.hint2Letters.innerHTML = masks
        .map(function (m) {
          return '<span class="letter-mask-pill">' + Matcher.escapeHtml(m) + '</span>';
        })
        .join('');
      el.hint2Card.classList.remove('hidden');
    } else {
      el.hint2Card.classList.add('hidden');
    }

    if (cardState.hintLevel === 0) {
      el.btnHint.disabled = false;
      el.btnHintText.textContent = '💡 提示 1：真题例句语境填空';
    } else if (cardState.hintLevel === 1) {
      el.btnHint.disabled = false;
      el.btnHintText.textContent = '🔤 提示 2：显示各词首字母';
    } else {
      el.btnHint.disabled = true;
      el.btnHintText.textContent = '✓ 已展开全部两级提示';
    }

    // Dynamic sub-labels on 3-tier evaluation buttons reflecting consolidation state & hint usage
    const forgotTarget = getForgotThreshold();
    const usedHint = cardState.hintLevel > 0;
    const req = item.requiredPasses || 1;
    const pass = item.passCount || 0;
    const nextDays = FSRS.previewKnowInterval(rec, item.firstAttemptOutcome, todayKey, item.source);

    if (usedHint) {
      if (req <= 1) {
        el.rateSub1.textContent = '已看提示 · 需无提示重测 2 次';
      } else {
        el.rateSub1.textContent = '已看提示 · 进度保持 ' + pass + '/' + req;
      }
    } else if (req <= 1) {
      el.rateSub1.textContent = '直接过关 · ' + FSRS.formatIntervalLabel(nextDays);
    } else if (pass + 1 >= req) {
      el.rateSub1.textContent = '通过即过关 (' + req + '/' + req + ') · ' + FSRS.formatIntervalLabel(nextDays);
    } else {
      const gapAfterPass = FSRS.getProgressiveGap(pass + 1);
      el.rateSub1.textContent = '巩固 +1 (' + (pass + 1) + '/' + req + ') · ' + gapAfterPass + '词后再测';
    }

    if (req <= 1) {
      el.rateSub2.textContent = '需无提示过关 2 次 (2→5词)';
    } else {
      const gapHold = FSRS.getProgressiveGap(pass);
      el.rateSub2.textContent = '保持 ' + pass + '/' + req + ' · ' + gapHold + '词后再测';
    }

    const forgotGaps = FSRS.RETEST_GAPS.slice(0, forgotTarget).join('→');
    if (req <= 1) {
      el.rateSub3.textContent = '需连过 ' + forgotTarget + ' 次 (' + forgotGaps + '词)';
    } else {
      el.rateSub3.textContent = '进度归零 (0/' + forgotTarget + ') · 2词后重测';
    }

    const isTouchPrimary = window.matchMedia && window.matchMedia('(hover: none) and (pointer: coarse)').matches;
    if (isDictation && currentView === 'study' && window.innerWidth >= 769 && !isTouchPrimary) {
      setTimeout(function () {
        if (cardState.phase === 'front' && currentView === 'study' && !modalWordId) {
          el.dictationInput.focus();
        }
      }, 20);
    }
  }

  function renderAnswerCard(word, item, rec) {
    el.frontZone.classList.add('hidden');
    el.answerZone.classList.remove('hidden');
    el.ratingDock.classList.add('hidden');
    el.answerDock.classList.remove('hidden');

    // Feedback banner (dictation check, hint-assisted, or undo)
    // Provides full detail on desktop (.fb-desktop) and crisp single-line status on mobile (.fb-mobile)
    el.feedbackBanner.className = 'feedback-banner';
    const outcome = cardState.turnOutcome;
    const forgotTarget = getForgotThreshold();

    if (cardState.undoneFromKnow) {
      el.feedbackBanner.classList.add('undo');
      el.feedbackBanner.innerHTML =
        '<span class="fb-desktop">↩ 已撤销「认识」并改判为「忘记」，进度重置为 <strong>0 / ' +
        item.requiredPasses +
        '</strong>，将在 <strong>2 个词后</strong> 开始第 1 次重测。</span>' +
        '<span class="fb-mobile">↩ 已改判忘记 · 2词后重测 (0/' + item.requiredPasses + ')</span>';
    } else if (cardState.dictationResult) {
      const safeInput = Matcher.escapeHtml(cardState.dictationResult.userInput);
      if (cardState.dictationResult.matched) {
        if (outcome === 'hint_hold') {
          el.feedbackBanner.classList.add('info');
          el.feedbackBanner.innerHTML =
            '<span class="fb-desktop">💡 拼写正确（<strong>' + safeInput +
            '</strong>），但作答前查看了提示</span><span class="fb-desktop fb-right">不计无提示通过（当前 ' +
            item.passCount + '/' + item.requiredPasses + '）</span>' +
            '<span class="fb-mobile">💡 已看提示 · 进度保持 ' + item.passCount + '/' + item.requiredPasses + '</span>';
        } else if (outcome === 'progress') {
          el.feedbackBanner.classList.add('ok');
          el.feedbackBanner.innerHTML =
            '<span class="fb-desktop">✓ 无提示默写正确！巩固进度 <strong>' +
            item.passCount + ' / ' + item.requiredPasses +
            '</strong></span><span class="fb-desktop fb-right">将在 ' + cardState.nextGap + ' 个词后进入下一档重测</span>' +
            '<span class="fb-mobile">✓ 默写正确 · 巩固 ' + item.passCount + '/' + item.requiredPasses + '</span>';
        } else {
          el.feedbackBanner.classList.add('ok');
          el.feedbackBanner.innerHTML =
            '<span class="fb-desktop">✓ 无提示默写正确！你的输入：<strong>' + safeInput +
            '</strong></span><span class="fb-desktop fb-right">今日已过关</span>' +
            '<span class="fb-mobile">✓ 默写正确 · 已过关</span>';
        }
      } else {
        el.feedbackBanner.classList.add('wrong');
        el.feedbackBanner.innerHTML =
          '<span class="fb-desktop">✗ 默写有差异 · 你的输入：<strong>' + safeInput +
          '</strong></span><span class="fb-desktop fb-right">巩固门槛 ' + forgotTarget + ' 次 · 进度归零 (0/' + item.requiredPasses + ')</span>' +
          '<span class="fb-mobile">✕ 你的输入：' + safeInput + '</span>';
      }
    } else if (outcome === 'hint_hold') {
      el.feedbackBanner.classList.add('info');
      el.feedbackBanner.innerHTML =
        '<span class="fb-desktop">💡 本轮使用了提示，需在无提示状态下重新验证</span><span class="fb-desktop fb-right">当前进度 ' +
        item.passCount + ' / ' + item.requiredPasses + '</span>' +
        '<span class="fb-mobile">💡 已看提示 · 保持 ' + item.passCount + '/' + item.requiredPasses + '</span>';
    } else {
      el.feedbackBanner.classList.add('hidden');
    }

    // Target English & acceptable answers
    el.answerEn.textContent = word.en;
    if (word.answers && word.answers.length > 1) {
      el.answerVariants.innerHTML =
        '<span>可接受答案：</span>' +
        word.answers
          .map(function (a) {
            return '<span class="ans-chip">' + Matcher.escapeHtml(a) + '</span>';
          })
          .join('');
      el.answerVariants.classList.remove('hidden');
    } else {
      el.answerVariants.classList.add('hidden');
    }

    // Highlighted example sentence
    el.answerExampleEn.innerHTML = Matcher.renderHighlightedExample(word);
    el.answerExampleZh.textContent = word.example_zh;

    // Schedule outcome banner (strictly reflects firstAttemptOutcome isolation!)
    const firstLabelMap = { know: '首次直接认识', vague: '首次模糊/看提示', forgot: '首次答错/忘记' };
    const firstLabel = firstLabelMap[item.firstAttemptOutcome || 'know'] || '首次认识';

    if (outcome === 'cleared' && rec) {
      const antiInflationTag =
        item.source === 'excess'
          ? '（超额巩固 · 保持排期防拉爆）'
          : item.source === 'early'
          ? '（提前复习 · 按间隔比例温和增益）'
          : '';
      const isolationNote =
        item.requiredPasses > 1
          ? '依据今日<strong>' + firstLabel + '</strong>排期：<strong>' + rec.dueDate + '</strong>（' + FSRS.formatIntervalLabel(rec.interval) + '）'
          : '下次复习：<strong>' + rec.dueDate + '</strong>（' + FSRS.formatIntervalLabel(rec.interval) + '）' + antiInflationTag;
      el.answerScheduleBanner.innerHTML =
        '<span>✅ <strong>今日彻底过关</strong>' +
        (item.requiredPasses > 1 ? '（' + item.passCount + '/' + item.requiredPasses + '）' : '') +
        ' · ' + isolationNote +
        '</span><span>稳定度 S: <strong>' +
        rec.stability +
        '天</strong> · 难度 D: <strong>' +
        rec.difficulty +
        '</strong> · 阶段 ' +
        rec.stage +
        '</span>';
    } else if (outcome === 'progress') {
      el.answerScheduleBanner.innerHTML =
        '<span>🟢 <strong>无提示巩固通过（' + item.passCount + ' / ' + item.requiredPasses + '）</strong> · 将在 <strong>' +
        cardState.nextGap +
        ' 个词后</strong> 进行第 ' + (item.passCount + 1) + ' 次重测</span><span>过关后将严格按今日「' + firstLabel + '」更新长期 FSRS</span>';
    } else if (outcome === 'hint_hold') {
      el.answerScheduleBanner.innerHTML =
        '<span>💡 <strong>已看提示不计通过（' + item.passCount + ' / ' + item.requiredPasses + '）</strong> · 将在 <strong>' +
        cardState.nextGap +
        ' 个词后</strong> 无提示重测</span><span>需连续无提示通过 ' + item.requiredPasses + ' 次才移出今日队列</span>';
    } else if (outcome === 'vague') {
      el.answerScheduleBanner.innerHTML =
        '<span>🟡 <strong>标记为「模糊」（' + item.passCount + ' / ' + item.requiredPasses + '）</strong> · 将在 <strong>' +
        cardState.nextGap +
        ' 个词后</strong> 重测</span><span>需无提示通过 ' + item.requiredPasses + ' 次才计入今日完成</span>';
    } else {
      el.answerScheduleBanner.innerHTML =
        '<span>🔴 <strong>标记为「忘记」（0 / ' + item.requiredPasses + '）</strong> · 将在 <strong>' +
        cardState.nextGap +
        ' 个词后</strong> 开始第 1 次重测</span><span>今日过关后明日必会再次复习（依据首次表现排期）</span>';
    }

    // Undo button vs quick rerate
    const r = cardState.currentRating;
    if (outcome === 'cleared' || outcome === 'progress') {
      el.btnUndoKnow.classList.remove('hidden');
      el.rerateGroup.classList.add('hidden');
    } else {
      el.btnUndoKnow.classList.add('hidden');
      el.rerateGroup.classList.remove('hidden');
      el.rerateGroup.querySelectorAll('.rerate-chip').forEach(function (chip) {
        chip.classList.toggle('active', Number(chip.dataset.rerate) === r);
      });
    }
  }

  function renderCompletionCard() {
    const session = state.dailySession;
    const completedCount = typeof session.completedCount === 'number' ? session.completedCount : (session.completedIds || []).length;
    const completedIds = session.completedIds || [];
    let reviewDone = 0;
    let newDone = 0;
    completedIds.forEach(function (id) {
      const m = session.completedMeta && session.completedMeta[id];
      if (m && m.source === 'new') newDone++;
      else reviewDone++;
    });
    const excessDone = Math.max(0, completedCount - completedIds.length);
    reviewDone += excessDone;

    const firstTotal = (session.firstTryKnow || 0) + (session.firstTryVague || 0) + (session.firstTryForgot || 0);
    const acc = firstTotal > 0 ? Math.round(((session.firstTryKnow || 0) / firstTotal) * 100) + '%' : '100%';

    let totalLearned = 0;
    for (let i = 0; i < WORDS.length; i++) {
      if (state.records[WORDS[i].id] && state.records[WORDS[i].id].reps > 0) totalLearned++;
    }

    el.completeSubtitle.textContent =
      '今日设定的 ' + completedCount + ' 词目标已全部过关，FSRS 记忆轨迹已自动保存。随时可调高目标继续加练！';

    el.completeStatsGrid.innerHTML =
      '<div class="complete-stat-box"><div class="val">' + completedCount + '</div><div class="lbl">今日完成词次</div></div>' +
      '<div class="complete-stat-box"><div class="val">' + reviewDone + ' / ' + newDone + '</div><div class="lbl">复习 / 新学</div></div>' +
      '<div class="complete-stat-box"><div class="val">' + acc + '</div><div class="lbl">首次掌握率</div></div>' +
      '<div class="complete-stat-box"><div class="val">' + totalLearned + ' / 300</div><div class="lbl">累计已学词汇</div></div>';
  }

  function captureTurnSnapshot(wordId) {
    const session = state.dailySession;
    return {
      wordId: wordId,
      prevRecord: clone(state.records[wordId] || null),
      prevCompletedCount: typeof session.completedCount === 'number' ? session.completedCount : session.completedIds.length,
      prevCompletedIds: session.completedIds.slice(),
      prevCompletedMeta: clone(session.completedMeta || {}),
      prevWordStat: clone((session.todayWordStats && session.todayWordStats[wordId]) || null),
      prevSeenSeq: session.seenSeq || 0,
      prevLastPresentedWordId: session.lastPresentedWordId || null,
      prevQueueHead: clone(session.queue[0]),
      prevFirstTryKnow: session.firstTryKnow || 0,
      prevFirstTryVague: session.firstTryVague || 0,
      prevFirstTryForgot: session.firstTryForgot || 0,
      prevTotalReviews: state.totalReviews || 0,
      prevDailyHistoryToday: clone(state.dailyHistory[todayKey] || null)
    };
  }

  function restoreTurnSnapshot(snap) {
    if (!snap) return;
    const session = state.dailySession;
    if (snap.prevRecord) {
      state.records[snap.wordId] = clone(snap.prevRecord);
    } else {
      delete state.records[snap.wordId];
    }
    session.completedCount = snap.prevCompletedCount;
    session.completedIds = snap.prevCompletedIds.slice();
    session.completedMeta = clone(snap.prevCompletedMeta || {});
    session.todayWordStats = session.todayWordStats || {};
    if (snap.prevWordStat) {
      session.todayWordStats[snap.wordId] = clone(snap.prevWordStat);
    } else {
      delete session.todayWordStats[snap.wordId];
    }
    session.seenSeq = snap.prevSeenSeq;
    session.lastPresentedWordId = snap.prevLastPresentedWordId;
    if (session.queue.length > 0 && session.queue[0].wordId === snap.wordId) {
      session.queue[0] = clone(snap.prevQueueHead);
    }
    session.firstTryKnow = snap.prevFirstTryKnow;
    session.firstTryVague = snap.prevFirstTryVague;
    session.firstTryForgot = snap.prevFirstTryForgot;
    state.totalReviews = snap.prevTotalReviews;
    if (snap.prevDailyHistoryToday) {
      state.dailyHistory[todayKey] = clone(snap.prevDailyHistoryToday);
    } else {
      delete state.dailyHistory[todayKey];
    }
  }

  function updateDailyHistoryRecord() {
    const session = state.dailySession;
    const completedCount = typeof session.completedCount === 'number' ? session.completedCount : (session.completedIds || []).length;
    let newCount = 0;
    let reviewCount = 0;
    (session.completedIds || []).forEach(function (id) {
      const meta = session.completedMeta && session.completedMeta[id];
      if (meta && meta.source === 'new') newCount++;
      else reviewCount++;
    });
    reviewCount += Math.max(0, completedCount - (session.completedIds || []).length);
    const firstTotal = (session.firstTryKnow || 0) + (session.firstTryVague || 0) + (session.firstTryForgot || 0);
    state.dailyHistory[todayKey] = {
      completed: completedCount,
      newCount: newCount,
      reviewCount: reviewCount,
      knowFirst: session.firstTryKnow || 0,
      totalFirst: firstTotal
    };
  }

  /**
   * Apply rating 1 (认识 / 默写正确), 2 (模糊), or 3 (忘记 / 默写错误 / 记错了) for the current card.
   * Implements Maimemo-style multi-pass consolidation state machine & strict firstAttemptOutcome FSRS isolation.
   */
  function evaluateCurrentCard(rating, options) {
    const opts = options || {};
    const item = getCurrentQueueItem();
    if (!item) return;

    const word = WORD_MAP.get(item.wordId);
    const session = state.dailySession;

    if (!cardState.turnSnapshot) {
      cardState.turnSnapshot = captureTurnSnapshot(word.id);
    } else {
      // Re-rating or undoing from answer page: restore clean pre-turn snapshot first
      restoreTurnSnapshot(cardState.turnSnapshot);
    }

    const head = session.queue[0];
    const forgotThreshold = getForgotThreshold();
    const usedHint = cardState.hintLevel > 0;
    const isFirstEvaluationToday = head.firstAttemptOutcome === null;

    session.todayWordStats = session.todayWordStats || {};
    const wordStat = session.todayWordStats[word.id] || { errors: 0, vague: 0, completions: 0, lastSeenSeq: 0 };
    session.seenSeq = (session.seenSeq || 0) + 1;
    wordStat.lastSeenSeq = session.seenSeq;
    session.todayWordStats[word.id] = wordStat;

    let turnOutcome = 'cleared';
    let nextGap = 0;
    let justEarnedPassIndex = -1;

    if (rating === 3) {
      // 默写错误 / 忘记 / 记错了 -> requiredPasses = 3 or 4, passCount = 0
      wordStat.errors += 1;
      if (isFirstEvaluationToday) {
        head.firstAttemptOutcome = 'forgot';
        session.firstTryForgot = (session.firstTryForgot || 0) + 1;
      }
      head.requiredPasses = forgotThreshold;
      head.passCount = 0;
      head.lastOutcome = 'forgot';
      turnOutcome = 'forgot';
      nextGap = FSRS.getProgressiveGap(head.passCount);
    } else if (rating === 2) {
      // 模糊 -> 若未在更高巩固门槛中则设为 2 次、passCount=0；若已在 2~4 次巩固中保持原门槛与进度不递增
      wordStat.vague += 1;
      if (isFirstEvaluationToday) {
        head.firstAttemptOutcome = 'vague';
        session.firstTryVague = (session.firstTryVague || 0) + 1;
      }
      if ((head.requiredPasses || 1) < 2) {
        head.requiredPasses = 2;
        head.passCount = 0;
      }
      head.lastOutcome = 'vague';
      turnOutcome = 'vague';
      nextGap = FSRS.getProgressiveGap(head.passCount);
    } else if (usedHint) {
      // 点击了提示后才拼对 / 点认识：若未在巩固中则 requiredPasses=2, passCount=0；若已在 3~4 次巩固中保持原门槛且不增加 passCount
      wordStat.vague += 1;
      if (isFirstEvaluationToday) {
        head.firstAttemptOutcome = 'vague';
        session.firstTryVague = (session.firstTryVague || 0) + 1;
      }
      if ((head.requiredPasses || 1) < 2) {
        head.requiredPasses = 2;
        head.passCount = 0;
      }
      head.lastOutcome = 'vague';
      turnOutcome = 'hint_hold';
      nextGap = FSRS.getProgressiveGap(head.passCount);
    } else {
      // 无提示拼对 / 无提示点认识 -> passCount + 1
      if (isFirstEvaluationToday) {
        head.firstAttemptOutcome = 'know';
        session.firstTryKnow = (session.firstTryKnow || 0) + 1;
      }
      head.passCount = (head.passCount || 0) + 1;
      head.lastOutcome = 'know';
      justEarnedPassIndex = head.passCount - 1;

      if (head.passCount >= (head.requiredPasses || 1)) {
        turnOutcome = 'cleared';
        nextGap = 0;

        // Strictly isolate long-term FSRS scheduling from in-day multi-pass retries,
        // and apply early/excess elapsed-ratio protection!
        const firstRatingForFsrs = FSRS.outcomeToRating(head.firstAttemptOutcome || 'know');
        const prevRec = state.records[word.id] || FSRS.createEmptyRecord(word.id);
        const updatedRec = FSRS.scheduleWord(prevRec, firstRatingForFsrs, todayKey, { source: head.source });
        updatedRec.wordId = word.id;
        state.records[word.id] = updatedRec;

        wordStat.completions += 1;
        session.completedCount = (typeof session.completedCount === 'number' ? session.completedCount : session.completedIds.length) + 1;
        if (!session.completedIds.includes(word.id)) {
          session.completedIds.push(word.id);
        }
        if (!session.completedMeta[word.id]) {
          session.completedMeta[word.id] = {
            source: head.source,
            firstAttemptOutcome: head.firstAttemptOutcome || 'know',
            requiredPasses: head.requiredPasses || 1,
            completedAt: Date.now()
          };
        }
      } else {
        turnOutcome = 'progress';
        nextGap = FSRS.getProgressiveGap(head.passCount);
      }
    }

    state.totalReviews = (state.totalReviews || 0) + 1;
    updateDailyHistoryRecord();
    persistLearningMutation();

    const wasFront = cardState.phase === 'front';
    cardState.phase = 'answer';
    cardState.currentRating = rating;
    cardState.turnOutcome = turnOutcome;
    cardState.nextGap = nextGap;
    cardState.justEarnedPassIndex = justEarnedPassIndex;
    if (opts.dictationResult !== undefined) {
      cardState.dictationResult = opts.dictationResult;
    }
    cardState.undoneFromKnow = Boolean(opts.undoneFromKnow);

    // Proactively blur dictation input and any active control when entering Answer Page
    // so Z / R / Enter / Space shortcuts are never trapped by input focus
    el.dictationInput.blur();
    if (document.activeElement && document.activeElement !== document.body && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }

    renderStudyView();

    // Auto-speak when entering Answer page from Front
    if (wasFront && state.settings.autoSpeak) {
      Speech.speakWordAndExample(word, state.settings.speechRate);
    }
  }

  function submitDictation() {
    if (cardState.phase !== 'front') return;
    const item = getCurrentQueueItem();
    if (!item) return;
    const word = WORD_MAP.get(item.wordId);
    const val = el.dictationInput.value;
    const check = Matcher.checkDictation(val, word);

    if (check.empty) {
      el.dictationInputWrap.classList.remove('shake');
      void el.dictationInputWrap.offsetWidth;
      el.dictationInputWrap.classList.add('shake');
      showToast('请输入英文答案，或按 1 / 2 / 3 评估（Tab 切换闪卡，Alt+H 看提示）', 'warn');
      return;
    }

    // Explicitly blur dictation input before flipping to Answer Page
    el.dictationInput.blur();

    const rating = check.matched ? 1 : 3;
    evaluateCurrentCard(rating, {
      dictationResult: {
        matched: check.matched,
        userInput: val.trim(),
        matchedAnswer: check.matchedAnswer
      },
      undoneFromKnow: false
    });
  }

  function undoKnowToForgot() {
    if (cardState.phase !== 'answer') return;
    if (cardState.currentRating !== 1 || cardState.undoneFromKnow) return;
    Speech.stopAllAudio();
    evaluateCurrentCard(3, {
      dictationResult: cardState.dictationResult,
      undoneFromKnow: true
    });
    const t = getForgotThreshold();
    showToast('已撤销「认识」，改判为「忘记」（需无提示连过 ' + t + ' 次，2 个词后重测）', 'warn');
  }

  function setStudyMode(mode, notify) {
    const nextMode = mode === 'flashcard' ? 'flashcard' : 'dictation';
    if (nextMode === state.settings.studyMode) return;
    Speech.stopAllAudio();
    state.settings.studyMode = nextMode;
    Storage.saveState(state);
    if (nextMode === 'flashcard') {
      el.dictationInput.blur();
    }
    renderStudyView();
    if (notify !== false) {
      showToast(nextMode === 'dictation' ? '已切换为「键盘默写模式」' : '已切换为「纯心算闪卡模式」');
    }
  }

  function toggleStudyMode() {
    setStudyMode(state.settings.studyMode === 'dictation' ? 'flashcard' : 'dictation', true);
  }

  function expandHint() {
    if (cardState.phase !== 'front') return;
    if (cardState.hintLevel < 2) {
      cardState.hintLevel += 1;
      renderStudyView();
    }
  }

  function proceedToNext() {
    if (cardState.phase !== 'answer') return;
    Speech.stopAllAudio();
    const session = state.dailySession;
    if (!session || !session.queue.length) {
      resetCardState();
      renderStudyView();
      return;
    }

    advanceCurrentQueueItem();
    resetCardState();
    el.dictationInput.value = '';
    persistLearningMutation();
    renderStudyView();
  }

  function switchView(view) {
    currentView = view;
    Speech.stopAllAudio();
    closeMobileDrawer();
    el.navStudy.classList.toggle('active', view === 'study');
    el.navStats.classList.toggle('active', view === 'stats');
    if (el.mobileNavStudy) el.mobileNavStudy.classList.toggle('active', view === 'study');
    if (el.mobileNavStats) el.mobileNavStats.classList.toggle('active', view === 'stats');
    el.viewStudy.classList.toggle('active', view === 'study');
    el.viewStats.classList.toggle('active', view === 'stats');

    if (view === 'stats') {
      renderStatsAndLexicon();
    } else {
      renderStudyView();
    }
  }

  // ==================== STATS & LEXICON RENDERING ====================
  function renderStatsAndLexicon() {
    todayKey = FSRS.getTodayKey();
    updateSidebarControls();

    const counts = { new: 0, learning: 0, review: 0, mastered: 0 };
    const tierStats = {};
    for (let t = 1; t <= 5; t++) {
      tierStats[t] = { total: 0, learned: 0, mastered: 0, review: 0, learning: 0 };
    }

    let dueNowCount = 0;
    let totalStability = 0;
    let learnedCount = 0;

    for (let i = 0; i < WORDS.length; i++) {
      const w = WORDS[i];
      const rec = state.records[w.id];
      const status = FSRS.getMasteryStatus(rec);
      counts[status]++;

      const ts = tierStats[w.tier_id];
      ts.total++;
      if (status !== 'new') {
        ts.learned++;
        ts[status]++;
        learnedCount++;
        totalStability += rec.stability || 0;
        if (rec.dueDate && FSRS.diffDays(todayKey, rec.dueDate) <= 0) {
          dueNowCount++;
        }
      }
    }

    const avgStability = learnedCount > 0 ? (totalStability / learnedCount).toFixed(1) + ' 天' : '—';
    const session = state.dailySession;
    const todayDone = session
      ? (typeof session.completedCount === 'number' ? session.completedCount : session.completedIds.length)
      : 0;
    const firstTotal = session ? (session.firstTryKnow || 0) + (session.firstTryVague || 0) + (session.firstTryForgot || 0) : 0;
    const todayAcc = firstTotal > 0 ? Math.round(((session.firstTryKnow || 0) / firstTotal) * 100) + '%' : '—';
    const streak = Storage.computeStreak(state.dailyHistory, todayKey, todayDone);

    // 1. KPI Grid
    el.statsKpiGrid.innerHTML =
      '<div class="kpi-card">' +
        '<div class="kpi-label">总学习进度</div>' +
        '<div class="kpi-value"><span class="accent">' + learnedCount + '</span> / ' + WORDS.length + '</div>' +
        '<div class="kpi-sub">覆盖率 ' + Math.round((learnedCount / WORDS.length) * 100) + '% · 已掌握 ' + counts.mastered + ' 词</div>' +
      '</div>' +
      '<div class="kpi-card">' +
        '<div class="kpi-label">今日完成 / 每日上限</div>' +
        '<div class="kpi-value"><span class="accent">' + todayDone + '</span> / ' + state.settings.dailyLimit + '</div>' +
        '<div class="kpi-sub">今日首次掌握率：' + todayAcc + '</div>' +
      '</div>' +
      '<div class="kpi-card">' +
        '<div class="kpi-label">平均记忆稳定度 (S)</div>' +
        '<div class="kpi-value">' + avgStability + '</div>' +
        '<div class="kpi-sub">当前已到期复习词：' + dueNowCount + ' 词</div>' +
      '</div>' +
      '<div class="kpi-card">' +
        '<div class="kpi-label">连续打卡 / 累计复习</div>' +
        '<div class="kpi-value"><span class="accent">' + streak + '</span> 天</div>' +
        '<div class="kpi-sub">累计评估 ' + (state.totalReviews || 0) + ' 次</div>' +
      '</div>';

    // 2. Mastery Stacked Bar & Legend
    el.masterySummaryLabel.textContent = '已学 ' + learnedCount + ' 词 · 未学 ' + counts.new + ' 词';
    const pct = function (n) { return ((n / WORDS.length) * 100).toFixed(2) + '%'; };
    el.masteryStackedBar.innerHTML =
      '<div class="m-seg mastered" style="width:' + pct(counts.mastered) + '" title="已掌握 ' + counts.mastered + ' 词"></div>' +
      '<div class="m-seg review" style="width:' + pct(counts.review) + '" title="复习中 ' + counts.review + ' 词"></div>' +
      '<div class="m-seg learning" style="width:' + pct(counts.learning) + '" title="学习中 ' + counts.learning + ' 词"></div>' +
      '<div class="m-seg new" style="width:' + pct(counts.new) + '" title="未学 ' + counts.new + ' 词"></div>';

    el.masteryLegend.innerHTML =
      '<div class="legend-item"><div class="legend-head"><span class="legend-dot" style="background:#10946a"></span>已掌握</div><div class="legend-num">' + counts.mastered + '</div></div>' +
      '<div class="legend-item"><div class="legend-head"><span class="legend-dot" style="background:#3b82f6"></span>复习中</div><div class="legend-num">' + counts.review + '</div></div>' +
      '<div class="legend-item"><div class="legend-head"><span class="legend-dot" style="background:#f59e0b"></span>学习中</div><div class="legend-num">' + counts.learning + '</div></div>' +
      '<div class="legend-item"><div class="legend-head"><span class="legend-dot" style="background:#94a3b8"></span>未学</div><div class="legend-num">' + counts.new + '</div></div>';

    // Per-tier progress rows
    let tierHtml = '';
    for (let t = 1; t <= 5; t++) {
      const ts = tierStats[t];
      const pM = ((ts.mastered / ts.total) * 100).toFixed(1);
      const pR = ((ts.review / ts.total) * 100).toFixed(1);
      const pL = ((ts.learning / ts.total) * 100).toFixed(1);
      tierHtml +=
        '<div class="tier-prog-row">' +
          '<div class="tier-prog-name" title="' + TIER_SHORT_NAMES[t] + '">' + TIER_SHORT_NAMES[t] + '</div>' +
          '<div class="tier-prog-track">' +
            '<div class="m-seg mastered" style="width:' + pM + '%"></div>' +
            '<div class="m-seg review" style="width:' + pR + '%"></div>' +
            '<div class="m-seg learning" style="width:' + pL + '%"></div>' +
          '</div>' +
          '<div class="tier-prog-count">' + ts.learned + ' / ' + ts.total + '</div>' +
        '</div>';
    }
    el.tierProgressList.innerHTML = tierHtml;

    // 3. Future 7 Days Forecast Bar Chart
    const forecast = FSRS.getFuture7DaysForecast(WORDS, state.records, todayKey);
    const maxVal = Math.max(
      5,
      forecast.days.reduce(function (m, d) { return Math.max(m, d.count); }, 0)
    );
    const total7Days = forecast.days.reduce(function (s, d) { return s + d.count; }, 0);

    el.forecastTodayMeta.textContent = '今日剩余到期：' + forecast.overdueOrTodayCount + ' 词 · 未来 7 天合计：' + total7Days + ' 词';

    el.forecastChart.innerHTML = forecast.days
      .map(function (d) {
        const hPct = d.count > 0 ? Math.max(8, Math.round((d.count / maxVal) * 100)) : 4;
        const barClass = d.count === 0 ? 'forecast-bar zero' : (d.offset <= 2 ? 'forecast-bar early-eligible' : 'forecast-bar');
        const tip = d.dateKey + '（' + d.weekday + '）：预计复习 ' + d.count + ' 词' +
          (d.offset <= 2 && d.lowStabilityCount > 0 ? '，其中 ' + d.lowStabilityCount + ' 词稳定度较低（超额目标时将优先提前复习）' : '');
        return (
          '<div class="forecast-col" title="' + Matcher.escapeHtml(tip) + '">' +
            '<div class="forecast-count">' + d.count + '</div>' +
            '<div class="forecast-bar-wrap"><div class="' + barClass + '" style="height:' + hPct + '%"></div></div>' +
            '<div class="forecast-day-label">' + d.label + '</div>' +
            '<div class="forecast-date-sub">' + d.shortDate + ' ' + d.weekday + '</div>' +
          '</div>'
        );
      })
      .join('');

    const earlyPool = forecast.days[0].lowStabilityCount + forecast.days[1].lowStabilityCount;
    el.forecastFootnote.innerHTML =
      '<span>蓝色柱为未来 1~2 天复习波峰（含 <strong>' + earlyPool + '</strong> 词低稳定度词，每日目标超出到期与新词时自动优先提前巩固）</span>' +
      '<span>今日目标：<strong>' + state.settings.dailyLimit + ' 词</strong></span>';

    // 4. Tier Filter Tabs & Lexicon Table
    renderLexiconTabs();
    renderLexiconTable();
  }

  function renderLexiconTabs() {
    const tabs = [{ id: 0, label: '全部梯队 (300)' }];
    for (let t = 1; t <= 5; t++) {
      tabs.push({ id: t, label: TIER_SHORT_NAMES[t] + ' (60)' });
    }
    el.lexiconTierTabs.innerHTML = tabs
      .map(function (tab) {
        const active = tab.id === lexiconTierFilter ? ' active' : '';
        return '<button type="button" class="tier-tab' + active + '" data-tier="' + tab.id + '">' + tab.label + '</button>';
      })
      .join('');
  }

  function renderLexiconTable() {
    const q = lexiconSearchText.trim().toLowerCase();
    const filtered = WORDS.filter(function (w) {
      if (lexiconTierFilter !== 0 && w.tier_id !== lexiconTierFilter) return false;
      const rec = state.records[w.id];
      const status = FSRS.getMasteryStatus(rec);

      if (lexiconStatusFilter === 'due') {
        if (!rec || !rec.reps || !rec.dueDate || FSRS.diffDays(todayKey, rec.dueDate) > 0) return false;
      } else if (lexiconStatusFilter !== 'all' && status !== lexiconStatusFilter) {
        return false;
      }

      if (q) {
        const hay = [
          '#' + w.id,
          String(w.id),
          w.en,
          w.zh,
          (w.answers || []).join(' '),
          w.category,
          w.tier,
          w.example_en,
          w.example_zh
        ].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    el.lexiconCountBar.textContent = '共匹配 ' + filtered.length + ' / ' + WORDS.length + ' 条高频词汇（点击任意行查看完整例句与 FSRS 详情）';

    if (!filtered.length) {
      el.lexiconTbody.innerHTML =
        '<tr><td colspan="7" style="text-align:center; padding: 36px; color: var(--text-muted);">未找到符合条件的词汇，试试切换筛选条件或关键词。</td></tr>';
      return;
    }

    const rowsHtml = filtered
      .map(function (w) {
        const rec = state.records[w.id];
        const status = FSRS.getMasteryStatus(rec);
        let fsrsCell = '<span style="color:var(--text-muted)">—</span>';
        let dueCell = '<span style="color:var(--text-muted)">未安排</span>';
        let dueClass = 'due-cell';

        if (rec && rec.reps > 0) {
          fsrsCell = 'S: ' + rec.stability + 'd · D: ' + rec.difficulty;
          const delta = FSRS.diffDays(todayKey, rec.dueDate);
          if (delta < 0) {
            dueCell = '逾期 ' + (-delta) + ' 天';
            dueClass += ' overdue';
          } else if (delta === 0) {
            dueCell = '今日到期';
            dueClass += ' today';
          } else if (delta === 1) {
            dueCell = '明天 (' + FSRS.formatShortDate(rec.dueDate) + ')';
          } else {
            dueCell = delta + '天后 (' + FSRS.formatShortDate(rec.dueDate) + ')';
          }
        }

        return (
          '<tr data-word-id="' + w.id + '">' +
            '<td style="font-family:var(--font-mono); color:var(--text-muted);">#' + pad3(w.id) + '</td>' +
            '<td><div class="cell-en"><span>' + Matcher.escapeHtml(w.en) + '</span>' +
              '<button type="button" class="inline-speak-btn" data-speak-id="' + w.id + '" title="朗读">🔊</button></div></td>' +
            '<td>' + Matcher.escapeHtml(w.zh) + '</td>' +
            '<td><div style="font-size:12px; color:var(--text-secondary); font-weight:600;">第' + w.tier_id + '梯队</div>' +
              '<div style="font-size:11.5px; color:var(--text-muted);">' + Matcher.escapeHtml(w.category) + '</div></td>' +
            '<td><span class="status-pill ' + status + '">' + STATUS_LABELS[status] + '</span></td>' +
            '<td style="font-family:var(--font-mono); font-size:12.5px;">' + fsrsCell + '</td>' +
            '<td class="' + dueClass + '" style="font-size:12.5px;">' + dueCell + '</td>' +
          '</tr>'
        );
      })
      .join('');

    el.lexiconTbody.innerHTML = rowsHtml;
  }

  // ==================== WORD DETAIL MODAL ====================
  function openWordModal(wordId) {
    Speech.stopAllAudio();
    const word = WORD_MAP.get(wordId);
    if (!word) return;
    modalWordId = wordId;
    const rec = state.records[wordId];
    const status = FSRS.getMasteryStatus(rec);

    el.modalTier.textContent = TIER_SHORT_NAMES[word.tier_id] || word.tier;
    el.modalTier.setAttribute('data-tier', String(word.tier_id));
    el.modalCategory.textContent = word.category;
    el.modalRank.textContent = '#' + pad3(word.id) + ' / ' + WORDS.length;
    el.modalWordEn.textContent = word.en;
    el.modalWordZh.textContent = word.zh;

    el.modalAnswers.innerHTML =
      '<span>可接受默写答案：</span>' +
      (word.answers || [word.en])
        .map(function (a) { return '<span class="ans-chip">' + Matcher.escapeHtml(a) + '</span>'; })
        .join('');

    el.modalExEn.innerHTML = Matcher.renderHighlightedExample(word);
    el.modalExZh.textContent = word.example_zh;

    const rPct = rec && rec.reps > 0 ? Math.round(FSRS.getRetrievability(rec, todayKey) * 100) + '%' : '—';
    el.modalFsrsGrid.innerHTML =
      '<div class="modal-fsrs-item"><div class="k">掌握状态</div><div class="v">' + STATUS_LABELS[status] + '</div></div>' +
      '<div class="modal-fsrs-item"><div class="k">稳定度 / 难度</div><div class="v">' + (rec && rec.reps ? rec.stability + '天 / ' + rec.difficulty : '—') + '</div></div>' +
      '<div class="modal-fsrs-item"><div class="k">提取率 / 阶段</div><div class="v">' + rPct + (rec && rec.reps ? ' · L' + rec.stage : '') + '</div></div>' +
      '<div class="modal-fsrs-item"><div class="k">下次到期 / 遗忘</div><div class="v">' + (rec && rec.dueDate ? rec.dueDate : '未学') + (rec && rec.lapses ? ' (' + rec.lapses + '次)' : '') + '</div></div>';

    el.modalResetWord.disabled = !rec || !rec.reps;
    el.modalBackdrop.classList.remove('hidden');
  }

  function closeWordModal() {
    modalWordId = null;
    Speech.stopAllAudio();
    el.modalBackdrop.classList.add('hidden');
  }

  // ==================== EVENT BINDINGS ====================
  function handleDailyLimitChange(rawLimit, showFeedback) {
    const parsed = parseInt(rawLimit, 10);
    if (!Number.isFinite(parsed) || parsed < 1) {
      el.limitInput.value = state.settings.dailyLimit;
      showToast('请输入大于等于 1 的正整数', 'warn');
      return;
    }
    const prevLimit = state.settings.dailyLimit;
    if (parsed === prevLimit) {
      el.limitInput.value = parsed;
      return;
    }
    finalizePendingAnswerBeforeQueueSync();
    state.settings.dailyLimit = parsed;
    syncQueueAndPersist(true);
    if (currentView === 'study') renderStudyView();
    else renderStatsAndLexicon();

    if (showFeedback !== false) {
      const done = state.dailySession ? state.dailySession.completedCount : 0;
      const rem = state.dailySession
        ? state.dailySession.queue.length + (state.dailySession.excessPendingCount || 0)
        : 0;
      showToast(
        '今日目标已更新为 ' + parsed + ' 词（已完成 ' + done + ' · 剩余 ' + rem + ' 词）',
        'success'
      );
    }
  }

  let eventsBound = false;

  function bindEvents() {
    if (eventsBound) return;
    eventsBound = true;
    // Navigation
    el.navStudy.addEventListener('click', function () { switchView('study'); });
    el.navStats.addEventListener('click', function () { switchView('stats'); });
    el.btnBackStudy.addEventListener('click', function () { switchView('study'); });
    el.btnGoStats.addEventListener('click', function () { switchView('stats'); });
    if (el.mobileNavStudy) el.mobileNavStudy.addEventListener('click', function () { switchView('study'); });
    if (el.mobileNavStats) el.mobileNavStats.addEventListener('click', function () { switchView('stats'); });
    if (el.btnOpenDrawer) el.btnOpenDrawer.addEventListener('click', openMobileDrawer);
    if (el.btnCloseDrawer) el.btnCloseDrawer.addEventListener('click', closeMobileDrawer);
    if (el.sidebarBackdrop) el.sidebarBackdrop.addEventListener('click', closeMobileDrawer);

    // GitHub Gist Cloud Sync bindings
    function readAndSaveGistInputs(silentStatus) {
      if (!Sync) return { gistId: '', token: '' };
      const clean = Sync.saveConfig(el.gistIdInput.value, el.gistTokenInput.value, silentStatus);
      el.gistIdInput.value = clean.gistId;
      el.gistTokenInput.value = clean.token;
      return clean;
    }
    el.gistIdInput.addEventListener('input', function () {
      if (Sync) Sync.saveConfig(el.gistIdInput.value, el.gistTokenInput.value, true);
    });
    el.gistTokenInput.addEventListener('input', function () {
      if (Sync) Sync.saveConfig(el.gistIdInput.value, el.gistTokenInput.value, true);
    });
    el.gistIdInput.addEventListener('change', function () { readAndSaveGistInputs(false); });
    el.gistTokenInput.addEventListener('change', function () { readAndSaveGistInputs(false); });
    el.gistIdInput.addEventListener('blur', function () { readAndSaveGistInputs(false); });
    el.gistTokenInput.addEventListener('blur', function () { readAndSaveGistInputs(false); });

    el.autoSyncToggle.addEventListener('change', function (e) {
      if (!Sync) return;
      const enabled = e.target.checked;
      Sync.setAutoSyncEnabled(enabled);
      showToast(enabled ? '已开启自动云同步（15秒防抖）' : '已关闭自动云同步（仅手动按钮同步）');
    });

    el.btnGistUpload.addEventListener('click', async function () {
      const freshCfg = readAndSaveGistInputs(true);
      if (!state.updatedAt) {
        state.updatedAt = Date.now();
        Storage.saveState(state, false);
      }
      const res = await Sync.uploadNow(state, freshCfg, { isAuto: false });
      if (res && res.ok) {
        showToast('☁️ 已上传最新进度至 GitHub Gist', 'success');
      } else if (res && res.error) {
        showToast('上传失败：' + res.error, 'error');
      }
    });

    el.btnGistPull.addEventListener('click', function () {
      const freshCfg = readAndSaveGistInputs(true);
      pullFromGistIfNewer(false, freshCfg, false);
    });

    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') {
        pullFromGistIfNewer(true, undefined, true);
      }
    });

    // Uncapped daily limit input + presets (20 / 50 / 100 / 300)
    el.btnApplyLimit.addEventListener('click', function () {
      el.limitInput.blur();
      handleDailyLimitChange(el.limitInput.value, true);
    });
    el.limitInput.addEventListener('change', function (e) {
      handleDailyLimitChange(e.target.value, true);
    });
    el.limitPresets.addEventListener('click', function (e) {
      const btn = e.target.closest('.preset-btn');
      if (!btn) return;
      btn.blur();
      handleDailyLimitChange(btn.dataset.limit, true);
    });

    // Forgot required passes switch (3次 / 4次)
    el.forgotPassesSwitch.addEventListener('click', function (e) {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      const passes = Number(btn.dataset.passes) === 4 ? 4 : 3;
      if (passes === getForgotThreshold()) return;
      state.settings.forgotRequiredPasses = passes;
      persistLearningMutation();
      renderStudyView();
      showToast(
        passes === 4
          ? '答错巩固门槛已设为 4 次（渐进间隔 2→5→10→15 词）'
          : '答错巩固门槛已设为 3 次（渐进间隔 2→5→10 词）',
        'success'
      );
    });

    // Study mode switch
    el.studyModeSwitch.addEventListener('click', function (e) {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      btn.blur();
      setStudyMode(btn.dataset.mode, true);
    });

    // Auto speak toggle
    el.autoSpeakToggle.addEventListener('change', function (e) {
      state.settings.autoSpeak = e.target.checked;
      Storage.saveState(state);
    });

    // Speech rate pills
    el.speechRatePills.addEventListener('click', function (e) {
      const btn = e.target.closest('.rate-btn');
      if (!btn) return;
      state.settings.speechRate = Number(btn.dataset.rate);
      Storage.saveState(state);
      updateSidebarControls();
    });

    // Theme toggle
    el.btnThemeToggle.addEventListener('click', function () {
      state.settings.theme = state.settings.theme === 'dark' ? 'light' : 'dark';
      Storage.saveState(state);
      applyTheme(state.settings.theme);
    });

    // Export / Import JSON Backup
    el.btnExport.addEventListener('click', function () {
      Storage.exportBackup(state, todayKey);
      showToast('已导出学习进度备份 JSON 文件', 'success');
    });

    el.btnImport.addEventListener('click', function () {
      el.importFileInput.value = '';
      el.importFileInput.click();
    });

    el.importFileInput.addEventListener('change', function (e) {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = function () {
        try {
          const imported = Storage.parseImportedJson(reader.result);
          const count = Object.keys(imported.records || {}).length;
          if (!window.confirm('检测到备份文件包含 ' + count + ' 条词汇学习记录，确定覆盖当前本地进度吗？')) {
            return;
          }
          state = imported;
          resetCardState();
          syncQueueAndPersist(true);
          if (currentView === 'study') renderStudyView();
          else renderStatsAndLexicon();
          showToast('已成功导入备份进度（' + count + ' 条词条记录）', 'success');
        } catch (err) {
          showToast('导入失败：' + err.message, 'error');
        }
      };
      reader.readAsText(file, 'utf-8');
    });

    // Reset all progress
    el.btnResetAll.addEventListener('click', function () {
      if (!window.confirm('确定要清空全部 300 词的学习与复习记录吗？建议先点击左侧「导出备份」。')) {
        return;
      }
      if (!window.confirm('再次确认：此操作不可撤销，确定重置全部学习进度？')) {
        return;
      }
      const keepTheme = state.settings.theme;
      state = Storage.createDefaultState();
      state.settings.theme = keepTheme;
      resetCardState();
      syncQueueAndPersist(true);
      renderStatsAndLexicon();
      showToast('已重置全部学习进度', 'warn');
    });

    // Study Card Controls
    el.dictationInput.addEventListener('focus', function () {
      if (window.innerWidth <= 1180) {
        setTimeout(function () {
          if (document.activeElement === el.dictationInput && typeof el.dictationInput.scrollIntoView === 'function') {
            el.dictationInput.scrollIntoView({ block: 'center', behavior: 'smooth' });
          }
        }, 260);
      }
    });
    el.btnCheckDictation.addEventListener('click', submitDictation);
    el.btnHint.addEventListener('click', expandHint);

    el.btnRate1.addEventListener('click', function () { evaluateCurrentCard(1); });
    el.btnRate2.addEventListener('click', function () { evaluateCurrentCard(2); });
    el.btnRate3.addEventListener('click', function () { evaluateCurrentCard(3); });

    el.btnUndoKnow.addEventListener('click', undoKnowToForgot);

    el.rerateGroup.addEventListener('click', function (e) {
      const chip = e.target.closest('.rerate-chip');
      if (!chip) return;
      const r = Number(chip.dataset.rerate);
      evaluateCurrentCard(r, {
        dictationResult: cardState.dictationResult,
        undoneFromKnow: false
      });
    });

    el.btnNextWord.addEventListener('click', proceedToNext);

    el.btnSpeakWord.addEventListener('click', function () {
      const item = getCurrentQueueItem();
      if (item) Speech.speakWord(WORD_MAP.get(item.wordId), state.settings.speechRate);
    });
    el.btnSpeakExample.addEventListener('click', function () {
      const item = getCurrentQueueItem();
      if (item) Speech.speakExample(WORD_MAP.get(item.wordId), state.settings.speechRate);
    });
    el.btnReplayAll.addEventListener('click', function () {
      const item = getCurrentQueueItem();
      Speech.stopAllAudio();
      if (item) Speech.speakWordAndExample(WORD_MAP.get(item.wordId), state.settings.speechRate);
    });

    // Completion card: Add +10 more words (uncapped, automatically pulls early/excess review!)
    el.btnAddMore.addEventListener('click', function () {
      const currentDone = state.dailySession
        ? (typeof state.dailySession.completedCount === 'number' ? state.dailySession.completedCount : state.dailySession.completedIds.length)
        : 0;
      const target = Math.max(state.settings.dailyLimit, currentDone) + 10;
      handleDailyLimitChange(target, true);
    });

    // Lexicon filters
    el.lexiconTierTabs.addEventListener('click', function (e) {
      const tab = e.target.closest('.tier-tab');
      if (!tab) return;
      lexiconTierFilter = Number(tab.dataset.tier);
      renderLexiconTabs();
      renderLexiconTable();
    });

    el.lexiconStatusFilter.addEventListener('change', function (e) {
      lexiconStatusFilter = e.target.value;
      renderLexiconTable();
    });

    el.lexiconSearch.addEventListener('input', function (e) {
      lexiconSearchText = e.target.value;
      el.lexiconSearchClear.classList.toggle('hidden', !lexiconSearchText);
      renderLexiconTable();
    });

    el.lexiconSearchClear.addEventListener('click', function () {
      lexiconSearchText = '';
      el.lexiconSearch.value = '';
      el.lexiconSearchClear.classList.add('hidden');
      renderLexiconTable();
      el.lexiconSearch.focus();
    });

    el.lexiconTbody.addEventListener('click', function (e) {
      const speakBtn = e.target.closest('.inline-speak-btn');
      if (speakBtn) {
        e.stopPropagation();
        const wid = Number(speakBtn.dataset.speakId);
        const w = WORD_MAP.get(wid);
        if (w) Speech.speakWord(w, state.settings.speechRate);
        return;
      }
      const row = e.target.closest('tr[data-word-id]');
      if (row) {
        openWordModal(Number(row.dataset.wordId));
      }
    });

    // Word Modal events
    el.modalCloseBtn.addEventListener('click', closeWordModal);
    el.modalDoneBtn.addEventListener('click', closeWordModal);
    el.modalBackdrop.addEventListener('click', function (e) {
      if (e.target === el.modalBackdrop) closeWordModal();
    });
    el.modalSpeakWord.addEventListener('click', function () {
      if (modalWordId) Speech.speakWord(WORD_MAP.get(modalWordId), state.settings.speechRate);
    });
    el.modalSpeakEx.addEventListener('click', function () {
      if (modalWordId) Speech.speakExample(WORD_MAP.get(modalWordId), state.settings.speechRate);
    });
    el.modalResetWord.addEventListener('click', function () {
      if (!modalWordId) return;
      if (!window.confirm('确定重置该词的记忆稳定度与复习记录为「未学」吗？')) return;
      delete state.records[modalWordId];
      if (state.dailySession) {
        state.dailySession.completedIds = state.dailySession.completedIds.filter(function (id) { return id !== modalWordId; });
        delete state.dailySession.completedMeta[modalWordId];
        state.dailySession.queue = state.dailySession.queue.filter(function (it) { return it.wordId !== modalWordId; });
      }
      syncQueueAndPersist(true);
      openWordModal(modalWordId);
      renderStatsAndLexicon();
      showToast('已重置该词的学习进度', 'success');
    });

    // ==================== UNIFIED GLOBAL DESKTOP KEYBOARD WORKFLOW ====================
    function matchDigitRating(e) {
      const code = e.code || '';
      const key = e.key || '';
      if (code === 'Digit1' || code === 'Numpad1' || key === '1') return 1;
      if (code === 'Digit2' || code === 'Numpad2' || key === '2') return 2;
      if (code === 'Digit3' || code === 'Numpad3' || key === '3') return 3;
      return 0;
    }

    function handleGlobalKeydown(e) {
      const code = e.code || '';
      const key = e.key || '';
      const low = key.toLowerCase();

      // 1. Modal Escape always takes priority
      if (modalWordId !== null) {
        if (code === 'Escape' || key === 'Escape') {
          e.preventDefault();
          closeWordModal();
        }
        return;
      }

      if (currentView !== 'study') return;

      // Allow normal typing/Tab inside sidebar settings inputs (daily limit, Gist ID, Gist Token)
      const activeTop = document.activeElement;
      if (activeTop === el.limitInput || activeTop === el.gistIdInput || activeTop === el.gistTokenInput) {
        if (activeTop === el.limitInput && (code === 'Enter' || code === 'NumpadEnter' || key === 'Enter')) {
          e.preventDefault();
          el.limitInput.blur();
          handleDailyLimitChange(el.limitInput.value, true);
        }
        return;
      }

      // Never hijack browser/system shortcuts (Ctrl+C, Ctrl+R, Cmd+...)
      if (e.ctrlKey || e.metaKey) return;

      // 2. Tab: Unified mode toggle (Dictation <-> Flashcard), works even while focused in dictation input
      if (!e.altKey && (code === 'Tab' || key === 'Tab')) {
        e.preventDefault();
        toggleStudyMode();
        return;
      }

      const item = getCurrentQueueItem();
      if (!item) return;

      const activeEl = document.activeElement;
      const isDictationFocused = activeEl === el.dictationInput;
      const isOtherTextInput =
        activeEl &&
        activeEl !== el.dictationInput &&
        (activeEl.tagName === 'TEXTAREA' ||
          activeEl.tagName === 'SELECT' ||
          (activeEl.tagName === 'INPUT' &&
            ['text', 'search', 'email', 'password', 'number', 'url'].includes(activeEl.type)));
      if (isOtherTextInput) return;

      const isEnter = code === 'Enter' || code === 'NumpadEnter' || key === 'Enter';
      const isSpace = code === 'Space' || key === ' ';
      const isKeyZ = code === 'KeyZ' || low === 'z';
      const isKeyR = code === 'KeyR' || low === 'r';
      const isKeyH = code === 'KeyH' || low === 'h';
      const isEscape = code === 'Escape' || key === 'Escape';
      const digitRating = matchDigitRating(e);

      // 3. ANSWER PAGE: always release Z / R / Enter / Space / 1-3 (compatible with IME & CapsLock via e.code)
      if (cardState.phase === 'answer') {
        if (e.altKey) return;

        if (isEnter || isSpace) {
          e.preventDefault();
          proceedToNext();
        } else if (isKeyR) {
          e.preventDefault();
          Speech.stopAllAudio();
          Speech.speakWordAndExample(WORD_MAP.get(item.wordId), state.settings.speechRate);
        } else if (isKeyZ) {
          if (cardState.currentRating === 1 && !cardState.undoneFromKnow) {
            e.preventDefault();
            undoKnowToForgot();
          }
        } else if (digitRating) {
          e.preventDefault();
          if (digitRating !== cardState.currentRating) {
            evaluateCurrentCard(digitRating, {
              dictationResult: cardState.dictationResult,
              undoneFromKnow: false
            });
          }
        }
        return;
      }

      // 4. FRONT CARD STATE
      // Only block single-letter shortcuts when dictation input is focused AND card is still on front
      if (isDictationFocused) {
        if (isEnter) {
          if (!e.isComposing) {
            e.preventDefault();
            submitDictation();
          }
          return;
        }
        if (!e.altKey && !e.shiftKey && !e.isComposing && digitRating) {
          e.preventDefault();
          evaluateCurrentCard(digitRating);
          return;
        }
        if (e.altKey && isKeyH) {
          e.preventDefault();
          expandHint();
          return;
        }
        if (isEscape) {
          e.preventDefault();
          el.dictationInput.blur();
          return;
        }
        // Let normal typing (letters, spaces, IME input) proceed undisturbed
        return;
      }

      // Front & NOT typing in dictation input (Flashcard mode or blurred input)
      if (e.altKey) return;

      if (digitRating) {
        e.preventDefault();
        evaluateCurrentCard(digitRating);
      } else if (isKeyH) {
        e.preventDefault();
        expandHint();
      } else if (isEnter || isSpace) {
        e.preventDefault();
        if (state.settings.studyMode === 'dictation') {
          el.dictationInput.focus();
        } else if (cardState.hintLevel < 2) {
          expandHint();
        } else {
          showToast('请按 1（认识）/ 2（模糊）/ 3（忘记）完成本词自评');
        }
      }
    }

    document.addEventListener('keydown', handleGlobalKeydown);
  }

  function init() {
    if (!WORDS.length) {
      showToast('未检测到词库数据 (data/words.js)', 'error');
      return;
    }
    Speech.setContextProvider(function () {
      const item = getCurrentQueueItem();
      return {
        view: currentView,
        wordId: item ? item.wordId : null,
        phase: cardState.phase,
        modalWordId: modalWordId
      };
    });

    if (Sync) {
      Sync.setStatusListener(renderSyncStatus);
      const cfg = Sync.getConfig();
      el.gistIdInput.value = cfg.gistId;
      el.gistTokenInput.value = cfg.token;
      el.autoSyncToggle.checked = cfg.autoSyncEnabled;

      const breaker = Sync.getActiveRateLimit();
      if (breaker) {
        renderSyncStatus({ state: 'error', message: Sync.formatRateLimitMessage(breaker.resetAt) });
      } else {
        renderSyncStatus(
          cfg.gistId && cfg.token
            ? { state: 'idle', message: cfg.autoSyncEnabled ? '已配置云同步（自动同步已开）' : '已配置云同步（仅手动同步）' }
            : { state: 'idle', message: '未配置云同步' }
        );
      }
    }

    syncQueueAndPersist(false);
    bindEvents();
    renderStudyView();

    // Auto-pull newer progress from GitHub Gist on startup (only if autoSync ON & not rate-limited)
    if (Sync && Sync.isConfigured() && Sync.isAutoSyncEnabled() && !Sync.getActiveRateLimit()) {
      pullFromGistIfNewer(true, undefined, false);
    }
  }

  init();
})();
