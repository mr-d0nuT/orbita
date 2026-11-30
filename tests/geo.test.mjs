import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { normalizeCC, countryName, flag, CENTROIDS, distanceKm } from '../js/shared/geo.js';

test('normalizeCC: names, codes, aliases, emoji', () => {
  const cases = {
    Hong_Kong: 'HK', Bosnia_And_Herzegovina: 'BA', Us: 'US', Ca: 'CA', us: 'US',
    United_Kingdom: 'GB', UK: 'GB', United_States: 'US', '🇩🇪': 'DE', Russia: 'RU',
    South_Korea: 'KR', Turkey: 'TR', 'Türkiye': 'TR', Vietnam: 'VN', Czechia: 'CZ',
    The_Netherlands: 'NL', Macao: 'MO', Taiwan: 'TW', Moldova: 'MD', Iran: 'IR',
    'hong kong': 'HK', Cn: 'CN', Ke: 'KE', Si: 'SI', Cr: 'CR', Nl: 'NL', Ru: 'RU', Ir: 'IR',
  };
  for (const [k, v] of Object.entries(cases)) assert.equal(normalizeCC(k), v, k);
});

test('normalizeCC: junk gives null', () => {
  for (const x of ['Unknown', '', 'index', 'Xx', 'Atlantis', null, undefined, 42]) assert.equal(normalizeCC(x), null, String(x));
});

test('countryName, flag, distance, centroids', () => {
  assert.equal(countryName('DE'), 'Alemania');
  assert.equal(flag('ES'), '🇪🇸');
  const d = Math.round(distanceKm(CENTROIDS.ES, CENTROIDS.DE) / 100);
  assert.ok(d >= 14 && d <= 18, String(d));
  assert.ok(Object.keys(CENTROIDS).length >= 190);
});

test('every centroid is a valid region', () => {
  for (const [cc, [lat, lon]] of Object.entries(CENTROIDS)) {
    assert.equal(normalizeCC(cc), cc, cc);
    assert.ok(Math.abs(lat) <= 90 && Math.abs(lon) <= 180, cc);
  }
});

test('current codes win over retired ICU codes', () => {
  const cases = { Germany: 'DE', Serbia: 'RS', Zimbabwe: 'ZW', Vanuatu: 'VU', Yemen: 'YE', 'Curaçao': 'CW',
    Myanmar: 'MM', Congo: 'CG', Benin: 'BJ', France: 'FR', Russia: 'RU' };
  for (const [k, v] of Object.entries(cases)) assert.equal(normalizeCC(k), v, k);
  for (const x of ['DD', 'AN', 'CS', 'YU', 'SU', 'FX', 'EU', 'ZZ']) assert.equal(normalizeCC(x), null, x);
});

test('everything normalizeCC can return is a current region with a centroid', () => {
  const dn = new Intl.DisplayNames('en', { type: 'region' });
  for (let i = 65; i < 91; i++) for (let j = 65; j < 91; j++) {
    const cc = String.fromCharCode(i, j);
    for (const input of [cc, dn.of(cc)]) {
      const r = normalizeCC(input);
      if (r !== null) assert.ok(CENTROIDS[r], `${input} -> ${r}`);
    }
  }
});

test('real source file labels normalize to a code with a centroid', () => {
  const file = new URL('./fixtures/country-labels.txt', import.meta.url);
  const labels = fs.readFileSync(file, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean);
  assert.ok(labels.length > 50);
  for (const l of labels) {
    if (/^(unknown|index)$/i.test(l)) { assert.equal(normalizeCC(l), null, l); continue; }
    const cc = normalizeCC(l);
    assert.ok(cc && CENTROIDS[cc], l);
  }
});
