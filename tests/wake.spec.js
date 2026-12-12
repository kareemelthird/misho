// Wake word + face. Speech recognition is faked (tests/fixtures.js); Gemini is faked here.
import { test, expect } from './fixtures.js';
import { seed, baseSettings, watchErrors, todayLocal } from './helpers.js';

async function fakeGemini(page, onSetup = (s) => s.send({ setupComplete: {} })) {
  const sessions = [];
  await page.routeWebSocket(/generativelanguage\.googleapis\.com/, (ws) => {
    const s = { ws, setup: null, msgs: [], closed: false, send: (o) => ws.send(JSON.stringify(o)) };
    sessions.push(s);
    ws.onMessage((m) => {
      const o = JSON.parse(m.toString());
      s.msgs.push(o);
      if (o.setup) { s.setup = o.setup; onSetup(s, sessions.length); }
    });
    ws.onClose(() => { s.closed = true; });
  });
  return sessions;
}
const sr = (page, fn, ...args) => page.evaluate(([f, a]) => window.__sr[f](...a), [fn, args]);
const faceState = (page) => page.locator('#face').getAttribute('data-state');

test('wake word variants are recognised; ordinary speech is not', async ({ page }) => {
  await page.goto('/');
  const r = await page.evaluate(() => {
    const words = 'ميشو، مشو، misho';
    const cases = [
      'يا ميشو', 'ياميشو الساعة كام', 'يا ميشوو، الجو عامل ايه؟', 'مِيشُو', 'يا مي شو', 'Misho what time is it',
      'ميشو افتكر إن اسمي أحمد', 'رايح مشوار', 'أنا ماشي', 'الميشن خلصت', '',
    ];
    return Object.fromEntries(cases.map((c) => [c, WakeText.find(c, words)]));
  });
  expect(r['يا ميشو']).toEqual({ rest: '' });
  expect(r['ياميشو الساعة كام']).toEqual({ rest: 'الساعة كام' });
  expect(r['يا ميشوو، الجو عامل ايه؟']).toEqual({ rest: 'الجو عامل ايه؟' });
  expect(r['مِيشُو']).toEqual({ rest: '' });
  expect(r['يا مي شو']).toEqual({ rest: '' });
  expect(r['Misho what time is it']).toEqual({ rest: 'what time is it' });
  expect(r['ميشو افتكر إن اسمي أحمد']).toEqual({ rest: 'افتكر إن اسمي أحمد' });
  expect(r['رايح مشوار']).toBeNull();
  expect(r['أنا ماشي']).toBeNull();
  expect(r['الميشن خلصت']).toBeNull();
  expect(r['']).toBeNull();
});

