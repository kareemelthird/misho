'use strict';
// Wake word ("يا ميشو") using the browser's speech recognition.
// While sleeping, what the mic hears goes to the browser's speech service
// (Google in Chrome) so it can spot the name. Nothing is stored by Misho.

const WakeText = (() => {
  // Strip diacritics/tatweel, unify letter variants, lowercase Latin.
  function norm(s) {
    return String(s || '').toLowerCase()
      .replace(/[ً-ٰٟـ]/g, '')
      .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
      .replace(/[^\p{L}\p{N}\s]/gu, ' ');
  }
  const squash = (s) => s.replace(/(.)\1+/g, '$1'); // ميشووو -> ميشو
  const DEFAULT_WORDS = ['ميشو', 'مشو', 'ميشوه', 'misho', 'mesho', 'meesho', 'mishu', 'micho'];

  function parseWords(list) {
    const words = (Array.isArray(list) ? list : String(list || '').split(/[،,]/))
      .map((w) => squash(norm(w).replace(/\s+/g, ''))).filter((w) => w.length >= 2);
    return words.length ? words : DEFAULT_WORDS.map((w) => squash(norm(w)));
  }

  /**
   * Find the wake word in a phrase.
   * @returns {null | {rest: string}} the words said after the name ("الساعة كام")
   */
  function find(text, words) {
    const ws = new Set(parseWords(words));
    const tokens = String(text || '').trim().split(/\s+/).filter(Boolean);
    const keys = tokens.map((t) => squash(norm(t).replace(/\s+/g, '')));
    const strip = (k) => (k.startsWith('يا') && k.length > 3 ? k.slice(2) : k); // "ياميشو"
    for (let i = 0; i < keys.length; i++) {
      let end = -1;
      if (ws.has(keys[i]) || ws.has(strip(keys[i]))) end = i;
      else if (i + 1 < keys.length && (ws.has(keys[i] + keys[i + 1]) || ws.has(strip(keys[i] + keys[i + 1])))) end = i + 1; // "مي شو"
      if (end >= 0) {
        const rest = tokens.slice(end + 1).join(' ').replace(/^[\s،,.!؟?]+/, '').trim();
        return { rest };
      }
    }
    return null;
  }
  return { norm, find, parseWords, DEFAULT_WORDS };
})();

function createWake(opts) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const supported = !!SR && window.isSecureContext;
  const FATAL = ['not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported'];
  const MAX_STARTS_PER_MIN = 40;

  let want = false;      // should be listening
  let rec = null;        // current recognition instance
  let busy = false;      // a wake is being handed off: ignore further results
  let backoff = 0, restartTimer = null, pendingTimer = null, pending = null;
  let starts = [];
  let endWaiters = [];

  const status = (s, detail) => { try { opts.onStatus && opts.onStatus(s, detail); } catch (e) {} };

  function fire(rest) {
    if (busy) return;
    busy = true;
    clearTimeout(pendingTimer);
    pending = null;
    want = false;
    abortNow().then(() => opts.onWake(rest || ''));
  }

  function onResult(ev) {
    if (busy) return;
    backoff = 0;
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      const res = ev.results[i];
      for (let a = 0; a < res.length; a++) {
        const text = res[a].transcript;
        const hit = WakeText.find(text, opts.words());
        if (opts.onHeard && a === 0) opts.onHeard(text, res.isFinal);
        if (!hit) continue;
        if (res.isFinal) { fire(hit.rest); return; }
        // Interim: wait a moment for the rest of the sentence ("يا ميشو ... الساعة كام").
        pending = hit.rest;
        clearTimeout(pendingTimer);
        pendingTimer = setTimeout(() => fire(pending), 1200);
        return;
      }
    }
  }

  function onError(ev) {
    const code = ev && ev.error;
    if (FATAL.includes(code)) { want = false; status('blocked', code); return; }
    if (code === 'network') { backoff = Math.min(30000, backoff ? backoff * 2 : 1000); status('network'); }
  }

  function onEnd() {
    rec = null;
    const waiters = endWaiters; endWaiters = [];
    waiters.forEach((fn) => fn());
    if (pending && !busy) { fire(pending); return; } // ended right after an interim hit
    if (want) schedule();
    else if (!busy) status('stopped');
  }

  function schedule() {
    clearTimeout(restartTimer);
    const now = Date.now();
    starts = starts.filter((t) => now - t < 60000);
    let delay = Math.max(150, backoff);
    if (starts.length >= MAX_STARTS_PER_MIN) { delay = Math.max(delay, 30000); status('throttled'); }
    restartTimer = setTimeout(startNow, delay);
  }

  function startNow() {
    clearTimeout(restartTimer);
    if (!want || rec || document.visibilityState !== 'visible') return;
    const r = new SR();
    r.lang = opts.lang || 'ar-EG';
    r.continuous = true;
    r.interimResults = true;
    r.maxAlternatives = 3;
    r.onresult = onResult;
    r.onerror = onError;
    r.onend = () => { if (rec === r || rec === null) onEnd(); };
    rec = r;
    starts.push(Date.now());
    try { r.start(); status('listening'); }
    catch (e) { rec = null; if (want) schedule(); }
  }

  function abortNow() {
    clearTimeout(restartTimer);
    if (!rec) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => { clearTimeout(t); resolve(); };
      const t = setTimeout(() => { rec = null; endWaiters = endWaiters.filter((f) => f !== done); resolve(); }, 1000);
      endWaiters.push(done);
      try { rec.abort(); } catch (e) { done(); }
    });
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { if (rec) { try { rec.abort(); } catch (e) {} } }
    else if (want && !rec) schedule();
  });

  return {
    supported,
    get listening() { return want; },
    start() {
      if (!supported) return false;
      want = true; busy = false; backoff = 0;
      startNow();
      return true;
    },
    /** Stop listening; resolves once the mic is released (or after 1 s). */
    stop() {
      want = false;
      clearTimeout(pendingTimer);
      pending = null;
      return abortNow();
    },
  };
}
