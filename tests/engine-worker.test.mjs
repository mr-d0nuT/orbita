import test from 'node:test';
import assert from 'node:assert/strict';
import { createEngine, keepOrPick } from '../js/engine/worker.js';
import { createMemoryStore } from '../js/engine/memory.js';
import { parseLink, fingerprint } from '../js/shared/links.js';

const T0 = 1_800_000_000_000;
const H = 3600e3;
const res = (body, status = 200) => ({ ok: status < 400, status, headers: { get: () => null }, text: async () => body });
const link = (n, host) => `vless://00000000-0000-4000-8000-${String(n).padStart(12, '0')}@${host}:443?security=tls&type=tcp#n${n}`;

const cfg = {
  sources: [
    { id: 'radikal', kind: 'v2ray-by-country', mirrors: ['https://r0', 'https://r1'], index: 'Countries/index.json', pattern: 'Countries/{name}.txt' },
    { id: 'barry', kind: 'v2ray-mixed', mirrors: ['https://b0'], files: ['All.txt'] },
    { id: 'onionoo', kind: 'onionoo', mirrors: ['https://tor/x'] },
    { id: 'opinion', kind: 'opinion', mirrors: ['https://o0', 'https://o1'], files: ['opinion.json', 'vpngate.json', 'status.json'] },
  ],
};
const COUNTRIES = { Germany: ['DE', 6], France: ['FR', 4], Spain: ['ES', 5], Japan: ['JP', 3] };
const links = {}; // name -> [raw]
let n = 0;
for (const [name, [cc, count]] of Object.entries(COUNTRIES)) {
  links[name] = Array.from({ length: count }, (_, i) => link(++n, `${cc.toLowerCase()}${i}.example`));
}
const fpOf = async (raw) => fingerprint(parseLink(raw));

async function makeWeb({ withOpinion = true } = {}) {
  const web = {
    'https://r0/Countries/index.json': JSON.stringify({ countries: Object.keys(COUNTRIES).map((c) => ({ file: `${c}.txt` })) }),
    'https://b0/All.txt': links.Japan.join('\n'),
    'https://tor/x': JSON.stringify({ relays: [{ country: 'de', exit_probability: 0.1 }, { country: 'is', exit_probability: 0.05 }] }),
  };
  for (const [name, list] of Object.entries(links)) web[`https://r0/Countries/${name}.txt`] = list.join('\n');
  if (withOpinion) {
    const servers = {};
    // Spain (the user's country) looks best by far; Germany second; France weaker
    for (const [name, [cc]] of Object.entries(COUNTRIES)) {
      for (const [i, raw] of links[name].entries()) {
        servers[await fpOf(raw)] = { ok: cc !== 'JP', cc, cdn: false, ms: cc === 'ES' ? 20 : cc === 'DE' ? 60 : 200 + i, mbps: null, okRate: cc === 'ES' ? 1 : 0.8, video: { netflix: null, youtube: null }, t: T0 - H };
      }
    }
    web['https://o0/opinion.json'] = JSON.stringify({ schema: 1, generatedAt: T0 - H, servers });
    web['https://o0/vpngate.json'] = JSON.stringify({ schema: 1, generatedAt: T0 - H, servers: [{ id: 'x1', host: 'v', ip: '203.0.113.1', cc: 'DE', mbps: 50, sessions: 1, uptimeMs: 1, logType: 'n', proto: 'tcp', port: 443, tcp: true }, { id: 'x2', host: 'v', ip: '203.0.113.2', cc: 'JP', mbps: 10, sessions: 1, uptimeMs: 1, logType: 'n', proto: 'tcp', port: 443, tcp: null }] });
    web['https://o0/status.json'] = '{}';
  }
  return web;
}

