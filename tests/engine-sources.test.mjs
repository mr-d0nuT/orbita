import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchWithMirrors, loadSources } from '../js/engine/sources.js';
import { createMemoryStore } from '../js/engine/memory.js';

const res = (body, o = {}) => ({
  ok: (o.status ?? 200) < 400, status: o.status ?? 200,
  headers: { get: (k) => (k.toLowerCase() === 'etag' ? o.etag ?? null : o.length != null && k.toLowerCase() === 'content-length' ? String(o.length) : null) },
  text: async () => body,
});
const link = (i, host = `h${i}.example`) => `vless://00000000-0000-4000-8000-00000000000${i}@${host}:443?security=tls&type=tcp#n${i}`;

test('fetchWithMirrors falls back to the next mirror', async () => {
  const seen = [];
  const fetchFn = async (url) => { seen.push(url); if (url.startsWith('https://m0')) throw new TypeError('blocked'); return res('hola', { etag: '"e1"' }); };
  const r = await fetchWithMirrors(['https://m0/a', 'https://m1/a'], { fetchFn, timeoutMs: 100 });
  assert.equal(r.ok, true);
  assert.equal(r.mirrorIndex, 1);
  assert.equal(r.url, 'https://m1/a');
  assert.equal(r.text, 'hola');
  assert.equal(r.etag, '"e1"');
  assert.deepEqual(seen, ['https://m0/a', 'https://m1/a']);
});

test('fetchWithMirrors: HTTP errors, hangs and oversized bodies move on; all failing gives ok:false', async () => {
  const fetchFn = async (url) => {
    if (url.includes('m0')) return res('', { status: 404 });
    if (url.includes('m1')) return new Promise(() => {});
    if (url.includes('m2')) return res('x'.repeat(50), { length: 50 });
    return res('fine');
  };
  const r = await fetchWithMirrors(['https://m0', 'https://m1', 'https://m2', 'https://m3'], { fetchFn, timeoutMs: 30, maxBytes: 10 });
  assert.equal(r.ok, true);
  assert.equal(r.mirrorIndex, 3);
  const bad = await fetchWithMirrors(['https://m0'], { fetchFn, timeoutMs: 30 });
  assert.equal(bad.ok, false);
  assert.equal(bad.status, 404);
  assert.equal(bad.text, null);
});

const cfg = {
  sources: [
    { id: 'radikal', kind: 'v2ray-by-country', mirrors: ['https://r0', 'https://r1'], index: 'Countries/index.json', pattern: 'Countries/{name}.txt' },
    { id: 'soli', kind: 'v2ray-by-country', mirrors: ['https://s0', 'https://s1'], listing: { url: 'https://list/api', dir: '/Countries/', ext: '.txt' }, pattern: 'Countries/{name}.txt' },
    { id: 'barry', kind: 'v2ray-mixed', mirrors: ['https://b0'], files: ['All.txt'] },
  ],
};
const web = {
  'https://r1/Countries/index.json': JSON.stringify({ countries: [{ file: 'Germany.txt' }, { file: 'Hong_Kong.txt' }, { file: 'index.txt' }] }),
  'https://r1/Countries/Germany.txt': [link(1), link(2)].join('\n'),
  'https://r1/Countries/Hong_Kong.txt': link(3),
  'https://list/api': JSON.stringify({ files: [{ name: '/Countries/France.txt' }, { name: '/Countries/Germany.txt' }, { name: '/Countries/sub/x.txt' }, { name: '/README.md' }] }),
  'https://s0/Countries/France.txt': link(4),
  'https://s0/Countries/Germany.txt': link(2),
  'https://b0/All.txt': link(5),
};
const fakeFetch = (log = []) => async (url) => { log.push(url); if (url in web) return res(web[url]); return res('', { status: 404 }); };

test('loadSources follows index/listing, loads only wanted countries and tracks mirrors', async () => {
  const log = [];
  const memory = createMemoryStore();
  const out = await loadSources(cfg, { fetchFn: fakeFetch(log), memory, wanted: { countries: ['DE', 'FR'], mixed: false } });
  const byId = Object.fromEntries(out.map((r) => [r.id, r]));
  assert.equal(out.length, 2, 'mixed source not requested');
  assert.equal(byId.radikal.ok, true);
  assert.equal(byId.radikal.mirrorIndex, 1);
  assert.equal(byId.radikal.count, 2);
  assert.equal(byId.soli.mirrorIndex, 0);
  assert.equal(byId.radikal.fromCache, false);
  assert.ok(!log.some((u) => u.includes('Hong_Kong')), 'HK file not downloaded');
  assert.deepEqual(byId.radikal.data.items.map((i) => i.label), ['DE', 'DE']);
  assert.deepEqual(byId.soli.data.items.map((i) => i.label).sort(), ['DE', 'FR']);
  // country files known from the index, even unloaded ones, give a subscription URL
  assert.equal(byId.radikal.data.urls.HK, 'https://r1/Countries/Hong_Kong.txt');
  assert.equal(byId.soli.data.urls.FR, 'https://s0/Countries/France.txt');
  assert.ok(!('index' in byId.radikal.data.urls));
  const mixed = await loadSources(cfg, { fetchFn: fakeFetch(), memory, wanted: { countries: [], mixed: true, kinds: ['v2ray-mixed'] } });
  assert.equal(mixed.length, 1);
  assert.equal(mixed[0].data.items[0].label, null);
});

