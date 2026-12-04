import test from 'node:test';
import assert from 'node:assert/strict';
import { factors, currentRung } from '../js/app/ui/brain.js';
import { ago, mmss, fmtInt } from '../js/app/ui/format.js';
import { viasText, videoBadges } from '../js/app/ui/picker.js';

const now = 1_000_000_000_000;
const srv = (extra = {}) => ({ proto: 'vless', tls: 'reality', port: 443, cc: 'DE', cdn: false, local: { probes: [], verified: [] }, opinion: null, ...extra });

test('factors explain what counts, in the order of the score', () => {
  const s = srv({
    local: { probes: [{ t: now - 1000, ms: 40 }, { t: now - 2000, ms: 50 }, { t: now - 3000, ms: null }], verified: [{ t: now - 5000, cc: 'DE', ok: true }] },
    opinion: { t: now - 60_000, ok: true, okRate: 1, cc: 'DE', video: { netflix: 'full' } },
  });
  const f = factors(s, { now, censor: false });
  assert.match(f[0].text, /Te funcionó en este dispositivo, 1 de 1 veces/);
  assert.match(f[1].text, /El robot confirma: sale por Alemania y Netflix completo/);
  assert.match(f[2].text, /40 ms medidos/);
  assert.match(f[3].text, /2 de 3 veces/);
  assert.match(f.at(-1).text, /vless · reality en el 443/);
  assert.ok(f.every((x) => Number.isFinite(x.pts) && x.max > 0));
});

test('factors: a wrong-country record and a stale opinion', () => {
  const f = factors(srv({ local: { probes: [], verified: [{ t: now - 10, cc: 'FR', ok: false }] }, opinion: { t: now - 99e7, ok: true } }), { now, censor: true });
  const aged = factors(srv({ opinion: { t: now - 12 * 3600e3, ok: true, cc: 'DE' } }), { now, censor: false }).find((x) => /robot/.test(x.text));
  assert.match(aged.text, /de hace 12 h, pesa \d+ %/);
  assert.ok(aged.pts > 0 && aged.pts < 120);
  assert.ok(f[0].pts < 0);
  assert.ok(!f.some((x) => /robot/.test(x.text)));
  assert.match(f.at(-1).text, /modo censura/);
});

test('currentRung follows the escalation ladder', () => {
  const st = (o = {}) => ({ censor: false, vpngate: [], tor: {}, ...o });
  assert.equal(currentRung(0, st(), 'DE'), 0);
  assert.equal(currentRung(1, st(), 'DE'), 1);
  assert.equal(currentRung(2, st(), 'DE'), 2);
  assert.equal(currentRung(2, st({ censor: true, vpngate: [{}] }), 'DE'), 3);
  assert.equal(currentRung(3, st({ censor: true, tor: { DE: { exits: 4 } } }), 'DE'), 4);
  assert.equal(currentRung(3, st({ censor: true }), 'DE'), -1);
});

test('format helpers', () => {
  assert.equal(ago(now - 10_000, now), 'hace un momento');
  assert.equal(ago(now - 23 * 60_000, now), 'hace 23 min');
  assert.equal(ago(now - 2 * 3600_000, now), 'hace 2 h');
  assert.equal(ago(NaN, now), null);
  assert.equal(mmss(160_000), '2:40');
  assert.equal(mmss(-5), '0:00');
  assert.equal(fmtInt(NaN), '—');
});

test('picker helpers hide video badges without a usable second opinion', () => {
  const c = { vias: { vpn: 3, vpngate: 1, tor: 0 }, video: { netflix: true, youtube: true } };
  assert.equal(viasText(c), '⚡ VPN · 🛡 VPN Gate');
  assert.deepEqual(videoBadges(c, true), ['Netflix', 'YouTube']);
  assert.deepEqual(videoBadges(c, false), []);
});