test('arm once, sleep, wake by name, answer the request, sleep again on goodbye', async ({ page }) => {
  const errors = watchErrors(page);
  await seed(page, { settings: baseSettings({ wake: true }) });
  const sessions = await fakeGemini(page);
  await page.goto('/');

  // Not armed yet: a tap is needed (audio can't start without one on Android).
  await expect(page.locator('#armBtn')).toBeVisible();
  expect(await page.evaluate(() => window.__sr.starts())).toBe(0);
  await page.click('#armBtn');
  await expect(page.locator('#armBtn')).toBeHidden();
  await expect(page.locator('#status')).toHaveText('نايم… قول اسمه');
  await expect.poll(() => faceState(page)).toBe('sleeping');
  const rec = await page.evaluate(() => { const r = window.__sr.current(); return { lang: r.lang, continuous: r.continuous, interim: r.interimResults, alts: r.maxAlternatives }; });
  expect(rec).toEqual({ lang: 'ar-EG', continuous: true, interim: true, alts: 3 });

  // Ordinary talk in the room: stays asleep, no Gemini session.
  await sr(page, 'say', 'هو النهارده الجو حر أوي');
  await page.waitForTimeout(400);
  expect(sessions).toHaveLength(0);
  await expect(page.locator('#heard')).toContainText('الجو حر');

  // His name + a request.
  await sr(page, 'say', 'يا ميشو الساعة كام');
  await expect.poll(() => sessions[0]?.setup).toBeTruthy();
  const log = await page.evaluate(() => window.__sr.log.slice());
  const abortAt = log.lastIndexOf('sr-abort'), endAt = log.lastIndexOf('sr-end'), gumAt = log.indexOf('gum-audio');
  expect(abortAt).toBeGreaterThanOrEqual(0);
  expect(endAt).toBeGreaterThan(abortAt);
  expect(gumAt).toBeGreaterThan(endAt); // mic handed over only after the recognizer let go
  expect(await page.evaluate(() => window.__sr.current())).toBeNull();

  // The request said with his name is sent as text once the session is ready.
  await expect.poll(() => sessions[0].msgs.find((m) => m.realtimeInput?.text)?.realtimeInput.text).toBe('الساعة كام');
  await expect(page.locator('#capYou')).toHaveText('الساعة كام');
  await expect.poll(() => faceState(page)).toBe('thinking');

  // He answers happily.
  sessions[0].send({ serverContent: { outputTranscription: { text: 'هههه الساعة اتناشر!' } } });
  await expect.poll(() => page.locator('#face').getAttribute('data-mood')).toBe('happy');
  sessions[0].send({ serverContent: { turnComplete: true } });

  // Goodbye -> he replies, then goes back to sleep and listens for his name again.
  const startsBefore = await page.evaluate(() => window.__sr.starts());
  sessions[0].send({ serverContent: { inputTranscription: { text: 'خلاص نام يا ميشو' } } });
  sessions[0].send({ serverContent: { outputTranscription: { text: 'تصبح على خير' }, turnComplete: true } });
  await expect.poll(() => sessions[0].closed).toBe(true);
  await expect(page.locator('#status')).toHaveText('نايم… قول اسمه');
  await expect.poll(() => page.evaluate(() => window.__sr.starts())).toBeGreaterThan(startsBefore);
  await expect.poll(() => faceState(page)).toBe('sleeping');
  expect(errors).toEqual([]);
});

test('waits for the end of the sentence after an interim match', async ({ page }) => {
  await seed(page, { settings: baseSettings({ wake: true }) });
  const sessions = await fakeGemini(page);
  await page.goto('/');
  await page.click('#armBtn');
  await expect.poll(() => page.evaluate(() => !!window.__sr.current())).toBe(true);
  await sr(page, 'say', 'يا ميشو', false);
  await sr(page, 'say', 'يا ميشو افتكر إن اسمي أحمد', true);
  await expect.poll(() => sessions[0]?.msgs.find((m) => m.realtimeInput?.text)?.realtimeInput.text).toBe('افتكر إن اسمي أحمد');
  expect(sessions).toHaveLength(1);
});

test('just his name: a chime, no text sent, he listens', async ({ page }) => {
  await seed(page, { settings: baseSettings({ wake: true }) });
  const sessions = await fakeGemini(page);
  await page.goto('/');
  await page.click('#armBtn');
  await expect.poll(() => page.evaluate(() => !!window.__sr.current())).toBe(true);
  await sr(page, 'say', 'ميشو');
  await expect.poll(() => sessions[0]?.setup).toBeTruthy();
  await expect(page.locator('#status')).toHaveText('سامعك');
  await page.waitForTimeout(300);
  expect(sessions[0].msgs.some((m) => m.realtimeInput?.text)).toBe(false);
  await page.click('#talkBtn');
});

test('restart loop: after each pause, backs off on network errors, stops when blocked', async ({ page }) => {
  await seed(page, { settings: baseSettings({ wake: true }) });
  await page.goto('/');
  await page.click('#armBtn');
  await expect.poll(() => page.evaluate(() => window.__sr.starts())).toBe(1);

  // Normal end of an utterance: restarts quickly.
  await sr(page, 'end');
  await expect.poll(() => page.evaluate(() => window.__sr.starts()), { timeout: 1500 }).toBe(2);

  // Network error: waits about a second before trying again.
  await sr(page, 'error', 'network');
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.__sr.starts())).toBe(2);
  await expect.poll(() => page.evaluate(() => window.__sr.starts()), { timeout: 3000 }).toBe(3);

  // Mic blocked: stops for good and says so.
  await sr(page, 'error', 'not-allowed');
  await expect(page.locator('#note')).toContainText('مش قادر أسمع اسمي');
  await page.waitForTimeout(800);
  expect(await page.evaluate(() => window.__sr.starts())).toBe(3);
  await expect(page.locator('#status')).toHaveText('جاهز');
});