test('loadSources falls back to the local cache when the network fails', async () => {
  const memory = createMemoryStore();
  await loadSources(cfg, { fetchFn: fakeFetch(), memory, wanted: { countries: ['DE'], mixed: false } });
  const offline = async () => { throw new TypeError('offline'); };
  const out = await loadSources(cfg, { fetchFn: offline, memory, wanted: { countries: ['DE'], mixed: false } });
  const radikal = out.find((r) => r.id === 'radikal');
  assert.equal(radikal.ok, true);
  assert.equal(radikal.fromCache, true);
  assert.equal(radikal.count, 2);
  const none = await loadSources(cfg, { fetchFn: offline, memory: createMemoryStore(), wanted: { countries: ['DE'], mixed: false } });
  assert.ok(none.every((r) => !r.ok && r.count === 0 && r.error));
  // cacheOnly never touches the network
  let calls = 0;
  const co = await loadSources(cfg, { fetchFn: async () => { calls++; return res(''); }, memory, wanted: { countries: '*', mixed: true, cacheOnly: true } });
  assert.equal(calls, 0);
  assert.equal(co.find((r) => r.id === 'radikal').count, 2);
});

test('loadSources reads opinion files and onionoo defensively', async () => {
  const op = { schema: 1, generatedAt: 1000, servers: { '0123456789abcdef': { ok: true, cc: 'de', cdn: false, ms: 50, mbps: null, okRate: 2, video: { netflix: 'full', youtube: true }, t: 900 }, '__proto__': { ok: true }, bad: { ok: true }, '1111111111111111': 'x' } };
  const vg = { schema: 1, generatedAt: Date.now() - 3600e3, servers: [{ id: 'a1', host: 'h', ip: '203.0.113.4', cc: 'JP', mbps: 80, sessions: 1, uptimeMs: 5, logType: 'x', proto: 'tcp', port: 443 }, { id: '../evil', cc: 'JP' }, 'junk'] };
  const tor = { relays: [{ country: 'de', exit_probability: 0.25 }, { country: 'de', exit_probability: 0.5 }, { country: 'zz', exit_probability: 1 }, {}] };
  const files = {
    'https://o1/opinion.json': JSON.stringify(op), 'https://o1/vpngate.json': JSON.stringify(vg), 'https://o1/status.json': '{"degraded":false}',
    'https://tor/x': JSON.stringify(tor),
  };
  const fetchFn = async (u) => (u in files ? res(files[u]) : res('', { status: 404 }));
  const c = { sources: [
    { id: 'opinion', kind: 'opinion', mirrors: ['https://o0', 'https://o1'], files: ['opinion.json', 'vpngate.json', 'status.json'] },
    { id: 'onionoo', kind: 'onionoo', mirrors: ['https://tor/x'] },
  ] };
  const out = await loadSources(c, { fetchFn, memory: createMemoryStore(), wanted: { countries: [], mixed: false } });
  const o = out.find((r) => r.id === 'opinion');
  assert.equal(o.ok, true);
  assert.equal(o.mirrorIndex, 1);
  assert.equal(o.data.base, 'https://o1');
  assert.deepEqual(Object.keys(o.data.opinion.servers), ['0123456789abcdef']);
  const s = o.data.opinion.servers['0123456789abcdef'];
  assert.equal(s.cc, 'DE'); assert.equal(s.okRate, 1); assert.equal(s.video.netflix, 'full');
  assert.deepEqual(o.data.vpngate.map((v) => v.id), ['a1']);
  assert.equal(o.data.vpngate[0].cc, 'JP');
  const t = out.find((r) => r.id === 'onionoo').data.tor;
  assert.deepEqual(t, { DE: { exits: 2, exitProb: 0.75 } });
  // missing (unpublished data branch) is flagged, not a crash
  const none = await loadSources({ sources: [c.sources[0]] }, { fetchFn: async () => res('', { status: 404 }), memory: createMemoryStore(), wanted: { countries: [], mixed: false } });
  assert.equal(none[0].ok, false);
  assert.equal(none[0].missing, true);
});

