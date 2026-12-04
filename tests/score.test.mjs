import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreServer, summarizeCountry, pickAuto, opinionUsable, nextRung, nextBatch, noServersRung } from '../js/shared/score.js';

const H = 3600e3;
const now = 1_800_000_000_000;
const ctx = { censor: false, now };
const srv = (o = {}) => ({
  proto: 'vless', host: 'h', port: 443, cred: 'c', tls: 'tls', sni: '', transport: 'tcp', path: '', hostHeader: '',
  name: '', raw: '', params: {}, fp: 'f', cc: 'DE', ccConfirmed: true, cdn: false, source: 's', ...o,
});
const opinion = (o = {}) => ({ ok: true, cc: 'DE', cdn: false, ms: 100, mbps: 10, okRate: 1, video: { netflix: null, youtube: null }, t: now - H, ...o });

test('verified beats opinion beats latency', () => {
  const verified = srv({ local: { probes: [], verified: [{ t: now - H, cc: 'DE', ok: true }] } });
  const withOpinion = srv({ opinion: opinion() });
  const fast = srv({ local: { probes: [{ t: now - 1, ms: 10 }, { t: now - 2, ms: 10 }, { t: now - 3, ms: 10 }], verified: [] } });
  const [a, b, c] = [verified, withOpinion, fast].map((s) => scoreServer(s, ctx));
  assert.ok(a > b && b > c, `${a} ${b} ${c}`);
});

test('verified with a different country is heavily penalised', () => {
  const bad = srv({ local: { probes: [], verified: [{ t: now - H, cc: 'FR', ok: true }] } });
  const plain = srv();
  assert.ok(scoreServer(bad, ctx) < scoreServer(plain, ctx) - 90);
});

test('old verification (>7 days) is ignored; ok:false opinion and silent probes penalise', () => {
  const old = srv({ local: { probes: [], verified: [{ t: now - 8 * 24 * H, cc: 'DE', ok: true }] } });
  assert.equal(scoreServer(old, ctx), scoreServer(srv(), ctx));
  assert.ok(scoreServer(srv({ opinion: opinion({ ok: false }) }), ctx) <= scoreServer(srv(), ctx) - 60);
  const silent = srv({ local: { probes: [1, 2, 3].map((t) => ({ t: now - t, ms: null })), verified: [] } });
  assert.ok(scoreServer(silent, ctx) <= scoreServer(srv(), ctx) - 40);
});

test('opinion weight fades with age and expires after 30 h', () => {
  const base = scoreServer(srv(), ctx);
  const at = (h) => scoreServer(srv({ opinion: opinion({ t: now - h * H }) }), ctx) - base;
  assert.ok(Math.abs(at(1) - at(3)) < 1e-9);                          // reciente: peso entero
  assert.ok(at(3) > at(12) && at(12) > at(29) && at(29) > 0);          // se desvanece pero sigue sumando
  assert.equal(at(31), 0);                                             // caducada
  // una opinión vieja no supera lo medido aquí hace poco
  const fresh = srv({ local: { probes: [{ t: now - 1, ms: 40 }, { t: now - 2, ms: 40 }, { t: now - 3, ms: 40 }], verified: [] } });
  const staleOp = srv({ opinion: opinion({ t: now - 29 * H }) });
  assert.ok(scoreServer(fresh, ctx) > scoreServer(staleOp, ctx));
  // y una opinión «caída» vieja castiga menos
  const down = (h) => scoreServer(srv({ opinion: opinion({ ok: false, t: now - h * H }) }), ctx) - base;
  assert.ok(down(1) < down(20) && down(20) < 0);
});

test('probes older than 24 h do not make a server «respond»', () => {
  const old = srv({ opinion: null, local: { probes: [{ t: now - 25 * H, ms: 50 }], verified: [] } });
  assert.equal(summarizeCountry('DE', [old], {}, ctx).responding, 0);
  assert.equal(summarizeCountry('DE', [old], {}, ctx).bestMs, null);
  const recent = srv({ local: { probes: [{ t: now - 23 * H, ms: 50 }], verified: [] } });
  assert.equal(summarizeCountry('DE', [recent], {}, ctx).responding, 1);
});

