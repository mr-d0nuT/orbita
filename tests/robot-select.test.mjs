import test from 'node:test';
import assert from 'node:assert/strict';
import { selectCandidates, PER_COUNTRY, UNLABELED } from '../robot/select.mjs';

// huellas repartidas como las reales (SHA-256 recortado), no consecutivas
const fp = (n) => ((BigInt(n) * 0x9e3779b97f4a7c15n) % (1n << 64n)).toString(16).padStart(16, '0');
const mk = (n, label) => [fp(n), { server: { proto: 'vless', host: `h${n}.example.com`, port: 443 }, label }];

test('selectCandidates takes history first, 25 per country and a rotating 300 without a country', () => {
  const entries = [];
  let n = 1;
  for (const cc of ['DE', 'FR', 'JP']) for (let i = 0; i < 100; i++) entries.push(mk(n++, cc));
  for (let i = 0; i < 1000; i++) entries.push(mk(n++, null));
  const history = { [fp(5)]: '01', [fp(150)]: '1', [fp(2000000)]: '1' };          // el último ya no está en ninguna fuente
  const got = selectCandidates(entries, history, { hour: 7 });
  const ids = new Set(got.map((c) => c.fp));
  assert.equal(ids.size, got.length, 'no duplicates');
  assert.ok(ids.has(fp(5)) && ids.has(fp(150)), 'history kept');
  assert.ok(!ids.has(fp(2000000)));
  for (const cc of ['DE', 'FR', 'JP']) {
    const k = got.filter((c) => c.label === cc && history[c.fp] === undefined).length;
    assert.equal(k, PER_COUNTRY, cc);
  }
  assert.equal(got.filter((c) => !c.label).length, UNLABELED);
  assert.equal(got.length, 2 + 3 * PER_COUNTRY + UNLABELED);
  assert.ok(got.length < entries.length / 2, 'a fraction of the 1300 candidates is touched');
});

test('the selection rotates every hour', () => {
  const entries = Array.from({ length: 400 }, (_, i) => mk(i + 1, 'DE'));
  const a = new Set(selectCandidates(entries, {}, { hour: 1 }).map((c) => c.fp));
  const b = new Set(selectCandidates(entries, {}, { hour: 2 }).map((c) => c.fp));
  assert.equal(a.size, 25);
  assert.ok([...a].some((x) => !b.has(x)), 'a different slice next hour');
  assert.deepEqual([...selectCandidates(entries, {}, { hour: 1 }).map((c) => c.fp)], [...a], 'same hour, same slice');
});

test('history over the cap keeps the most recent oks first, all-zero entries last', () => {
  const entries = Array.from({ length: 10 }, (_, i) => mk(i + 1, null));
  const history = {
    [fp(1)]: '000000', [fp(2)]: '1000', [fp(3)]: '0001', [fp(4)]: '0100', [fp(5)]: '0010', [fp(6)]: '000000000000000001000000000000', [fp(7)]: '1',
  };
  const got = selectCandidates(entries, history, { maxHistory: 4, unlabeled: 0 }).map((c) => c.fp);
  assert.deepEqual(got.slice(0, 4).sort(), [fp(3), fp(7), fp(5), fp(4)].sort());
  assert.deepEqual(got.slice(0, 2).sort(), [fp(3), fp(7)].sort(), 'ok in the latest run goes first');
  assert.ok(!got.includes(fp(1)) && !got.includes(fp(2)) && !got.includes(fp(6)));
});
