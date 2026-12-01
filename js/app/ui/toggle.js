// El planeta-botón CONECTAR con su luna (de design/direccion-a.html). Tres lienzos pequeños:
// órbita trasera, textura del planeta (la Tierra punteada, solo conectado) y órbita delantera.
// Estados: idle (luna orbita) · pending (esperando a la otra app, luna más rápida) · connecting (secuencia de 2,75 s:
// espiral, eclipse, destello, planeta jade) · on (aura que respira, estela de cometa) · disconnecting.
// Con movimiento reducido no hay bucle: se dibuja una versión estática brillante en cada cambio.
import { loadWorld, buildLandMask } from '../globe-data.js';

const TAU = Math.PI * 2, D2R = Math.PI / 180;
const lerp = (a, b, k) => a + (b - a) * k;
const easeIn = (t) => t * t * t;
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const TILT0 = -14 * D2R, TILT1 = -24 * D2R;
const SEQ_MS = 2750;

const parseCol = (c) => {
  c = c.trim();
  if (c[0] === '#') { let h = c.slice(1); if (h.length === 3) h = h.split('').map((x) => x + x).join(''); const n = parseInt(h, 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
  const m = c.match(/[\d.]+/g); return m ? m.slice(0, 3).map(Number) : [0, 0, 0];
};
const rgba = (rgb, a) => `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`;
const ell = (a, b, th, tilt) => { const ct = Math.cos(tilt), st = Math.sin(tilt), ex = a * Math.cos(th), ey = b * Math.sin(th); return { x: ex * ct - ey * st, y: ex * st + ey * ct }; };

export function createToggle({ app, orbEl, reduced }) {
  const ob = orbEl.querySelector('#orbBack').getContext('2d');
  const of = orbEl.querySelector('#orbFront').getContext('2d');
  const tx = orbEl.querySelector('#orbTex').getContext('2d');
  const O = { mode: 'idle', t0: 0, theta: 2.3, D: 76, S: 144, last: { x: 0, y: 0 }, conT: -1e9, hooks: null, stage: 0 };
  let COL = {}, DPR = 1, dirty = true, raf = 0, lastT = 0, dots = null, landLoading = false;
  const root = document.documentElement;

  function readColors() {
    const cs = getComputedStyle(root), v = (n) => cs.getPropertyValue(n).trim();
    COL = { accent: v('--accent'), ok: v('--ok'), bg: v('--bg'), ring: v('--ring'), eclipse: v('--eclipse') };
    COL.accentRGB = parseCol(COL.accent); COL.okRGB = parseCol(COL.ok); COL.bgRGB = parseCol(COL.bg);
    COL.dark = COL.bgRGB[0] + COL.bgRGB[1] + COL.bgRGB[2] < 200;
    invalidate();
  }

  function layout() {
    const disc = orbEl.querySelector('.disc');
    const D = disc.offsetWidth || 76;
    DPR = Math.min(2, window.devicePixelRatio || 1);
    O.D = D; O.S = D * 1.9;
    for (const c of [ob.canvas, of.canvas]) { c.width = Math.round(O.S * DPR); c.height = Math.round(O.S * DPR); }
    tx.canvas.width = Math.round(D * DPR); tx.canvas.height = Math.round(D * DPR);
    invalidate();
  }

  // Puntos de tierra para la textura (solo se piden la primera vez que hace falta).
  function ensureDots() {
    if (dots || landLoading) return;
    landLoading = true;
    loadWorld(new URL('../../../vendor/world-atlas/countries-110m.json', import.meta.url)).then((w) => {
      const isLand = buildLandMask(w, 4), out = [];
      let row = 0; const st = 4.4;
      for (let lat = -56; lat <= 82; lat += st, row++) {
        const cl = Math.cos(lat * D2R), step = st / Math.max(cl, 0.18), off = (row % 2) * step / 2;
        for (let lon = -180 + off; lon < 180; lon += step) if (isLand(lon, lat)) { const l = lon * D2R, p = lat * D2R, c = Math.cos(p); out.push(c * Math.cos(l), c * Math.sin(l), Math.sin(p)); }
      }
      dots = new Float32Array(out); invalidate();
    }).catch(() => { landLoading = false; });
  }

  function drawTex(now, alpha) {
    const D = O.D, r = D / 2, rm = reduced();
    tx.setTransform(DPR, 0, 0, DPR, 0, 0); tx.clearRect(0, 0, D, D);
    if (alpha <= 0.01) return;
    ensureDots();
    if (dots) {
      const lon0 = rm ? -10 : (now * 0.011) % 360, lat0 = 22;
      const cl = Math.cos(lon0 * D2R), sl = Math.sin(lon0 * D2R), cp = Math.cos(lat0 * D2R), sp = Math.sin(lat0 * D2R);
      const path = new Path2D(), dr = Math.max(0.75, D * 0.0115);
      for (let i = 0; i < dots.length; i += 3) {
        const x = dots[i], y = dots[i + 1], z = dots[i + 2], u = cl * x + sl * y, Z = sp * z + cp * u;
        if (Z <= 0.08) continue;
        const px = r + r * 0.94 * (-sl * x + cl * y), py = r - r * 0.94 * (cp * z - sp * u), rr = dr * (0.5 + 0.5 * Z);
        path.moveTo(px + rr, py); path.arc(px, py, rr, 0, TAU);
      }
      tx.globalAlpha = alpha * (COL.dark ? 0.42 : 0.5); tx.fillStyle = COL.dark ? '#04160F' : '#FFFFFF'; tx.fill(path); tx.globalAlpha = 1;
    }
    const g = tx.createRadialGradient(r, r, r * 0.7, r, r, r);
    g.addColorStop(0, rgba(COL.accentRGB, 0)); g.addColorStop(1, rgba(COL.accentRGB, 0.6 * alpha));
    tx.fillStyle = g; tx.beginPath(); tx.arc(r, r, r, 0, TAU); tx.fill();
  }

  function drawOrb(now, dt) {
    const D = O.D, S = O.S, c = S / 2, rm = reduced();
    for (const g of [ob, of]) { g.setTransform(DPR, 0, 0, DPR, 0, 0); g.clearRect(0, 0, S, S); }
    const A0 = D * 0.78, B0 = D * 0.22, A1 = D * 0.84, B1 = D * 0.31, ACC = -50 * D2R;
    const mR0 = Math.max(3.6, D * 0.05), mR1 = Math.max(4, D * 0.058);
    let a = A0, b = B0, tilt = TILT0, ringA = 1, ringCol = COL.ring, ringW = 1.1, moon = null, moonBack = false, moonCol = COL.accentRGB, moonR = mR0;
    let sh = null, mix = 0, corona = 0, flare = 0, tex = 0, trail = 0, glow = 0, shock = -1;
    if (O.mode === 'idle') {
      if (!rm) O.theta = (O.theta + dt * 0.0011) % TAU;
      moon = ell(a, b, O.theta, tilt); moonBack = Math.sin(O.theta) < 0;
    } else if (O.mode === 'pending') {
      if (!rm) O.theta = (O.theta + dt * 0.0042) % TAU;
      moon = ell(a, b, O.theta, tilt); moonBack = Math.sin(O.theta) < 0; trail = rm ? 0 : 0.55;
      corona = 0.18;
    } else if (O.mode === 'connecting') {
      const t = now - O.t0;
      if (t < 900) {
        const k = easeIn(t / 900); a = lerp(A0, D * 0.42, k); b = lerp(B0, D * 0.12, k);
        O.theta = (O.theta + dt * (0.0012 + 0.009 * k)) % TAU; moonR = lerp(mR0, D * 0.07, k); ringA = 1 - 0.7 * k;
        moon = ell(a, b, O.theta, tilt); moonBack = Math.sin(O.theta) < 0 && k < 0.7; O.last = moon;
      } else if (t < 1500) {
        if (O.stage < 1) { O.stage = 1; O.hooks?.eclipse?.(); }
        const k = easeInOut((t - 900) / 600); a = D * 0.42; b = D * 0.12; ringA = 0.3;
        sh = { x: lerp(O.last.x, 0, k), y: lerp(O.last.y, 0, k), r: lerp(D * 0.07, D * 0.51, k) }; corona = k * k;
      } else if (t < 1850) {
        a = D * 0.42; b = D * 0.12; ringA = 0.3; sh = { x: 0, y: 0, r: D * 0.51 }; corona = 1; flare = Math.sin(Math.PI * (t - 1500) / 350);
        if (O.stage < 2) { O.stage = 2; O.hooks?.flare?.(); }
      } else if (t < SEQ_MS) {
        if (O.stage < 3) { O.stage = 3; O.hooks?.on?.(); }
        const k = easeInOut((t - 1850) / 900);
        a = lerp(D * 0.42, A1, k); b = lerp(D * 0.12, B1, k); tilt = lerp(TILT0, TILT1, k); ringA = lerp(0.3, 1, k); ringCol = rgba(COL.okRGB, 0.9); ringW = lerp(1.1, 1.5, k);
        O.theta = (O.theta + dt * 0.0028) % TAU; const sp = ell(a, b, O.theta, tilt);
        sh = { x: lerp(0, sp.x, k), y: lerp(0, sp.y, k), r: lerp(D * 0.51, mR1, k) }; mix = k; corona = lerp(1, 0.55, k); tex = k; trail = k * k; glow = k;
      } else { O.mode = 'on'; O.conT = now; O.hooks?.done?.(); O.hooks = null; }
    } else if (O.mode === 'disconnecting') {
      const t = now - O.t0, k = easeInOut(Math.min(1, t / 750));
      a = lerp(A1, A0, k); b = lerp(B1, B0, k); tilt = lerp(TILT1, TILT0, k); ringW = lerp(1.5, 1.1, k); ringCol = k < 0.5 ? rgba(COL.okRGB, 0.9) : COL.ring;
      if (!rm) O.theta = (O.theta + dt * lerp(0.0028, 0.0011, k)) % TAU;
      moon = ell(a, b, O.theta, tilt); moonBack = Math.sin(O.theta) < 0; moonCol = k < 0.5 ? COL.okRGB : COL.accentRGB; moonR = lerp(mR1, mR0, k);
      corona = 0.55 * (1 - k); tex = 1 - k; trail = 1 - k; glow = 1 - k;
      if (t >= 750) O.mode = 'idle';
    }
    if (O.mode === 'on') {
      a = A1; b = B1; tilt = TILT1; ringCol = rgba(COL.okRGB, 0.9); ringW = 1.5; moonCol = COL.okRGB; moonR = mR1; tex = 1; trail = 1; glow = 1;
      if (rm) O.theta = -0.75; else O.theta = (O.theta + dt * 0.0028) % TAU;
      moon = ell(a, b, O.theta, tilt); moonBack = Math.sin(O.theta) < 0 && Math.hypot(moon.x, moon.y) < D * 0.5 + moonR;
      corona = rm ? 0.55 : 0.52 + 0.14 * Math.sin(now / 1100);
      if (!rm) { const sk = (now - O.conT) / 900; if (sk >= 0 && sk < 1) shock = sk; }
    }
    // aura que respira (detrás del disco)
    if (corona > 0.01) {
      const R2 = D * (0.9 + 0.06 * glow * (rm ? 0 : Math.sin(now / 1100)));
      const g = ob.createRadialGradient(c, c, D * 0.47, c, c, R2);
      g.addColorStop(0, rgba(COL.okRGB, 0.78 * corona)); g.addColorStop(0.16, rgba(COL.okRGB, 0.38 * corona));
      g.addColorStop(0.5, rgba(COL.accentRGB, 0.16 * corona)); g.addColorStop(1, rgba(COL.accentRGB, 0));
      ob.fillStyle = g; ob.beginPath(); ob.arc(c, c, R2, 0, TAU); ob.fill();
    }
    // onda de choque al conectar
    if (shock >= 0) {
      const rr = D * (0.52 + 0.44 * easeOut(shock));
      ob.strokeStyle = rgba(COL.okRGB, (1 - shock) * 0.7); ob.lineWidth = 2 * (1 - shock) + 0.5; ob.beginPath(); ob.arc(c, c, rr, 0, TAU); ob.stroke();
    }
    // órbita: mitad trasera (más tenue si está conectado) y delantera, con brillo
    for (const [g, s0, e0, back] of [[ob, Math.PI, TAU, true], [of, 0, Math.PI, false]]) {
      if (glow > 0.01) { g.globalAlpha = ringA * 0.18 * glow; g.strokeStyle = ringCol; g.lineWidth = ringW + 3.5; g.beginPath(); g.ellipse(c, c, a, b, tilt, s0, e0); g.stroke(); }
      g.globalAlpha = ringA * (back ? 1 - 0.4 * glow : 1); g.strokeStyle = ringCol; g.lineWidth = ringW;
      g.beginPath(); g.ellipse(c, c, a, b, tilt, s0, e0); g.stroke(); g.globalAlpha = 1;
    }
    // estela de cometa del satélite
    if (moon && trail > 0.01) {
      const N = 26;
      for (let j = N; j >= 1; j--) {
        const th = O.theta - j * 0.055, q = ell(a, b, th, tilt), f = 1 - j / N;
        const inside = Math.hypot(q.x, q.y) < D * 0.5, g = Math.sin(th) < 0 && inside ? ob : of;
        g.fillStyle = rgba(moonCol, trail * 0.55 * f * f); g.beginPath(); g.arc(c + q.x, c + q.y, moonR * (0.35 + 0.65 * f), 0, TAU); g.fill();
      }
    }
    if (moon) {
      const g = moonBack ? ob : of, x = c + moon.x, y = c + moon.y;
      const gl = g.createRadialGradient(x, y, 0, x, y, moonR * 3.4); gl.addColorStop(0, rgba(moonCol, 0.42)); gl.addColorStop(1, rgba(moonCol, 0));
      g.fillStyle = gl; g.beginPath(); g.arc(x, y, moonR * 3.4, 0, TAU); g.fill();
      g.fillStyle = rgba(moonCol, 1); g.beginPath(); g.arc(x, y, moonR, 0, TAU); g.fill();
      if (glow > 0.5) { g.fillStyle = 'rgba(255,255,255,.85)'; g.beginPath(); g.arc(x - moonR * 0.3, y - moonR * 0.3, moonR * 0.38, 0, TAU); g.fill(); }
    }
    if (sh) {
      const x = c + sh.x, y = c + sh.y;
      of.globalAlpha = 1 - mix; of.fillStyle = COL.eclipse; of.beginPath(); of.arc(x, y, sh.r, 0, TAU); of.fill();
      of.globalAlpha = mix; of.fillStyle = rgba(COL.okRGB, 1); of.beginPath(); of.arc(x, y, sh.r, 0, TAU); of.fill();
      of.globalAlpha = 1;
      if (corona > 0.5 && mix < 0.3) { of.strokeStyle = `rgba(255,255,255,${0.55 * corona * (1 - mix * 3)})`; of.lineWidth = 1.2; of.beginPath(); of.arc(x, y, sh.r + 0.5, 0, TAU); of.stroke(); }
    }
    if (flare > 0) {
      const x = c + D * 0.5 * Math.cos(ACC), y = c + D * 0.5 * Math.sin(ACC), r = D * 0.3 * flare;
      const g = of.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, `rgba(255,255,255,${0.95 * flare})`); g.addColorStop(0.25, rgba(COL.okRGB, 0.5 * flare)); g.addColorStop(1, rgba(COL.okRGB, 0));
      of.fillStyle = g; of.beginPath(); of.arc(x, y, r, 0, TAU); of.fill();
    }
    drawTex(now, tex);
  }

  // ---------- bucle ----------
  const moves = () => !reduced() || O.mode === 'connecting' || O.mode === 'disconnecting';
  function frame() {
    raf = 0;
    if (document.hidden) return;
    const now = performance.now();
    if (moves() || dirty) {
      const dt = Math.min(64, now - (lastT || now - 16));
      // en reposo basta con ~40 fps; en las secuencias, a tope
      if (O.mode === 'connecting' || O.mode === 'disconnecting' || dirty || now - lastT >= 24) { lastT = now; dirty = false; drawOrb(now, dt); }
    }
    if (moves() || dirty) raf = requestAnimationFrame(frame);
  }
  function invalidate() { dirty = true; if (!raf && !document.hidden) raf = requestAnimationFrame(frame); }

  new ResizeObserver(layout).observe(orbEl);
  const mo = new MutationObserver(readColors);
  mo.observe(root, { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', readColors);
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', () => { lastT = 0; invalidate(); });
  document.addEventListener('visibilitychange', () => { lastT = 0; if (!document.hidden) invalidate(); });
  readColors(); layout();

  return {
    get mode() { return O.mode; },
    refresh: () => { lastT = 0; invalidate(); },
    // esperando a la otra app
    pending(on) {
      if (O.mode === 'connecting' || O.mode === 'on') return;
      O.mode = on ? 'pending' : 'idle'; invalidate();
    },
    // secuencia completa. hooks: { eclipse, flare, on, done }
    connect(hooks) {
      O.hooks = hooks || null; O.stage = 0;
      if (reduced()) { O.mode = 'on'; O.conT = performance.now(); hooks?.eclipse?.(); hooks?.on?.(); hooks?.done?.(); O.hooks = null; invalidate(); return; }
      O.mode = 'connecting'; O.t0 = performance.now(); invalidate();
    },
    // ya conectado desde antes (sin espectáculo)
    showOn() { O.mode = 'on'; O.conT = -1e9; O.hooks = null; invalidate(); },
    // otra onda de choque (por ejemplo, al cambiar de país conectado)
    shock() { if (O.mode === 'on') { O.conT = performance.now(); invalidate(); } },
    disconnect(instant) {
      O.hooks = null;
      if (instant || reduced()) O.mode = 'idle'; else { O.mode = 'disconnecting'; O.t0 = performance.now(); }
      invalidate();
    },
  };
}
