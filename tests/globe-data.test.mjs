import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { prepareWorld, countryAt, ID_TO_CC } from '../js/app/globe-data.js';
import { CENTROIDS } from '../js/shared/geo.js';

const topo = (f) => JSON.parse(readFileSync(new URL(`../vendor/world-atlas/countries-${f}.json`, import.meta.url)));

test('every 110m country with an id maps to an ISO2 code', () => {
  const t = topo('110m');
  const missing = t.objects.countries.geometries
    .filter((g) => g.id !== undefined && !ID_TO_CC[String(g.id).padStart(3, '0')]).map((g) => g.properties.name);
  assert.deepEqual(missing, []);
  const w = prepareWorld(t);
  assert.ok(w.countries.length >= 174);
  assert.ok(w.countries.some((c) => c.cc === 'XK'), 'Kosovo has no id and is mapped by name');
});

test('countryAt finds the country under a point', () => {
  const w = prepareWorld(topo('110m'));
  assert.equal(countryAt(w, -3.7, 40.4), 'ES');
  assert.equal(countryAt(w, 13.4, 52.5), 'DE');
  assert.equal(countryAt(w, -100, 40), 'US');
  assert.equal(countryAt(w, -30, -50), null, 'open sea');
});

test('large-country centroids fall inside their own polygon', () => {
  const w = prepareWorld(topo('110m'));
  for (const cc of ['ES', 'DE', 'FR', 'IT', 'GB', 'US', 'CA', 'BR', 'RU', 'CN', 'IN', 'AU', 'ZA', 'EG', 'TR', 'MX', 'AR', 'PL', 'UA']) {
    const [lat, lon] = CENTROIDS[cc];
    assert.equal(countryAt(w, lon, lat), cc, cc);
  }
});
