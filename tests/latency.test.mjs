import test from 'node:test';
import assert from 'node:assert/strict';
import { minPlausibleMs, plausibleMs, fmtMs } from '../js/shared/latency.js';
import { CENTROIDS } from '../js/shared/geo.js';

const madrid = { userLoc: CENTROIDS.ES, userCC: 'ES' };

test('floor grows with distance (≈ 0.6 ms per 100 km)', () => {
  const no = minPlausibleMs(madrid, 'NO'), au = minPlausibleMs(madrid, 'AU'), fr = minPlausibleMs(madrid, 'FR');
  assert.ok(no > 10 && no < 30, `NO ${no}`);
  assert.ok(au > 80, `AU ${au}`);
  assert.ok(fr < no && fr >= 3);
});

test('unknown location: conservative 5 ms for other countries, 3 ms for your own', () => {
  assert.equal(minPlausibleMs({ userLoc: null, userCC: 'ES' }, 'NO'), 5);
  assert.equal(minPlausibleMs({ userLoc: null, userCC: 'ES' }, 'ES'), 3);
  assert.equal(minPlausibleMs(null, 'NO'), 5);
});

test('Norway at 7 ms from Spain is impossible; 52 ms is fine', () => {
  assert.equal(plausibleMs(7, madrid, 'NO'), null);
  assert.equal(fmtMs(7, madrid, 'NO'), '—');
  assert.equal(fmtMs(52, madrid, 'NO'), '52 ms');
  assert.equal(fmtMs(null, madrid, 'NO'), '—');
});
