import test from 'node:test';
import assert from 'node:assert/strict';
import { homeUpdate, TRAVEL_GAP_MS, HANDOFF_WINDOW_MS } from '../js/app/home.js';

const NOW = 1_800_000_000_000;
const st = (o = {}) => ({ homeKnown: true, home: 'ES', manual: false, candidate: null, ...o });
const ctx = (o = {}) => ({ eff: 'DE', idle: true, handoffs: {}, now: NOW, ...o });

test('first exit becomes home whatever the browser language says (en-US user in Spain)', () => {
  assert.equal(homeUpdate(st({ homeKnown: false, home: 'US' }), { cc: 'ES', warp: false }, ctx({ eff: null })).home, 'ES');
});

test('WARP, connecting and null exits are never used', () => {
  assert.equal(homeUpdate(st({ homeKnown: false }), { cc: 'DE', warp: true }, ctx()).home, null);
  assert.equal(homeUpdate(st({ homeKnown: false }), { cc: 'DE' }, ctx({ idle: false })).home, null);
  assert.equal(homeUpdate(st({ homeKnown: false }), null, ctx()).home, null);
});

test('reopening while still connected through the VPN app: exit = handed-off country is «connected», never travel', () => {
  const handoffs = { FR: NOW - 3600e3 };
  let r = homeUpdate(st({ candidate: { cc: 'FR', t: NOW - TRAVEL_GAP_MS - 1 } }), { cc: 'FR' }, ctx({ eff: 'DE', handoffs }));
  assert.deepEqual(r, { home: null, candidate: null });
  // after 24 h the hand-off no longer protects it
  r = homeUpdate(st(), { cc: 'FR' }, ctx({ handoffs: { FR: NOW - HANDOFF_WINDOW_MS - 1 } }));
  assert.equal(r.home, null);
  assert.deepEqual(r.candidate, { cc: 'FR', t: NOW });
});

test('travel needs two idle checks >= 10 min apart agreeing on the same new country', () => {
  let r = homeUpdate(st(), { cc: 'IT' }, ctx());
  assert.equal(r.home, null);
  assert.deepEqual(r.candidate, { cc: 'IT', t: NOW });
  // too soon
  r = homeUpdate(st({ candidate: r.candidate }), { cc: 'IT' }, ctx({ now: NOW + 5 * 60e3 }));
  assert.equal(r.home, null);
  assert.deepEqual(r.candidate, { cc: 'IT', t: NOW });
  // a different country restarts the count
  r = homeUpdate(st({ candidate: r.candidate }), { cc: 'PT' }, ctx({ now: NOW + 11 * 60e3 }));
  assert.deepEqual(r, { home: null, candidate: { cc: 'PT', t: NOW + 11 * 60e3 } });
  // confirmed
  r = homeUpdate(st({ candidate: { cc: 'IT', t: NOW } }), { cc: 'IT' }, ctx({ now: NOW + TRAVEL_GAP_MS }));
  assert.deepEqual(r, { home: 'IT', candidate: null });
  // back home or the chosen country clears the candidate
  assert.deepEqual(homeUpdate(st({ candidate: { cc: 'IT', t: NOW } }), { cc: 'ES' }, ctx()), { home: null, candidate: null });
  assert.deepEqual(homeUpdate(st({ candidate: { cc: 'IT', t: NOW } }), { cc: 'DE' }, ctx()), { home: null, candidate: null });
});

test('manual «Mi país» wins over every automatic update', () => {
  const m = st({ manual: true, home: 'MX' });
  assert.equal(homeUpdate(m, { cc: 'ES' }, ctx()).home, null);
  assert.equal(homeUpdate(m, { cc: 'IT' }, ctx({ now: NOW + 99 * TRAVEL_GAP_MS })).home, null);
  assert.equal(homeUpdate({ ...m, homeKnown: false }, { cc: 'ES' }, ctx()).home, null);
});
