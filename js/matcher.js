(function (global) {
  'use strict';

  const IRREGULAR = {
    be: ['be', 'is', 'are', 'was', 'were', 'am', 'been', 'being'],
    have: ['have', 'has', 'had', 'having'],
    do: ['do', 'does', 'did', 'done', 'doing'],
    make: ['make', 'makes', 'made', 'making'],
    take: ['take', 'takes', 'took', 'taken', 'taking'],
    bring: ['bring', 'brings', 'brought', 'bringing'],
    lead: ['lead', 'leads', 'led', 'leading'],
    undergo: ['undergo', 'undergoes', 'underwent', 'undergone', 'undergoing'],
    pay: ['pay', 'pays', 'paid', 'paying'],
    seek: ['seek', 'seeks', 'sought', 'seeking'],
    grow: ['grow', 'grows', 'grew', 'grown', 'growing'],
    keep: ['keep', 'keeps', 'kept', 'keeping'],
    stand: ['stand', 'stands', 'stood', 'standing'],
    lay: ['lay', 'lays', 'laid', 'laying'],
    build: ['build', 'builds', 'built', 'building'],
    spend: ['spend', 'spends', 'spent', 'spending'],
    hold: ['hold', 'holds', 'held', 'holding'],
    become: ['become', 'becomes', 'became', 'becoming'],
    give: ['give', 'gives', 'gave', 'given', 'giving'],
    go: ['go', 'goes', 'went', 'gone', 'going'],
    rise: ['rise', 'rises', 'rose', 'risen', 'rising'],
    fall: ['fall', 'falls', 'fell', 'fallen', 'falling'],
    draw: ['draw', 'draws', 'drew', 'drawn', 'drawing'],
    meet: ['meet', 'meets', 'met', 'meeting'],
    find: ['find', 'finds', 'found', 'finding'],
    put: ['put', 'puts', 'putting'],
    set: ['set', 'sets', 'setting'],
    break: ['break', 'breaks', 'broke', 'broken', 'breaking'],
    drive: ['drive', 'drives', 'drove', 'driven', 'driving'],
    run: ['run', 'runs', 'ran', 'running'],
    see: ['see', 'sees', 'saw', 'seen', 'seeing'],
    show: ['show', 'shows', 'showed', 'shown', 'showing'],
    spread: ['spread', 'spreads', 'spreading'],
    teach: ['teach', 'teaches', 'taught', 'teaching'],
    think: ['think', 'thinks', 'thought', 'thinking'],
    win: ['win', 'wins', 'won', 'winning'],
    write: ['write', 'writes', 'wrote', 'written', 'writing'],
    lie: ['lie', 'lies', 'lay', 'lain', 'lying'],
    bear: ['bear', 'bears', 'bore', 'borne', 'bearing'],
    strike: ['strike', 'strikes', 'struck', 'striking'],
    wear: ['wear', 'wears', 'wore', 'worn', 'wearing'],
    arise: ['arise', 'arises', 'arose', 'arisen', 'arising'],
    get: ['get', 'gets', 'got', 'gotten', 'getting'],
    know: ['know', 'knows', 'knew', 'known', 'knowing'],
    come: ['come', 'comes', 'came', 'coming'],
    feel: ['feel', 'feels', 'felt', 'feeling'],
    leave: ['leave', 'leaves', 'left', 'leaving'],
    send: ['send', 'sends', 'sent', 'sending'],
    lose: ['lose', 'loses', 'lost', 'losing'],
    catch: ['catch', 'catches', 'caught', 'catching'],
    choose: ['choose', 'chooses', 'chose', 'chosen', 'choosing'],
    begin: ['begin', 'begins', 'began', 'begun', 'beginning'],
    speak: ['speak', 'speaks', 'spoke', 'spoken', 'speaking'],
    eat: ['eat', 'eats', 'ate', 'eaten', 'eating'],
    drink: ['drink', 'drinks', 'drank', 'drunk', 'drinking'],
    sing: ['sing', 'sings', 'sang', 'sung', 'singing'],
    tell: ['tell', 'tells', 'told', 'telling'],
    mean: ['mean', 'means', 'meant', 'meaning'],
    read: ['read', 'reads', 'reading'],
    cut: ['cut', 'cuts', 'cutting'],
    let: ['let', 'lets', 'letting'],
    understand: ['understand', 'understands', 'understood', 'understanding'],
    overcome: ['overcome', 'overcomes', 'overcame', 'overcoming'],
    witness: ['witness', 'witnesses', 'witnessed', 'witnessing']
  };

  function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function wordRegex(tok) {
    const low = tok.toLowerCase();
    if (low === 'a' || low === 'an') {
      return '(?:a|an)';
    }
    if (IRREGULAR[low]) {
      return '(?:' + IRREGULAR[low].join('|') + ')';
    }
    const esc = escapeRegex(tok);
    if (tok.length <= 2) {
      return esc;
    }
    const forms = [esc];
    if (low.endsWith('y') && low.length > 2 && !'aeiou'.includes(low[low.length - 2])) {
      const stem = escapeRegex(tok.slice(0, -1));
      forms.push(stem + 'ies', stem + 'ied', esc + 'ing');
    } else if (low.endsWith('e')) {
      const stem = escapeRegex(tok.slice(0, -1));
      forms.push(esc + 's', esc + 'd', stem + 'ing', esc + 'r', esc + 'st', stem + 'able');
    } else {
      const last = escapeRegex(tok[tok.length - 1]);
      forms.push(
        esc + 's',
        esc + 'es',
        esc + 'ed',
        esc + 'ing',
        esc + last + 'ed',
        esc + last + 'ing',
        esc + 'able'
      );
    }
    return '(?:' + forms.join('|') + ')';
  }

  function findExampleSpans(word) {
    const ex = word.example_en || '';
    const answers = (word.answers || []).slice().sort(function (a, b) {
      return b.length - a.length;
    });

    for (let i = 0; i < answers.length; i++) {
      const ans = answers[i];
      const cleaned = ans.replace(/\bto do\b/gi, 'to');

      if (cleaned.includes('...') || cleaned.includes('sb.') || cleaned.includes('sth.')) {
        const parts = cleaned
          .split(/\.\.\.|sb\.|sth\./i)
          .map(function (p) { return p.trim(); })
          .filter(Boolean);
        const spans = [];
        let searchFrom = 0;
        let allMatched = true;

        for (let j = 0; j < parts.length; j++) {
          const toks = parts[j].split(/\s+/);
          const pat = '\\b' + toks.map(wordRegex).join('\\s+(?:[a-zA-Z-]+\\s+){0,1}') + '\\b';
          const re = new RegExp(pat, 'i');
          const m = re.exec(ex.slice(searchFrom));
          if (m) {
            const start = m.index + searchFrom;
            const end = start + m[0].length;
            spans.push([start, end]);
            searchFrom = end;
          } else {
            allMatched = false;
            break;
          }
        }
        if (allMatched && spans.length > 0) {
          return spans;
        }
      } else {
        const toks = cleaned.split(/\s+/).filter(Boolean);
        if (!toks.length) continue;

        const patStrict = '\\b' + toks.map(wordRegex).join('[\\s-]+') + '\\b';
        let m = new RegExp(patStrict, 'i').exec(ex);
        if (m) {
          return [[m.index, m.index + m[0].length]];
        }
        if (toks.length >= 2) {
          const patFlex = '\\b' + toks.map(wordRegex).join('\\s+(?:[a-zA-Z-]+\\s+){0,2}') + '\\b';
          m = new RegExp(patFlex, 'i').exec(ex);
          if (m) {
            return [[m.index, m.index + m[0].length]];
          }
        }
      }
    }
    return [];
  }

  function renderWithSpans(ex, spans, formatter) {
    if (!spans || !spans.length) {
      return escapeHtml(ex);
    }
    const sorted = spans.slice().sort(function (a, b) { return a[0] - b[0]; });
    let out = '';
    let cursor = 0;
    for (let i = 0; i < sorted.length; i++) {
      const start = sorted[i][0];
      const end = sorted[i][1];
      if (start < cursor) continue;
      out += escapeHtml(ex.slice(cursor, start));
      out += formatter(ex.slice(start, end), i);
      cursor = end;
    }
    out += escapeHtml(ex.slice(cursor));
    return out;
  }

  function renderBlankedExample(word) {
    const spans = findExampleSpans(word);
    return renderWithSpans(word.example_en || '', spans, function (matchedText) {
      const wordCount = matchedText.trim().split(/\s+/).length;
      const blankStr = wordCount > 1 ? '________' : '______';
      return '<span class="cloze-blank" title="待填目标词">' + blankStr + '</span>';
    });
  }

  function renderHighlightedExample(word) {
    const spans = findExampleSpans(word);
    return renderWithSpans(word.example_en || '', spans, function (matchedText) {
      return '<mark class="target-mark">' + escapeHtml(matchedText) + '</mark>';
    });
  }

  function maskPhraseFirstLetters(phrase) {
    return phrase
      .split(/\s+/)
      .map(function (tok) {
        if (!tok) return '';
        // Preserve ellipsis or punctuation cleanly
        const m = tok.match(/^([^a-zA-Z]*)([a-zA-Z])([a-zA-Z'-]*)(.*)$/);
        if (!m) return tok;
        const prefix = m[1];
        const first = m[2];
        const rest = m[3];
        const suffix = m[4];
        const maskedRest = rest.replace(/[a-zA-Z]/g, '_');
        return prefix + first + maskedRest + suffix;
      })
      .join(' ');
  }

  function buildFirstLetterHint(word) {
    const answers = word.answers || [word.en];
    return answers.map(maskPhraseFirstLetters);
  }

  function normalizeBasic(str) {
    return String(str || '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ');
  }

  function normalizeLoose(str) {
    return normalizeBasic(str)
      .replace(/…/g, '...')
      .replace(/\s*\.\.\.\s*/g, ' ')
      .replace(/\bsb\.?\b/g, 'sb')
      .replace(/\bsth\.?\b/g, 'sth')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function checkDictation(input, word) {
    const raw = normalizeBasic(input);
    if (!raw) {
      return { matched: false, matchedAnswer: null, empty: true };
    }
    const looseInput = normalizeLoose(input);
    const answers = word.answers || [];
    for (let i = 0; i < answers.length; i++) {
      const ans = answers[i];
      if (raw === normalizeBasic(ans)) {
        return { matched: true, matchedAnswer: ans, empty: false };
      }
      // Allow spacing/ellipsis variations on the 4 special expressions (e.g. "not only... but also...")
      if ((ans.includes('...') || ans.includes('sb.') || ans.includes('sth.')) && looseInput === normalizeLoose(ans)) {
        return { matched: true, matchedAnswer: ans, empty: false };
      }
    }
    return { matched: false, matchedAnswer: null, empty: false };
  }

  global.CET6Matcher = {
    escapeHtml: escapeHtml,
    findExampleSpans: findExampleSpans,
    renderBlankedExample: renderBlankedExample,
    renderHighlightedExample: renderHighlightedExample,
    buildFirstLetterHint: buildFirstLetterHint,
    checkDictation: checkDictation
  };
})(window);