function setup(web, { memory = createMemoryStore(), offline = false, gate = null } = {}) {
  const posts = [];
  const requests = [];
  let t = T0;
  const fetchFn = async (url, init) => {
    requests.push(url);
    if (gate && url === 'https://o0/opinion.json') await gate.promise;
    if (offline) throw new TypeError('offline');
    if (/^https:\/\/[a-z0-9.]+:\d+\/$/.test(url) && !(url in web)) {
      // Japan never answers: its probes time out (an error alone still counts as a measurement)
      if (url.startsWith('https://jp')) return new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(new DOMException('x', 'AbortError'))));
      return { type: 'opaque' };
    }
    if (url in web) return res(web[url]);
    return res('', 404);
  };
  const now = offline ? () => T0 : () => (t += 11);
  const engine = createEngine({ cfg, fetchFn, memory, now, post: (m) => posts.push(m), probeTimeoutMs: 20 });
  const last = () => posts.filter((p) => p.type === 'state').at(-1).state;
  return { engine, posts, requests, last, memory };
}

test('worker reports cache-only state without network; error without cache', async () => {
  const memory = createMemoryStore();
  const first = setup(await makeWeb(), { memory });
  await first.engine.handle({ type: 'init' });
  assert.equal(first.last().phase, 'idle');
  assert.ok(first.last().countries.length >= 4);

  const off = setup({}, { memory, offline: true });
  await off.engine.handle({ type: 'init' });
  assert.equal(off.last().phase, 'cache');
  const de = off.last().countries.find((c) => c.cc === 'DE');
  assert.equal(de.total, 6);
  assert.ok(off.last().brain.sources.every((s) => !s.ok || s.fromCache));
  // the age of what is painted is surfaced: oldest saved copy in use
  const savedAt = (await memory.getList('radikal:index')).t;
  const st = off.last();
  assert.ok(Number.isFinite(st.brain.dataAge) && st.brain.dataAge <= savedAt);
  assert.equal(st.updatedAt, st.brain.dataAge);
  assert.ok(st.brain.sources.filter((x) => x.ok).every((x) => Number.isFinite(x.cachedAt)));
  assert.equal(first.last().brain.dataAge, null, 'fresh data has no age');
  // offline is not censorship
  assert.equal(st.censor, false);

  const empty = setup({}, { offline: true });
  await empty.engine.handle({ type: 'init' });
  assert.equal(empty.last().phase, 'error');
  assert.equal(empty.last().countries.length, 0);
});

test('worker excludes user country in AUTO and posts best', async () => {
  const { engine, last } = setup(await makeWeb());
  await engine.handle({ type: 'init' });
  await engine.handle({ type: 'exit', cc: 'ES', loc: [40.4, -3.7] });
  await engine.handle({ type: 'select', cc: 'AUTO' });
  const s = last();
  assert.equal(s.selected, 'AUTO');
  assert.ok(s.autoPick);
  assert.notEqual(s.autoPick, 'ES');
  assert.ok(s.best.length > 0 && s.best.length <= 10);
  assert.ok(s.best.every((b) => b.cc === s.autoPick));
  // Spain stays listed and responding; JP has zero responders but is listed and never auto-picked
  const es = s.countries.find((c) => c.cc === 'ES');
  assert.ok(es.responding > 0);
  assert.equal(s.countries.find((c) => c.cc === 'JP')?.responding ?? 0, 0);
  assert.notEqual(s.autoPick, 'JP');
  assert.deepEqual(s.tor.DE, { exits: 1, exitProb: 0.1 });
  assert.ok(s.countries.some((c) => c.cc === 'IS'), 'tor-only country is listed');
  assert.equal(s.brain.robotUsable, true);
  assert.equal(s.brain.robotAt, T0 - H);
});

test('explicit selection: best, vpngate with ovpnUrl, subUrl', async () => {
  const { engine, last } = setup(await makeWeb());
  await engine.handle({ type: 'select', cc: 'DE' });
  await engine.handle({ type: 'init' });
  const s = last();
  assert.equal(s.selected, 'DE');
  assert.equal(s.best.length, 6);
  assert.deepEqual(s.vpngate.map((v) => [v.id, v.ovpnUrl]), [['x1', 'https://o0/ovpn/x1.ovpn']]);
  assert.equal(s.subUrl, 'https://r0/Countries/Germany.txt');
  await engine.handle({ type: 'select', cc: 'FR' });
  assert.equal(last().subUrl, 'https://r0/Countries/France.txt');
  assert.equal(last().selected, 'FR');
  assert.equal(last().vpngate.length, 0);
});

