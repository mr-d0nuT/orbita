import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreServer, summarizeCountry, pickAuto, opinionUsable, nextRung } from '../js/shared/score.js';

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

test('stale opinion is not used in scoring', () => {
  const stale = srv({ opinion: opinion({ t: now - 4 * H }) });
  assert.equal(scoreServer(stale, ctx), scoreServer(srv(), ctx));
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
  assert.equal(opinionUsable({ schema: 1, generatedAt: now - 4 * H }, now), false);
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
