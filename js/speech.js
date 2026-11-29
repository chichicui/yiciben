(function (global) {
  'use strict';

  const supported =
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    'SpeechSynthesisUtterance' in window;

  let cachedVoice = null;
  let speechToken = 0;
  const timers = new Set();
  const activeUtterances = new Set();
  let activeAudio = null;
  let contextProvider = null;

  function pickEnglishVoice() {
    if (!supported) return null;
    const voices = window.speechSynthesis.getVoices() || [];
    if (!voices.length) return cachedVoice;

    // Prefer localService voices first so speechSynthesis.cancel() takes effect immediately
    const preferences = [
      function (v) { return v.localService && /en-US/i.test(v.lang) && /natural|aria|jenny|guy|zira|david|mark/i.test(v.name); },
      function (v) { return v.localService && /en-GB/i.test(v.lang); },
      function (v) { return v.localService && /en-US/i.test(v.lang); },
      function (v) { return v.localService && /^en/i.test(v.lang); },
      function (v) { return /en-US/i.test(v.lang) && /natural|aria|jenny|guy|google/i.test(v.name); },
      function (v) { return /en-US/i.test(v.lang); },
      function (v) { return /^en/i.test(v.lang); }
    ];

    for (let i = 0; i < preferences.length; i++) {
      const found = voices.find(preferences[i]);
      if (found) {
        cachedVoice = found;
        return found;
      }
    }
    return null;
  }

  if (supported && typeof window.speechSynthesis.onvoiceschanged !== 'undefined') {
    window.speechSynthesis.onvoiceschanged = function () {
      pickEnglishVoice();
    };
  }

  function setContextProvider(fn) {
    contextProvider = typeof fn === 'function' ? fn : null;
  }

  function cleanSpokenPhrase(word) {
    const raw = (word.answers && word.answers[0]) || word.en || '';
    return raw
      .replace(/\bsb\./gi, 'somebody')
      .replace(/\bsth\./gi, 'something')
      .replace(/\.\.\./g, ', ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function clearAllTimers() {
    timers.forEach(function (id) {
      clearTimeout(id);
    });
    timers.clear();
  }

  function scheduleTimer(fn, delayMs) {
    const id = setTimeout(function () {
      timers.delete(id);
      fn();
    }, delayMs);
    timers.add(id);
    return id;
  }

  function isTokenAndWordValid(token, targetWordId, requireAnswerPhase) {
    if (token !== speechToken) return false;
    if (targetWordId != null && typeof contextProvider === 'function') {
      const ctx = contextProvider();
      if (!ctx) return false;
      if (ctx.modalWordId !== null && ctx.modalWordId !== undefined) {
        return ctx.modalWordId === targetWordId;
      }
      if (ctx.view === 'stats') {
        return !requireAnswerPhase;
      }
      if (ctx.view !== 'study') return false;
      if (ctx.wordId !== targetWordId) return false;
      if (requireAnswerPhase && ctx.phase !== 'answer') return false;
    }
    return true;
  }

  /**
   * Unconditional stopAllSpeech():
   * 1) Increment speechToken++ to invalidate every in-flight callback/timer
   * 2) Clear all delayed timers
   * 3) Detach onend/onerror/onstart on every SpeechSynthesisUtterance in activeUtterances BEFORE cancel()
   * 4) Stop and clear src on activeAudio and any <audio> tags in the document
   * 5) Call window.speechSynthesis.cancel() + passive watchdog for sticky TTS streams
   */
  function stopAllSpeech() {
    speechToken += 1;
    const stopToken = speechToken;

    clearAllTimers();

    activeUtterances.forEach(function (u) {
      u.onstart = null;
      u.onend = null;
      u.onerror = null;
      u.onpause = null;
      u.onboundary = null;
    });
    activeUtterances.clear();

    if (activeAudio) {
      try {
        activeAudio.onended = null;
        activeAudio.onerror = null;
        activeAudio.pause();
        activeAudio.currentTime = 0;
        activeAudio.src = '';
      } catch (e) {
        // ignore
      }
      activeAudio = null;
    }

    if (typeof document !== 'undefined') {
      const domAudios = document.querySelectorAll('audio');
      for (let i = 0; i < domAudios.length; i++) {
        try {
          domAudios[i].pause();
          domAudios[i].currentTime = 0;
          domAudios[i].removeAttribute('src');
        } catch (e) {
          // ignore
        }
      }
    }

    if (!supported) return;
    try {
      window.speechSynthesis.cancel();
    } catch (e) {
      // ignore
    }

    [60, 180].forEach(function (delay) {
      setTimeout(function () {
        if (stopToken !== speechToken) return;
        try {
          if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
            window.speechSynthesis.cancel();
          }
        } catch (e) {
          // ignore
        }
      }, delay);
    });
  }

  function playAudioUrl(url) {
    if (!url) return false;
    stopAllSpeech();
    const token = speechToken;
    try {
      const audio = new Audio(url);
      activeAudio = audio;
      audio.onended = function () {
        if (activeAudio === audio) activeAudio = null;
      };
      audio.onerror = function () {
        if (activeAudio === audio) activeAudio = null;
      };
      if (token !== speechToken) {
        audio.pause();
        audio.currentTime = 0;
        audio.src = '';
        activeAudio = null;
        return false;
      }
      audio.play().catch(function () {});
      return true;
    } catch (e) {
      return false;
    }
  }

  function createUtterance(text, rate) {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'en-US';
    u.rate = rate || 0.95;
    u.pitch = 1.0;
    const voice = pickEnglishVoice();
    if (voice) {
      u.voice = voice;
      u.lang = voice.lang;
    }
    return u;
  }

  function startUtterance(text, rate, token, targetWordId, requireAnswerPhase, onNaturalEnd) {
    if (!supported || !text) return false;
    if (!isTokenAndWordValid(token, targetWordId, requireAnswerPhase)) return false;

    try {
      const u = createUtterance(text, rate);
      activeUtterances.add(u);

      u.onend = function () {
        activeUtterances.delete(u);
        if (!isTokenAndWordValid(token, targetWordId, requireAnswerPhase)) return;
        if (typeof onNaturalEnd === 'function') {
          onNaturalEnd();
        }
      };

      u.onerror = function () {
        activeUtterances.delete(u);
      };

      window.speechSynthesis.speak(u);
      return true;
    } catch (e) {
      return false;
    }
  }

  function speakWord(word, rate) {
    if (!supported || !word) return false;
    const phrase = cleanSpokenPhrase(word);
    if (!phrase) return false;
    stopAllSpeech();
    const token = speechToken;
    const wordId = word.id;

    scheduleTimer(function () {
      if (!isTokenAndWordValid(token, wordId, false)) return;
      startUtterance(phrase, rate || 0.92, token, wordId, false);
    }, 40);
    return true;
  }

  function speakExample(word, rate) {
    if (!supported || !word) return false;
    const example = word.example_en || '';
    if (!example) return false;
    stopAllSpeech();
    const token = speechToken;
    const wordId = word.id;

    scheduleTimer(function () {
      if (!isTokenAndWordValid(token, wordId, false)) return;
      startUtterance(example, rate || 0.95, token, wordId, false);
    }, 40);
    return true;
  }

  function speakWordAndExample(word, rate) {
    if (!supported || !word) return false;
    stopAllSpeech();
    const token = speechToken;
    const wordId = word.id;
    const phrase = cleanSpokenPhrase(word);
    const example = word.example_en || '';
    const baseRate = rate || 0.95;

    if (!phrase && !example) return false;

    scheduleTimer(function () {
      if (!isTokenAndWordValid(token, wordId, true)) return;

      if (phrase && example) {
        startUtterance(
          phrase,
          Math.max(0.8, baseRate - 0.05),
          token,
          wordId,
          true,
          function () {
            if (!isTokenAndWordValid(token, wordId, true)) return;
            scheduleTimer(function () {
              if (!isTokenAndWordValid(token, wordId, true)) return;
              startUtterance(example, baseRate, token, wordId, true);
            }, 260);
          }
        );
      } else if (phrase) {
        startUtterance(phrase, Math.max(0.8, baseRate - 0.05), token, wordId, true);
      } else {
        startUtterance(example, baseRate, token, wordId, true);
      }
    }, 40);

    return true;
  }

  // HIGHEST-PRIORITY CAPTURE PHASE:
  // Pressing Enter anywhere unconditionally cuts off any active or pending speech FIRST,
  // before input handlers or bubble-phase card transitions run.
  if (typeof window !== 'undefined') {
    window.addEventListener(
      'keydown',
      function (e) {
        if (e.key === 'Enter' || e.code === 'Enter' || e.code === 'NumpadEnter') {
          stopAllSpeech();
        }
      },
      true
    );
    window.addEventListener('beforeunload', stopAllSpeech);
    window.addEventListener('pagehide', stopAllSpeech);
  }

  global.stopAllSpeech = stopAllSpeech;
  global.stopAllAudio = stopAllSpeech;
  global.stopSpeech = stopAllSpeech;
  global.CET6Speech = {
    isSupported: function () { return supported; },
    setContextProvider: setContextProvider,
    stopAllSpeech: stopAllSpeech,
    stopAllAudio: stopAllSpeech,
    stopSpeech: stopAllSpeech,
    stop: stopAllSpeech,
    getSessionId: function () { return speechToken; },
    getToken: function () { return speechToken; },
    getActiveUtteranceCount: function () { return activeUtterances.size; },
    playAudioUrl: playAudioUrl,
    speakWord: speakWord,
    speakExample: speakExample,
    speakWordAndExample: speakWordAndExample
  };
})(window);
