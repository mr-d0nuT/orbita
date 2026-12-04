import test from 'node:test';
import assert from 'node:assert/strict';
import { probeServer, probeMany, BLOCKED_PORTS } from '../js/engine/probe.js';
import { createMemoryStore } from '../js/engine/memory.js';

const srv = (o = {}) => ({ proto: 'vless', host: 'h.example', port: 443, tls: 'tls', cred: 'c', ...o });
const stepNow = () => { let t = 1000; return () => (t += 25); };

test('probeServer skips non-TLS and blocked ports', async () => {
  let calls = 0;
  const fetchFn = async () => { calls++; return {}; };
  const opts = { fetchFn, now: stepNow() };
  assert.deepEqual(await probeServer(srv({ proto: 'ss', tls: 'none', port: 8388 }), opts), { status: 'skip', ms: null });
  assert.deepEqual(await probeServer(srv({ proto: 'trojan', port: 995 }), opts), { status: 'skip', ms: null });
  assert.equal(calls, 0);
  assert.ok(BLOCKED_PORTS.has(995) && BLOCKED_PORTS.has(6667) && BLOCKED_PORTS.has(25) && !BLOCKED_PORTS.has(443));
});

test('probeServer times out when fetch never resolves', async () => {
  let aborted = false;
  const fetchFn = (url, init) => new Promise(() => { init.signal.addEventListener('abort', () => { aborted = true; }); });
  const r = await probeServer(srv(), { fetchFn, now: stepNow(), timeoutMs: 50 });
  assert.equal(r.status, 'timeout');
  assert.equal(r.ms, null);
  assert.ok(aborted);
});

test('probeServer measures response and error time, uses no-cors/no-store', async () => {
  let seen;
  const fetchFn = async (url, init) => { seen = { url, init }; return { type: 'opaque' }; };
  const r = await probeServer(srv({ tls: 'reality', port: 8443 }), { fetchFn, now: stepNow() });
  assert.deepEqual(r, { status: 'ok', ms: 25 });
  assert.equal(seen.url, 'https://h.example:8443/');
  assert.equal(seen.init.mode, 'no-cors');
  assert.equal(seen.init.cache, 'no-store');
  // a TLS/HTTP error after a real round trip is still a measurement
  const bad = await probeServer(srv(), { fetchFn: async () => { throw new TypeError('Failed to fetch'); }, now: stepNow() });
  assert.deepEqual(bad, { status: 'ok', ms: 25 });
  // an instant error (browser blocked it locally, offline) is not measurable
  const instant = await probeServer(srv(), { fetchFn: async () => { throw new TypeError('x'); }, now: () => 5 });
  assert.deepEqual(instant, { status: 'skip', ms: null });
});

test('probeMany respects concurrency and reports every result', async () => {
  let active = 0; let peak = 0;
  const fetchFn = async () => { active++; peak = Math.max(peak, active); await new Promise((r) => setTimeout(r, 5)); active--; return {}; };
  const list = Array.from({ length: 20 }, (_, i) => srv({ host: `h${i}.example` }));
  const got = [];
  await probeMany(list, { concurrency: 4, fetchFn, now: stepNow() }, (s, r) => got.push([s.host, r.status]));
  assert.equal(got.length, 20);
  assert.ok(peak <= 4 && peak > 1, `peak ${peak}`);
  const stopped = [];
  await probeMany(list, { concurrency: 2, fetchFn, now: stepNow(), stop: () => stopped.length >= 3 }, (s) => stopped.push(s));
  assert.ok(stopped.length >= 3 && stopped.length < 20);
});

test('memory store keeps the last 10 probes and verifications', async () => {
  const m = createMemoryStore();
  for (let i = 0; i < 15; i++) await m.addProbe('fp1', { t: i, ms: i === 14 ? null : 100 + i });
  await m.addVerified(['fp1', 'fp2'], { t: 1, cc: 'DE', ok: true });
  for (let i = 0; i < 12; i++) await m.addVerified(['fp1'], { t: 10 + i, cc: 'DE', ok: false });
  const recs = await m.getRecords(['fp1', 'fp2', 'nope']);
  assert.equal(recs.get('fp1').probes.length, 10);
  assert.equal(recs.get('fp1').probes.at(-1).ms, null);
  assert.equal(recs.get('fp1').verified.length, 10);
  assert.deepEqual(recs.get('fp2').verified, [{ t: 1, cc: 'DE', ok: true }]);
  assert.ok(!recs.has('nope'));
  await m.putList('k', { text: 'abc', etag: 'e', t: 5 });
  assert.deepEqual(await m.getList('k'), { text: 'abc', etag: 'e', t: 5 });
  assert.equal(await m.getList('zz'), null);
  await m.setPref('a', { x: 1 });
  assert.deepEqual(await m.getPref('a'), { x: 1 });
  assert.equal(await m.getPref('b'), undefined);
});

test('probeServer: a response faster than the physics floor is blocked, not a latency', async () => {
  const fetchFn = async () => ({});
  const slow = (ms) => { let n = 0; return () => (n++ === 0 ? 1000 : 1000 + ms); };
  const floorMs = () => 20;
  assert.deepEqual(await probeServer(srv(), { fetchFn, now: slow(7), floorMs }), { status: 'blocked', ms: null });
  assert.deepEqual(await probeServer(srv(), { fetchFn, now: slow(25), floorMs }), { status: 'ok', ms: 25 });
  assert.deepEqual(await probeServer(srv(), { fetchFn, now: slow(7), floorMs: 5 }), { status: 'ok', ms: 7 });
  assert.deepEqual(await probeServer(srv({ cc: 'NO' }), { fetchFn, now: slow(7), floorMs: (s) => (s.cc === 'NO' ? 10 : 0) }), { status: 'blocked', ms: null });
});

test('findLocalRejections: same-time «ok» from several countries on an odd port is one local reset', async () => {
  const { findLocalRejections } = await import('../js/engine/probe.js');
  const mk = (port, cc, ms) => ({ port, cc, ms });
  const reset = ['FR', 'NL', 'DE', 'IT', 'BE', 'FR'].map((cc, i) => mk(8443, cc, 5 + (i % 3)));
  const real = [mk(8443, 'JP', 210), mk(8443, 'US', 120), mk(8443, 'DE', 31)];
  const bad = findLocalRejections([...reset, ...real]);
  assert.equal(bad.size, 6);
  assert.ok(reset.every((x) => bad.has(x)) && real.every((x) => !bad.has(x)));
  // port 443 is never judged (a CDN really answers alike from many «countries»)
  assert.equal(findLocalRejections(reset.map((x) => mk(443, x.cc, x.ms))).size, 0);
  // one country only, too few, or spread out: not a cluster
  assert.equal(findLocalRejections(reset.map((x) => mk(8443, 'FR', x.ms))).size, 0);
  assert.equal(findLocalRejections(reset.slice(0, 4)).size, 0);
  assert.equal(findLocalRejections(['FR', 'NL', 'DE', 'IT', 'BE', 'FR'].map((cc, i) => mk(8443, cc, 12 + i * 8))).size, 0);
});

test('probeServer aborts the request as soon as it has an outcome', async () => {
  let signal;
  const fetchFn = async (_u, init) => { signal = init.signal; return { type: 'opaque' }; };
  await probeServer(srv(), { fetchFn, now: stepNow(), floorMs: 0 });
  assert.equal(signal.aborted, true);
});
