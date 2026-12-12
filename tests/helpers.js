// Shared test helpers. Nothing here talks to the real Gemini API.
export const TEST_KEY = 'test-key-not-real';

/** Seed localStorage before the app script runs. */
export async function seed(page, { settings, memory, usage } = {}) {
  await page.addInitScript(([s, m, u]) => {
    if (sessionStorage.getItem('__seeded')) return; // only once per tab, so reloads keep app changes
    sessionStorage.setItem('__seeded', '1');
    if (s) localStorage.setItem('misho.settings.v1', JSON.stringify(s));
    if (m) localStorage.setItem('misho.memory.v1', JSON.stringify(m));
    if (u) localStorage.setItem('misho.usage.v1', JSON.stringify(u));
  }, [settings || null, memory || null, usage || null]);
}

export const baseSettings = (over = {}) => ({
  key: TEST_KEY, model: 'gemini-4-live', barge: false, voice: 'Puck', pitch: 1, kid: false,
  memory: true, limitMin: 60, wake: false, ...over,
});

/** Collect console errors, page errors and CSP violations. */
export function watchErrors(page) {
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

export const readStore = (page, key) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), key);

export const todayLocal = () => new Date().toLocaleDateString('en-CA');