test('verified feedback reorders', async () => {
  const { engine, last } = setup(await makeWeb());
  await engine.handle({ type: 'select', cc: 'FR' });
  await engine.handle({ type: 'init' });
  const before = last().best;
  const target = before.at(-1);
  assert.notEqual(before[0].fp, target.fp);
  await engine.handle({ type: 'verified', fps: [target.fp], cc: 'FR', ok: true });
  assert.equal(last().best[0].fp, target.fp);
  // a connection that exited through another country sinks that server
  await engine.handle({ type: 'verified', fps: [target.fp], cc: 'NL', ok: false });
  const wrong = before[0];
  await engine.handle({ type: 'verified', fps: [wrong.fp], cc: 'NL', ok: false });
  assert.equal(last().best.at(-1).fp, wrong.fp);
});

test('first paint budget: only candidate country files and no mixed lists up front', async () => {
  const { engine, requests, last } = setup(await makeWeb());
  await engine.handle({ type: 'select', cc: 'FR' });
  await engine.handle({ type: 'init' });
  assert.ok(last().countries.length >= 4, 'all countries end up listed');
  // phase order: the effective country file is requested before any mixed list
  const iFr = requests.indexOf('https://r0/Countries/France.txt');
  const iMixed = requests.indexOf('https://b0/All.txt');
  assert.ok(iFr >= 0 && iMixed > iFr);
});

test('censor override and video flag are honoured; works without a published opinion', async () => {
  const { engine, last } = setup(await makeWeb({ withOpinion: false }));
  await engine.handle({ type: 'init' });
  assert.equal(last().censor, false);
  assert.equal(last().brain.robotUsable, false);
  assert.equal(last().brain.robotAt, null);
  assert.ok(last().countries.find((c) => c.cc === 'DE').total === 6);
  await engine.handle({ type: 'censor', on: true });
  assert.equal(last().censor, true);
  await engine.handle({ type: 'censor', on: null });
  assert.equal(last().censor, false);
  await engine.handle({ type: 'video', on: true });
  assert.equal(last().autoPick, null, 'no platform confirmed => nothing for video-only auto');
});

test('re-probe cadence: 5 min visible, 15 min hidden, quick probe when coming back', async () => {
  const web = await makeWeb();
  const armed = [];
  const timers = { set: (fn, ms) => { armed.push({ fn, ms }); return armed.length; }, clear: () => {} };
  const posts = [];
  let t = T0;
  const fetchFn = async (url) => (url in web ? res(web[url]) : /^https:\/\/[a-z0-9.]+:\d+\/$/.test(url) ? { type: 'opaque' } : res('', 404));
  const engine = createEngine({ cfg, fetchFn, memory: createMemoryStore(), now: () => (t += 11), post: (m) => posts.push(m), timers });
  await engine.handle({ type: 'init' });
  assert.equal(armed.at(-1).ms, 5 * 60e3);
  await engine.handle({ type: 'visibility', hidden: true });
  assert.equal(armed.at(-1).ms, 15 * 60e3);
  t += 60e3;
  const before = engine.getState().brain.lastProbeAt;
  await engine.handle({ type: 'visibility', hidden: false });
  assert.equal(armed.at(-1).ms, 5 * 60e3);
  assert.ok(engine.getState().brain.lastProbeAt > before, 'quick probe ran on return');
});

