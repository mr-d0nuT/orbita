import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeHistory, buildOpinion, shouldPublish } from '../robot/publish.mjs';

test('mergeHistory añade al final, recorta a 12 y elimina todo-cero', () => {
  const out = mergeHistory(
    { a: '111111111111', b: '000', c: '1' },
    [{ fp: 'a', ok: false }, { fp: 'b', ok: false }, { fp: 'd', ok: true }, { fp: 'e', ok: false }],
  );
  assert.equal(out.a, '111111111110');
  assert.equal(out.a.length, 12);
  assert.equal(out.b, undefined);
  assert.equal(out.c, '1');
  assert.equal(out.d, '1');
  assert.equal(out.e, undefined);
});

test('mergeHistory elimina huellas sin un 1 en las últimas 12', () => {
  const out = mergeHistory({ a: '1000000000000' }, [{ fp: 'a', ok: false }]);
  assert.equal(out.a, undefined);
});

test('buildOpinion calcula okRate desde el historial', () => {
  const video = { netflix: 'full', youtube: true };
  const res = buildOpinion(
    [{ fp: 'a', ok: true, cc: 'JP', cdn: false, ms: 120, mbps: 8.5, video },
      { fp: 'b', ok: false, cc: null, cdn: true, ms: null, mbps: null, video: { netflix: null, youtube: null } }],
    { a: '1010', b: '0' },
    1000,
  );
  assert.equal(res.schema, 1);
  assert.equal(res.generatedAt, 1000);
  assert.deepEqual(res.servers.a, { ok: true, cc: 'JP', cdn: false, ms: 120, mbps: 8.5, okRate: 0.5, video, t: 1000 });
  assert.equal(res.servers.b.okRate, 0);
  assert.equal(res.servers.b.ok, false);
});

test('buildOpinion sin historial usa el resultado actual', () => {
  const res = buildOpinion([{ fp: 'a', ok: true, cc: 'US', cdn: false, ms: 1, mbps: 1, video: { netflix: null, youtube: null } }], {}, 5);
  assert.equal(res.servers.a.okRate, 1);
});

test('shouldPublish (keep-last-good)', () => {
  assert.equal(shouldPublish(100, 29), false);
  assert.equal(shouldPublish(100, 30), true);
  assert.equal(shouldPublish(0, 0), true);
});
