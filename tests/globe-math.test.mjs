import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ZMIN, ZMAX, clampZoom, vec, rotation, project, unproject, hitTest, zoomToward, angDeg, slerp, lonLat, dragView,
} from '../js/app/globe-math.js';

const G = { cx: 300, cy: 200, R: 150 };
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg || ''} ${a} vs ${b}`);

test('project then unproject round-trips a front-side point', () => {
  const rot = rotation(10, 30), v = vec(14, 35);
  const p = project(v, rot, G);
  assert.ok(p.z > 0);
  const back = unproject(p, rot, G);
  for (let i = 0; i < 3; i++) near(back[i], v[i], 1e-9);
});

test('view centre projects to the globe centre; unproject outside the disc is null', () => {
  const rot = rotation(-3.7, 40.4), p = project(vec(-3.7, 40.4), rot, G);
  near(p.x, G.cx, 1e-9); near(p.y, G.cy, 1e-9); near(p.z, 1, 1e-9);
  assert.equal(unproject({ x: G.cx + G.R + 5, y: G.cy }, rot, G), null);
});

test('hitTest returns nearest visible point within radius', () => {
  const items = [
    { cc: 'A', x: 100, y: 100, z: 0.8 },
    { cc: 'B', x: 108, y: 100, z: 0.8 },
    { cc: 'C', x: 300, y: 300, z: 0.8 },
  ];
  assert.equal(hitTest(items, { x: 105, y: 100 }, 16).cc, 'B');
  assert.equal(hitTest(items, { x: 101, y: 100 }, 16).cc, 'A');
  assert.equal(hitTest(items, { x: 200, y: 200 }, 16), null);
  assert.equal(hitTest(items, { x: 100, y: 118 }, 16), null, 'just outside the radius');
});

test('far-side points are not hittable', () => {
  const rot = rotation(0, 0);
  const front = project(vec(5, 5), rot, G), back = project(vec(185, 5), rot, G);
  assert.ok(front.z > 0 && back.z < 0);
  const items = [{ cc: 'BACK', ...back }, { cc: 'LIMB', x: back.x, y: back.y, z: 0.01 }];
  assert.equal(hitTest(items, { x: back.x, y: back.y }, 16), null);
});

test('zoomToward keeps the point under the cursor fixed', () => {
  const cases = [
    [{ lon: 10, lat: 30 }, 1, 4, { x: 380, y: 160 }],
    [{ lon: -60, lat: -10 }, 2, 12, { x: 250, y: 260 }],
    [{ lon: 2, lat: 36 }, 5, 1.2, { x: 330, y: 180 }],
  ];
  for (const [view, z0, z1, p] of cases) {
    const R0 = 150, g0 = { cx: G.cx, cy: G.cy, R: R0 * z0 };
    const v = unproject(p, rotation(view.lon, view.lat), g0);
    assert.ok(v, 'cursor is over the globe');
    const out = zoomToward(view, z0, z1, p, { cx: G.cx, cy: G.cy, R0 });
    near(out.zoom, z1, 1e-12);
    const q = project(v, rotation(out.lon, out.lat), { cx: G.cx, cy: G.cy, R: R0 * out.zoom });
    near(q.x, p.x, 0.5, 'x'); near(q.y, p.y, 0.5, 'y');
  }
});

test('zoomToward with the cursor off the globe only changes the zoom', () => {
  const out = zoomToward({ lon: 4, lat: 8 }, 1, 2, { x: 0, y: 0 }, { cx: G.cx, cy: G.cy, R0: 150 });
  assert.deepEqual([out.zoom, out.lon, out.lat], [2, 4, 8]);
});

test('zoom is clamped to [0.8, 12]', () => {
  assert.equal(ZMIN, 0.8); assert.equal(ZMAX, 12);
  assert.equal(clampZoom(0.1), 0.8);
  assert.equal(clampZoom(99), 12);
  assert.equal(clampZoom(3), 3);
  const out = zoomToward({ lon: 0, lat: 0 }, 10, 40, { x: G.cx + 20, y: G.cy }, { cx: G.cx, cy: G.cy, R0: 150 });
  assert.equal(out.zoom, 12);
});

test('angDeg and slerp behave on the unit sphere', () => {
  near(angDeg(vec(0, 0), vec(90, 0)), 90, 1e-9);
  const m = slerp(vec(0, 0), vec(90, 0), 0.5);
  near(angDeg(m, vec(45, 0)), 0, 1e-6);
});

test('lonLat inverts vec', () => {
  const [lon, lat] = lonLat(vec(-73.5, 42.25));
  near(lon, -73.5, 1e-9); near(lat, 42.25, 1e-9);
});

test('a drag re-seeded at the current view does not jump (pinch release)', () => {
  const view = { lon: 40, lat: 20 };
  const seeded = { lon0: view.lon, lat0: view.lat };
  assert.deepEqual(dragView(seeded, 0, 0, 300), view);
  const v1 = dragView(seeded, 30, -10, 300);
  assert.ok(v1.lon < view.lon && v1.lat < view.lat);
  assert.ok(dragView(seeded, 0, 1e6, 300).lat <= 75 && dragView(seeded, 0, -1e6, 300).lat >= -60);
});
