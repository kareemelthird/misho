// End-to-end tests against a fake Gemini Live server (page.routeWebSocket).
// Fake mic/camera come from Chromium's fake media devices.
import { test, expect } from '@playwright/test';
import { seed, baseSettings, watchErrors, readStore, todayLocal, TEST_KEY } from './helpers.js';

/** Fake Gemini Live endpoint. Each browser connection becomes a "session". */
async function fakeGemini(page, onSetup) {
  const sessions = [];
  await page.routeWebSocket(/generativelanguage\.googleapis\.com/, (ws) => {
    const s = {
      ws, url: ws.url(), setup: null, msgs: [], closed: false,
      // The real server sends binary frames: send most as binary to test that path.
      send: (obj, binary = true) => ws.send(binary ? Buffer.from(JSON.stringify(obj)) : JSON.stringify(obj)),
      sent: (pred) => s.msgs.filter(pred),
    };
    sessions.push(s);
    ws.onMessage((m) => {
      const obj = JSON.parse(typeof m === 'string' ? m : m.toString());
      s.msgs.push(obj);
      if (obj.setup) { s.setup = obj.setup; if (onSetup) onSetup(s, sessions.length); }
    });
    ws.onClose(() => { s.closed = true; });
  });
  return sessions;
}

/** Base64 of 16-bit PCM: a short tone, like Misho's voice. */
function pcmTone(seconds = 0.4, rate = 24000) {
  const n = Math.floor(seconds * rate);
  const buf = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin((i / rate) * 2 * Math.PI * 440) * 8000), i * 2);
  return buf.toString('base64');
}

const lastToolResponse = (s) => s.sent((m) => m.toolResponse).at(-1)?.toolResponse.functionResponses;