test('stops listening while the page is hidden, resumes when visible', async ({ page }) => {
  await seed(page, { settings: baseSettings({ wake: true }) });
  await page.goto('/');
  await page.click('#armBtn');
  await expect.poll(() => page.evaluate(() => !!window.__sr.current())).toBe(true);
  const setVis = (v) => page.evaluate((vis) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => vis });
    document.dispatchEvent(new Event('visibilitychange'));
  }, v);
  await setVis('hidden');
  await expect.poll(() => page.evaluate(() => !!window.__sr.current())).toBe(false);
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => !!window.__sr.current())).toBe(false);
  await setVis('visible');
  await expect.poll(() => page.evaluate(() => !!window.__sr.current())).toBe(true);
});

test('over the daily limit: his name does not open a session', async ({ page }) => {
  await seed(page, { settings: baseSettings({ wake: true, limitMin: 5 }), usage: { day: todayLocal(), seconds: 300 } });
  const sessions = await fakeGemini(page);
  await page.goto('/');
  await page.click('#armBtn');
  await expect.poll(() => page.evaluate(() => !!window.__sr.current())).toBe(true);
  await sr(page, 'say', 'يا ميشو');
  await expect(page.locator('#note')).toContainText('وصلت لحد الكلام');
  await page.waitForTimeout(500);
  expect(sessions).toHaveLength(0);
  await expect.poll(() => page.evaluate(() => !!window.__sr.current())).toBe(true); // still listening
});

test('tapping the face starts a conversation', async ({ page }) => {
  await seed(page, { settings: baseSettings({ wake: false }) });
  const sessions = await fakeGemini(page);
  await page.goto('/');
  await expect(page.locator('#armBtn')).toBeHidden();
  await page.click('#face');
  await expect.poll(() => sessions[0]?.setup).toBeTruthy();
  await expect(page.locator('#status')).toHaveText('سامعك');
  await expect.poll(() => faceState(page)).toBe('listening');
  await page.click('#talkBtn');
  await expect(page.locator('#status')).toHaveText('جاهز');
  await expect.poll(() => faceState(page)).toBe('idle');
});

test('settings: wake toggle and custom names are saved', async ({ page }) => {
  await seed(page, { settings: baseSettings({ wake: true }) });
  await page.goto('/');
  await page.click('#armBtn');
  await page.click('#openSettings');
  await expect(page.locator('#wakeInput')).toBeChecked();
  await page.fill('#wakeWordsInput', 'روبي، robby');
  await page.click('#saveSettings');
  await expect.poll(() => page.evaluate(() => WakeText.find('يا روبي شغل حاجة', cfg.wakeWords))).toEqual({ rest: 'شغل حاجة' });
  await page.click('#openSettings');
  await page.uncheck('#wakeInput');
  await page.click('#saveSettings');
  await expect.poll(() => page.evaluate(() => !!window.__sr.current())).toBe(false);
  await expect(page.locator('#status')).toHaveText('جاهز');
});

// Runs WITHOUT --autoplay-policy=no-user-gesture-required (project "gesture"),
// like a real phone: audio only works after a tap.
test('@gesture the arm tap unlocks audio for later wakes', async ({ page }) => {
  await seed(page, { settings: baseSettings({ wake: true }) });
  const sessions = await fakeGemini(page);
  await page.goto('/');
  await page.click('#armBtn');
  expect(await page.evaluate(() => ctx && ctx.state)).toBe('running');
  await sr(page, 'say', 'يا ميشو');
  await expect.poll(() => sessions[0]?.setup).toBeTruthy();
  expect(await page.evaluate(() => ctx.state)).toBe('running');
});