test('an exception in a job surfaces as error, keeps data and the next cycle still runs', async () => {
  const web = await makeWeb();
  const armed = [];
  const timers = { set: (fn, ms) => { armed.push(ms); return armed.length; }, clear: () => {} };
  const posts = [];
  let boom = true;
  const fetchFn = async (url) => (url in web ? res(web[url]) : /^https:\/\/[a-z0-9.]+:\d+\/$/.test(url) ? { type: 'opaque' } : res('', 404));
  let t = T0;
  const engine = createEngine({
    cfg, fetchFn, memory: createMemoryStore(), now: () => (t += 11), timers,
    post: (m) => { if (boom && m.state.phase === 'probing') { boom = false; throw new Error('boom'); } posts.push(m); },
  });
  await engine.handle({ type: 'init' });
  const s = posts.at(-1).state;
  assert.equal(s.phase, 'error');
  assert.equal(s.brain.lastError, 'boom');
  assert.ok(s.countries.length >= 4, 'data stays visible');
  assert.equal(armed.length > 0, true, 'timer re-armed');
  await engine.handle({ type: 'probe' });
  const ok = posts.at(-1).state;
  assert.equal(ok.phase, 'idle');
  assert.equal(ok.brain.lastError, null);
});

test('AUTO pick is sticky: small changes do not flip it, losing all live servers does', () => {
  const c = (cc, score, responding = 5) => ({ cc, score, responding, video: { netflix: false, youtube: false } });
  const o = { userCC: null, videoOnly: false, userLoc: null };
  assert.equal(keepOrPick([c('DE', 100), c('FR', 105)], 'DE', o), 'DE');
  assert.equal(keepOrPick([c('DE', 100), c('FR', 110)], 'DE', o), 'DE');
  assert.equal(keepOrPick([c('DE', 100), c('FR', 140)], 'DE', o), 'FR', 'a clear margin wins');
  assert.equal(keepOrPick([c('DE', 100, 0), c('FR', 101)], 'DE', o), 'FR', 'no live servers left');
  assert.equal(keepOrPick([c('DE', 100), c('FR', 101)], 'DE', { ...o, userCC: 'DE' }), 'FR', 'now the user country');
  assert.equal(keepOrPick([c('DE', 100), c('FR', 101)], null, o), 'FR', 'first pick is the best');
});

test('a select during a slow fetch loads the new country right away', async () => {
  const gate = {};
  gate.promise = new Promise((r) => { gate.open = r; });
  const { engine, last, posts, requests } = setup(await makeWeb(), { gate });
  const tick = () => new Promise((r) => setImmediate(r));
  const until = async (f) => { for (let i = 0; i < 500 && !f(); i++) await tick(); assert.ok(f(), 'condition reached'); };
  const init = engine.handle({ type: 'init' });
  await until(() => requests.includes('https://o0/opinion.json'));
  engine.handle({ type: 'select', cc: 'DE' });
  await until(() => posts.some((p) => p.state.selected === 'DE' && p.state.best.length === 6));
  assert.equal(last().phase, 'fetching', 'the slow fetch is still pending');
  gate.open();
  await init;
  assert.equal(last().selected, 'DE');
  assert.equal(last().best.length, 6);
});

test('probes faster than the physics floor are blocked: not responding, no bestMs', async () => {
  // fake clock: probes "answer" in 88 ms (deterministic). From New Zealand (RTT floor > 100 ms) that is impossible for Germany/France;
  // with no location (floor 5 ms) it is a normal measurement.
  const far = setup(await makeWeb({ withOpinion: false }));
  await far.engine.handle({ type: 'exit', cc: 'NZ', loc: [-40.9, 174.9] });
  await far.engine.handle({ type: 'init' });
  const near = setup(await makeWeb({ withOpinion: false }));
  await near.engine.handle({ type: 'init' });
  for (const cc of ['DE', 'FR']) {
    const c = far.last().countries.find((x) => x.cc === cc), n = near.last().countries.find((x) => x.cc === cc);
    assert.ok(n.responding > 0 && n.bestMs <= 88, `near ${cc} ${JSON.stringify(n)}`);
    assert.ok(c.responding < n.responding, `far ${cc} responds less`);
    assert.ok(c.bestMs === null || c.bestMs >= 100, `far ${cc} bestMs ${c.bestMs} is above the floor`);
  }
});