test('full conversation: setup, mic, memory tools, captions, voice, rotation, recap', async ({ page }) => {
  const errors = watchErrors(page);
  await seed(page, {
    settings: baseSettings(),
    memory: { nextId: 2, facts: [{ id: 1, text: 'اسمه أحمد', at: '2026-12-01T10:00:00Z' }], recap: null },
  });
  const sessions = await fakeGemini(page);
  await page.goto('/');
  await page.click('#talkBtn');

  // 1. setup message
  await expect.poll(() => sessions[0]?.setup).toBeTruthy();
  const s1 = sessions[0];
  expect(s1.url).toContain('key=' + TEST_KEY);
  expect(s1.url).toContain('/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent');
  const setup = s1.setup;
  expect(setup.model).toBe('models/gemini-4-live');
  expect(setup.generationConfig.responseModalities).toEqual(['AUDIO']);
  expect(setup.contextWindowCompression).toEqual({ slidingWindow: {} });
  expect(setup.sessionResumption).toEqual({});
  const decls = setup.tools[0].functionDeclarations;
  expect(decls.map((d) => d.name)).toEqual(['remember', 'forget']);
  expect(decls.every((d) => d.behavior === 'BLOCKING' && d.parameters.type === 'OBJECT')).toBe(true);
  const prompt = setup.systemInstruction.parts[0].text;
  expect(prompt).toContain('[1] اسمه أحمد');
  expect(prompt).toContain('remember');

  // 2. ready -> listening, mic audio and a camera frame flow
  s1.send({ setupComplete: {} });
  await expect(page.locator('#status')).toHaveText('سامعك');
  await expect.poll(() => s1.sent((m) => m.realtimeInput?.audio).length).toBeGreaterThan(2);
  const audio = s1.sent((m) => m.realtimeInput?.audio)[0].realtimeInput.audio;
  expect(audio.mimeType).toBe('audio/pcm;rate=16000');
  await expect.poll(() => s1.sent((m) => m.realtimeInput?.video).length).toBeGreaterThan(0);
  expect(s1.sent((m) => m.realtimeInput?.video)[0].realtimeInput.video.mimeType).toBe('image/jpeg');

  // 3. resumption handle
  s1.send({ sessionResumptionUpdate: { newHandle: 'handle-1', resumable: true } });

  // 4. remember -> saved and answered with the same id
  s1.send({ toolCall: { functionCalls: [{ id: 'c1', name: 'remember', args: { fact: 'بيحب القهوة من غير سكر' } }] } });
  await expect.poll(() => lastToolResponse(s1)).toEqual([{ id: 'c1', name: 'remember', response: { ok: true, id: 2 } }]);

  // 5. refuse a card number, still answering
  s1.send({ toolCall: { functionCalls: [{ id: 'c2', name: 'remember', args: { fact: 'كارتي 4111 1111 1111 1111' } }] } });
  await expect.poll(() => lastToolResponse(s1)?.[0].id).toBe('c2');
  expect(lastToolResponse(s1)[0].response).toEqual({ ok: false, reason: 'sensitive' });

  // 6. forget by id
  s1.send({ toolCall: { functionCalls: [{ id: 'c3', name: 'forget', args: { id: 1 } }] } });
  await expect.poll(() => lastToolResponse(s1)?.[0].id).toBe('c3');
  expect(lastToolResponse(s1)[0].response).toMatchObject({ ok: true, id: 1 });

  // 7. a cancelled save is undone
  s1.send({ toolCall: { functionCalls: [{ id: 'c4', name: 'remember', args: { fact: 'حاجة اتلغت' } }] } });
  await expect.poll(() => lastToolResponse(s1)?.[0].id).toBe('c4');
  s1.send({ toolCallCancellation: { ids: ['c4'] } });
  await expect.poll(async () => (await readStore(page, 'misho.memory.v1')).facts.map((f) => f.text))
    .toEqual(['بيحب القهوة من غير سكر']);

  // 8. captions (one message as text, one as binary)
  s1.send({ serverContent: { inputTranscription: { text: 'إزيك يا ميشو' } } }, false);
  s1.send({ serverContent: { outputTranscription: { text: 'أهلا يا أحمد!' } } });
  await expect(page.locator('#capYou')).toHaveText('إزيك يا ميشو');
  await expect(page.locator('#capMisho')).toHaveText('أهلا يا أحمد!');

  // 9. Misho's voice plays, then back to listening
  s1.send({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: pcmTone() } }] }, turnComplete: true } });
  await expect(page.locator('#status')).toHaveText('بيتكلم');
  await expect(page.locator('#status')).toHaveText('سامعك', { timeout: 5000 });

  // 10. goAway -> reconnect with the resumption handle, conversation continues
  s1.send({ goAway: { timeLeft: '3s' } });
  await expect.poll(() => sessions[1]?.setup).toBeTruthy();
  expect(s1.closed).toBe(true);
  expect(sessions[1].setup.sessionResumption).toEqual({ handle: 'handle-1' });
  sessions[1].send({ setupComplete: {} });
  await expect(page.locator('#status')).toHaveText('سامعك');
  await expect(page.locator('#capMisho')).toHaveText('أهلا يا أحمد!');

  // 11. hang up -> recap of this conversation is saved
  await page.click('#talkBtn');
  await expect(page.locator('#status')).toHaveText('جاهز');
  const mem = await readStore(page, 'misho.memory.v1');
  expect(mem.recap.text).toBe('هو: إزيك يا ميشو | ميشو: أهلا يا أحمد!');

  // 12. next conversation starts fresh but remembers
  await page.click('#talkBtn');
  await expect.poll(() => sessions[2]?.setup).toBeTruthy();
  expect(sessions[2].setup.sessionResumption).toEqual({});
  const prompt2 = sessions[2].setup.systemInstruction.parts[0].text;
  expect(prompt2).toContain('بيحب القهوة من غير سكر');
  expect(prompt2).not.toContain('اسمه أحمد');
  expect(prompt2).toContain('هو: إزيك يا ميشو');
  await page.click('#talkBtn');

  expect(errors).toEqual([]);
});

test('if the model rejects the memory tools, it reconnects without them', async ({ page }) => {
  await seed(page, { settings: baseSettings() });
  const sessions = await fakeGemini(page, (s, n) => {
    if (n === 1) s.ws.close({ code: 1007, reason: 'Invalid JSON payload received. Unknown name "behavior"' });
    else s.send({ setupComplete: {} });
  });
  await page.goto('/');
  await page.click('#talkBtn');
  await expect(page.locator('#status')).toHaveText('سامعك');
  expect(sessions).toHaveLength(2);
  expect(sessions[0].setup.tools).toBeTruthy();
  expect(sessions[1].setup.tools).toBeUndefined();
  await expect(page.locator('#note')).toContainText('رفض أدوات الذاكرة');
  await page.click('#talkBtn');
});