test('@gesture a wake before any tap asks for the tap instead of going silent', async ({ page }) => {
  await seed(page, { settings: baseSettings({ wake: true }) });
  const sessions = await fakeGemini(page);
  await page.goto('/');
  await page.evaluate(() => wakeUp('الساعة كام'));
  await expect(page.locator('#note')).toContainText('دوس على ميشو مرة');
  await expect(page.locator('#armBtn')).toBeVisible();
  expect(sessions).toHaveLength(0);
});

const hooks = (page, h) => page.addInitScript((x) => { window.__MISHO_TEST__ = x; }, h);

test('a recognizer that never ends is replaced by the watchdog', async ({ page }) => {
  await hooks(page, { stallMs: 1200 });
  await seed(page, { settings: baseSettings({ wake: true }) });
  await page.goto('/');
  await page.click('#armBtn');
  await expect.poll(() => page.evaluate(() => window.__sr.starts())).toBe(1);
  // The fake now goes silent: no result, no error, no end.
  await expect.poll(() => page.evaluate(() => window.__sr.starts()), { timeout: 6000 }).toBeGreaterThanOrEqual(2);
  expect(await page.evaluate(() => window.__sr.log.includes('sr-abort'))).toBe(true);
});

test('a wake that cannot connect (offline) goes back to listening', async ({ page }) => {
  await hooks(page, { watchMs: 400 });
  await seed(page, { settings: baseSettings({ wake: true }) });
  const sessions = await fakeGemini(page);
  await page.goto('/');
  await page.click('#armBtn');
  await expect.poll(() => page.evaluate(() => !!window.__sr.current())).toBe(true);
  await page.evaluate(() => Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false }));
  await sr(page, 'say', 'يا ميشو');
  await expect(page.locator('#note')).toContainText('مفيش نت');
  await expect.poll(() => page.evaluate(() => !!window.__sr.current()), { timeout: 5000 }).toBe(true);
  expect(sessions).toHaveLength(0);
  await expect(page.locator('#status')).toHaveText('نايم… قول اسمه');
});

test('"mic busy" right after a conversation is retried, not fatal', async ({ page }) => {
  await seed(page, { settings: baseSettings({ wake: true }) });
  await page.goto('/');
  await page.click('#armBtn');
  await expect.poll(() => page.evaluate(() => window.__sr.starts())).toBe(1);
  await sr(page, 'error', 'audio-capture');
  await expect.poll(() => page.evaluate(() => window.__sr.starts()), { timeout: 4000 }).toBe(2);
  await expect(page.locator('#note')).toBeEmpty();
});

test('the recognizer changing its mind does not wake him (no paid session)', async ({ page }) => {
  await seed(page, { settings: baseSettings({ wake: true }) });
  const sessions = await fakeGemini(page);
  await page.goto('/');
  await page.click('#armBtn');
  await expect.poll(() => page.evaluate(() => !!window.__sr.current())).toBe(true);
  await sr(page, 'say', 'يا ميشو', false);
  await sr(page, 'say', 'يا ماما شوفي الأكل', true);
  await page.waitForTimeout(2000);
  expect(sessions).toHaveLength(0);
  // A lower-ranked guess on an interim result doesn't count either.
  await sr(page, 'say', 'يا ماما', false, ['يا ميشو']);
  await sr(page, 'say', 'يا ماما تعالي', true);
  await page.waitForTimeout(2000);
  expect(sessions).toHaveLength(0);
});

test('just his name, then the recognizer stops: still wakes', async ({ page }) => {
  await seed(page, { settings: baseSettings({ wake: true }) });
  const sessions = await fakeGemini(page);
  await page.goto('/');
  await page.click('#armBtn');
  await expect.poll(() => page.evaluate(() => !!window.__sr.current())).toBe(true);
  await sr(page, 'say', 'يا ميشو', false);
  await sr(page, 'end');
  await expect.poll(() => sessions[0]?.setup, { timeout: 3000 }).toBeTruthy();
  await page.click('#talkBtn');
});

test('@gesture sanity: without a tap, audio stays locked in this project', async ({ page }) => {
  // Created at load, outside any gesture (page.evaluate itself counts as one).
  await page.addInitScript(() => { addEventListener('load', () => { window.__probe = new AudioContext(); window.__probeState = window.__probe.state; }); });
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => window.__probeState)).toBe('suspended');
});
