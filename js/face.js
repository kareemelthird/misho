'use strict';
// Misho's face: two glowing pill eyes and a small mouth, drawn on a canvas.
// Driven by a state (what he is doing) and a short-lived mood (how he feels).

function createFace(canvas, opts = {}) {
  const ctx = canvas.getContext('2d');
  const layer = document.createElement('canvas'); // eyes are cut on this, then glowed onto the main canvas
  const lctx = layer.getContext('2d');
  const halo = document.createElement('canvas');  // tiny copy of the eyes, scaled up = a cheap soft glow
  const hctx = halo.getContext('2d');
  const HALO_SCALE = 10;
  const FRAME_MS = 1000 / 30; // 30 fps is smooth enough for eyes and saves battery
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const getLevel = opts.level || (() => 0);
  const getColors = opts.colors || (() => ({ amber: '#F59E0B', sky: '#38BDF8', rose: '#EF4444', dim: '#8A93A6' }));

  const STATES = ['sleeping', 'idle', 'waking', 'listening', 'thinking', 'speaking', 'error'];
  const MOODS = ['happy', 'surprised', 'sad', 'confused', 'sleepy'];
  let state = 'idle', mood = null, moodUntil = 0;

  // Animated parameters: current value eases toward its target.
  const P = {
    gx: 0, gy: 0, scale: 1, h: 1, w: 1, lidTop: 0, tilt: 0, smile: 0,
    leftH: 1, rightH: 1, mouth: 0, mouthSmile: 0.3, glow: 1, alpha: 1,
  };
  const T = { ...P };
  const color = { r: 245, g: 158, b: 11 };
  let colorTarget = { ...color };

  let W = 0, H = 0, dpr = 1;
  function resize() {
    const r = canvas.getBoundingClientRect();
    dpr = Math.min(2, window.devicePixelRatio || 1);
    W = Math.max(1, Math.round(r.width * dpr));
    H = Math.max(1, Math.round(r.height * dpr));
    canvas.width = W; canvas.height = H;
    layer.width = W; layer.height = H;
    halo.width = Math.max(1, Math.round(W / HALO_SCALE)); halo.height = Math.max(1, Math.round(H / HALO_SCALE));
  }
  addEventListener('resize', resize);
  resize();

  function hexToRgb(hex) {
    const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec((hex || '').trim());
    return m ? { r: parseInt(m[1], 16), g: parseInt(m[2], 16), b: parseInt(m[3], 16) } : { r: 245, g: 158, b: 11 };
  }

  // Blinks and glances.
  let blinkStart = -1, nextBlink = 0, nextGlance = 0, glance = { x: 0, y: 0 };
  const zs = []; let nextZ = 0;

  function targets(now, level) {
    const t = {
      gx: glance.x, gy: glance.y, scale: 1, h: 1, w: 1, lidTop: 0, tilt: 0, smile: 0,
      leftH: 1, rightH: 1, mouth: 0, mouthSmile: 0.3, glow: 1, alpha: 1,
    };
    const c = getColors();
    let col = c.amber;
    switch (state) {
      case 'sleeping':
        Object.assign(t, { gx: 0, gy: 0.12, h: 0.09, mouthSmile: 0.1, glow: 0.35, alpha: 0.55 });
        if (!reduced.matches) t.scale = 1 + Math.sin(now / 1400) * 0.025; // slow breathing
        break;
      case 'idle':
        Object.assign(t, { lidTop: 0.12, glow: 0.6, alpha: 0.8 });
        break;
      case 'waking':
        Object.assign(t, { gx: 0, gy: 0, scale: 1.08, h: 1.12, mouth: 0.15, mouthSmile: 0.5 });
        break;
      case 'listening':
        col = c.sky;
        t.scale = 1 + Math.min(1, level * 2.5) * 0.07; // leans in when you talk
        break;
      case 'thinking':
        Object.assign(t, { gx: 0.32, gy: -0.32, lidTop: 0.18, rightH: 0.86, mouthSmile: 0 });
        if (!reduced.matches) t.gx += Math.sin(now / 260) * 0.05;
        break;
      case 'speaking': {
        const l = Math.min(1, level * 3);
        Object.assign(t, { h: 1 - l * 0.12, mouth: 0.12 + l * 0.75, mouthSmile: 0.4 });
        if (!reduced.matches) t.gy = glance.y * 0.5 - l * 0.06;
        break;
      }
      case 'error':
        col = c.rose;
        Object.assign(t, { leftH: 0.62, tilt: 0.25, mouthSmile: -0.5, gx: 0, gy: 0.05 });
        break;
    }
    if (mood && now < moodUntil && state !== 'sleeping') {
      switch (mood) {
        case 'happy': Object.assign(t, { smile: 0.62, mouthSmile: 1, lidTop: 0 }); break;
        case 'surprised': Object.assign(t, { scale: 1.14, h: 1.18, w: 1.04, lidTop: 0, mouth: Math.max(t.mouth, 0.45), mouthSmile: 0 }); break;
        case 'sad': Object.assign(t, { tilt: 0.38, lidTop: 0.22, gy: 0.14, mouthSmile: -0.7 }); break;
        case 'confused': Object.assign(t, { leftH: 0.64, tilt: -0.12, mouthSmile: -0.15, gx: -0.12 }); break;
        case 'sleepy': Object.assign(t, { lidTop: 0.55, mouthSmile: 0, gy: 0.08 }); break;
      }
    } else if (mood && now >= moodUntil) {
      mood = null;
      canvas.dataset.mood = '';
    }
    colorTarget = hexToRgb(col);
    return t;
  }

  function roundRect(c, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }

  function drawEye(cx, cy, w, h, isLeft) {
    const x0 = cx - w / 2, y0 = cy - h / 2;
    lctx.globalCompositeOperation = 'source-over';
    roundRect(lctx, x0, y0, w, h, Math.min(w, h) * 0.42);
    lctx.fill();
    lctx.globalCompositeOperation = 'destination-out';
    // Top lid: covers lidTop of the eye; tilt lowers the outer corner (sad) or the inner one (cross).
    if (P.lidTop > 0.01 || Math.abs(P.tilt) > 0.01) {
      const base = y0 + P.lidTop * h;
      const slope = P.tilt * h * 0.5;
      const outer = base + slope, inner = base - slope * 0.4;
      const yl = isLeft ? outer : inner, yr = isLeft ? inner : outer;
      lctx.beginPath();
      lctx.moveTo(x0 - 4, y0 - h);
      lctx.lineTo(x0 + w + 4, y0 - h);
      lctx.lineTo(x0 + w + 4, yr);
      lctx.lineTo(x0 - 4, yl);
      lctx.closePath();
      lctx.fill();
    }
    // Happy: an ellipse rises from below and carves the eye into an arch.
    if (P.smile > 0.01) {
      lctx.beginPath();
      lctx.ellipse(cx, y0 + h + h * 0.62 - P.smile * h * 0.95, w * 0.78, h * 0.62, 0, 0, Math.PI * 2);
      lctx.fill();
    }
    lctx.globalCompositeOperation = 'source-over';
  }

  function drawMouth(cx, cy, U, rgba) {
    const mw = U * 0.42;
    const open = P.mouth * U * 0.32;
    const curve = P.mouthSmile * U * 0.12;
    ctx.save();
    ctx.globalAlpha = P.alpha * 0.9;
    ctx.fillStyle = rgba; ctx.strokeStyle = rgba;
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(2 * dpr, U * 0.07);
    ctx.beginPath();
    ctx.moveTo(cx - mw / 2, cy);
    ctx.quadraticCurveTo(cx, cy + curve * 2, cx + mw / 2, cy);
    if (open > ctx.lineWidth * 0.4) {
      ctx.quadraticCurveTo(cx, cy + curve * 2 + open * 2, cx - mw / 2, cy);
      ctx.fill();
    }
    ctx.stroke();
    ctx.restore();
  }

  function drawZs(now, x, y, U, rgba) {
    if (reduced.matches) return;
    if (now > nextZ) { zs.push({ born: now, dx: Math.random() * 0.3 }); nextZ = now + 1700; }
    ctx.save();
    ctx.fillStyle = rgba;
    ctx.font = '600 ' + Math.round(U * 0.32) + 'px Outfit, system-ui, sans-serif';
    for (let i = zs.length - 1; i >= 0; i--) {
      const age = (now - zs[i].born) / 3400;
      if (age > 1) { zs.splice(i, 1); continue; }
      ctx.globalAlpha = Math.sin(age * Math.PI) * 0.55;
      const s = 0.6 + age * 0.6;
      ctx.save();
      ctx.translate(x + (zs[i].dx + age * 0.5) * U, y - age * U * 1.1);
      ctx.scale(s, s);
      ctx.fillText('z', 0, 0);
      ctx.restore();
    }
    ctx.restore();
  }

  let last = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    if (now - last < FRAME_MS - 2) return;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const level = state === 'speaking' || state === 'listening' ? getLevel(state) : 0;

    // Glances and blinks.
    if (now > nextGlance) {
      const calm = reduced.matches || state === 'sleeping' || state === 'thinking';
      glance = calm ? { x: 0, y: 0 } : { x: (Math.random() - 0.5) * 0.36, y: (Math.random() - 0.5) * 0.18 };
      nextGlance = now + 1400 + Math.random() * 2800;
    }
    if (state !== 'sleeping' && now > nextBlink && blinkStart < 0) { blinkStart = now; nextBlink = now + 2500 + Math.random() * 3500; }
    let blink = 1;
    if (blinkStart >= 0) {
      const p = (now - blinkStart) / 170;
      if (p >= 1) blinkStart = -1; else blink = Math.max(0.06, Math.abs(1 - 2 * p));
    }

    const t = targets(now, level);
    const k = 1 - Math.exp(-dt * 14);
    for (const key in t) P[key] += (t[key] - P[key]) * (key === 'mouth' ? Math.min(1, k * 2) : k);
    for (const ch of ['r', 'g', 'b']) color[ch] += (colorTarget[ch] - color[ch]) * k;
    const rgba = 'rgb(' + (color.r | 0) + ',' + (color.g | 0) + ',' + (color.b | 0) + ')';

    ctx.clearRect(0, 0, W, H);
    lctx.clearRect(0, 0, W, H);
    const U = Math.min(W / 3.3, H / 2.3) * P.scale;
    const cy = H * 0.44 + P.gy * U * 0.6;
    const cx = W / 2 + P.gx * U * 0.8;
    const ew = U * 0.78 * P.w;
    const eh = U * 1.05 * P.h * blink;
    const gap = U * 0.78;
    lctx.fillStyle = rgba;
    drawEye(cx - gap, cy, ew, Math.max(eh * P.leftH, 2 * dpr), true);
    drawEye(cx + gap, cy, ew, Math.max(eh * P.rightH, 2 * dpr), false);

    // Glow: draw the eyes tiny, then stretch them back up behind the sharp eyes.
    hctx.clearRect(0, 0, halo.width, halo.height);
    hctx.filter = 'blur(2px)'; // cheap: the halo canvas is tiny
    hctx.drawImage(layer, 0, 0, halo.width, halo.height);
    hctx.filter = 'none';
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'low';
    ctx.globalAlpha = P.alpha * 0.55 * P.glow;
    const pad = U * 0.18;
    ctx.drawImage(halo, 0, 0, halo.width, halo.height, -pad, -pad, W + pad * 2, H + pad * 2);
    ctx.globalAlpha = P.alpha;
    ctx.drawImage(layer, 0, 0);
    ctx.restore();
    drawMouth(cx, cy + U * 0.95, U, rgba);
    if (state === 'sleeping') drawZs(now, cx + gap + ew * 0.4, cy - U * 0.35, U, rgba);
  }
  requestAnimationFrame(frame);

  return {
    setState(s) {
      if (!STATES.includes(s) || s === state) return;
      state = s;
      canvas.dataset.state = s;
      if (s === 'sleeping') { mood = null; canvas.dataset.mood = ''; }
    },
    get state() { return state; },
    /** Show a feeling for a while (ms). */
    setMood(m, ms = 2600) {
      if (!MOODS.includes(m)) return;
      mood = m;
      moodUntil = performance.now() + ms;
      canvas.dataset.mood = m;
    },
    get mood() { return mood; },
    resize,
  };
}

// Guess a feeling from what Misho just said (cheap, local, Arabic + emoji).
function moodFromText(text) {
  const t = String(text || '');
  if (/(ه{3,}|😂|😄|😁|🤣|برافو|هايل|يا سلام|جميل|حلو أوي|مبروك|ممتاز|تحفة|فرحان|مبسوط)/.test(t)) return 'happy';
  if (/(واو|بجد\s*؟|معقول|يا خبر|إيه ده|ايه ده|😮|😲)/.test(t)) return 'surprised';
  if (/(آسف|اسف|للأسف|للاسف|زعلان|معلش|😢|😔)/.test(t)) return 'sad';
  if (/(مش فاهم|مش متأكد|مش متاكد|يعني إيه|يعني ايه|🤔)/.test(t)) return 'confused';
  return null;
}
