// Pure geometry for the globe (no DOM): sphere <-> screen projection, hit-testing, zoom anchoring.
// Unit vectors are [x, y, z] with x toward lon 0/lat 0, y toward lon 90E, z toward the north pole.
// A view is { lon, lat } in degrees (the point at the screen centre); a "geometry" g is { cx, cy, R }
// (screen centre and sphere radius in CSS px).

export const D2R = Math.PI / 180;
export const ZMIN = 0.8;
export const ZMAX = 12;
export const LAT_MIN = -60;
export const LAT_MAX = 75;

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const clampZoom = (z) => clamp(z, ZMIN, ZMAX);

export const vec = (lon, lat) => {
  const l = lon * D2R, p = lat * D2R, c = Math.cos(p);
  return [c * Math.cos(l), c * Math.sin(l), Math.sin(p)];
};

// Unit vector -> [lon, lat] in degrees.
export const lonLat = (v) => [Math.atan2(v[1], v[0]) / D2R, Math.asin(clamp(v[2], -1, 1)) / D2R];

export const angDeg = (a, b) =>
  Math.acos(clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1)) / D2R;

export function rotation(lon, lat) {
  return { cL: Math.cos(lon * D2R), sL: Math.sin(lon * D2R), cP: Math.cos(lat * D2R), sP: Math.sin(lat * D2R) };
}

// Orthographic projection. z > 0 means the near side. `lift` raises the point off the surface (arcs).
export function project(v, rot, g, lift = 1) {
  const { cL, sL, cP, sP } = rot;
  const u = cL * v[0] + sL * v[1], X = -sL * v[0] + cL * v[1], Y = cP * v[2] - sP * u, Z = sP * v[2] + cP * u;
  return { x: g.cx + g.R * X * lift, y: g.cy - g.R * Y * lift, z: Z, r2: (X * X + Y * Y) * lift * lift };
}

// Screen point -> unit vector under it, or null when it is off the disc.
export function unproject(p, rot, g) {
  const { cL, sL, cP, sP } = rot;
  const X = (p.x - g.cx) / g.R, Y = (g.cy - p.y) / g.R, r2 = X * X + Y * Y;
  if (r2 > 1) return null;
  const Z = Math.sqrt(1 - r2), u = cP * Z - sP * Y, vz = sP * Z + cP * Y;
  return [cL * u - sL * X, sL * u + cL * X, vz];
}

// Nearest item (x, y, z in CSS px at the CURRENT frame) within `radius` px; far-side items never hit.
export const FAR_SIDE_Z = 0.05;
export function hitTest(items, p, radius) {
  let best = null, bd = radius * radius;
  for (const h of items) {
    if (h.z <= FAR_SIDE_Z) continue;
    const d = (h.x - p.x) ** 2 + (h.y - p.y) ** 2;
    if (d < bd) { bd = d; best = h; }
  }
  return best;
}

export function slerp(a, b, t) {
  const dot = clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1), w = Math.acos(dot), s = Math.sin(w) || 1e-6;
  const ka = Math.sin((1 - t) * w) / s, kb = Math.sin(t * w) / s;
  return [a[0] * ka + b[0] * kb, a[1] * ka + b[1] * kb, a[2] * ka + b[2] * kb];
}

// Small circle of angular radius `ang` (radians) around v, as 29 unit vectors.
export function circleOn(v, ang) {
  const up = Math.abs(v[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  let e1 = [v[1] * up[2] - v[2] * up[1], v[2] * up[0] - v[0] * up[2], v[0] * up[1] - v[1] * up[0]];
  const n = Math.hypot(...e1); e1 = e1.map((x) => x / n);
  const e2 = [v[1] * e1[2] - v[2] * e1[1], v[2] * e1[0] - v[0] * e1[2], v[0] * e1[1] - v[1] * e1[0]];
  const ca = Math.cos(ang), sa = Math.sin(ang), pts = [];
  for (let i = 0; i <= 28; i++) {
    const t = (i / 28) * 2 * Math.PI, c = Math.cos(t), s = Math.sin(t);
    pts.push([0, 1, 2].map((k) => ca * v[k] + sa * (c * e1[k] + s * e2[k])));
  }
  return pts;
}

// New view that puts the geographic point v under screen point p for a sphere of radius g.R.
// Newton iteration; returns null if the point cannot be placed (near side only).
export function solveAnchor(view, v, p, g) {
  const Xs = (p.x - g.cx) / g.R, Ys = (g.cy - p.y) / g.R;
  if (Xs * Xs + Ys * Ys >= 0.97) return null;
  const lam = Math.atan2(v[1], v[0]), phi = Math.asin(clamp(v[2], -1, 1)), cphi = Math.cos(phi), sphi = Math.sin(phi);
  let l0 = view.lon * D2R, p0 = view.lat * D2R;
  for (let i = 0; i < 8; i++) {
    const dl = lam - l0, cdl = Math.cos(dl), cp0 = Math.cos(p0), sp0 = Math.sin(p0);
    const X = cphi * Math.sin(dl), Y = cp0 * sphi - sp0 * cphi * cdl, Z = sp0 * sphi + cp0 * cphi * cdl;
    if (Z <= 0.05) return null;
    l0 += (X - Xs) / Math.max(0.15, cphi * cdl);
    p0 = clamp(p0 + (Y - Ys) / Z, LAT_MIN * D2R, LAT_MAX * D2R);
  }
  return { lon: l0 / D2R, lat: p0 / D2R };
}

// Zoom from z0 to z1 (clamped) keeping the point under screen point p fixed.
// g = { cx, cy, R0 } with R0 the radius at zoom 1.
export function zoomToward(view, z0, z1, p, g) {
  const zoom = clampZoom(z1);
  const v = p && unproject(p, rotation(view.lon, view.lat), { cx: g.cx, cy: g.cy, R: g.R0 * z0 });
  const solved = v && solveAnchor(view, v, p, { cx: g.cx, cy: g.cy, R: g.R0 * zoom });
  return { zoom, lon: solved ? solved.lon : view.lon, lat: solved ? solved.lat : view.lat };
}

// View while dragging: `start` is { lon0, lat0 } captured when the drag was (re)seeded; dx, dy in px since then.
export function dragView(start, dx, dy, R) {
  const k = 57.2958 / R;
  return { lon: start.lon0 - dx * k, lat: clamp(start.lat0 + dy * k, LAT_MIN, LAT_MAX) };
}