test('censor mode changes protocol weight', () => {
  const reality = srv({ tls: 'reality' });
  assert.ok(scoreServer(reality, { censor: true, now }) > scoreServer(reality, ctx));
});

const country = (cc, score, extra = {}) => ({
  cc, name: cc, flag: '', total: 5, responding: 3, bestMs: 100, vias: { vpn: 5, vpngate: 0, tor: 0 },
  video: { netflix: false, youtube: false }, score, ...extra,
});

test('pickAuto never picks user country', () => {
  assert.equal(pickAuto([country('ES', 90), country('FR', 50), country('DE', 40)], { userCC: 'ES', videoOnly: false, userLoc: null }), 'FR');
});

test('pickAuto videoOnly', () => {
  const list = [country('FR', 90), country('DE', 50, { video: { netflix: true, youtube: false } }), country('NL', 70, { video: { netflix: false, youtube: true } })];
  assert.equal(pickAuto(list, { userCC: null, videoOnly: true, userLoc: null }), 'NL');
  assert.equal(pickAuto([country('FR', 90)], { userCC: null, videoOnly: true, userLoc: null }), null);
});

test('pickAuto with unknown userCC', () => {
  assert.equal(pickAuto([country('ES', 90), country('FR', 50)], { userCC: null, videoOnly: false, userLoc: null }), 'ES');
  assert.equal(pickAuto([], { userCC: null, videoOnly: false, userLoc: null }), null);
});

test('pickAuto: nearer country wins a close call when userLoc is known', () => {
  const list = [country('JP', 52), country('FR', 50)];
  assert.equal(pickAuto(list, { userCC: 'ES', videoOnly: false, userLoc: [40.4, -3.7] }), 'FR');
  assert.equal(pickAuto(list, { userCC: 'ES', videoOnly: false, userLoc: null }), 'JP');
});

test('summarizeCountry aggregates views', () => {
  const views = [
    srv({ cc: 'DE', local: { probes: [{ t: now, ms: 80 }], verified: [] }, opinion: opinion({ video: { netflix: 'full', youtube: true } }) }),
    srv({ cc: 'DE', local: { probes: [{ t: now, ms: null }], verified: [] } }),
    srv({ cc: 'FR' }),
  ];
  const v = summarizeCountry('DE', views, { vpngate: 2, tor: 1 }, ctx);
  assert.equal(v.cc, 'DE');
  assert.equal(v.name, 'Alemania');
  assert.equal(v.total, 2);
  assert.equal(v.responding, 1);
  assert.equal(v.bestMs, 80);
  assert.deepEqual(v.vias, { vpn: 2, vpngate: 2, tor: 1 });
  assert.deepEqual(v.video, { netflix: true, youtube: true });
  assert.ok(Number.isFinite(v.score));
  assert.equal(summarizeCountry('XX', [], { vpngate: 0, tor: 0 }, ctx).bestMs, null);
});

test('opinion ignored when stale', () => {
  assert.equal(opinionUsable({ schema: 1, generatedAt: now - 31 * H }, now), false);
  assert.equal(opinionUsable({ schema: 1, generatedAt: now - 20 * H }, now), true);
  assert.equal(opinionUsable({ schema: 2, generatedAt: now }, now), false);
  assert.equal(opinionUsable({ schema: 1, generatedAt: now - 2 * H }, now), true);
});

test('nextRung', () => {
  const s = { cc: 'DE', triedBatches: 0, censor: false, hasVpngate: true, hasTor: true };
  assert.equal(nextRung(s), 'batch');
  assert.equal(nextRung({ ...s, triedBatches: 2 }), 'censor');
  assert.equal(nextRung({ ...s, triedBatches: 2, censor: true }), 'vpngate');
  assert.equal(nextRung({ ...s, triedBatches: 2, censor: true, hasVpngate: false }), 'tor');
  assert.equal(nextRung({ ...s, triedBatches: 2, censor: true, hasVpngate: false, hasTor: false }), 'other-country');
});