// I2: a network that resets a port instantly makes servers of many countries «answer» in the same few ms.
test('same-time answers from several countries on one port are treated as a local reset, not as live servers', async () => {
  const cc4 = { Germany: 'DE', France: 'FR', Netherlands: 'NL', Italy: 'IT' };
  const mk = (n, host) => `vless://00000000-0000-4000-8000-${String(n).padStart(12, '0')}@${host}:8443?security=tls&type=tcp#n${n}`;
  const web = { 'https://r0/Countries/index.json': JSON.stringify({ countries: Object.keys(cc4).map((c) => ({ file: `${c}.txt` })) }) };
  let n = 100;
  for (const [name, cc] of Object.entries(cc4)) web[`https://r0/Countries/${name}.txt`] = [0, 1].map((i) => mk(++n, `${cc.toLowerCase()}${i}.example`)).join('\n');
  const c = { sources: [{ id: 'radikal', kind: 'v2ray-by-country', mirrors: ['https://r0'], index: 'Countries/index.json', pattern: 'Countries/{name}.txt' }] };
  // las 8 sondas arrancan a la vez y todas «contestan» exactamente 6 ms después: el mismo reinicio local
  let clock = T0;
  const fetchFn = async (url) => {
    if (url in web) return res(web[url]);
    if (/^https:\/\/[a-z0-9.]+:\d+\/$/.test(url)) { const s = clock; await Promise.resolve(); clock = s + 6; return { type: 'opaque' }; }
    return res('', 404);
  };
  const engine = createEngine({ cfg: c, fetchFn, memory: createMemoryStore(), now: () => clock, post: () => {}, probeTimeoutMs: 20 });
  await engine.handle({ type: 'init' });
  const s = engine.getState();
  assert.equal(s.brain.probed, 8);
  assert.equal(s.countries.reduce((a, x) => a + x.responding, 0), 0, 'nothing responds: it was the same reset every time');
  assert.equal(s.brain.responding, 0);
  assert.ok(s.best.every((b) => b.local.probes.every((p) => p.ms === null)), 'the stored measurements are no-response, not 6 ms');
});

// I7
test('repeated «probe» messages are coalesced into one queued cycle', async () => {
  const web = await makeWeb();
  const { engine, requests } = setup(web);
  await engine.handle({ type: 'init' });
  const opinionFetches = () => requests.filter((u) => u === 'https://o0/opinion.json').length;
  const before = opinionFetches();
  await Promise.all([engine.handle({ type: 'probe' }), engine.handle({ type: 'probe' }), engine.handle({ type: 'probe' }), engine.handle({ type: 'probe' })]);
  assert.equal(opinionFetches() - before, 1, 'four messages, one cycle');
  await engine.handle({ type: 'probe' });
  assert.equal(opinionFetches() - before, 2);
});

test('hidden page: the first cycle probes only the quick batch and downloads no extra lists', async () => {
  const web = await makeWeb();
  const { engine, requests } = setup(web);
  await engine.handle({ type: 'visibility', hidden: true });
  await engine.handle({ type: 'init' });
  assert.ok(!requests.includes('https://b0/All.txt'), 'the mixed list waits until the page is visible');
  const probes = requests.filter((u) => /^https:\/\/[a-z0-9.]+:\d+\/$/.test(u));
  assert.ok(probes.length > 0 && probes.length <= 30, `${probes.length} probes`);
});

// I3: the engine hands over enough servers for several different batches of 10
test('best exposes up to 30 servers so the UI can hand out different batches', async () => {
  const web = { 'https://r0/Countries/index.json': JSON.stringify({ countries: [{ file: 'Germany.txt' }] }) };
  web['https://r0/Countries/Germany.txt'] = Array.from({ length: 45 }, (_, i) => link(500 + i, `de${i}.example`)).join('\n');
  const c = { sources: [{ id: 'radikal', kind: 'v2ray-by-country', mirrors: ['https://r0'], index: 'Countries/index.json', pattern: 'Countries/{name}.txt' }] };
  const fetchFn = async (url) => (url in web ? res(web[url]) : /^https:\/\/[a-z0-9.]+:\d+\/$/.test(url) ? { type: 'opaque' } : res('', 404));
  let t = T0;
  const engine = createEngine({ cfg: c, fetchFn, memory: createMemoryStore(), now: () => (t += 11), post: () => {} });
  await engine.handle({ type: 'init' });
  await engine.handle({ type: 'select', cc: 'DE' });
  const s = engine.getState();
  assert.equal(s.best.length, 30);
  assert.equal(new Set(s.best.map((b) => b.fp)).size, 30);
  assert.equal(s.loadingEff, false);
});

