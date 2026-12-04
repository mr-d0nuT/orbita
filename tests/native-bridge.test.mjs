import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createNative, normalizeIncoming, pickLinks, NATIVE_MAX_LINKS } from '../js/app/native.js';
import { handoffPlan } from '../js/app/handoff.js';
import { createEngine } from '../js/engine/worker.js';
import { createMemoryStore } from '../js/engine/memory.js';

// Puente simulado: lo que el WebView inyectaría como window.NativeBridge.
function fakeBridge({ viaListener = true } = {}) {
  const sent = [];
  const listeners = [];
  const b = { postMessage: (s) => sent.push(JSON.parse(s)) };
  if (viaListener) b.addEventListener = (type, fn) => { if (type === 'message') listeners.push(fn); };
  b.deliver = (msg) => { const ev = { data: typeof msg === 'string' ? msg : JSON.stringify(msg) }; if (viaListener) listeners.forEach((f) => f(ev)); else b.onmessage?.(ev); };
  return { b, sent };
}
const raw = (n) => `vless://00000000-0000-4000-8000-${String(n).padStart(12, '0')}@h${n}.example:443?security=tls#n${n}`;

test('without a bridge everything is a harmless no-op (the web behaves as before)', async () => {
  const n = createNative(() => undefined);
  assert.equal(n.isNative(), false);
  assert.equal(n.nativeConnect({ cc: 'DE', best: [{ raw: raw(1) }] }), false);
  assert.equal(n.nativeDisconnect(), false);
  assert.equal(n.nativeOpenExternal('https://x.example'), false);
  assert.equal(await n.nativeReady(10), null);
  const off = n.onNative(() => {}); off();
});

test('connect sends the top raw links, deduped and capped, with a valid country only', () => {
  const { b, sent } = fakeBridge();
  const n = createNative(() => b);
  assert.equal(n.isNative(), true);
  const best = Array.from({ length: 45 }, (_, i) => ({ raw: raw(i % 40) }));
  assert.equal(n.nativeConnect({ cc: 'DE', name: 'Alemania', best }), true);
  assert.equal(sent[0].t, 'connect');
  assert.equal(sent[0].cc, 'DE');
  assert.equal(sent[0].name, 'Alemania');
  assert.equal(sent[0].links.length, NATIVE_MAX_LINKS);
  assert.equal(new Set(sent[0].links).size, sent[0].links.length);
  assert.equal(sent[0].links[0], raw(0));
  assert.equal(n.nativeConnect({ cc: 'de', best }), false, 'lowercase / bad cc refused');
  assert.equal(n.nativeConnect({ cc: 'DE', best: [] }), false);
  assert.equal(n.nativeConnect({ cc: 'DE', best: [{ raw: 'x'.repeat(5000) }, { raw: 42 }, null] }), false, 'hostile entries dropped');
  assert.equal(sent.length, 1);
  assert.deepEqual(pickLinks([{ raw: 'a' }, 'b', { raw: 'a' }]), ['a', 'b']);
});

test('disconnect, status, explore hook, openExternal and download messages', () => {
  const { b, sent } = fakeBridge();
  const n = createNative(() => b);
  n.nativeDisconnect(); n.nativeStatus();
  assert.deepEqual(sent.map((m) => m.t), ['disconnect', 'status']);
  assert.equal(n.nativeExplore({ cc: 'FR', links: [raw(1), raw(2)] }), true);
  assert.deepEqual(sent.at(-1), { t: 'explore', cc: 'FR', links: [raw(1), raw(2)] });
  assert.equal(n.nativeExplore({ links: [] }), false);
  assert.equal(n.nativeOpenExternal('hiddify://'), true);
  assert.deepEqual(sent.at(-1), { t: 'openExternal', url: 'hiddify://' });
  assert.equal(n.nativeOpenExternal('x'.repeat(5000)), false);
  assert.equal(n.nativeDownload({ name: 'a.ovpn', mime: 'application/x-openvpn-profile', text: 'remote x 1' }), true);
  assert.deepEqual(sent.at(-1), { t: 'download', name: 'a.ovpn', mime: 'application/x-openvpn-profile', text: 'remote x 1' });
  assert.equal(n.nativeDownload({ name: 'big', mime: 'text/plain', text: 'x'.repeat(600 * 1024) }), false);
});

