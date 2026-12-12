'use strict';
// Misho's long-term memory: facts the user told him, plus a short recap of the
// last conversation. Stored on this device only (localStorage).

const Memory = (() => {
  const KEY = 'misho.memory.v1';
  const MAX_FACTS = 50;
  const MAX_FACT_LEN = 200;
  const MAX_RECAP_LEN = 1500;
  // Long digit runs look like card / account / ID / phone numbers: never store them.
  // Includes Arabic-Indic and Persian digits, which Arabic transcripts can contain.
  const DIGIT = '[0-9\u0660-\u0669\u06F0-\u06F9]';
  const SECRET_RE = new RegExp('(?:' + DIGIT + '[\\s-]?){9,}');
  const SECRET_RE_ALL = new RegExp('(?:' + DIGIT + '[\\s-]?){8,}' + DIGIT, 'g');
  const SECRET_WORDS = /(باسورد|باسوورد|كلمة السر|كلمة المرور|رقم سري|password|passcode|\bpin\b|cvv|otp)/i;

  let data = read();

  function empty() { return { nextId: 1, facts: [], recap: null }; }

  function clean(text, max) {
    return String(text == null ? '' : text).replace(/\s+/g, ' ').trim().slice(0, max);
  }

  // The recap is raw conversation: mask long numbers and drop lines about passwords.
  function scrubRecap(text) {
    return String(text == null ? '' : text)
      .split(' | ')
      .filter((line) => !SECRET_WORDS.test(line))
      .map((line) => line.replace(SECRET_RE_ALL, '[رقم]'))
      .join(' | ');
  }

  function validate(raw) {
    const out = empty();
    if (!raw || typeof raw !== 'object') return out;
    const seen = new Set();
    const facts = Array.isArray(raw.facts) ? raw.facts : [];
    for (const f of facts) {
      if (!f || typeof f !== 'object') continue;
      const text = clean(f.text, MAX_FACT_LEN);
      if (!text || seen.has(text) || SECRET_RE.test(text)) continue;
      const id = Number.isInteger(f.id) && f.id > 0 ? f.id : null;
      const at = typeof f.at === 'string' && !isNaN(Date.parse(f.at)) ? f.at : new Date().toISOString();
      seen.add(text);
      out.facts.push({ id, text, at });
      if (out.facts.length >= MAX_FACTS) break;
    }
    // Make sure ids are unique and positive: keep the first holder of an id, renumber the rest.
    let next = 1 + Math.max(0, ...out.facts.map((f) => f.id || 0));
    const used = new Set();
    for (const f of out.facts) {
      if (!f.id || used.has(f.id)) f.id = next++;
      used.add(f.id);
    }
    out.nextId = Math.max(next, Number.isInteger(raw.nextId) ? raw.nextId : 1);
    if (raw.recap && typeof raw.recap === 'object' && typeof raw.recap.text === 'string') {
      const text = clean(scrubRecap(raw.recap.text), MAX_RECAP_LEN);
      if (text) out.recap = { text, at: typeof raw.recap.at === 'string' ? raw.recap.at : new Date().toISOString() };
    }
    return out;
  }

  function read() {
    try { return validate(JSON.parse(localStorage.getItem(KEY))); }
    catch (e) { return empty(); }
  }
  function write() {
    try { localStorage.setItem(KEY, JSON.stringify(data)); return true; }
    catch (e) { return false; }
  }

  const listeners = new Set();
  function changed() { write(); listeners.forEach((fn) => { try { fn(); } catch (e) {} }); }

  // Ask the browser not to evict our storage (helps on Android / desktop).
  function requestPersistence() {
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  }

  /** @returns {{ok: true, id: number, existing?: boolean} | {ok: false, reason: string}} */
  function add(text) {
    const t = clean(text, MAX_FACT_LEN);
    if (!t) return { ok: false, reason: 'empty' };
    if (SECRET_RE.test(t) || SECRET_WORDS.test(t)) return { ok: false, reason: 'sensitive' };
    const dup = data.facts.find((f) => f.text === t);
    if (dup) return { ok: true, id: dup.id, existing: true };
    if (data.facts.length >= MAX_FACTS) return { ok: false, reason: 'full' };
    const id = data.nextId++;
    data.facts.push({ id, text: t, at: new Date().toISOString() });
    changed();
    return { ok: true, id };
  }

  /** Remove by id, or by text (exact, then the only fact containing it). */
  function remove(idOrText) {
    let i = -1;
    const n = typeof idOrText === 'number' ? idOrText : parseInt(idOrText, 10);
    if (Number.isInteger(n) && String(n) === String(idOrText).trim()) i = data.facts.findIndex((f) => f.id === n);
    if (i < 0 && typeof idOrText === 'string' && idOrText.trim()) {
      const q = clean(idOrText, MAX_FACT_LEN);
      i = data.facts.findIndex((f) => f.text === q);
      if (i < 0) {
        const hits = data.facts.filter((f) => f.text.includes(q) || q.includes(f.text));
        if (hits.length === 1) i = data.facts.indexOf(hits[0]);
        else if (hits.length > 1) return { ok: false, reason: 'ambiguous', matches: hits.map((f) => ({ id: f.id, text: f.text })) };
      }
    }
    if (i < 0) return { ok: false, reason: 'not_found' };
    const [gone] = data.facts.splice(i, 1);
    changed();
    return { ok: true, id: gone.id, text: gone.text };
  }

  function setRecap(text) {
    const t = clean(scrubRecap(text), MAX_RECAP_LEN);
    if (!t) return;
    data.recap = { text: t, at: new Date().toISOString() };
    changed();
  }

  function clearAll() { data = empty(); changed(); }

  function exportJSON() {
    return JSON.stringify({ app: 'misho', version: 1, exportedAt: new Date().toISOString(), ...data }, null, 2);
  }

  /** Merge a backup into the current memory. Returns how many facts were added. */
  function importJSON(json) {
    if (json.length > 200000) throw new Error('too_big');
    const incoming = validate(JSON.parse(json));
    let added = 0;
    for (const f of incoming.facts) {
      if (data.facts.some((g) => g.text === f.text)) continue;
      if (data.facts.length >= MAX_FACTS) break;
      data.facts.push({ id: data.nextId++, text: f.text, at: f.at });
      added++;
    }
    if (incoming.recap && (!data.recap || incoming.recap.at > data.recap.at)) data.recap = incoming.recap;
    changed();
    return added;
  }

  return {
    MAX_FACTS,
    facts: () => data.facts.map((f) => ({ ...f })),
    recap: () => (data.recap ? { ...data.recap } : null),
    add, remove, setRecap, clearAll, exportJSON, importJSON, requestPersistence,
    onChange: (fn) => listeners.add(fn),
    reload: () => { data = read(); listeners.forEach((fn) => fn()); },
  };
})();