// I5: a failed fuentes.json download is retried (inside the job first, then by the timer), not abandoned
test('fuentes.json that fails to load is retried with backoff and then by the timer', async () => {
  const web = await makeWeb();
  const armed = [];
  const timers = { set: (fn, ms) => { armed.push({ fn, ms }); return armed.length; }, clear: () => {} };
  let calls = 0;
  let up = false;
  const getCfg = async () => { calls++; if (!up && calls <= 1) throw new Error('offline'); if (!up) throw new Error('offline'); return cfg; };
  const fetchFn = async (url) => (url in web ? res(web[url]) : /^https:\/\/[a-z0-9.]+:\d+\/$/.test(url) ? { type: 'opaque' } : res('', 404));
  let t = T0;
  const posts = [];
  const engine = createEngine({ getCfg, fetchFn, memory: createMemoryStore(), now: () => (t += 11), post: (m) => posts.push(m), timers, cfgBackoffMs: 1 });
  await engine.handle({ type: 'init' });
  assert.equal(calls, 3, 'three attempts inside the job');
  assert.equal(engine.getState().phase, 'error');
  assert.equal(armed.at(-1).ms, 30e3, 'the timer is armed to try again');
  up = true;
  armed.at(-1).fn();                                   // salta el temporizador
  await engine.handle({ type: 'probe' });              // y espera a que termine (se funde con el ciclo en cola)
  await new Promise((r) => setTimeout(r, 50));
  const s = engine.getState();
  assert.ok(s.countries.length >= 4, 'sources loaded once fuentes.json arrived');
  assert.notEqual(s.phase, 'error');
});

// D1
test('server records not touched for 30 days are swept, at most once a day', async () => {
  const web = await makeWeb();
  const memory = createMemoryStore();
  const old = { t: T0 - 40 * 24 * H, ms: 30 };
  await memory.addProbe('aaaaaaaaaaaaaaaa', old);
  await memory.addProbe('bbbbbbbbbbbbbbbb', { t: T0 - 2 * 24 * H, ms: 30 });
  const { engine } = setup(web, { memory });
  await engine.handle({ type: 'init' });
  const got = await memory.getRecords(['aaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbb']);
  assert.ok(!got.has('aaaaaaaaaaaaaaaa') && got.has('bbbbbbbbbbbbbbbb'));
  assert.ok(Number.isFinite(await memory.getPref('sweptAt')));
  await memory.addProbe('cccccccccccccccc', old);
  const again = setup(web, { memory });
  await again.engine.handle({ type: 'init' });
  assert.ok((await memory.getRecords(['cccccccccccccccc'])).has('cccccccccccccccc'), 'not swept twice in a day');
});

// D12: a confirmed country is trusted for up to 7 days, not forever
test('an opinion older than 7 days no longer confirms the country', async () => {
  const web = await makeWeb();
  const o = JSON.parse(web['https://o0/opinion.json']);
  for (const x of Object.values(o.servers)) { x.t = T0 - 8 * 24 * H; x.cc = 'FR'; }   // todos «confirmados» como Francia, pero hace 8 días
  o.generatedAt = T0 - 8 * 24 * H;
  web['https://o0/opinion.json'] = JSON.stringify(o);
  const stale = setup(web);
  await stale.engine.handle({ type: 'init' });
  const de = stale.last().countries.find((c) => c.cc === 'DE');
  assert.equal(de.total, 6, 'servers stay in the country their list says');
  assert.equal(stale.last().countries.find((c) => c.cc === 'FR').total, 4);
  assert.equal(stale.last().brain.robotUsable, false);
});
