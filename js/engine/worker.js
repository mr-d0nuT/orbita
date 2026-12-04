// Motor del navegador: el cerebro de Órbita. Corre en un Web Worker; la interfaz solo pinta EngineState
// y envía mensajes. El núcleo es createEngine() (inyectable: fetch, memoria, reloj) para poder probarlo en Node;
// al final, el cableado a `self` solo se activa dentro de un worker.
//
// UI -> worker: init | select{cc:'AUTO'|ISO2} | probe | visibility{hidden} | verified{fps,cc,ok}
//               | censor{on:true|false|null} | video{on} | exit{cc,loc:[lat,lon]|null}
//               | pause{on} (app Android conectada: sin sondeos desde el dispositivo, medirían el túnel)
//               | probeResult{results} (gancho del Explorador nativo; de momento se ignora)
// worker -> UI: { type:'state', state: EngineState }
import { fingerprint } from '../shared/links.js';
import { normalizeCC } from '../shared/geo.js';
import { scoreServer, summarizeCountry, pickAuto, opinionUsable, W } from '../shared/score.js';
import { detectCensorship } from '../shared/censor.js';
import { loadSources } from './sources.js';
import { probeMany, findLocalRejections, BLOCKED_PORTS } from './probe.js';
import { minPlausibleMs } from '../shared/latency.js';
import { openMemory, createMemoryStore } from './memory.js';

const MIN = 60e3;
const EVERY_VISIBLE = 5 * MIN;
const EVERY_HIDDEN = 15 * MIN;
const POST_EVERY_MS = 500;
const BEST_N = 30;                       // la interfaz reparte lotes de 10 y salta los ya fallidos
const VPNGATE_N = 20;
const FIRST_COUNTRIES = 3;               // países cuyos archivos se bajan en el primer pintado
const DEFAULT_CANDIDATES = ['DE', 'NL', 'FR'];
const PROBE_FULL = { eff: 200, perCountry: 8, total: 600 };
const PROBE_QUICK = 30;
const KEEP = 10;
const PICK_MARGIN = 0.15;
const PROBE_WINDOW = 100;

const keyOf = (s) => `${s.proto}|${s.host.toLowerCase()}|${s.port}|${s.cred}`;
const lastT = (v) => v.local.probes.reduce((m, p) => Math.max(m, Number(p.t) || 0), 0);
const probable = (v) => (v.tls === 'tls' || v.tls === 'reality') && !BLOCKED_PORTS.has(v.port);
const saveData = () => Boolean(globalThis.navigator?.connection?.saveData);
// Ahorro de datos o móvil: solo sondeos rápidos y nada de bajar todas las listas.
const lowData = () => saveData() || globalThis.navigator?.connection?.type === 'cellular';

function mergeResult(prev, r) {
  const { data, ...flat } = r;
  if (!prev || !prev.ok) return flat;
  if (!r.ok) return prev;
  const idx = [prev.mirrorIndex, r.mirrorIndex].filter((i) => i >= 0);
  return { ...flat, mirrorIndex: idx.length ? Math.min(...idx) : -1, fromCache: prev.fromCache && r.fromCache };
}

// «Automático» estable: se conserva el país actual salvo que deje de ser válido
// (sin servidores vivos, es el país del usuario...) o que otro lo supere por un margen claro.
export function keepOrPick(countries, prev, opts) {
  const raw = pickAuto(countries, opts);
  const cur = prev ? countries.find((c) => c.cc === prev) : null;
  const valid = cur && cur.responding > 0 && cur.cc !== opts.userCC && (!opts.videoOnly || cur.video.netflix || cur.video.youtube);
  if (!valid || !raw || raw === prev) return raw;
  const top = countries.find((c) => c.cc === raw);
  return top.score - cur.score >= Math.max(PICK_MARGIN * Math.abs(cur.score), 5) ? raw : prev;
}

const SWEEP_EVERY = 24 * 3600e3;          // la memoria de servidores se poda como mucho una vez al día
const SWEEP_MAX_AGE = 30 * 24 * 3600e3;   // y se borra lo que lleva más de 30 días sin ningún dato nuevo
const CFG_TRIES = 3;
const CFG_RETRY_MS = 30e3;                // si fuentes.json sigue sin llegar, se reintenta con el temporizador

