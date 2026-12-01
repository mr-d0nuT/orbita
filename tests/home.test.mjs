import test from 'node:test';
import assert from 'node:assert/strict';
import { homeUpdate } from '../js/app/home.js';

const idle = true;
test('first exit becomes home whatever the browser language says (en-US user in Spain)', () => {
  assert.equal(homeUpdate({ homeKnown: false, home: 'US', exit: { cc: 'ES', warp: false }, eff: null, idle }), 'ES');
});
test('a WARP exit is never persisted; neither is an exit while connecting/connected', () => {
  assert.equal(homeUpdate({ homeKnown: false, home: 'ES', exit: { cc: 'DE', warp: true }, eff: null, idle }), null);
  assert.equal(homeUpdate({ homeKnown: false, home: 'ES', exit: { cc: 'DE', warp: false }, eff: null, idle: false }), null);
  assert.equal(homeUpdate({ homeKnown: false, home: 'ES', exit: null, eff: null, idle }), null);
});
test('travel self-correction: a new idle exit that is not the chosen country updates home', () => {
  assert.equal(homeUpdate({ homeKnown: true, home: 'ES', exit: { cc: 'IT' }, eff: 'DE', idle }), 'IT');
  assert.equal(homeUpdate({ homeKnown: true, home: 'ES', exit: { cc: 'DE' }, eff: 'DE', idle }), null);
  assert.equal(homeUpdate({ homeKnown: true, home: 'ES', exit: { cc: 'ES' }, eff: 'DE', idle }), null);
  assert.equal(homeUpdate({ homeKnown: true, home: 'ES', exit: { cc: 'IT', warp: true }, eff: 'DE', idle }), null);
});
