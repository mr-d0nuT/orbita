// Órbita · globe («Astrolabio»): a dotted 3D globe on Canvas 2D, ported from design/direccion-a.html.
// Real Natural Earth data (vendor/world-atlas + d3-geo + topojson-client); countries-110m for the default
// view, countries-50m fetched lazily once the user zooms in past ~3x.
//
//   const g = mountGlobe(el, { reducedMotion, onSelect: (cc) => {}, home: 'ES' });
//   g.update(points /* {cc, weight}[] */, { from: 'ES', to: 'DE' }, pulses /* cc[] */);
//   g.center();      // back to `home`, zoom 1
//   g.flourish();    // one-time «connected» effect along the current arc
//   g.zoomBy(1.6);   // the +/- buttons (1.6 and 1/1.6)
//   g.destroy();
//
// Options: { centerOn: element } centres the globe on that element's rectangle instead of on `el` (el is then a full-viewport layer
// behind the panels; gestures only reach it where nothing covers it).
// Options: { debug: true } adds g._debug() (camera, drawn points, draw counter); test-only, never set it in the app.
//
// `el` is the globe area: it must have a size; the canvas fills it (el becomes position:relative if static).
// Taps, drags, wheel, pinch and keys on `el` are handled here, except on real controls inside it
// (button, a, input, ...). Overlay elements are the UI's concern.
//
// Theme: CSS custom properties are read from <html> whenever the theme can change (data-theme/class/style
// mutations, prefers-color-scheme, reduced-motion toggles at mount). Defaults are the light values.
//   --g-sea-1 #FFFFFF / dark #20252F   sphere highlight        --g-land #2E3139 / #E2DED5   land dots, coast
//   --g-sea-2 #E2DDD2 / dark #0B0D11   sphere shadow           --g-grid rgba(21,23,28,.075) / rgba(238,235,228,.06)
//   --g-limb  rgba(21,23,28,.16) / rgba(147,165,255,.22)       --g-glow rgba(43,70,212,.10) / rgba(147,165,255,.16)
//   --accent  #2B46D4 / #93A5FF  servers, arc, pulses          --ink #15171C / #EEEBE4      TÚ marker, hover label
//   --ink-2 #575B65 / #A3A7B0, --ink-3 #8A8E97 / #6F737D      servers without answers      --bg #F3F1EC / #0D0F13 label halo,
//   and light/dark detection                                   --sans  system font stack for labels
//
// Rendering notes: devicePixelRatio is honoured up to 2; the loop stops while the tab is hidden; with
// reducedMotion there is no sway, no pulse animation and the arc is static (redraws only on change).

import { CENTROIDS, countryName } from '../shared/geo.js';
import { geoOrthographic, geoPath } from '../../vendor/d3-geo/d3-geo.js';
import { loadWorld, countryAt, buildLandMask } from './globe-data.js';
import {
  D2R, ZMIN, ZMAX, clamp, clampZoom, vec, lonLat, angDeg, rotation, project, unproject,
  hitTest, slerp, circleOn, solveAnchor, zoomToward, dragView,
} from './globe-math.js';

const TAU = Math.PI * 2;
const FLO_MS = 2600;   // one-time «connected» flourish: light packet along the arc, then 3 ripples at the destination
const URL_110 = new URL('../../vendor/world-atlas/countries-110m.json', import.meta.url);
const URL_50 = new URL('../../vendor/world-atlas/countries-50m.json', import.meta.url);
const CONTROLS = 'button, a, input, label, summary, select, textarea';
const STEPS = [2.0, 1.75, 1.5, 1.3, 1.05, 0.85, 0.68, 0.55, 0.45, 0.36, 0.3, 0.25];
const GRATICULE = [];
for (let lo = -180; lo < 180; lo += 20) { const pts = []; for (let la = -88; la <= 88; la += 4) pts.push(vec(lo, la)); GRATICULE.push(pts); }
for (let la = -60; la <= 60; la += 20) { const pts = []; for (let lo = -180; lo <= 180; lo += 4) pts.push(vec(lo, la)); GRATICULE.push(pts); }
const lerp = (a, b, k) => a + (b - a) * k;
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOut = (t) => 1 - Math.pow(1 - t, 3);

const DEFAULTS = {
  '--g-sea-1': '#FFFFFF', '--g-sea-2': '#E2DDD2', '--g-land': '#2E3139', '--g-grid': 'rgba(21,23,28,.075)',
  '--g-limb': 'rgba(21,23,28,.16)', '--g-glow': 'rgba(43,70,212,.10)', '--accent': '#2B46D4', '--ink': '#15171C',
  '--ink-2': '#575B65', '--ink-3': '#8A8E97', '--bg': '#F3F1EC', '--sans': 'system-ui, sans-serif',
};

