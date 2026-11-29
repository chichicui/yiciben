(function (global) {
  'use strict';

  function pad2(n) {
    return n < 10 ? '0' + n : '' + n;
  }

  function getTodayKey(now) {
    const d = now instanceof Date ? now : new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function parseDateKey(key) {
    const parts = String(key).split('-').map(Number);
    return new Date(parts[0], parts[1] - 1, parts[2], 0, 0, 0, 0);
  }

  function addDays(dateKey, days) {
    const d = parseDateKey(dateKey);
    d.setDate(d.getDate() + Math.round(days));
    return getTodayKey(d);
  }

  function diffDays(fromKey, toKey) {
    if (!fromKey || !toKey) return 0;
    const a = parseDateKey(fromKey);
    const b = parseDateKey(toKey);
    return Math.round((b.getTime() - a.getTime()) / 86400000);
  }

  function formatShortDate(dateKey) {
    if (!dateKey) return '—';
    const parts = dateKey.split('-');
    return parseInt(parts[1], 10) + '/' + parseInt(parts[2], 10);
  }

  function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
  }

  function createEmptyRecord(wordId) {
    return {
      wordId: wordId,
      state: 'new',       // 'new' | 'learning' | 'review' | 'mastered'
      stability: 0,       // S in days
      difficulty: 5.0,    // D in [1.0, 10.0]
      stage: 0,           // consecutive successful stages
      reps: 0,            // total completed review sessions
      lapses: 0,          // total lapses (rated 忘记)
      interval: 0,        // scheduled interval in days
      lastReview: null,   // YYYY-MM-DD
      dueDate: null,      // YYYY-MM-DD
      sameDayCount: 0     // number of same-day excess repeats on lastReview date
    };
  }

  function getMasteryStatus(record) {
    if (!record || !record.reps || record.state === 'new') {
      return 'new';
    }
    if (record.stability >= 21 && record.stage >= 3) {
      return 'mastered';
    }
    if (record.stability >= 4 || record.stage >= 2) {
      return 'review';
    }
    return 'learning';
  }

  // FSRS forgetting curve: R(t, S) = (1 + t / (9 * S)) ^ -1
  function getRetrievability(record, todayKey) {
    if (!record || !record.reps || !record.lastReview || !record.stability) {
      return 0;
    }
    const elapsed = Math.max(0, diffDays(record.lastReview, todayKey));
    const s = Math.max(0.4, record.stability);
    return Math.pow(1 + elapsed / (9 * s), -1);
  }

  /**
   * Compute next FSRS state once a word completes its round (final pass).
   * sessionFirstRating: 1 (认识), 2 (模糊), 3 (忘记) — strictly reflects first recall quality.
   * options: { source?: 'review'|'new'|'early'|'excess' }
   *
   * Anti-inflation protection for early / same-day excess reviews:
   * - Lapse (3): always drops stability and schedules tomorrow (1 day) as normal.
   * - Same-day repeat (lastReview === todayKey or source === 'excess' with elapsed === 0):
   *   applies only a tiny diminishing stability reinforcement (+0.05..0.12d) and NEVER inflates
   *   interval/dueDate or stage, preventing repeated same-day brushing from pushing dueDate months out.
   * - Early review on a later day (0 < elapsed < prevInterval):
   *   scales stability gain strictly by actual elapsedRatio = elapsed / prevInterval.
   */
  function scheduleWord(prevRecord, sessionFirstRating, todayKey, options) {
    const opts = options || {};
    const rec = prevRecord ? Object.assign({}, prevRecord) : createEmptyRecord(0);
    const isNew = !rec.reps || rec.state === 'new';

    let S = rec.stability || 0;
    let D = rec.difficulty || 5.0;
    let stage = rec.stage || 0;
    let reps = (rec.reps || 0) + 1;
    let lapses = rec.lapses || 0;
    let interval = 1;
    let dueDate = addDays(todayKey, 1);
    let sameDayCount = rec.lastReview === todayKey ? (rec.sameDayCount || 0) + 1 : 0;

    if (isNew) {
      if (sessionFirstRating === 1) {
        D = 4.6;
        S = 2.5;
        stage = 1;
        interval = 2;
      } else if (sessionFirstRating === 2) {
        D = 6.2;
        S = 1.2;
        stage = 1;
        interval = 1;
      } else {
        D = 7.4;
        S = 0.6;
        stage = 0;
        lapses += 1;
        interval = 1;
      }
      dueDate = addDays(todayKey, interval);
    } else {
      const elapsed = Math.max(0, diffDays(rec.lastReview, todayKey));
      const prevInterval = Math.max(1, rec.interval || Math.round(S) || 1);
      const daysUntilDue = rec.dueDate ? diffDays(todayKey, rec.dueDate) : 0;
      const isSameDayRepeat = rec.lastReview === todayKey || (opts.source === 'excess' && elapsed === 0);
      const isEarly = !isSameDayRepeat && (daysUntilDue > 0 || opts.source === 'early');
      const R = getRetrievability(rec, todayKey);

      if (sessionFirstRating === 1) {
        if (isSameDayRepeat) {
          // Same-day excess repeat: tiny diminishing micro-reinforcement, DO NOT inflate dueDate/interval/stage
          const microGain = Number((0.12 / (1 + sameDayCount)).toFixed(2));
          const capS = Math.min(180, S + microGain);
          S = Number(capS.toFixed(2));
          D = Number(clamp(D - 0.04 / (1 + sameDayCount), 1.0, 10.0).toFixed(2));
          interval = Math.max(1, prevInterval);
          dueDate = rec.dueDate && diffDays(todayKey, rec.dueDate) >= 1 ? rec.dueDate : addDays(todayKey, interval);
        } else if (isEarly) {
          // Early review on a later day: scale stability gain strictly by actual elapsed proportion
          const elapsedRatio = clamp(elapsed / prevInterval, 0.05, 1.0);
          const fullNextD = clamp(D - 0.38 + 0.06 * (5.0 - D), 1.0, 10.0);
          const nextD = clamp(D + (fullNextD - D) * elapsedRatio, 1.0, 10.0);
          const factor = 1 + 10.5 * (11 - nextD) * Math.pow(Math.max(0.5, S), -0.22) * (Math.exp(0.85 * (1 - R)) - 1);
          const fullNextS = Math.max(S + 1.2, S * 1.35, S * factor);
          const nextS = S + (fullNextS - S) * elapsedRatio;

          D = Number(nextD.toFixed(2));
          S = Number(Math.min(180, nextS).toFixed(2));
          if (elapsedRatio >= 0.5) {
            stage += 1;
          }
          const minRemaining = Math.max(1, daysUntilDue);
          interval = clamp(Math.max(minRemaining, Math.round(S)), 1, 180);
          dueDate = addDays(todayKey, interval);
        } else {
          // Normal due or overdue review: full FSRS Good progression
          const nextD = clamp(D - 0.38 + 0.06 * (5.0 - D), 1.0, 10.0);
          const factor = 1 + 10.5 * (11 - nextD) * Math.pow(Math.max(0.5, S), -0.22) * (Math.exp(0.85 * (1 - R)) - 1);
          const nextS = Math.max(S + 1.2, S * 1.35, S * factor);
          D = Number(nextD.toFixed(2));
          S = Number(Math.min(180, nextS).toFixed(2));
          stage += 1;
          interval = clamp(Math.round(S), 1, 180);
          dueDate = addDays(todayKey, interval);
        }
      } else if (sessionFirstRating === 2) {
        if (isSameDayRepeat) {
          D = Number(clamp(D + 0.25, 1.0, 10.0).toFixed(2));
          S = Number(Math.max(0.8, S * 0.95).toFixed(2));
          interval = Math.max(1, Math.min(prevInterval, Math.round(S)));
          dueDate = addDays(todayKey, interval);
        } else if (isEarly) {
          const elapsedRatio = clamp(elapsed / prevInterval, 0.05, 1.0);
          D = Number(clamp(D + 0.45, 1.0, 10.0).toFixed(2));
          const nextS = Math.max(1.0, S + Math.min(S * 0.2, 2.0) * elapsedRatio);
          S = Number(nextS.toFixed(2));
          stage = Math.max(1, stage);
          interval = clamp(Math.round(Math.min(S, prevInterval + 1)), 1, 30);
          dueDate = addDays(todayKey, interval);
        } else {
          D = Number(clamp(D + 0.55, 1.0, 10.0).toFixed(2));
          const nextS = Math.max(1.0, Math.min(S * 1.2, S + 2.0));
          S = Number(nextS.toFixed(2));
          stage = Math.max(1, stage);
          interval = clamp(Math.round(Math.min(S, Math.max(1, prevInterval * 1.2))), 1, 30);
          dueDate = addDays(todayKey, interval);
        }
      } else {
        // Lapse (忘记): ALWAYS shorten interval to 1 day (tomorrow) and drop stability
        D = Number(clamp(D + 1.15, 1.0, 10.0).toFixed(2));
        const nextS = Math.max(0.5, Math.min(S * 0.4, 2.2 * Math.pow(D, -0.25) * Math.pow(S + 1, 0.2)));
        S = Number(nextS.toFixed(2));
        stage = 0;
        lapses += 1;
        interval = 1;
        dueDate = addDays(todayKey, 1);
      }
    }

    const updated = {
      wordId: rec.wordId,
      state: 'learning',
      stability: Number(S.toFixed(2)),
      difficulty: Number(D.toFixed(2)),
      stage: stage,
      reps: reps,
      lapses: lapses,
      interval: interval,
      lastReview: todayKey,
      dueDate: dueDate,
      sameDayCount: sameDayCount
    };
    updated.state = getMasteryStatus(updated);
    return updated;
  }

  const RETEST_GAPS = [2, 5, 10, 15];
  const EXCESS_BATCH_SIZE = 25;

  function outcomeToRating(outcome) {
    if (outcome === 'forgot' || outcome === 3) return 3;
    if (outcome === 'vague' || outcome === 2) return 2;
    return 1;
  }

  function ratingToOutcome(rating) {
    if (rating === 3 || rating === 'forgot') return 'forgot';
    if (rating === 2 || rating === 'vague') return 'vague';
    if (rating === 1 || rating === 'know') return 'know';
    return null;
  }

  function getProgressiveGap(passCount) {
    const idx = Math.max(0, Math.min(passCount || 0, RETEST_GAPS.length - 1));
    return RETEST_GAPS[idx];
  }

  function getRequeueInsertIndex(remainingQueueLength, passCount) {
    if (remainingQueueLength <= 0) return 0;
    const gap = getProgressiveGap(passCount);
    return Math.max(1, Math.min(remainingQueueLength, gap));
  }

  function createQueueItem(wordId, source) {
    return {
      wordId: wordId,
      source: source, // 'review' | 'new' | 'early' | 'excess'
      requiredPasses: 1,
      passCount: 0,
      firstAttemptOutcome: null,
      lastOutcome: null,
      reQueuedCount: 0
    };
  }

  function normalizeQueueItem(item, defaultForgotPasses) {
    const forgotTarget = defaultForgotPasses === 4 ? 4 : 3;
    const normalized = Object.assign({}, item);
    if (normalized.firstAttemptOutcome === undefined) {
      normalized.firstAttemptOutcome = ratingToOutcome(normalized.firstRating);
    }
    if (normalized.lastOutcome === undefined) {
      normalized.lastOutcome = ratingToOutcome(normalized.lastRating);
    }
    if (typeof normalized.requiredPasses !== 'number' || normalized.requiredPasses < 1) {
      if (normalized.lastOutcome === 'forgot' || normalized.firstAttemptOutcome === 'forgot') {
        normalized.requiredPasses = forgotTarget;
      } else if (normalized.lastOutcome === 'vague' || normalized.firstAttemptOutcome === 'vague') {
        normalized.requiredPasses = 2;
      } else {
        normalized.requiredPasses = 1;
      }
    }
    if (typeof normalized.passCount !== 'number' || normalized.passCount < 0) {
      normalized.passCount = 0;
    }
    if (typeof normalized.reQueuedCount !== 'number') {
      normalized.reQueuedCount = 0;
    }
    return normalized;
  }

  function previewKnowInterval(record, firstAttemptOutcomeOrRating, todayKey, source) {
    const ratingToUse = firstAttemptOutcomeOrRating ? outcomeToRating(firstAttemptOutcomeOrRating) : 1;
    const simulated = scheduleWord(record || createEmptyRecord(0), ratingToUse, todayKey, { source: source });
    return simulated.interval;
  }

  function formatIntervalLabel(days) {
    if (days <= 1) return '明天复习';
    return days + '天后复习';
  }

  function sanitizeDailyLimit(val) {
    const n = parseInt(val, 10);
    if (!Number.isFinite(n) || n < 1) return 30;
    return n;
  }

  /**
   * Draw up to `count` words from the dynamic excess review pool (Tier 4).
   * Priority:
   * 1) Most errors + vague attempts today DESC (tie-break: errors DESC)
   * 2) Lowest memory stability ASC
   * 3) Least recently seen today ASC (smallest lastSeenSeq)
   * Avoids duplicates currently sitting in `queue` (when possible) and never puts
   * `lastPresentedWordId` immediately first if another candidate exists.
   */
  function drawExcessItems(words, records, session, count) {
    if (count <= 0 || !words.length) return [];

    const inQueueIds = new Set((session.queue || []).map(function (it) { return it.wordId; }));
    const statsMap = session.todayWordStats || {};
    const lastId = session.lastPresentedWordId || null;

    function buildSortedPool(excludeSet) {
      const pool = [];
      for (let i = 0; i < words.length; i++) {
        const w = words[i];
        if (excludeSet && excludeSet.has(w.id)) continue;
        const rec = records[w.id];
        const st = statsMap[w.id] || { errors: 0, vague: 0, completions: 0, lastSeenSeq: 0 };
        pool.push({
          wordId: w.id,
          struggleTotal: (st.errors || 0) + (st.vague || 0),
          errors: st.errors || 0,
          stability: rec && rec.reps ? (rec.stability || 0) : 0,
          lastSeenSeq: st.lastSeenSeq || 0
        });
      }

      pool.sort(function (a, b) {
        if (a.struggleTotal !== b.struggleTotal) return b.struggleTotal - a.struggleTotal;
        if (a.errors !== b.errors) return b.errors - a.errors;
        if (Math.abs(a.stability - b.stability) > 0.01) return a.stability - b.stability;
        if (a.lastSeenSeq !== b.lastSeenSeq) return a.lastSeenSeq - b.lastSeenSeq;
        return a.wordId - b.wordId;
      });
      return pool;
    }

    const drawn = [];
    const batchUsed = new Set(inQueueIds);

    while (drawn.length < count) {
      let candidates = buildSortedPool(batchUsed);
      if (!candidates.length) {
        // All 300 words are already represented; allow cycling again (still excluding only the previous item)
        batchUsed.clear();
        candidates = buildSortedPool(null);
      }
      if (!candidates.length) break;

      const prevWordId =
        drawn.length > 0
          ? drawn[drawn.length - 1].wordId
          : session.queue.length > 0
          ? session.queue[session.queue.length - 1].wordId
          : lastId;

      let chosenIdx = 0;
      if (candidates.length > 1 && prevWordId !== null && candidates[0].wordId === prevWordId) {
        chosenIdx = 1;
      }

      const chosen = candidates[chosenIdx];
      drawn.push(createQueueItem(chosen.wordId, 'excess'));
      batchUsed.add(chosen.wordId);
    }

    return drawn;
  }

  /**
   * Top up `session.queue` from `session.excessPendingCount` whenever the queue enters
   * or runs low in the excess phase, keeping memory & localStorage lean even for huge targets.
   */
  function refillExcessQueue(words, records, session) {
    if (!session || (session.excessPendingCount || 0) <= 0) return 0;
    // Wait until main queue is nearly empty (<= 16 items) or empty so Tier 4 uses fresh live error stats!
    const hasUnstartedMain = session.queue.some(function (it) {
      return it.source !== 'excess';
    });
    if (hasUnstartedMain && session.queue.length >= 16) {
      return 0;
    }

    const desiredBuffer = Math.min(session.excessPendingCount, EXCESS_BATCH_SIZE);
    const toDraw = session.queue.length === 0
      ? desiredBuffer
      : Math.max(0, Math.min(session.excessPendingCount, EXCESS_BATCH_SIZE - session.queue.length));

    if (toDraw <= 0) return 0;

    const batch = drawExcessItems(words, records, session, toDraw);
    for (let i = 0; i < batch.length; i++) {
      session.queue.push(batch[i]);
    }
    session.excessPendingCount = Math.max(0, session.excessPendingCount - batch.length);
    return batch.length;
  }

  /**
   * 4-Tier Automatic Daily Queue Builder (Maimemo-style):
   * Target = settings.dailyLimit (any positive integer >= 1, uncapped)
   * Tier 1 [到期复习]: due/overdue words sorted by forgetting risk DESC (up to target)
   * Tier 2 [新词学习]: unseen words in rank order 1..300
   * Tier 3 [提前复习]: all learned-but-not-yet-due words sorted by stability ASC -> dueDate ASC
   * Tier 4 [超额加练]: when target > 300 (or exceeds all remaining unique words), dynamic excess pool
   *                    sorted by today's errors+vague DESC -> stability ASC -> least recently seen ASC.
   */
  function syncDailySession(words, records, session, settings, todayKey) {
    const target = sanitizeDailyLimit(settings.dailyLimit);

    let nextSession;
    if (!session || session.date !== todayKey) {
      nextSession = {
        date: todayKey,
        completedCount: 0,
        completedIds: [],
        completedMeta: {},
        todayWordStats: {},
        seenSeq: 0,
        lastPresentedWordId: null,
        queue: [],
        excessPendingCount: 0,
        deferredOverdueCount: 0,
        firstTryKnow: 0,
        firstTryVague: 0,
        firstTryForgot: 0
      };
    } else {
      const legacyCompletedIds = (session.completedIds || []).slice();
      const completedCount =
        typeof session.completedCount === 'number'
          ? Math.max(session.completedCount, legacyCompletedIds.length)
          : legacyCompletedIds.length;
      nextSession = {
        date: session.date,
        completedCount: completedCount,
        completedIds: legacyCompletedIds,
        completedMeta: Object.assign({}, session.completedMeta || {}),
        todayWordStats: Object.assign({}, session.todayWordStats || {}),
        seenSeq: session.seenSeq || 0,
        lastPresentedWordId: session.lastPresentedWordId || null,
        queue: (session.queue || []).map(function (item) {
          return normalizeQueueItem(item, settings.forgotRequiredPasses);
        }),
        excessPendingCount: 0,
        deferredOverdueCount: 0,
        firstTryKnow: session.firstTryKnow || 0,
        firstTryVague: session.firstTryVague || 0,
        firstTryForgot: session.firstTryForgot || 0
      };
    }

    const completedSet = new Set(nextSession.completedIds);

    // Preserve active in-progress consolidation items (mid-loop after error/vague/hint)
    const activeLoopItems = nextSession.queue.filter(function (item) {
      return item.firstAttemptOutcome !== null || item.requiredPasses > 1;
    });
    const activeMainLoopSet = new Set(
      activeLoopItems
        .filter(function (it) { return it.source !== 'excess'; })
        .map(function (it) { return it.wordId; })
    );

    // Preserve existing untouched excess items already in queue (up to new excess quota)
    const existingUntouchedExcess = nextSession.queue.filter(function (item) {
      return item.source === 'excess' && item.firstAttemptOutcome === null && item.requiredPasses <= 1;
    });

    // Classify all 300 words that haven't completed their primary pass today and aren't in activeMainLoop
    const dueCandidates = [];
    const newCandidates = [];
    const earlyCandidates = [];

    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      if (completedSet.has(w.id) || activeMainLoopSet.has(w.id)) continue;
      const rec = records[w.id];
      if (!rec || !rec.reps || rec.state === 'new') {
        newCandidates.push({ word: w, rec: rec });
      } else {
        const daysUntilDue = diffDays(todayKey, rec.dueDate);
        if (daysUntilDue <= 0) {
          dueCandidates.push({
            word: w,
            rec: rec,
            retrievability: getRetrievability(rec, todayKey),
            overdueDays: -daysUntilDue,
            stability: rec.stability || 0
          });
        } else {
          // ALL learned-but-not-yet-due words are eligible for Tier 3 automatic early review!
          earlyCandidates.push({
            word: w,
            rec: rec,
            daysUntilDue: daysUntilDue,
            stability: rec.stability || 0
          });
        }
      }
    }

    // Tier 1 sort: forgetting risk DESC (lowest retrievability -> most overdue -> lowest stability)
    dueCandidates.sort(function (a, b) {
      if (Math.abs(a.retrievability - b.retrievability) > 0.001) {
        return a.retrievability - b.retrievability;
      }
      if (a.overdueDays !== b.overdueDays) {
        return b.overdueDays - a.overdueDays;
      }
      if (a.stability !== b.stability) {
        return a.stability - b.stability;
      }
      return a.word.id - b.word.id;
    });

    // Tier 2 sort: lexicon order 1 -> 300
    newCandidates.sort(function (a, b) {
      return a.word.id - b.word.id;
    });

    // Tier 3 sort: lowest stability ASC -> nearest dueDate ASC
    earlyCandidates.sort(function (a, b) {
      if (Math.abs(a.stability - b.stability) > 0.1) {
        return a.stability - b.stability;
      }
      if (a.daysUntilDue !== b.daysUntilDue) {
        return a.daysUntilDue - b.daysUntilDue;
      }
      return a.word.id - b.word.id;
    });

    const slotsRemaining = Math.max(0, target - nextSession.completedCount - activeLoopItems.length);
    let slotsLeft = slotsRemaining;

    // Tier 1: Due / Overdue Reviews
    const takenDue = dueCandidates.slice(0, slotsLeft);
    nextSession.deferredOverdueCount = Math.max(0, dueCandidates.length - takenDue.length);
    slotsLeft -= takenDue.length;

    // Tier 2: Unseen New Words
    const takenNew = slotsLeft > 0 ? newCandidates.slice(0, slotsLeft) : [];
    slotsLeft -= takenNew.length;

    // Tier 3: Automatic Early Reviews (all learned-not-due words)
    const takenEarly = slotsLeft > 0 ? earlyCandidates.slice(0, slotsLeft) : [];
    slotsLeft -= takenEarly.length;

    // Tier 4: Dynamic Excess Pool (any slots remaining beyond all 300 unique words!)
    const totalExcessNeeded = Math.max(0, slotsLeft);

    const freshMainItems = []
      .concat(takenDue.map(function (c) { return createQueueItem(c.word.id, 'review'); }))
      .concat(takenNew.map(function (c) { return createQueueItem(c.word.id, 'new'); }))
      .concat(takenEarly.map(function (c) { return createQueueItem(c.word.id, 'early'); }));

    // Rebuild queue preserving activeLoopItems' relative positions & existing untouched main items
    if (activeLoopItems.length === 0) {
      nextSession.queue = freshMainItems.slice();
    } else {
      const result = [];
      const freshMainById = new Map(freshMainItems.map(function (it) { return [it.wordId, it]; }));
      const placedMain = new Set();

      for (let i = 0; i < nextSession.queue.length; i++) {
        const old = nextSession.queue[i];
        const isActive = old.firstAttemptOutcome !== null || old.requiredPasses > 1;
        if (isActive) {
          result.push(old);
        } else if (old.source !== 'excess' && freshMainById.has(old.wordId) && !placedMain.has(old.wordId)) {
          result.push(freshMainById.get(old.wordId));
          placedMain.add(old.wordId);
        }
      }
      for (let i = 0; i < freshMainItems.length; i++) {
        if (!placedMain.has(freshMainItems[i].wordId)) {
          result.push(freshMainItems[i]);
        }
      }
      nextSession.queue = result;
    }

    // Keep up to `totalExcessNeeded` already-queued untouched excess items, put the rest in excessPendingCount
    const keptExcess = existingUntouchedExcess.slice(0, totalExcessNeeded);
    for (let i = 0; i < keptExcess.length; i++) {
      nextSession.queue.push(keptExcess[i]);
    }
    nextSession.excessPendingCount = Math.max(0, totalExcessNeeded - keptExcess.length);

    // If main queue is empty or nearly empty and excess slots remain, immediately materialize first batch!
    refillExcessQueue(words, records, nextSession);

    return nextSession;
  }

  function getFuture7DaysForecast(words, records, todayKey) {
    const days = [];
    const weekdayNames = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

    for (let offset = 1; offset <= 7; offset++) {
      const dateKey = addDays(todayKey, offset);
      const d = parseDateKey(dateKey);
      let label = formatShortDate(dateKey);
      if (offset === 1) label = '明天';
      else if (offset === 2) label = '后天';
      days.push({
        offset: offset,
        dateKey: dateKey,
        shortDate: formatShortDate(dateKey),
        weekday: weekdayNames[d.getDay()],
        label: label,
        count: 0,
        lowStabilityCount: 0
      });
    }

    let overdueOrTodayCount = 0;
    for (let i = 0; i < words.length; i++) {
      const rec = records[words[i].id];
      if (!rec || !rec.reps || !rec.dueDate) continue;
      const delta = diffDays(todayKey, rec.dueDate);
      if (delta <= 0) {
        overdueOrTodayCount++;
      } else if (delta >= 1 && delta <= 7) {
        days[delta - 1].count++;
        if ((rec.stability || 0) < 15) {
          days[delta - 1].lowStabilityCount++;
        }
      }
    }

    return {
      overdueOrTodayCount: overdueOrTodayCount,
      days: days
    };
  }

  global.CET6FSRS = {
    RETEST_GAPS: RETEST_GAPS,
    EXCESS_BATCH_SIZE: EXCESS_BATCH_SIZE,
    sanitizeDailyLimit: sanitizeDailyLimit,
    outcomeToRating: outcomeToRating,
    ratingToOutcome: ratingToOutcome,
    getProgressiveGap: getProgressiveGap,
    getRequeueInsertIndex: getRequeueInsertIndex,
    createQueueItem: createQueueItem,
    normalizeQueueItem: normalizeQueueItem,
    drawExcessItems: drawExcessItems,
    refillExcessQueue: refillExcessQueue,
    getTodayKey: getTodayKey,
    addDays: addDays,
    diffDays: diffDays,
    formatShortDate: formatShortDate,
    createEmptyRecord: createEmptyRecord,
    getMasteryStatus: getMasteryStatus,
    getRetrievability: getRetrievability,
    scheduleWord: scheduleWord,
    previewKnowInterval: previewKnowInterval,
    formatIntervalLabel: formatIntervalLabel,
    syncDailySession: syncDailySession,
    getFuture7DaysForecast: getFuture7DaysForecast
  };
})(window);
