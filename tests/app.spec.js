import { test, expect } from '@playwright/test';
import { seed, baseSettings, watchErrors, readStore, todayLocal, TEST_KEY } from './helpers.js';

test('page loads with no errors or CSP violations', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/');
  await expect(page.locator('#clock')).not.toHaveText('--:--');
  await expect(page.locator('#status')).toHaveText('جاهز');
  await expect(page.locator('#note')).toContainText('أول مرة');
  await page.waitForLoadState('networkidle');
  expect(errors).toEqual([]);
});

test('every offline-shell file in sw.js exists', async ({ page, request }) => {
  const sw = await (await request.get('/sw.js')).text();
  const list = JSON.parse(sw.match(/const SHELL = (\[[\s\S]*?\]);/)[1].replace(/'/g, '"').replace(/,\s*\]/, ']'));
  expect(list).toContain('js/memory.js');
  for (const path of list) {
    const res = await request.get('/' + path.replace(/^\.\//, ''));
    expect(res.status(), path).toBe(200);
  }
});

test('old #key= links are imported once and wiped from the address bar', async ({ page }) => {
  await page.goto('/#key=' + TEST_KEY + '&voice=Kore&pitch=1.1&kid=1');
  await expect.poll(() => page.url()).not.toContain('key=');
  const s = await readStore(page, 'misho.settings.v1');
  expect(s).toMatchObject({ key: TEST_KEY, voice: 'Kore', pitch: 1.1, kid: true, memory: true });
});

test('settings are saved and survive a reload', async ({ page }) => {
  await page.goto('/');
  await page.click('#openSettings');
  await page.fill('#keyInput', TEST_KEY);
  await page.selectOption('#voiceInput', 'Leda');
  await page.fill('#limitInput', '25');
  await page.uncheck('#memInput');
  await page.click('#saveSettings');
  await page.reload();
  const s = await readStore(page, 'misho.settings.v1');
  expect(s).toMatchObject({ key: TEST_KEY, voice: 'Leda', limitMin: 25, memory: false });
  await page.click('#openSettings');
  await expect(page.locator('#voiceInput')).toHaveValue('Leda');
  await expect(page.locator('#limitInput')).toHaveValue('25');
});

test('memory screen: list, delete, export, import, wipe', async ({ page }) => {
  await seed(page, {
    settings: baseSettings(),
    memory: {
      nextId: 3,
      facts: [{ id: 1, text: 'اسمه أحمد', at: '2026-12-01T10:00:00Z' }, { id: 2, text: 'بيحب القهوة من غير سكر', at: '2026-12-02T10:00:00Z' }],
      recap: { text: 'هو: إزيك | ميشو: تمام', at: '2026-12-10T10:00:00Z' },
    },
  });
  await page.goto('/');
  await page.click('#openSettings');
  const items = page.locator('#memList li');
  await expect(items).toHaveCount(2);
  await expect(page.locator('#memCount')).toContainText('2 من 50');
  await expect(page.locator('#memRecap')).toContainText('آخر محادثة');

  // delete one
  await page.getByRole('button', { name: 'امسح: اسمه أحمد' }).click();
  await expect(items).toHaveCount(1);
  expect((await readStore(page, 'misho.memory.v1')).facts.map((f) => f.text)).toEqual(['بيحب القهوة من غير سكر']);

  // export
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#memExport')]);
  expect(download.suggestedFilename()).toMatch(/^misho-memory-\d{4}-\d{2}-\d{2}\.json$/);

  // import (merges, skips duplicates, drops a card number)
  const backup = JSON.stringify({ facts: [
    { id: 9, text: 'بيحب القهوة من غير سكر' }, { id: 10, text: 'شغال في البرمجة' }, { id: 11, text: 'كارتي 4111 1111 1111 1111' },
  ] });
  await page.setInputFiles('#memImport', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(backup) });
  await expect(page.locator('#memMsg')).toContainText('رجّعت 1');
  await expect(items).toHaveCount(2);

  // broken file
  await page.setInputFiles('#memImport', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{oops') });
  await expect(page.locator('#memMsg')).toHaveClass(/error/);

  // wipe needs two taps
  await page.click('#memClear');
  await expect(items).toHaveCount(2);
  await page.click('#memClear');
  await expect(items).toHaveCount(0);
  await expect(page.locator('#memEmpty')).toBeVisible();
  const mem = await readStore(page, 'misho.memory.v1');
  expect(mem.facts).toEqual([]);
  expect(mem.recap).toBeNull();
});

test('memory rules: no secrets, no duplicates, max 50, safe forget', async ({ page }) => {
  await page.goto('/');
  const r = await page.evaluate(() => {
    const out = {};
    out.card = Memory.add('رقم الكارت 4111-1111-1111-1111');
    out.cardArabic = Memory.add('رقم الكارت ٤١١١ ١١١١ ١١١١ ١١١١');
    out.time = Memory.add('عنده اجتماع الساعة 10 يوم 15');
    out.password = Memory.add('الباسورد بتاعه hunter2');
    out.first = Memory.add('اسمه أحمد');
    out.dup = Memory.add('  اسمه   أحمد ');
    out.long = Memory.add('ا'.repeat(500));
    for (let i = 0; Memory.facts().length < 50; i++) Memory.add('حاجة رقم ' + i);
    out.full = Memory.add('حاجة زيادة');
    Memory.add('بيحب الشاي');
    out.ambiguous = Memory.remove('رقم 1');
    out.byText = Memory.remove('اسمه أحمد');
    out.missing = Memory.remove(9999);
    out.count = Memory.facts().length;
    out.longLen = Memory.facts().find((f) => f.text.startsWith('ااا')).text.length;
    return out;
  });
  expect(r.card).toEqual({ ok: false, reason: 'sensitive' });
  expect(r.cardArabic).toEqual({ ok: false, reason: 'sensitive' });
  expect(r.time.ok).toBe(true); // short numbers are fine
  expect(r.password).toEqual({ ok: false, reason: 'sensitive' });
  expect(r.first.ok).toBe(true);
  expect(r.dup).toEqual({ ok: true, id: r.first.id, existing: true });
  expect(r.full).toEqual({ ok: false, reason: 'full' });
  expect(r.ambiguous.reason).toBe('ambiguous'); // "رقم 1" is inside "…1", "…10", "…11", ...
  expect(r.byText.ok).toBe(true);
  expect(r.missing).toEqual({ ok: false, reason: 'not_found' });
  expect(r.count).toBe(49);
  expect(r.longLen).toBe(200);
});

test('daily limit stops a new session from starting', async ({ page }) => {
  await seed(page, {
    settings: baseSettings({ limitMin: 10 }),
    usage: { day: todayLocal(), seconds: 600 },
  });
  let socketOpened = false;
  await page.routeWebSocket(/generativelanguage/, () => { socketOpened = true; });
  await page.goto('/');
  await page.click('#talkBtn');
  await expect(page.locator('#note')).toContainText('وصلت لحد الكلام');
  await expect(page.locator('#status')).toHaveText('جاهز');
  expect(socketOpened).toBe(false);
  await page.click('#openSettings');
  await expect(page.locator('#usageOut')).toContainText('10 دقيقة من 10');
});

test('recap never keeps long numbers or password talk (save and import)', async ({ page }) => {
  await page.goto('/');
  const r = await page.evaluate(() => {
    Memory.setRecap('هو: رقم الكارت ٤١١١ ١١١١ ١١١١ ١١١١ | ميشو: مش هحفظه | هو: الباسورد بتاعي abc123 | ميشو: تمام');
    const saved = Memory.recap().text;
    Memory.clearAll();
    Memory.importJSON(JSON.stringify({ facts: [], recap: { text: 'هو: موبايلي 01012345678 | ميشو: ماشي', at: '2026-12-11T10:00:00Z' } }));
    return { saved, imported: Memory.recap().text };
  });
  expect(r.saved).toBe('هو: رقم الكارت [رقم] | ميشو: مش هحفظه | ميشو: تمام');
  expect(r.imported).toBe('هو: موبايلي [رقم] | ميشو: ماشي');
});