test('tier order holds for combined factors', () => {
  const all = [1, 2, 3].map((t) => ({ t: now - t, ms: 10 }));
  const c = { censor: true, now };
  const plainBest = srv({ tls: 'reality', local: { probes: all, verified: [] } });
  const opinionOnly = srv({ opinion: opinion(), proto: 'vmess', tls: 'none', port: 80 });
  const verifiedOnly = srv({ tls: 'none', port: 80, proto: 'ss', local: { probes: [], verified: [{ t: now - H, cc: 'DE', ok: true }] } });
  const opinionBest = srv({ tls: 'reality', opinion: opinion(), local: { probes: all, verified: [] } });
  assert.ok(scoreServer(opinionOnly, c) > scoreServer(plainBest, c));
  assert.ok(scoreServer(verifiedOnly, c) > scoreServer(opinionBest, c));
  const badOpinion = srv({ opinion: opinion({ ok: false }), tls: 'reality', local: { probes: all, verified: [] } });
  const worstPlain = srv({ proto: 'ss', tls: 'none', port: 80, local: { probes: [1, 2, 3].map((t) => ({ t: now - t, ms: null })), verified: [] } });
  assert.ok(scoreServer(worstPlain, c) > scoreServer(badOpinion, c));
});

test('pickAuto skips countries with no live servers', () => {
  const dead = country('FR', 1000, { responding: 0 });
  const live = country('DE', 10);
  const o = { userCC: null, videoOnly: false, userLoc: null };
  assert.equal(pickAuto([dead, live], o), 'DE');
  assert.equal(pickAuto([dead], o), null);
  assert.equal(pickAuto([country('NL', 0, { total: 0, responding: 0, vias: { vpn: 0, vpngate: 3, tor: 1 } }), country('IT', -5)], o), 'IT');
  assert.equal(pickAuto([country('ES', 50)], { ...o, userCC: 'ES' }), null);
});

test('scoring and summaries survive partial remote data', () => {
  const messy = srv({ opinion: { ok: true, t: now }, local: { probes: undefined } });
  assert.ok(Number.isFinite(scoreServer(messy, ctx)));
  const weird = srv({ opinion: { ok: true, okRate: 'x', t: now, video: undefined }, local: { probes: [null, { t: 'a', ms: 'b' }], verified: undefined } });
  assert.ok(Number.isFinite(scoreServer(weird, ctx)));
  const v = summarizeCountry('DE', [messy, weird], undefined, ctx);
  assert.ok(Number.isFinite(v.score));
  assert.deepEqual(v.video, { netflix: false, youtube: false });
  assert.deepEqual(v.vias, { vpn: 2, vpngate: 0, tor: 0 });
  assert.equal(summarizeCountry('DE', undefined, {}, ctx).total, 0);
});

test('nextBatch gives a different batch each time and wraps around when little is left', () => {
  const best = Array.from({ length: 30 }, (_, i) => ({ fp: `f${i}` }));
  const failed = new Set();
  const seen = new Set();
  for (let round = 0; round < 3; round++) {
    const b = nextBatch(best, failed);
    assert.equal(b.length, 10);
    for (const v of b) { assert.ok(!seen.has(v.fp), `${v.fp} repeated`); seen.add(v.fp); failed.add(v.fp); }
  }
  assert.equal(seen.size, 30);
  const again = nextBatch(best, failed);                  // todo agotado: vuelve a empezar
  assert.equal(again[0].fp, 'f0');
  assert.equal(failed.size, 0);
  assert.deepEqual(nextBatch([{ fp: 'a' }, { fp: 'b' }], new Set(['a'])).map((v) => v.fp), ['a', 'b']);   // quedaría 1 < 3 -> vuelta
  assert.deepEqual(nextBatch([], new Set()), []);
});

test('noServersRung picks the next route for a country without v2ray servers', () => {
  assert.equal(noServersRung({ hasVpngate: true, hasTor: true }), 'vpngate');
  assert.equal(noServersRung({ hasVpngate: false, hasTor: true }), 'tor');
  assert.equal(noServersRung({ hasVpngate: false, hasTor: false }), 'other-country');
});