test('conditional requests: a 304 keeps the cached text and refreshes its save time', async () => {
  const memory = createMemoryStore();
  const c = { sources: [{ id: 'onionoo', kind: 'onionoo', mirrors: ['https://tor/x'] }] };
  const body = JSON.stringify({ relays: [{ country: 'de', exit_probability: 0.5 }] });
  const sent = [];
  let clock = 100;
  const fetchFn = async (url, init) => {
    sent.push(init.headers?.['If-None-Match'] ?? null);
    if (init.headers?.['If-None-Match'] === '"v1"') return { ok: false, status: 304, headers: { get: () => null }, text: async () => '' };
    return res(body, { etag: '"v1"' });
  };
  const wanted = { countries: [], mixed: false };
  const opts = { fetchFn, memory, wanted, now: () => (clock += 2 * 3600e3), conditional: true };
  await loadSources(c, opts);
  const [r] = await loadSources(c, opts);
  assert.deepEqual(sent, [null, '"v1"']);
  assert.equal(r.ok, true);
  assert.equal(r.fromCache, false);
  assert.equal(r.cachedAt, null);
  assert.deepEqual(r.data.tor, { DE: { exits: 1, exitProb: 0.5 } });
  const kept = await memory.getList('onionoo:details');
  assert.equal(kept.text, body);
  assert.equal(kept.etag, '"v1"');
  assert.equal(kept.t, 100 + 6 * 3600e3, 'save time refreshed');
  // not sent unless asked for (browsers would preflight it and raw.githubusercontent answers 403)
  sent.length = 0;
  await loadSources(c, { ...opts, conditional: false });
  assert.deepEqual(sent, [null]);
});

test('sanitizeVpngate: robot document shape, bare list, and 26 h age limit', async () => {
  const { sanitizeVpngate } = await import('../js/engine/sources.js');
  const row = { id: 'a1', host: 'a1.example.com', ip: '203.0.113.4', cc: 'JP', mbps: 80, sessions: 1, uptimeMs: 5, logType: 'x', proto: 'tcp', port: 443 };
  const now = 1_800_000_000_000;
  assert.equal(sanitizeVpngate({ schema: 1, generatedAt: now - 3600e3, servers: [row] }, { now }).length, 1);
  assert.equal(sanitizeVpngate([row]).length, 1);                                         // formato antiguo
  assert.deepEqual(sanitizeVpngate({ schema: 1, generatedAt: now - 27 * 3600e3, servers: [row] }, { now }), []);
  assert.deepEqual(sanitizeVpngate({ schema: 1, servers: [row] }, { now }), []);           // sin fecha: no se fía
  assert.deepEqual(sanitizeVpngate(null, { now }), []);
  assert.deepEqual(sanitizeVpngate({ servers: 'x' }, { now }), []);
});

test('opinion files are revalidated (no-cache) and no request leaks a referrer', async () => {
  const seen = [];
  const body = { 'https://o/opinion.json': JSON.stringify({ schema: 1, generatedAt: 5, servers: {} }), 'https://o/vpngate.json': '{}', 'https://o/status.json': '{}' };
  const fetchFn = async (u, init) => { seen.push([u, init]); return res(body[u] ?? '', { status: u in body ? 200 : 404 }); };
  const cfg = { sources: [{ id: 'opinion', kind: 'opinion', mirrors: ['https://o'], files: ['opinion.json', 'vpngate.json', 'status.json'] }] };
  await loadSources(cfg, { fetchFn, memory: createMemoryStore(), wanted: { countries: [], mixed: false } });
  assert.equal(seen.length, 3);
  for (const [, init] of seen) { assert.equal(init.cache, 'no-cache'); assert.equal(init.referrerPolicy, 'no-referrer'); assert.equal(init.credentials, 'omit'); }
});

test('Onionoo is requested at most once an hour', async () => {
  let calls = 0;
  const fetchFn = async () => { calls++; return res(JSON.stringify({ relays: [{ country: 'de', exit_probability: 0.5 }] })); };
  const cfg = { sources: [{ id: 'onionoo', kind: 'onionoo', mirrors: ['https://tor/x'] }] };
  const memory = createMemoryStore();
  let t = 1_800_000_000_000;
  const run = () => loadSources(cfg, { fetchFn, memory, now: () => t, wanted: { countries: [], mixed: false } });
  const a = (await run())[0];
  assert.equal(calls, 1); assert.equal(a.reusedAt, undefined);
  t += 20 * 60e3;
  const b = (await run())[0];
  assert.equal(calls, 1); assert.equal(b.ok, true); assert.equal(b.fromCache, false); assert.equal(b.reusedAt, 1_800_000_000_000);
  assert.deepEqual(b.data.tor, { DE: { exits: 1, exitProb: 0.5 } });
  t += 41 * 60e3;
  await run();
  assert.equal(calls, 2);
});
