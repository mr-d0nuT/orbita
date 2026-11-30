import test from 'node:test';
import assert from 'node:assert/strict';
import { detectCensorship, protocolWeight } from '../js/shared/censor.js';

test('detectCensorship: mirrors, failed probes, healthy network', () => {
  const mirrored = [0, 1, 1, 2].map((i) => ({ ok: true, viaMirrorIndex: i }));
  assert.equal(detectCensorship({ sources: mirrored, probes: { tried: 0, failed: 0 } }), true);
  const healthy = [0, 0, 0, 0].map((i) => ({ ok: true, viaMirrorIndex: i }));
  assert.equal(detectCensorship({ sources: healthy, probes: { tried: 25, failed: 20 } }), true);
  assert.equal(detectCensorship({ sources: healthy, probes: { tried: 25, failed: 5 } }), false);
  assert.equal(detectCensorship({ sources: healthy, probes: { tried: 10, failed: 10 } }), false);
  const failing = [{ ok: false, viaMirrorIndex: 0 }, { ok: false, viaMirrorIndex: 0 }, { ok: true, viaMirrorIndex: 0 }, { ok: true, viaMirrorIndex: 0 }];
  assert.equal(detectCensorship({ sources: failing, probes: { tried: 0, failed: 0 } }), true);
  assert.equal(detectCensorship({ sources: [], probes: { tried: 0, failed: 0 } }), false);
});

test('protocolWeight: censor mode favours reality/tls443, penalises plain ss/vmess', () => {
  const base = { proto: 'vless', tls: 'none', port: 8080, cdn: false };
  assert.equal(protocolWeight({ ...base, tls: 'reality' }, true), 25);
  assert.equal(protocolWeight({ ...base, tls: 'tls', port: 443, cdn: true }, true), 25);
  assert.equal(protocolWeight({ ...base, tls: 'tls', port: 8443 }, true), 0);
  assert.equal(protocolWeight({ ...base, proto: 'hysteria2' }, true), 10);
  assert.equal(protocolWeight({ ...base, proto: 'ss' }, true), -25);
  assert.equal(protocolWeight({ ...base, proto: 'vmess' }, true), -25);
  assert.equal(protocolWeight({ ...base, tls: 'reality' }, false), 0);
  assert.equal(protocolWeight({ ...base, cdn: true }, false), -15);
});