test('state messages are normalized; hostile or malformed ones are ignored', () => {
  const ok = normalizeIncoming(JSON.stringify({ t: 'state', phase: 'connected', cc: 'DE', activeTag: 's-1', delays: { 's-0': 120, 's-1': 80, bad: -3, nan: 'x' }, tags: { 's-1': 'h1.example:443', 'x': 5 }, up: 10, down: 20, error: null }));
  assert.deepEqual(ok, { t: 'state', phase: 'connected', cc: 'DE', activeTag: 's-1', delays: { 's-0': 120, 's-1': 80 }, tags: { 's-1': 'h1.example:443' }, up: 10, down: 20, error: null });
  assert.equal(normalizeIncoming('{nope'), null);
  assert.equal(normalizeIncoming(null), null);
  assert.equal(normalizeIncoming('{"t":"evil"}'), null);
  const weird = normalizeIncoming({ t: 'state', phase: 'hacked', cc: '<script>', activeTag: 'x'.repeat(100), error: 'e'.repeat(1000), delays: 'no' });
  assert.equal(weird.phase, 'idle'); assert.equal(weird.cc, null); assert.equal(weird.activeTag, null); assert.equal(weird.error, null); assert.deepEqual(weird.delays, {});
  assert.equal(normalizeIncoming({ t: 'exit', ip: '1.2.3.4', cc: 'ES' }).cc, 'ES');
  assert.equal(normalizeIncoming({ t: 'exit', ip: '1.2.3.4', cc: 'ESP' }), null);
  const ex = normalizeIncoming({ t: 'explore', results: [{ raw: 'a', ok: true, ms: 5, exitCc: 'DE', t: 1 }, { nope: 1 }, null] });
  assert.equal(ex.results.length, 1);
});

for (const viaListener of [true, false]) {
  test(`onNative delivers states (${viaListener ? 'addEventListener' : 'onmessage'}) and survives a broken handler`, () => {
    const { b } = fakeBridge({ viaListener });
    const n = createNative(() => b);
    const got = [];
    n.onNative(() => { throw new Error('boom'); });
    const off = n.onNative((m) => got.push(m));
    b.deliver({ t: 'state', phase: 'connecting', cc: 'NL' });
    b.deliver('garbage');
    b.deliver({ t: 'state', phase: 'error', error: 'Sin permiso' });
    off();
    b.deliver({ t: 'state', phase: 'idle' });
    assert.deepEqual(got.map((m) => [m.phase, m.error]), [['connecting', null], ['error', 'Sin permiso']]);
  });
}

test('nativeReady asks for the status and resolves with the first state, before anything else runs', async () => {
  const { b, sent } = fakeBridge();
  b.postMessage = (s) => { const m = JSON.parse(s); sent.push(m); if (m.t === 'status') queueMicrotask(() => b.deliver({ t: 'state', phase: 'connected', cc: 'FR' })); };
  const n = createNative(() => b);
  const st = await n.nativeReady(500);
  assert.equal(st.phase, 'connected'); assert.equal(st.cc, 'FR');
  assert.deepEqual(sent.map((m) => m.t), ['status']);
  const silent = fakeBridge();
  assert.equal(await createNative(() => silent.b).nativeReady(20), null, 'no answer -> null, the app goes on');
});

test('handoffPlan has a native action (no clipboard, no other app)', () => {
  const best = Array.from({ length: 40 }, (_, i) => ({ raw: raw(i), proto: 'vless', cc: 'DE' }));
  const plan = handoffPlan({ os: 'android', standalone: false, action: 'native', cc: 'DE', best, client: 'hiddify' });
  assert.equal(plan.primary.kind, 'native');
  assert.equal(plan.primary.cc, 'DE');
  assert.equal(plan.primary.name, 'Alemania');
  assert.equal(plan.primary.links.length, NATIVE_MAX_LINKS);
  assert.equal(plan.primary.links[0], raw(0));
  assert.equal(plan.install, null);
  assert.ok(plan.steps.length >= 2);
});

test('downloads and external links go through the bridge when it exists', async () => {
  const { b, sent } = fakeBridge();
  globalThis.NativeBridge = b;
  try {
    const { downloadBlob, openLink, downloadOvpn } = await import('../js/app/deliver.js');
    const blob = downloadBlob('hola', 'text/plain', 'orbita.txt');
    assert.equal(blob.size, 4);
    assert.deepEqual(sent.at(-1), { t: 'download', name: 'orbita.txt', mime: 'text/plain', text: 'hola' });
    openLink('openvpn://import-profile/https://x.example/a.ovpn');
    assert.equal(sent.at(-1).t, 'openExternal');
    openLink('javascript:alert(1)');
    assert.equal(sent.length, 2, 'not an allowed scheme: nothing is sent');
    const ok = await downloadOvpn('https://raw.example/a/Test_1.ovpn', { fetchFn: async () => ({ ok: true, text: async () => 'client\nremote 1.2.3.4 443\n' }) });
    assert.equal(ok, true);
    assert.equal(sent.at(-1).name, 'Test_1.ovpn');
    const { runPrimary } = await import('../js/app/ui/plan-view.js');
    const r = await runPrimary({ kind: 'native', cc: 'DE', name: 'Alemania', links: [raw(1)] });
    assert.equal(r.opened, true);
    assert.deepEqual(sent.at(-1), { t: 'connect', cc: 'DE', name: 'Alemania', links: [raw(1)] });
  } finally { delete globalThis.NativeBridge; }
});