function parseCol(c) {
  c = c.trim();
  if (c[0] === '#') {
    let h = c.slice(1);
    if (h.length === 3) h = h.split('').map((x) => x + x).join('');
    const n = parseInt(h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const m = c.match(/[\d.]+/g);
  return m ? m.slice(0, 3).map(Number) : [0, 0, 0];
}
const rgba = (rgb, a) => `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`;

export function mountGlobe(el, { reducedMotion = false, onSelect = () => {}, home = null, debug = false, centerOn = null } = {}) {
  const rm = !!reducedMotion;
  const ac = new AbortController();
  const sig = { signal: ac.signal };
  const root = document.documentElement;

  const prevPos = el.style.position, prevTouch = el.style.touchAction, prevSel = el.style.userSelect;
  const prevTab = el.getAttribute('tabindex');
  if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
  el.style.touchAction = 'none'; el.style.userSelect = 'none'; el.style.webkitUserSelect = 'none';
  if (prevTab === null) el.setAttribute('tabindex', '0');
  const cv = document.createElement('canvas');
  cv.setAttribute('aria-hidden', 'true');
  cv.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;display:block;pointer-events:none';
  el.prepend(cv);
  const gx = cv.getContext('2d');

  // ---------- data ----------
  let world = null, world50 = null, loading50 = false, isLand = null;
  const dotSets = new Map();
  let points = [], byCC = new Map(), arc = { from: null, to: null }, pulseList = [];

  loadWorld(URL_110).then((w) => {
    world = w; isLand = buildLandMask(w, 4); dotSets.clear(); invalidate();
  }).catch(() => { /* the globe still works without land: points, arc and grid */ });

  function load50() {
    loading50 = true;
    loadWorld(URL_50).then((w) => {
      if (destroyed) return;
      world50 = w; isLand = buildLandMask(w, 8); dotSets.clear(); invalidate();
    }).catch(() => { loading50 = false; retry50At = performance.now() + 60000; /* back off: no retry for 60 s */ });
  }

  function dotsFor(st) {
    if (dotSets.has(st)) return dotSets.get(st);
    const out = []; let row = 0;
    for (let lat = -56; lat <= 82; lat += st, row++) {
      const cl = Math.cos(lat * D2R), step = st / Math.max(cl, 0.18), off = (row % 2) * step / 2;
      for (let lon = -180 + off; lon < 180; lon += step) if (isLand(lon, lat)) { const v = vec(lon, lat); out.push(v[0], v[1], v[2]); }
    }
    const f = new Float32Array(out); dotSets.set(st, f); return f;
  }
  const stepFor = (Rz) => {
    const t = (Rz < 260 ? 4.5 : 5.4) / (Rz * D2R); let best = STEPS[0];
    for (const s of STEPS) if (Math.abs(Math.log(s / t)) < Math.abs(Math.log(best / t))) best = s;
    return best;
  };

  // ---------- theme ----------
  let COL = {};
  function readColors() {
    const cs = getComputedStyle(root), v = (n) => cs.getPropertyValue(n).trim() || DEFAULTS[n];
    COL = {
      sea1: v('--g-sea-1'), sea2: v('--g-sea-2'), land: v('--g-land'), grid: v('--g-grid'), limb: v('--g-limb'),
      glow: v('--g-glow'), accent: v('--accent'), ink: v('--ink'), ink2: v('--ink-2'), ink3: v('--ink-3'),
      bg: v('--bg'), sans: v('--sans'),
    };
    for (const k of ['accent', 'bg', 'ink', 'ink2', 'ink3']) COL[k + 'RGB'] = parseCol(COL[k]);
    COL.dark = COL.bgRGB[0] + COL.bgRGB[1] + COL.bgRGB[2] < 200;
    invalidate();
  }

  // ---------- view state ----------
  let W = 0, H = 0, DPR = 1, R0 = 200, RZ = 200, GC = { x: 0, y: 0 };
  const view = { lon: 0, lat: 20, tLon: 0, tLat: 20 };
  const ctl = { user: false, zoom: 1, tZoom: 1, vx: 0, drag: null, hover: null, press: null, anchor: null };
  let rot = rotation(0, 20);
  let hits = [], dirty = true, sel0 = -1e9, flo0 = -1e9, raf = 0, destroyed = false, onscreen = true, drawCount = 0;
  let retry50At = 0, lastPtrType = 'mouse';
  function invalidate() { dirty = true; start(); }
  const homeCC = () => (home && CENTROIDS[home] ? home : arc.from && CENTROIDS[arc.from] ? arc.from : null);
  const vOf = (cc) => (cc && CENTROIDS[cc] ? vec(CENTROIDS[cc][1], CENTROIDS[cc][0]) : null);

  function layout() {
    const r = el.getBoundingClientRect();
    DPR = Math.min(2, window.devicePixelRatio || 1);
    W = r.width; H = r.height;
    cv.width = Math.max(1, Math.round(W * DPR)); cv.height = Math.max(1, Math.round(H * DPR));
    GC = { x: W / 2, y: H / 2 };
    R0 = clamp(Math.min(W / 2 - 14, H / 2 - 10), 40, 460);
    if (centerOn) {
      // full-bleed layer: the globe is centred on the `centerOn` rectangle (the free space between the panels) and may be
      // bigger than it, so it slides under the header and the dock (design/direccion-a.html)
      const f = centerOn.getBoundingClientRect();
      GC = { x: f.left - r.left + f.width / 2, y: f.top - r.top + f.height / 2 };
      const fit = Math.min(f.width / 2 - 14, f.height / 2 - 10);
      const wide = matchMedia('(min-width:900px) and (min-aspect-ratio:6/5)').matches;
      R0 = wide ? clamp(fit, 150, 430) : clamp(Math.max(fit, Math.min(W * 0.4, 150)), 120, 330);
    }
    if (!ctl.user) aim(true);
    invalidate();
  }

  // Where the camera rests: the midpoint of "you" and the destination when close, else the destination;
  // `goHome` (centre button) puts the user's own country in the middle.
  function aim(jump, goHome) {
    const hc = homeCC(), to = arc.to && CENTROIDS[arc.to] ? arc.to : null;
    let tgt = null;
    if (goHome || !to) tgt = hc && CENTROIDS[hc];
    else if (hc && angDeg(vOf(hc), vOf(to)) < 45) tgt = [(CENTROIDS[hc][0] + CENTROIDS[to][0]) / 2, (CENTROIDS[hc][1] + CENTROIDS[to][1]) / 2];
    else tgt = CENTROIDS[to];
    if (!tgt) return;
    let tl = tgt[1]; while (tl - view.lon > 180) tl -= 360; while (tl - view.lon < -180) tl += 360;
    view.tLon = tl; view.tLat = clamp(tgt[0] - 6, -55, 65);
    if (jump || rm) { view.lon = view.tLon; view.lat = view.tLat; }
    invalidate();
  }

  const GEO = { cx: 0, cy: 0, R: 0 };
  const geom = () => { GEO.cx = GC.x; GEO.cy = GC.y; GEO.R = RZ; return GEO; };
  const P = (v, lift = 1) => project(v, rot, geom(), lift);

  function strokeSphere(pts, ctx) {
    let pen = false;
    for (const q of pts) { const p = P(q); if (p.z > 0) { pen ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); pen = true; } else pen = false; }
  }
  function label(ctx, txt, x, y, col, align = 'left', weight = 600, size = 10.5) {
    ctx.font = `${weight} ${size}px ${COL.sans}`;
    ctx.textAlign = align; ctx.textBaseline = 'middle';
    ctx.lineWidth = 4; ctx.lineJoin = 'round'; ctx.strokeStyle = rgba(COL.bgRGB, 0.88); ctx.strokeText(txt, x, y);
    ctx.fillStyle = col; ctx.fillText(txt, x, y);
  }
  const hashCC = (cc) => (cc.charCodeAt(0) * 31 + cc.charCodeAt(1) * 17) % 1500;
  const srvText = (n) => (n === 1 ? '1 servidor' : `${n} servidores`);

  // ---------- drawing ----------
  let ortho = null, geoPathCtx = null;
  function drawGeo(ctx, now) {
    const w = world50 || world; if (!w) return;
    ortho = ortho || geoOrthographic().clipAngle(90).precision(0.6);
    ortho.translate([GC.x, GC.y]).scale(RZ).rotate([-(view.lon + sway(now)), -view.lat]).clipExtent([[-4, -4], [W + 4, H + 4]]);
    geoPathCtx = geoPathCtx || geoPath(ortho, ctx);
    geoPathCtx.projection(ortho).context(ctx);
    const a = clamp((ctl.zoom - 2.2) / 3, 0, 1);
    ctx.strokeStyle = COL.land; ctx.lineWidth = 1; ctx.lineJoin = 'round';
    ctx.globalAlpha = a * (COL.dark ? 0.3 : 0.26); ctx.beginPath(); geoPathCtx(w.land); ctx.stroke();
    ctx.globalAlpha = a * (COL.dark ? 0.2 : 0.17); ctx.lineWidth = 0.7; ctx.beginPath(); geoPathCtx(w.borders); ctx.stroke();
    ctx.globalAlpha = 1;
  }
  const ambient = () => !rm && !destroyed && !!(arc.from && arc.to || pulseList.length);
  const sway = (now) => (ambient() && !ctl.user ? Math.sin(now / 7000) * 5 : 0);
  // true while something moves and needs full-rate frames (everything else idles at 0 fps or the 30 fps ambient cap)
  const moving = (now) => !!ctl.drag || ctl.zoom !== ctl.tZoom || !!ctl.anchor || (!rm && Math.abs(ctl.vx) > 2e-4)
    || Math.abs(view.tLon - view.lon) > 1e-3 || Math.abs(view.tLat - view.lat) > 1e-3 || (!rm && now - sel0 < 1200) || (!rm && now - flo0 < FLO_MS);

  function draw(now, dt) {
    const ctx = gx; drawCount++;
    ctl.zoom += (ctl.tZoom - ctl.zoom) * (rm ? 1 : 1 - Math.exp(-dt / 120));
    if (Math.abs(ctl.tZoom - ctl.zoom) < 1e-3) ctl.zoom = ctl.tZoom;
    RZ = R0 * ctl.zoom;
    if (ctl.tZoom > 3 && !loading50 && !world50 && now >= retry50At) load50();
    if (!ctl.drag && Math.abs(ctl.vx) > 2e-4 && !rm) { view.lon += ctl.vx * dt; view.tLon = view.lon; ctl.vx *= Math.exp(-dt / 450); }
    if (!ctl.drag) { const k = rm ? 1 : 1 - Math.exp(-dt / 420); view.lon += (view.tLon - view.lon) * k; view.lat += (view.tLat - view.lat) * k; }
    if (ctl.anchor) { applyAnchor(ctl.anchor); if (ctl.zoom === ctl.tZoom) ctl.anchor = null; }
    if (Math.abs(view.lon) > 540) { const w = Math.round(view.lon / 360) * 360; view.lon -= w; view.tLon -= w; }
    const sw = sway(now);
    rot = rotation(view.lon + sw, view.lat);

    ctx.setTransform(DPR, 0, 0, DPR, 0, 0); ctx.clearRect(0, 0, W, H);
    const cx = GC.x, cy = GC.y;
    let g = ctx.createRadialGradient(cx, cy, RZ * 0.96, cx, cy, RZ * 1.16);
    g.addColorStop(0, COL.glow); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, RZ * 1.16, 0, TAU); ctx.fill();
    g = ctx.createRadialGradient(cx - RZ * 0.36, cy - RZ * 0.44, RZ * 0.04, cx, cy, RZ * 1.02);
    g.addColorStop(0, COL.sea1); g.addColorStop(1, COL.sea2);
    ctx.beginPath(); ctx.arc(cx, cy, RZ, 0, TAU); ctx.fillStyle = g; ctx.fill();
    // graticule
    ctx.beginPath(); ctx.lineWidth = 1; ctx.strokeStyle = COL.grid;
    for (const pts of GRATICULE) strokeSphere(pts, ctx);
    ctx.stroke();
    // land dots
    if (isLand) {
      const st = stepFor(RZ), DOTS = dotsFor(st), spacing = RZ * st * D2R;
      const base = clamp(spacing * 0.25, 0.8, 2.3), paths = [new Path2D(), new Path2D(), new Path2D()];
      const { cL, sL, cP, sP } = rot;
      for (let i = 0; i < DOTS.length; i += 3) {
        const x = DOTS[i], y = DOTS[i + 1], z = DOTS[i + 2], u = cL * x + sL * y, Z = sP * z + cP * u;
        if (Z <= 0.03) continue;
        const px = cx + RZ * (-sL * x + cL * y), py = cy - RZ * (cP * z - sP * u);
        if (py < -4 || py > H + 4 || px < -4 || px > W + 4) continue;
        const r = base * (0.45 + 0.55 * Z), b = Z < 0.3 ? 0 : Z < 0.62 ? 1 : 2;
        paths[b].moveTo(px + r, py); paths[b].arc(px, py, r, 0, TAU);
      }
      ctx.fillStyle = COL.land;
      (COL.dark ? [0.2, 0.38, 0.58] : [0.16, 0.3, 0.46]).forEach((a, i) => { ctx.globalAlpha = a; ctx.fill(paths[i]); });
      ctx.globalAlpha = 1;
    }
    if (ctl.zoom > 2.2) drawGeo(ctx, now);
    // limb and astrolabe ring
    ctx.beginPath(); ctx.arc(cx, cy, RZ, 0, TAU); ctx.strokeStyle = COL.limb; ctx.lineWidth = 1; ctx.stroke();
    const rr = RZ * 1.045; ctx.beginPath(); ctx.arc(cx, cy, rr, 0, TAU); ctx.strokeStyle = COL.grid; ctx.stroke();
    ctx.beginPath();
    const rt = -(view.lon + sw) * D2R;
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * TAU + rt, L = i % 6 === 0 ? 9 : 4, ca = Math.cos(a), sa = Math.sin(a);
      ctx.moveTo(cx + ca * rr, cy + sa * rr); ctx.lineTo(cx + ca * (rr + L), cy + sa * (rr + L));
    }
    ctx.strokeStyle = COL.limb; ctx.stroke();

    // servers: every drawn point is hittable (current projected CSS px)
    hits = [];
    const ms = 2.6; // screen px, independent of zoom
    for (const s of points) {
      const p = P(s.v); if (p.z <= 0.05 || p.x < 0 || p.x > W || p.y < 0 || p.y > H) continue;
      hits.push({ cc: s.cc, x: p.x, y: p.y, z: p.z });
      const k = s.k, isT = s.cc === arc.to;
      ctx.beginPath(); ctx.arc(p.x, p.y, ms * (0.75 + 0.45 * k) * (0.6 + 0.4 * p.z) * (isT ? 1.15 : 1), 0, TAU);
      ctx.fillStyle = s.weight > 0 ? COL.accent : COL.ink3;
      ctx.globalAlpha = s.weight > 0 ? 0.6 + 0.35 * k : 0.5; ctx.fill(); ctx.globalAlpha = 1;
    }
    // probing pulses
    for (const cc of pulseList) {
      const v = vOf(cc); if (!v) continue;
      const age = rm ? 0.4 : ((now + hashCC(cc)) % 1500) / 1500;
      const ang = (0.4 + 3.8 * easeOut(age)) * D2R / Math.pow(ctl.zoom, 0.85);
      ctx.beginPath(); strokeSphere(circleOn(v, ang), ctx);
      ctx.strokeStyle = rgba(COL.accentRGB, rm ? 0.55 : (1 - age) * 0.9); ctx.lineWidth = 1.4; ctx.stroke();
    }
    // arc you -> destination (re-drawn whenever the destination changes)
    const fv = vOf(arc.from), tv = vOf(arc.to);
    if (fv && tv) {
      const N = 72, w = angDeg(fv, tv) * D2R, lift = 0.03 + 0.22 * w / Math.PI;
      const prog = rm ? 1 : easeInOut(clamp((now - sel0) / 900, 0, 1));
      const pts = [];
      for (let i = 0; i <= N; i++) { const t = i / N; pts.push(P(slerp(fv, tv, t), 1 + lift * Math.sin(Math.PI * t))); }
      const vis = (p) => p.z > 0 || p.r2 > 1, col = COL.accentRGB;
      ctx.lineCap = 'round';
      if (prog >= 1) { ctx.setLineDash([1.5, 5]); ctx.lineWidth = 1.8; } else { ctx.setLineDash([]); ctx.lineWidth = 2; }
      ctx.strokeStyle = rgba(col, 0.9);
      ctx.beginPath(); let pen = false;
      for (let i = 0, lim = Math.round(N * prog); i <= lim; i++) { const p = pts[i]; if (vis(p)) { pen ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); pen = true; } else pen = false; }
      ctx.stroke(); ctx.setLineDash([]);
      if (!rm) {
        const per = 3400, drawing = prog < 1;
        for (const off of drawing ? [0] : [0, 0.5]) {
          const t = drawing ? prog : (((now % per) / per) + off) % 1, hp = pts[Math.round(t * N)];
          if (hp && vis(hp)) {
            const gl = ctx.createRadialGradient(hp.x, hp.y, 0, hp.x, hp.y, drawing ? 13 : 10);
            gl.addColorStop(0, rgba(col, 0.95)); gl.addColorStop(1, rgba(col, 0));
            ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(hp.x, hp.y, drawing ? 13 : 10, 0, TAU); ctx.fill();
          }
        }
      }
    }
    // one-time flourish after connecting: a packet of light runs the arc and bursts into 3 ripples at the destination
    if (fv && tv && !rm && now - flo0 < FLO_MS) {
      const age = now - flo0, N = 72, w = angDeg(fv, tv) * D2R, lift = 0.03 + 0.22 * w / Math.PI, RUN = 1300;
      const at = (t) => P(slerp(fv, tv, t), 1 + lift * Math.sin(Math.PI * t));
      if (age < RUN) {
        const k = easeInOut(age / RUN);
        for (let j = 10; j >= 0; j--) {
          const q = at(Math.max(0, k - j * 0.012)); if (!(q.z > 0 || q.r2 > 1)) continue;
          ctx.beginPath(); ctx.arc(q.x, q.y, (j === 0 ? 4.2 : 3.2) * (1 - j / 12), 0, TAU);
          ctx.fillStyle = j === 0 ? '#FFFFFF' : rgba(COL.accentRGB, 0.6 * (1 - j / 11)); ctx.fill();
        }
        const hp = at(k);
        if (hp.z > 0 || hp.r2 > 1) { const gl = ctx.createRadialGradient(hp.x, hp.y, 0, hp.x, hp.y, 16); gl.addColorStop(0, rgba(COL.accentRGB, 0.9)); gl.addColorStop(1, rgba(COL.accentRGB, 0)); ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(hp.x, hp.y, 16, 0, TAU); ctx.fill(); }
      }
      for (let i = 0; i < 3; i++) {
        const a = (age - RUN - i * 180) / 900; if (a <= 0 || a >= 1) continue;
        ctx.beginPath(); strokeSphere(circleOn(tv, (0.6 + 6.5 * easeOut(a)) * D2R / Math.pow(ctl.zoom, 0.85)), ctx);
        ctx.strokeStyle = rgba(COL.accentRGB, (1 - a) * 0.85); ctx.lineWidth = 2 * (1 - a) + 0.6; ctx.stroke();
      }
    }
    // destination
    if (tv) {
      const tp = P(tv);
      if (tp.z > 0) {
        const br = rm ? 0 : Math.sin(now / 500) * 0.5 + 0.5, pop = 1 + 1.4 * (1 - (rm ? 1 : easeOut(clamp((now - sel0 - 500) / 600, 0, 1))));
        ctx.beginPath(); ctx.arc(tp.x, tp.y, 3.6 * pop, 0, TAU); ctx.fillStyle = COL.accent; ctx.fill();
        ctx.beginPath(); ctx.arc(tp.x, tp.y, (8 + br * 3) * pop, 0, TAU); ctx.strokeStyle = rgba(COL.accentRGB, 0.35 + 0.2 * (1 - br)); ctx.lineWidth = 1.3; ctx.stroke();
        label(ctx, countryName(arc.to), tp.x + 14, tp.y - 1, COL.accent, 'left', 650, 11);
      }
    }
    // TÚ
    if (fv) {
      const hp = P(fv);
      if (hp.z > 0) {
        ctx.beginPath(); ctx.arc(hp.x, hp.y, 5.5, 0, TAU); ctx.strokeStyle = COL.ink; ctx.lineWidth = 1.5; ctx.stroke();
        ctx.beginPath(); ctx.arc(hp.x, hp.y, 2, 0, TAU); ctx.fillStyle = COL.ink; ctx.fill();
        label(ctx, 'TÚ', hp.x - 11, hp.y + 1, COL.ink, 'right', 700, 10.5);
      }
    }
    // hover / pressed
    const hv = ctl.press || ctl.hover, hs = hv && byCC.get(hv.cc);
    if (hs) {
      const p = P(hs.v);
      if (p.z > 0.05) {
        const pressed = !!ctl.press;
        ctx.beginPath(); ctx.arc(p.x, p.y, pressed ? 15 : 11, 0, TAU);
        ctx.fillStyle = rgba(COL.accentRGB, pressed ? 0.18 : 0.1); ctx.fill();
        ctx.strokeStyle = rgba(COL.accentRGB, 0.9); ctx.lineWidth = 1.5; ctx.stroke();
        label(ctx, `${countryName(hs.cc)} · ${srvText(hs.weight)}`, clamp(p.x, 70, W - 70), Math.max(10, p.y - 22), COL.ink, 'center', 650, 11.5);
      }
    }
  }

  // ---------- interaction ----------
  function applyAnchor(a) {
    const s = solveAnchor(view, a.v, a.p, geom());
    if (s) { view.lon = view.tLon = s.lon; view.lat = view.tLat = s.lat; }
  }
  function zoomTo(z, p) {
    ctl.tZoom = clampZoom(z);
    const v = p && unproject(p, rot, geom());
    ctl.anchor = v ? { v, p } : null;
    if (v) ctl.user = true;
    ctl.vx = 0;
    if (rm) {
      const out = zoomToward(view, ctl.zoom, ctl.tZoom, v ? p : null, { cx: GC.x, cy: GC.y, R0 });
      ctl.zoom = out.zoom; RZ = R0 * ctl.zoom; view.lon = view.tLon = out.lon; view.lat = view.tLat = out.lat; ctl.anchor = null;
      rot = rotation(view.lon, view.lat);
    }
    invalidate();
  }

  const ptrs = new Map(); let pinch = null, lastTap = null;
  const local = (e) => { const r = el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const hitAt = (p, rad) => hitTest(hits, p, rad);
  const radiusFor = (type) => (type === 'mouse' ? 16 : 24);

  // If the country is on the far side or near the limb, turn the globe toward it (only after the user moved it).
  function bringIntoView(cc) {
    const v = vOf(cc), p = v && P(v);
    if (!p || (p.z >= 0.2 && p.r2 <= 0.8)) return;
    const [la, lo] = CENTROIDS[cc]; let tl = lo;
    while (tl - view.lon > 180) tl -= 360; while (tl - view.lon < -180) tl += 360;
    view.tLon = tl; view.tLat = clamp(la - 6, -55, 65); ctl.vx = 0;
    if (rm) { view.lon = view.tLon; view.lat = view.tLat; }
  }
  function selectCC(cc) {
    if (ctl.user) bringIntoView(cc);
    onSelect(cc);
  }
  function tapAt(p, type) {
    const h = hitAt(p, radiusFor(type));
    if (h) return selectCC(h.cc);
    const v = unproject(p, rot, geom()); if (!v) return;
    const [lo, la] = lonLat(v);
    const w = world50 || world, cc = w && countryAt(w, lo, la);
    if (cc && byCC.has(cc)) return selectCC(cc);
    let best = null, bd = 7;
    for (const s of points) { const d = angDeg(v, s.v); if (d < bd) { bd = d; best = s.cc; } }
    if (best) selectCC(best);
  }

  el.addEventListener('pointerdown', (e) => {
    if (e.target.closest(CONTROLS) || e.button > 0) return;
    lastPtrType = e.pointerType;
    try { el.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 1) {
      ctl.drag = { x0: e.clientX, y0: e.clientY, lon0: view.lon, lat0: view.lat, moved: false, lastX: e.clientX, lastT: performance.now(), touch: e.pointerType !== 'mouse' };
      ctl.vx = 0; ctl.anchor = null; ctl.press = hitAt(local(e), radiusFor(e.pointerType));
      if (unproject(local(e), rot, geom())) el.style.cursor = 'grabbing';
    } else if (ptrs.size === 2) {
      const [a, b] = [...ptrs.values()], r = el.getBoundingClientRect();
      const mid = { x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top };
      pinch = { d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, z0: ctl.tZoom, v: unproject(mid, rot, geom()) };
      if (ctl.drag) ctl.drag.moved = true; ctl.press = null;
    }
    invalidate();
  }, sig);
  el.addEventListener('pointermove', (e) => {
    if (ptrs.has(e.pointerId)) ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && ptrs.size >= 2) {
      const [a, b] = [...ptrs.values()], r = el.getBoundingClientRect();
      const mid = { x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top };
      ctl.tZoom = ctl.zoom = clampZoom(pinch.z0 * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d0);
      RZ = R0 * ctl.zoom;
      if (pinch.v) { ctl.user = true; applyAnchor({ v: pinch.v, p: mid }); rot = rotation(view.lon, view.lat); }
      invalidate(); return;
    }
    const g = ctl.drag;
    if (g && ptrs.has(e.pointerId)) {
      const dx = e.clientX - g.x0, dy = e.clientY - g.y0;
      if (!g.moved && Math.hypot(dx, dy) > (g.touch ? 9 : 5)) { g.moved = true; ctl.press = null; ctl.user = true; el.style.cursor = 'grabbing'; }
      if (g.moved) {
        const k = 57.2958 / RZ, t = performance.now(), dtm = Math.max(8, t - g.lastT), vmax = 1.1 * k;
        const dv = dragView(g, dx, dy, RZ); view.lon = dv.lon; view.lat = dv.lat; view.tLon = view.lon; view.tLat = view.lat;
        ctl.vx = clamp(lerp(ctl.vx, -(e.clientX - g.lastX) * k / dtm, 0.6), -vmax, vmax); g.lastX = e.clientX; g.lastT = t; invalidate();
      }
      return;
    }
    if (e.pointerType === 'mouse') {
      const onControl = e.target.closest(CONTROLS), p = local(e), h = onControl ? null : hitAt(p, 16);
      if ((h && h.cc) !== (ctl.hover && ctl.hover.cc)) { ctl.hover = h; invalidate(); }
      el.style.cursor = onControl ? '' : h ? 'pointer' : unproject(p, rot, geom()) ? 'grab' : '';
    }
  }, sig);
  function endPtr(e) {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.delete(e.pointerId);
    if (pinch) {
      if (ptrs.size < 2) pinch = null;
      if (ptrs.size === 0) { ctl.drag = null; el.style.cursor = ''; }
      else if (ptrs.size === 1) { // one finger left: continue dragging from where it is now, not from the old touch start
        const [rp] = [...ptrs.values()];
        ctl.drag = { x0: rp.x, y0: rp.y, lon0: view.lon, lat0: view.lat, moved: true, lastX: rp.x, lastT: performance.now(), touch: true };
      }
      ctl.press = null; invalidate(); return;
    }
    const g = ctl.drag; ctl.drag = null; el.style.cursor = '';
    if (g && !g.moved && e.type === 'pointerup') {
      const p = local(e), t = performance.now();
      if (e.pointerType !== 'mouse' && lastTap && t - lastTap.t < 320 && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < 30) { zoomTo(ctl.tZoom * 2, p); lastTap = null; }
      else { tapAt(p, e.pointerType); lastTap = { t, x: p.x, y: p.y }; }
    } else if (g && g.moved && performance.now() - g.lastT > 90) ctl.vx = 0;
    ctl.press = null; invalidate();
  }
  el.addEventListener('pointerup', endPtr, sig);
  el.addEventListener('pointercancel', endPtr, sig);
  el.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && ctl.hover) { ctl.hover = null; el.style.cursor = ''; invalidate(); } }, sig);
  el.addEventListener('dblclick', (e) => { if (e.target.closest(CONTROLS) || lastPtrType !== 'mouse') return; const p = local(e); if (unproject(p, rot, geom())) zoomTo(ctl.tZoom * 2, p); }, sig);
  el.addEventListener('wheel', (e) => {
    if (e.target.closest(CONTROLS)) return;
    e.preventDefault();
    const d = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    zoomTo(ctl.tZoom * Math.exp(-d * (e.ctrlKey ? 0.012 : 0.0022)), local(e));
  }, { passive: false, signal: ac.signal });
  el.addEventListener('keydown', (e) => {
    if (e.target !== el) return;
    const k = 57.2958 / RZ * 30;
    if (e.key === 'ArrowLeft') { ctl.user = true; view.tLon += k; } else if (e.key === 'ArrowRight') { ctl.user = true; view.tLon -= k; }
    else if (e.key === 'ArrowUp') { ctl.user = true; view.tLat = clamp(view.tLat - k, -60, 75); } else if (e.key === 'ArrowDown') { ctl.user = true; view.tLat = clamp(view.tLat + k, -60, 75); }
    else if (e.key === '+' || e.key === '=') zoomTo(ctl.tZoom * 1.6); else if (e.key === '-') zoomTo(ctl.tZoom / 1.6);
    else return;
    e.preventDefault(); if (rm) { view.lon = view.tLon; view.lat = view.tLat; } invalidate();
  }, sig);

  // ---------- loop, observers ----------
  // Frames are scheduled only when needed: after a change (dirty), while something moves (full rate),
  // or for ambient animation (arc light, pulses, sway) capped at ~30 fps. Idle = no rAF at all.
  let lastDraw = 0;
  function frame() {
    raf = 0; if (destroyed || document.hidden || !onscreen) return;
    const now = performance.now();
    if (Math.min(2, window.devicePixelRatio || 1) !== DPR) layout();
    const fast = dirty || moving(now), slow = ambient();
    if (fast || (slow && now - lastDraw >= 32)) {
      const dt = Math.min(64, now - (lastDraw || now - 16)); lastDraw = now; dirty = false;
      draw(now, dt);
    }
    if (dirty || moving(performance.now()) || slow) raf = requestAnimationFrame(frame);
  }
  function start() { if (!raf && !destroyed && !document.hidden && onscreen) raf = requestAnimationFrame(frame); }
  document.addEventListener('visibilitychange', () => { if (document.hidden) { cancelAnimationFrame(raf); raf = 0; } else { lastDraw = 0; invalidate(); } }, sig);
  const io = typeof IntersectionObserver === 'function' ? new IntersectionObserver((es) => {
    onscreen = es[es.length - 1].isIntersecting;
    if (onscreen) { lastDraw = 0; invalidate(); } else { cancelAnimationFrame(raf); raf = 0; }
  }) : null;
  if (io) io.observe(el);
  const ro = new ResizeObserver(() => layout()); ro.observe(el); if (centerOn) ro.observe(centerOn);
  const mo = new MutationObserver(readColors);
  for (const n of [root, document.body]) if (n) mo.observe(n, { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', readColors, sig);

  readColors();
  const hc0 = CENTROIDS[home];
  if (hc0) { view.lon = view.tLon = hc0[1]; view.lat = view.tLat = clamp(hc0[0] - 6, -55, 65); }
  layout();
  invalidate();

  return {
    update(pts = [], a = {}, pulses = []) {
      points = []; byCC = new Map();
      const seen = new Set();
      for (const p of pts) {
        const cc = p && String(p.cc || '').toUpperCase();
        if (!cc || seen.has(cc) || !CENTROIDS[cc]) continue;
        seen.add(cc);
        const weight = Math.max(0, Number(p.weight) || 0);
        const s = { cc, weight, v: vOf(cc), k: Math.min(1, Math.log2(1 + weight) / Math.log2(17)) };
        points.push(s); byCC.set(cc, s);
      }
      const prevTo = arc.to, prevFrom = arc.from;
      arc = { from: a.from || null, to: a.to || null };
      pulseList = (pulses || []).map((c) => String(c).toUpperCase()).filter((c) => CENTROIDS[c]);
      if (ctl.hover && !byCC.has(ctl.hover.cc)) ctl.hover = null;
      if (arc.to !== prevTo) sel0 = performance.now();
      if (arc.to !== prevTo || arc.from !== prevFrom) { if (!ctl.user) aim(!prevTo && !prevFrom); else if (arc.to) bringIntoView(arc.to); }
      invalidate();
    },
    // «connected» flourish (no-op with reducedMotion): packet along the arc + ripples at the destination
    flourish() { if (!rm) { flo0 = performance.now(); invalidate(); } },
    center() {
      ctl.user = false; ctl.vx = 0; ctl.anchor = null; ctl.tZoom = 1; if (rm) ctl.zoom = 1;
      aim(false, true);
    },
    zoomBy(factor) { zoomTo(ctl.tZoom * factor); },
    destroy() {
      destroyed = true; cancelAnimationFrame(raf); raf = 0;
      ac.abort(); ro.disconnect(); mo.disconnect(); if (io) io.disconnect();
      cv.remove();
      el.style.position = prevPos; el.style.touchAction = prevTouch; el.style.userSelect = prevSel; el.style.webkitUserSelect = '';
      el.style.cursor = '';
      if (prevTab === null) el.removeAttribute('tabindex');
    },
    // Test hook, only with { debug: true } (not part of the UI contract): drawn, hittable points in viewport coordinates + camera + projection helpers.
    ...(debug ? { _debug() {
      const r = el.getBoundingClientRect();
      return { points: hits.map((h) => ({ cc: h.cc, x: h.x + r.left, y: h.y + r.top, z: h.z })), zoom: ctl.zoom, tZoom: ctl.tZoom, R: RZ, R0, view: { ...view }, rect: r, project: (lon, lat) => { const q = P(vec(lon, lat)); return { x: q.x + r.left, y: q.y + r.top, z: q.z }; }, unproject: (x, y) => unproject({ x: x - r.left, y: y - r.top }, rot, geom()), hasWorld: !!world, has50: !!world50, draws: drawCount, raf: !!raf, ZMIN, ZMAX };
    } } : {}),
  };
}
