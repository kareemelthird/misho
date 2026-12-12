// Every test page gets a fake SpeechRecognition (driven via window.__sr) and a
// log of mic requests, so the wake word can be tested without a real mic.
import { test as base, expect } from '@playwright/test';

function installFakes() {
  const log = [];
  const instances = [];
  class FakeSR {
    constructor() {
      this.lang = ''; this.continuous = false; this.interimResults = false; this.maxAlternatives = 1;
      this.started = false;
      instances.push(this);
    }
    start() {
      if (this.started) throw new DOMException('already started', 'InvalidStateError');
      this.started = true;
      log.push('sr-start');
    }
    abort() { log.push('sr-abort'); this._end(); }
    stop() { log.push('sr-stop'); this._end(); }
    _end() {
      if (!this.started) return;
      this.started = false;
      setTimeout(() => { log.push('sr-end'); if (this.onend) this.onend(); }, 20);
    }
  }
  window.SpeechRecognition = FakeSR;
  window.webkitSpeechRecognition = FakeSR;
  const current = () => instances.filter((i) => i.started).at(-1) || null;
  window.__sr = {
    log, instances, current,
    starts: () => log.filter((x) => x === 'sr-start').length,
    say(text, isFinal = true, alts = []) {
      const r = current();
      if (!r) return false;
      const res = [{ transcript: text, confidence: 0.9 }, ...alts.map((a) => ({ transcript: a, confidence: 0.5 }))];
      res.isFinal = isFinal;
      if (r.onresult) r.onresult({ resultIndex: 0, results: [res] });
      return true;
    },
    error(code) { const r = current(); if (!r) return false; if (r.onerror) r.onerror({ error: code }); r._end(); return true; },
    end() { const r = current(); if (!r) return false; r._end(); return true; },
  };
  if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
    const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = (c) => { log.push(c && c.audio ? 'gum-audio' : 'gum-video'); return gum(c); };
  }
}

// Chrome's autoplay rule, as on Android: an AudioContext stays suspended until the
// page has had a real user gesture (sticky activation). Automation-driven Chrome
// doesn't enforce it, so the "gesture" project emulates it.
function strictAutoplay() {
  const Orig = window.AudioContext;
  if (!Orig) return;
  window.AudioContext = class extends Orig {
    constructor(...a) {
      super(...a);
      this.__locked = !navigator.userActivation.hasBeenActive;
      if (this.__locked) super.suspend();
    }
    get state() { return this.__locked ? 'suspended' : super.state; }
    resume() {
      if (!navigator.userActivation.hasBeenActive) return Promise.resolve();
      this.__locked = false;
      return super.resume();
    }
  };
  window.webkitAudioContext = window.AudioContext;
}

export const test = base.extend({
  page: async ({ page }, use, testInfo) => {
    await page.addInitScript(installFakes);
    if (testInfo.project.name === 'gesture') await page.addInitScript(strictAutoplay);
    await use(page);
  },
});
export { expect };