test('main.js: no service worker inside the app, and the native status is read before the first exit check', () => {
  const src = readFileSync(new URL('../js/app/main.js', import.meta.url), 'utf8');
  assert.match(src, /if \(!S\.native && location\.hostname !== 'appassets\.androidplatform\.net' && 'serviceWorker' in navigator/);
  assert.match(src, /nativeUp\.then\(\(\) => verify\(true\)\)/);
  assert.match(src, /if \(S\.native && S\.pending && S\.nat\?\.phase !== 'connected'\) return;/);
});

// ---- el motor deja de sondear con la VPN nativa activa ----
const link = (n, host) => `vless://00000000-0000-4000-8000-${String(n).padStart(12, '0')}@${host}:443?security=tls&type=tcp#n${n}`;
const res = (body, status = 200) => ({ ok: status < 400, status, headers: { get: () => null }, text: async () => body });
const cfg = { sources: [{ id: 'radikal', kind: 'v2ray-by-country', mirrors: ['https://r0'], index: 'Countries/index.json', pattern: 'Countries/{name}.txt' }] };

function engineSetup() {
  const posts = [], requests = [];
  const web = {
    'https://r0/Countries/index.json': JSON.stringify({ countries: [{ file: 'Germany.txt' }] }),
    'https://r0/Countries/Germany.txt': Array.from({ length: 4 }, (_, i) => link(i + 1, `de${i}.example`)).join('\n'),
  };
  let t = 1_800_000_000_000;
  const fetchFn = async (url) => {
    requests.push(url);
    if (/^https:\/\/[a-z0-9.]+:\d+\/$/.test(url)) return { type: 'opaque' };
    return url in web ? res(web[url]) : res('', 404);
  };
  const engine = createEngine({ cfg, fetchFn, memory: createMemoryStore(), now: () => (t += 11), post: (m) => posts.push(m), probeTimeoutMs: 20 });
  const probes = () => requests.filter((u) => /^https:\/\/[a-z0-9.]+:\d+\/$/.test(u)).length;
  return { engine, probes, requests };
}

test('worker: with the native VPN up it does not probe from the device; it resumes after', async () => {
  const { engine, probes } = engineSetup();
  await engine.handle({ type: 'pause', on: true });
  await engine.handle({ type: 'init' });
  await engine.handle({ type: 'select', cc: 'DE' });
  await engine.handle({ type: 'probe' });
  await engine.handle({ type: 'visibility', hidden: false });
  assert.equal(probes(), 0, 'no probes while paused');
  await engine.handle({ type: 'pause', on: false });
  assert.ok(probes() > 0, 'resuming runs a quick round');
  const before = probes();
  await engine.handle({ type: 'probeResult', results: [{ raw: raw(1), ok: true, ms: 50, exitCc: 'DE', t: 1 }] });
  assert.equal(probes(), before, 'probeResult hook is accepted and inert');
});

test('a repeated identical error state still reaches the page every time (no dedupe in the adapter)', () => {
  const { b } = fakeBridge();
  const n = createNative(() => b);
  const got = [];
  n.onNative((m) => got.push(m.error));
  const err = { t: 'state', phase: 'error', error: 'Has cancelado el permiso de VPN.' };
  b.deliver(err); b.deliver(err);
  assert.deepEqual(got, [err.error, err.error]);
});

test('page re-requests status on focus/visibility while a native connect is pending; init waits for the native status; Back closes sheets', () => {
  const src = readFileSync(new URL('../js/app/main.js', import.meta.url), 'utf8');
  assert.match(src, /if \(!document\.hidden && S\.native && S\.pending\) nativeStatus\(\)/);
  assert.match(src, /if \(S\.native && S\.pending\) nativeStatus\(\)/);
  assert.match(src, /nativeUp\.then\(\(\) => \{\s*send\(\{ type: 'init' \}\)/);
  assert.match(src, /nativeUp\.then\(\(\) => verify\(false\)\)/);
  assert.match(src, /nativeBackResult\(open, m\.id\)/);
});

test('back message from native is normalized and the answer is posted', () => {
  assert.deepEqual(normalizeIncoming('{"t":"back","id":7}'), { t: 'back', id: 7 });
  const { b, sent } = fakeBridge();
  const n = createNative(() => b);
  n.nativeBackResult(true, 7); n.nativeBackResult('yes', 8);
  assert.deepEqual(sent, [{ t: 'backResult', id: 7, handled: true }, { t: 'backResult', id: 8, handled: false }]);
});

test('deny -> connect again -> deny: each attempt posts a connect and each denial reaches the page', () => {
  const { b, sent } = fakeBridge();
  const n = createNative(() => b);
  const got = [];
  n.onNative((m) => got.push([m.phase, m.error]));
  const best = [{ raw: raw(1) }];
  const denied = { t: 'state', phase: 'idle', error: 'Has cancelado el permiso de VPN.' };
  assert.equal(n.nativeConnect({ cc: 'DE', best }), true); b.deliver(denied);
  assert.equal(n.nativeConnect({ cc: 'DE', best }), true); b.deliver(denied);
  assert.equal(sent.filter((m) => m.t === 'connect').length, 2);
  assert.deepEqual(got, [['idle', denied.error], ['idle', denied.error]]);
});