export function createEngine({
  cfg: cfgOpt, getCfg, fetchFn, memory, now = Date.now, post, timers = null, probeTimeoutMs = 4000, cfgBackoffMs = 400,
}) {
  let cfg = cfgOpt ?? null;
  const servers = new Map();           // fp -> ServerView (mutado en sitio)
  const fpByKey = new Map();
  const sourceFps = new Map();         // id -> Set<fp>
  const urlsBySource = new Map();      // id -> { cc: url de suscripción }
  const loaded = new Set();            // países con archivo ya descargado
  const results = new Map();           // id -> SourceResult (sin data)
  let opinion = new Map();
  let robotMeta = null;
  let vpngateAll = [];
  let vpBase = null;
  let tor = {};
  let mixedLoaded = false;
  let allCountriesLoaded = false;

  let paused = false;                  // VPN nativa activa: los sondeos medirían el túnel, no la conexión del usuario
  let phase = 'cache';
  let selected = 'AUTO';
  let selectedTouched = false;
  let censorOverride = null;
  let videoOnly = false;
  let userCC = null;
  let userLoc = null;
  let hidden = false;
  let fresh = false;
  let inited = false;
  let interrupt = false;
  let wantsFull = false;
  let lastProbeAt = null;
  let lastPostAt = -Infinity;
  const probeWindow = [];               // últimos PROBE_WINDOW sondeos: true = timeout
  let stickyPick = null;
  let lastError = null;
  const inflight = new Map();
  let timer = null;
  let queuedFull = null;                // un único ciclo completo en cola: los «probe» repetidos se funden
  const suspectPorts = new Map();       // puerto -> {lo, hi}: tiempos con los que varios países «respondían» igual: rechazo local
  const realPorts = new Set();          // puertos donde se vio una respuesta real

  let chain = Promise.resolve();
  const enqueue = (fn) => {
    const p = chain.then(fn);
    chain = p.catch(() => {});
    return p;
  };
  const pref = async (k, v) => { try { await memory.setPref(k, v); } catch { /* sin memoria */ } };

  // ---------- datos ----------
  async function ingest(sourceId, items) {
    const fresh_ = [];
    const keys = items.map((it) => keyOf(it.server));
    const todo = [];
    items.forEach((it, i) => { if (!fpByKey.has(keys[i])) todo.push(i); });
    for (let i = 0; i < todo.length; i += 500) {
      const chunk = todo.slice(i, i + 500);
      const fps = await Promise.all(chunk.map((j) => fingerprint(items[j].server)));
      chunk.forEach((j, k) => fpByKey.set(keys[j], fps[k]));
    }
    const set = sourceFps.get(sourceId) ?? new Set();
    sourceFps.set(sourceId, set);
    items.forEach((it, i) => {
      const fp = fpByKey.get(keys[i]);
      set.add(fp);
      const old = servers.get(fp);
      if (it.label) loaded.add(it.label);
      if (old) { if (!old.label && it.label) old.label = it.label; return; }
      const v = {
        ...it.server, fp, label: it.label, source: sourceId, cc: null, ccConfirmed: false, cdn: false,
        opinion: null, local: { probes: [], verified: [] },
      };
      servers.set(fp, v);
      fresh_.push(v);
    });
    if (fresh_.length) {
      try {
        const recs = await memory.getRecords(fresh_.map((v) => v.fp));
        for (const v of fresh_) if (recs.has(v.fp)) v.local = recs.get(v.fp);
      } catch { /* sin memoria */ }
    }
  }

  // El país de la segunda opinión manda; si no, la etiqueta de la fuente (sin confirmar).
  function refreshViews() {
    const t = now();
    for (const v of servers.values()) {
      const op = opinion.get(v.fp) ?? null;
      const known = Boolean(op) && t - op.t <= W.CONFIRMED_MAX_AGE;      // más viejo de 7 días: ni país ni CDN se dan por confirmados
      const confirmed = Boolean(known && op.cc && !op.cdn);
      v.opinion = op;
      v.cc = confirmed ? op.cc : v.label;
      v.ccConfirmed = confirmed;
      v.cdn = known ? op.cdn : false;
    }
  }

  async function absorb(list) {
    for (const r of list) {
      const d = r.data;
      if (d?.items) {
        await ingest(r.id, d.items);
        if (r.ok && cfg.sources.find((x) => x.id === r.id)?.kind === 'v2ray-mixed') mixedLoaded = true;
      }
      if (d?.urls) urlsBySource.set(r.id, { ...urlsBySource.get(r.id), ...d.urls });
      if (d?.opinion) {
        opinion = new Map(Object.entries(d.opinion.servers));
        robotMeta = { schema: 1, generatedAt: d.opinion.generatedAt };
        vpngateAll = d.vpngate;
        vpBase = d.base;
      }
      if (d?.tor) tor = d.tor;
      const merged = mergeResult(results.get(r.id), r);
      if (sourceFps.has(r.id)) merged.count = sourceFps.get(r.id).size;
      results.set(r.id, merged);
      if (r.ok && !r.fromCache) fresh = true;
    }
    refreshViews();
  }

  const net = (wanted) => loadSources(cfg, { fetchFn, memory, now, wanted });

  // ---------- derivados ----------
  // Sin ninguna fuente alcanzada por red = sin conexión, no censura.
  const censorOn = () => {
    if (censorOverride !== null) return censorOverride;
    const live = [...results.values()].filter((r) => !r.missing);
    const online = live.some((r) => r.ok && !r.fromCache);
    return detectCensorship({
      sources: online ? live.map((r) => ({ ok: r.ok && !r.fromCache, viaMirrorIndex: r.mirrorIndex })) : [],
      probes: { tried: probeWindow.length, failed: probeWindow.filter(Boolean).length },
    });
  };

  function derive() {
    const ctx = { now: now(), censor: censorOn() };
    const groups = new Map();
    for (const v of servers.values()) {
      if (!v.cc) continue;
      if (!groups.has(v.cc)) groups.set(v.cc, []);
      groups.get(v.cc).push(v);
    }
    const vg = {};
    for (const x of vpngateAll) vg[x.cc] = (vg[x.cc] ?? 0) + 1;
    const ccs = new Set([...groups.keys(), ...Object.keys(vg), ...Object.keys(tor)]);
    const countries = [...ccs].map((cc) => summarizeCountry(cc, groups.get(cc) ?? [], { vpngate: vg[cc], tor: tor[cc]?.exits }, ctx))
      .sort((a, b) => b.score - a.score || a.cc.localeCompare(b.cc));
    const autoPick = keepOrPick(countries, stickyPick, { userCC, videoOnly, userLoc });
    stickyPick = autoPick;
    const eff = selected === 'AUTO' ? autoPick : selected;
    return { ctx, groups, countries, autoPick, eff };
  }

  function buildState() {
    const { ctx, groups, countries, autoPick, eff } = derive();
    const best = (groups.get(eff) ?? []).map((v) => ({ ...v, score: scoreServer(v, ctx) }))
      .sort((a, b) => b.score - a.score).slice(0, BEST_N);
    const vpngate = vpngateAll.filter((x) => x.cc === eff).sort((a, b) => (b.mbps ?? 0) - (a.mbps ?? 0)).slice(0, VPNGATE_N)
      .map((x) => ({ ...x, ovpnUrl: `${vpBase}/ovpn/${encodeURIComponent(x.id)}.ovpn` }));
    let subUrl = null;
    for (const src of cfg?.sources ?? []) {
      if (src.kind === 'v2ray-by-country' && eff && urlsBySource.get(src.id)?.[eff]) { subUrl = urlsBySource.get(src.id)[eff]; break; }
    }
    const ages = [...results.values()].map((r) => r.cachedAt).filter(Number.isFinite);
    const dataAge = ages.length ? Math.min(...ages) : null;
    let probed = 0; let responding = 0;
    for (const v of servers.values()) {
      if (!v.local.probes.length) continue;
      probed++;
      const newest = v.local.probes.reduce((a, b) => ((Number(b.t) || 0) >= (Number(a.t) || 0) ? b : a));
      if (Number.isFinite(newest.ms) && ctx.now - (Number(newest.t) || 0) <= W.PROBE_MAX_AGE) responding++;
    }
    return {
      phase, updatedAt: dataAge ?? ctx.now, countries, selected, autoPick, best, vpngate, subUrl,
      loadingEff: Boolean(eff && inflight.has(eff)),
      tor: Object.fromEntries(Object.entries(tor).map(([cc, t]) => [cc, { ...t }])),
      censor: ctx.censor,
      brain: {
        sources: [...results.values()].map(({ missing, ...r }) => ({ ...r })),
        known: servers.size, probed, responding, lastProbeAt, dataAge, lastError,
        robotAt: robotMeta?.generatedAt ?? null,
        robotUsable: robotMeta ? opinionUsable(robotMeta, ctx.now) : false,
      },
    };
  }

  function emit(force = true) {
    if (!force && now() - lastPostAt < POST_EVERY_MS) return;
    lastPostAt = now();
    post({ type: 'state', state: buildState() });
  }

  // ---------- carga ----------
  function candidates() {
    const { countries, eff } = derive();
    const list = [];
    if (eff) list.push(eff);
    if (selected === 'AUTO') {
      for (const c of countries) if (c.cc !== userCC && c.responding > 0) list.push(c.cc);
      if (list.length < FIRST_COUNTRIES) {
        const n = {};
        for (const o of opinion.values()) if (o.ok && o.cc && o.cc !== userCC) n[o.cc] = (n[o.cc] ?? 0) + 1;
        list.push(...Object.keys(n).sort((a, b) => n[b] - n[a]));
      }
      if (!list.length) list.push(...DEFAULT_CANDIDATES.filter((c) => c !== userCC));
    }
    return [...new Set(list)].slice(0, FIRST_COUNTRIES);
  }

  async function fetchSmall() {
    await absorb(await net({ countries: [], mixed: false, kinds: ['opinion', 'onionoo'] }));
    if (interrupt) return;
    await absorb(await net({ countries: candidates(), mixed: false, kinds: ['v2ray-by-country'] }));
  }

  function ensureCountry(cc) {
    if (!cc || loaded.has(cc) || !cfg) return Promise.resolve();
    if (!inflight.has(cc)) {
      inflight.set(cc, net({ countries: [cc], mixed: false, kinds: ['v2ray-by-country'] }).then(absorb).finally(() => inflight.delete(cc)));
    }
    return inflight.get(cc);
  }

  async function backgroundLoad() {
    if (saveData()) return;
    const eff = derive().eff;
    if (!allCountriesLoaded) {
      await absorb(await net({ countries: '*', except: [...loaded], mixed: false, kinds: ['v2ray-by-country'] }));
      allCountriesLoaded = true;
    }
    if (!mixedLoaded && !interrupt) await absorb(await net({ countries: [], mixed: true, kinds: ['v2ray-mixed'] }));
    if (eff) await ensureCountry(eff);
  }

  // ---------- sondeo ----------
  // Primero lo no sospechoso, luego lo menos sondeado; a igualdad, puertos donde ya se vio una respuesta real.
  const rankProbe = (a, b) => (suspectPorts.has(a.port) - suspectPorts.has(b.port)) || (lastT(a) - lastT(b))
    || (realPorts.has(b.port) - realPorts.has(a.port)) || ((b.opinion?.ok ? 1 : 0) - (a.opinion?.ok ? 1 : 0));

  // since: solo lo que no se ha sondeado desde ese instante (segunda pasada tras bajar más listas).
  function probeQueue(quick, since = null) {
    const { groups, countries, eff } = derive();
    const pick = (cc, n) => (groups.get(cc) ?? []).filter((v) => probable(v) && (since == null || lastT(v) < since)).sort(rankProbe).slice(0, n);
    const queue = pick(eff, quick ? PROBE_QUICK : PROBE_FULL.eff);
    if (quick) return queue;
    for (const c of countries) {
      if (queue.length >= PROBE_FULL.total) break;
      if (c.cc !== eff) queue.push(...pick(c.cc, PROBE_FULL.perCountry));
    }
    return queue;
  }

  async function probeCycle({ quick = false, since = null } = {}) {
    if (paused) return;
    const queue = probeQueue(quick, since);
    if (!queue.length) return;
    phase = fresh ? 'probing' : 'cache';
    emit();
    if (!quick && since == null) suspectPorts.clear();   // un ciclo completo vuelve a juzgar cada puerto
    const pending = [];                          // se guardan al final, ya corregidos por la detección de grupos
    const samples = [];
    const rejected = new Set();
    try {
      await probeMany(queue, { concurrency: 8, fetchFn, now, timeoutMs: probeTimeoutMs, stop: () => interrupt, floorMs: (s) => minPlausibleMs({ userLoc, userCC }, s.cc) }, (s, r) => {
        if (r.status === 'skip') return;
        probeWindow.push(r.status === 'timeout' || r.status === 'blocked');   // un reinicio ultrarrápido también cuenta como señal de censura
        if (probeWindow.length > PROBE_WINDOW) probeWindow.shift();
        const rec = { t: now(), ms: r.status === 'ok' ? r.ms : null };
        s.local.probes.push(rec);
        if (s.local.probes.length > KEEP) s.local.probes.splice(0, s.local.probes.length - KEEP);
        pending.push({ fp: s.fp, rec });
        const sus = r.status === 'ok' ? suspectPorts.get(s.port) : null;
        if (sus && r.ms >= sus.lo && r.ms <= sus.hi) {         // ya se juzgó este puerto: mismo tiempo = mismo reinicio
          rec.ms = null; probeWindow.push(true);
        } else if (r.status === 'ok') {
          samples.push({ port: s.port, cc: s.cc, ms: r.ms, rec });
          // muchos «ok» de países distintos con el mismo tiempo en un puerto raro = el mismo rechazo local
          for (const x of findLocalRejections(samples)) {
            if (rejected.has(x)) continue;
            rejected.add(x); x.rec.ms = null; probeWindow.push(true);
            const cur = suspectPorts.get(x.port);
            suspectPorts.set(x.port, { lo: Math.min(cur?.lo ?? Infinity, x.ms - 2), hi: Math.max(cur?.hi ?? -Infinity, x.ms + 2) });
          }
        }
        emit(false);
      });
    } finally {
      for (const x of samples) if (!rejected.has(x)) realPorts.add(x.port);
      await Promise.all(pending.map((p) => memory.addProbe(p.fp, p.rec).catch(() => {})));
    }
    lastProbeAt = now();
  }

  function settle() {
    phase = lastError || servers.size === 0 ? 'error' : fresh ? 'idle' : 'cache';
    emit();
  }

  // Sondear primero el país efectivo, luego bajar el resto y sondear lo nuevo poco a poco.
  // Escondida o con datos limitados: solo el sondeo rápido, sin bajar el resto de listas.
  // Visible: una pasada, bajar lo que falta y sondear solo lo nuevo (no una segunda tanda de 600).
  async function work() {
    const light = hidden || lowData();
    const since = now();
    await probeCycle({ quick: light });
    if (!interrupt && !light) {
      const before = servers.size;
      await backgroundLoad();
      if (servers.size > before) await probeCycle({ since });
    }
    wantsFull = interrupt;
  }

  // Todo trabajo termina siempre con estado coherente y el temporizador rearmado, falle o no.
  async function job(fn) {
    lastError = null;
    try { await fn(); } catch (e) { lastError = String(e?.message ?? e).slice(0, 120) || 'error'; }
    try { settle(); } catch { /* post roto: nada que hacer */ }
    arm(wantsFull ? 5000 : !inited ? CFG_RETRY_MS : undefined);
  }

  async function fullCycle() {
    interrupt = false;
    wantsFull = false;
    if (!cfg) return;
    phase = 'fetching';
    emit();
    await fetchSmall();
    await work();
  }

  async function quickJob() {
    interrupt = false;
    await ensureCountry(derive().eff);
    await probeCycle({ quick: true });
  }

  // Sin fuentes.json todavía (primer arranque sin red) el ciclo es la propia inicialización: se reintenta sola.
  function requestFull() {
    if (!queuedFull) queuedFull = enqueue(() => { queuedFull = null; return job(inited ? fullCycle : init); });
    return queuedFull;
  }

  function arm(ms = hidden ? EVERY_HIDDEN : EVERY_VISIBLE) {
    if (!timers) return;
    if (timer !== null) timers.clear(timer);
    timer = timers.set(() => { timer = null; requestFull(); }, ms);
  }

  // fuentes.json: varios intentos con espera creciente; si no llega, el error sale al estado y el temporizador lo reintenta.
  async function ensureCfg() {
    for (let i = 0; !cfg && i < CFG_TRIES; i++) {
      try { cfg = await getCfg(); } catch (e) {
        if (i === CFG_TRIES - 1) throw e;
        await new Promise((r) => setTimeout(r, cfgBackoffMs * 2 ** i));
      }
    }
  }

  async function sweepMemory() {
    try {
      const last = await memory.getPref('sweptAt');
      if (Number.isFinite(last) && now() - last < SWEEP_EVERY) return;
      await memory.pruneServers(now() - SWEEP_MAX_AGE);
      await pref('sweptAt', now());
    } catch { /* sin memoria o sin poda: no pasa nada */ }
  }

  async function init() {
    if (inited) return;
    await ensureCfg();
    inited = true;
    try {
      if (!selectedTouched) {
        const s = await memory.getPref('selected');
        if (s === 'AUTO' || /^[A-Z]{2}$/.test(s ?? '')) selected = s;
      }
      const c = await memory.getPref('censor');
      if (c === true || c === false) censorOverride = c;
    } catch { /* sin preferencias guardadas */ }
    phase = 'cache';
    await absorb(await loadSources(cfg, { fetchFn, memory, now, wanted: { countries: '*', mixed: true, cacheOnly: true } }));
    if (servers.size) emit();
    phase = 'fetching';
    emit();
    await fetchSmall();
    await sweepMemory();
    if (servers.size === 0) return;
    emit();
    await work();
  }

  // El país nuevo se descarga ya, sin esperar a que termine el trabajo en curso.
  const early = () => ensureCountry(derive().eff).then(() => emit(), () => {});

  // ---------- mensajes ----------
  function handle(msg) {
    switch (msg?.type) {
      case 'init': return enqueue(() => job(init));
      case 'probe': return inited ? requestFull() : Promise.resolve();
      case 'select': {
        const cc = msg.cc === 'AUTO' ? 'AUTO' : normalizeCC(String(msg.cc ?? ''));
        if (!cc) return Promise.resolve();
        selected = cc;
        selectedTouched = true;
        pref('selected', cc);
        if (!inited) return Promise.resolve();
        interrupt = true;
        const loading = early();               // antes de emitir: el estado ya dice «cargando» este país
        emit();
        return Promise.all([loading, enqueue(() => job(quickJob))]);
      }
      case 'exit': {
        const prev = derive().eff;
        userCC = typeof msg.cc === 'string' ? normalizeCC(msg.cc) : null;
        const l = msg.loc;
        userLoc = Array.isArray(l) && l.length === 2 && l.every(Number.isFinite) ? [l[0], l[1]] : null;
        if (!inited) return Promise.resolve();
        if (derive().eff !== prev) { interrupt = true; const loading = early(); emit(); return Promise.all([loading, enqueue(() => job(quickJob))]); }
        emit();
        return Promise.resolve();
      }
      case 'visibility':
        hidden = Boolean(msg.hidden);
        if (!inited) return Promise.resolve();
        arm();
        return hidden || now() - (lastProbeAt ?? 0) < 30e3 ? Promise.resolve() : enqueue(() => job(quickJob));
      case 'verified': {
        const fps = (Array.isArray(msg.fps) ? msg.fps : []).filter((fp) => servers.has(fp));
        const cc = normalizeCC(String(msg.cc ?? ''));
        if (!fps.length || !cc) return Promise.resolve();
        const rec = { t: now(), cc, ok: msg.ok === true };
        for (const fp of fps) {
          const v = servers.get(fp);
          v.local.verified.push({ ...rec });
          if (v.local.verified.length > KEEP) v.local.verified.splice(0, v.local.verified.length - KEEP);
        }
        emit();
        return memory.addVerified(fps, rec).catch(() => {});
      }
      case 'censor':
        censorOverride = msg.on === true ? true : msg.on === false ? false : null;
        pref('censor', censorOverride);
        if (inited) emit();
        return Promise.resolve();
      case 'pause': {
        const was = paused;
        paused = msg.on === true;
        return was && !paused && inited ? enqueue(() => job(quickJob)) : Promise.resolve();
      }
      case 'probeResult':
        return Promise.resolve();      // 4b: el Explorador nativo mandará aquí sus medidas
      case 'video':
        videoOnly = msg.on === true;
        if (inited) emit();
        return Promise.resolve();
      default:
        return Promise.resolve();
    }
  }

  return { handle, getState: buildState };
}

// ---------- cableado al Worker real ----------
if (typeof WorkerGlobalScope !== 'undefined' && globalThis instanceof WorkerGlobalScope) {
  const ready = openMemory().catch(() => createMemoryStore());
  const memory = new Proxy({}, { get: (_, k) => async (...a) => (await ready)[k](...a) });
  const getCfg = async () => {
    try {
      const r = await fetch(new URL('../../fuentes.json', import.meta.url), { referrerPolicy: 'no-referrer' });
      if (r.ok) { const j = await r.json(); memory.setPref('cfg', j); return j; }
    } catch { /* offline: se usa la copia guardada */ }
    const saved = await memory.getPref('cfg');
    if (saved) return saved;
    throw new Error('fuentes.json no disponible');
  };
  const engine = createEngine({
    getCfg, memory, fetchFn: (...a) => fetch(...a), post: (m) => self.postMessage(m),
    timers: { set: (fn, ms) => setTimeout(fn, ms), clear: (id) => clearTimeout(id) },
  });
  self.onmessage = (e) => { engine.handle(e.data); };
}