test('a bad key fails once with a clear message (no retry loop)', async ({ page }) => {
  await seed(page, { settings: baseSettings() });
  const sessions = await fakeGemini(page, (s) => s.ws.close({ code: 1007, reason: 'API key not valid. Please pass a valid API key.' }));
  await page.goto('/');
  await page.click('#talkBtn');
  await expect(page.locator('#note')).toContainText('API key not valid. Please pass a valid API key. اتأكد');
  await expect(page.locator('#status')).toHaveText('جاهز');
  expect(sessions).toHaveLength(1);
});

test('memory off: no tools sent, Misho told he has no memory', async ({ page }) => {
  await seed(page, {
    settings: baseSettings({ memory: false }),
    memory: { nextId: 2, facts: [{ id: 1, text: 'اسمه أحمد', at: '2026-12-01T10:00:00Z' }], recap: null },
  });
  const sessions = await fakeGemini(page, (s) => s.send({ setupComplete: {} }));
  await page.goto('/');
  await page.click('#talkBtn');
  await expect.poll(() => sessions[0]?.setup).toBeTruthy();
  expect(sessions[0].setup.tools).toBeUndefined();
  const prompt = sessions[0].setup.systemInstruction.parts[0].text;
  expect(prompt).not.toContain('اسمه أحمد');
  expect(prompt).toContain('الذاكرة مقفولة');
  // a stray tool call is still answered, and refused
  await expect(page.locator('#status')).toHaveText('سامعك');
  sessions[0].send({ toolCall: { functionCalls: [{ id: 'x', name: 'remember', args: { fact: 'test' } }] } });
  await expect.poll(() => lastToolResponse(sessions[0])).toEqual([{ id: 'x', name: 'remember', response: { ok: false, reason: 'memory_disabled' } }]);
  await page.click('#talkBtn');
});

test('daily limit ends a running session', async ({ page }) => {
  await seed(page, {
    settings: baseSettings({ limitMin: 5 }),
    usage: { day: todayLocal(), seconds: 5 * 60 - 2 },
  });
  await fakeGemini(page, (s) => s.send({ setupComplete: {} }));
  await page.goto('/');
  await page.click('#talkBtn');
  await expect(page.locator('#status')).toHaveText('سامعك');
  await expect(page.locator('#note')).toContainText('وصلت لحد الكلام', { timeout: 6000 });
  await expect(page.locator('#status')).toHaveText('جاهز');
});

test('a network blip before setup retries with memory tools still on', async ({ page }) => {
  await seed(page, { settings: baseSettings() });
  const sessions = await fakeGemini(page, (s, n) => {
    if (n === 1) s.ws.close({ code: 1011, reason: 'Internal error' });
    else s.send({ setupComplete: {} });
  });
  await page.goto('/');
  await page.click('#talkBtn');
  await expect(page.locator('#status')).toHaveText('سامعك');
  expect(sessions).toHaveLength(2);
  expect(sessions[1].setup.tools).toBeTruthy();
  await expect(page.locator('#note')).toBeEmpty();
  await page.click('#talkBtn');
});

test('a card number said aloud never reaches the saved recap or the next prompt', async ({ page }) => {
  await seed(page, { settings: baseSettings() });
  const sessions = await fakeGemini(page, (s) => s.send({ setupComplete: {} }));
  await page.goto('/');
  await page.click('#talkBtn');
  await expect(page.locator('#status')).toHaveText('سامعك');
  const s1 = sessions[0];
  s1.send({ serverContent: { inputTranscription: { text: 'رقم الكارت بتاعي ٤١١١ ١١١١ ١١١١ ١١١١' } } });
  s1.send({ serverContent: { outputTranscription: { text: 'مش هحفظ أرقام كروت.' }, turnComplete: true } });
  s1.send({ serverContent: { inputTranscription: { text: 'طب الباسورد hunter2' } } });
  s1.send({ serverContent: { outputTranscription: { text: 'ولا ده.' }, turnComplete: true } });
  await expect(page.locator('#capMisho')).toHaveText('ولا ده.');
  await page.click('#talkBtn');
  const recap = (await readStore(page, 'misho.memory.v1')).recap.text;
  expect(recap).toBe('هو: رقم الكارت بتاعي [رقم] | ميشو: مش هحفظ أرقام كروت. | ميشو: ولا ده.');
  await page.click('#talkBtn');
  await expect.poll(() => sessions[1]?.setup).toBeTruthy();
  const prompt = sessions[1].setup.systemInstruction.parts[0].text;
  expect(prompt).not.toMatch(/[٤4]111/);
  expect(prompt).not.toContain('hunter2');
  await page.click('#talkBtn');
});
