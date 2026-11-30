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

test('real source file names normalize', { skip: !fs.existsSync(DIR('0xRadikal_Free-v2ray-Configs')) }, () => {
  for (const repo of ['0xRadikal_Free-v2ray-Configs', 'SoliSpirit_v2ray-configs']) {
    const f = DIR(repo);
    if (!fs.existsSync(f)) continue;
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    for (const { path } of j.tree || j) {
      if (!path.startsWith('Countries/')) continue;
      const base = path.slice(10).replace(/\.[^.]*$/, '');
      if (base === 'Unknown' || base === 'index') continue;
      assert.ok(normalizeCC(base), base);
    }
  }
});

function DIR(repo) {
  return `/private/tmp/claude-501/-Users-mr-donut/bbfda9dc-faad-4d07-b59c-cf6d75d6048a/scratchpad/sources/gh/tree_${repo}.json`;
}
