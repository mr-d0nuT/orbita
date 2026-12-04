// Descarga de fuentes con espejos y caché local. Todo lo que llega es dato hostil:
// nunca se evalúa, el tamaño del texto está acotado y cada campo se valida.
import { parseList } from '../shared/links.js';
import { normalizeCC } from '../shared/geo.js';

export const MAX_TEXT = 8 * 1024 * 1024;

// -> { ok, url, mirrorIndex, status, text, etag, statuses }
// statuses[i] = HTTP status del espejo i (0 = error de red / timeout / demasiado grande).
export async function fetchWithMirrors(urls, { fetchFn, timeoutMs = 15000, etag, maxBytes = MAX_TEXT, cache } = {}) {
  const statuses = [];
  for (let i = 0; i < urls.length; i++) {
    const url = urls[i];
    const ctl = new AbortController();
    let timer;
    const timeout = new Promise((resolve) => { timer = setTimeout(() => { ctl.abort(); resolve(null); }, timeoutMs); });
    const attempt = (async () => {
      const init = { signal: ctl.signal, credentials: 'omit', referrerPolicy: 'no-referrer' };
      if (cache) init.cache = cache;
      if (etag) init.headers = { 'If-None-Match': etag };
      const res = await fetchFn(url, init);
      const status = Number(res.status) || 0;
      if (status === 304) return { status, text: null, etag: etag ?? null };
      if (!res.ok) return { status, text: null };
      const len = Number(res.headers?.get?.('content-length'));
      if (len > maxBytes) return { status: 0, text: null };
      const text = await res.text();
      if (typeof text !== 'string' || text.length > maxBytes) return { status: 0, text: null };
      return { status, text, etag: res.headers?.get?.('etag') ?? null };
    })().catch(() => ({ status: 0, text: null }));
    const r = await Promise.race([attempt, timeout]);
    clearTimeout(timer);
    statuses.push(r?.status ?? 0);
    if (r && (r.text !== null || r.status === 304)) {
      return { ok: true, url, mirrorIndex: i, status: r.status, text: r.text, etag: r.etag ?? null, statuses };
    }
  }
  return { ok: false, url: null, mirrorIndex: -1, status: statuses.at(-1) ?? 0, text: null, etag: null, statuses };
}

async function pool(items, size, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) { const item = items[i++]; await fn(item); }
  }));
}

const oldest = (list) => { const v = list.filter(Number.isFinite); return v.length ? Math.min(...v) : null; };

// Red primero, caché local de respaldo. -> { text, url, mirrorIndex, fromCache, cachedAt, statuses } | texto null.
// cachedAt = momento en que se guardó la copia usada (null si es fresca).
// Con ctx.conditional se envía If-None-Match: ojo, en un navegador eso fuerza una petición previa (preflight)
// que raw.githubusercontent.com rechaza (403), por eso el motor no lo activa: la caché HTTP del navegador
// ya revalida con ETag por su cuenta.
// opts.cache: modo de caché HTTP del fetch ('no-cache' para los datos del robot: jsDelivr/CDN guardan horas).
// opts.minAgeMs: no volver a pedirlo si la copia guardada es más reciente (Onionoo: como mucho una vez por hora);
// devuelve la copia con reusedAt (no es «sin conexión», es una copia deliberada).
async function getText(ctx, key, urls, opts = {}) {
  let cached = null;
  try { cached = await ctx.memory.getList(key); } catch { /* sin caché */ }
  if (cached && typeof cached.text !== 'string') cached = null;
  if (cached && opts.minAgeMs && !ctx.cacheOnly && Number.isFinite(cached.t) && ctx.now() - cached.t < opts.minAgeMs && ctx.now() >= cached.t) {
    return { text: cached.text, url: null, mirrorIndex: -1, fromCache: false, cachedAt: null, reusedAt: cached.t, statuses: [] };
  }
  const statuses = [];
  if (!ctx.cacheOnly) {
    const r = await fetchWithMirrors(urls, { fetchFn: ctx.fetchFn, timeoutMs: ctx.timeoutMs, etag: ctx.conditional ? cached?.etag : undefined, cache: opts.cache });
    const text = r.ok ? (r.status === 304 && cached ? cached.text : r.text) : null;
    if (text !== null) {
      try { await ctx.memory.putList(key, { text, etag: r.etag ?? cached?.etag ?? null, t: ctx.now() }); } catch { /* sin caché */ }
      return { text, url: r.url, mirrorIndex: r.mirrorIndex, fromCache: false, cachedAt: null, statuses: r.statuses };
    }
    statuses.push(...r.statuses);
  }
  if (cached) return { text: cached.text, url: null, mirrorIndex: -1, fromCache: true, cachedAt: Number.isFinite(cached.t) ? cached.t : null, statuses };
  return { text: null, url: null, mirrorIndex: -1, fromCache: false, cachedAt: null, statuses };
}

const json = (text) => { try { return JSON.parse(text); } catch { return null; } };
const result = (src, o) => ({ id: src.id, ok: false, mirrorIndex: -1, count: 0, fromCache: false, cachedAt: null, ...o });
const minIdx = (list) => { const v = list.filter((i) => i >= 0); return v.length ? Math.min(...v) : -1; };

async function loadByCountry(src, ctx) {
  const idxUrls = src.index ? src.mirrors.map((m) => `${m}/${src.index}`) : [src.listing?.url].filter(Boolean);
  const idx = await getText(ctx, `${src.id}:index`, idxUrls);
  const doc = idx.text ? json(idx.text) : null;
  let files = [];
  if (src.index) files = (doc?.countries ?? []).map((c) => String(c?.file ?? '').split('/').pop().replace(/\.txt$/i, ''));
  else if (src.listing) {
    const { dir, ext } = src.listing;
    files = (doc?.files ?? []).map((f) => String(f?.name ?? ''))
      .filter((n) => n.startsWith(dir) && n.endsWith(ext) && !n.slice(dir.length).includes('/'))
      .map((n) => n.slice(dir.length, -ext.length));
  }
  const named = files.map((name) => ({ name, cc: normalizeCC(name) })).filter((f) => f.cc && /^[\w.-]{1,64}$/.test(f.name));
  if (!named.length) return result(src, { error: 'índice no disponible', fromCache: idx.fromCache });

  const { countries = [], except = [] } = ctx.wanted;
  const wanted = named.filter((f) => (countries === '*' || countries.includes(f.cc)) && !except.includes(f.cc));
  const items = [];
  const served = [];
  let cachedFiles = 0;
  const cachedTs = idx.fromCache ? [idx.cachedAt] : [];
  await pool(wanted, 6, async (f) => {
    const got = await getText(ctx, `${src.id}:c:${f.name}`, src.mirrors.map((m) => `${m}/${src.pattern.replace('{name}', f.name)}`));
    if (got.text === null) return;
    if (got.fromCache) { cachedFiles++; cachedTs.push(got.cachedAt); } else served.push(got.mirrorIndex);
    try { for (const server of parseList(got.text)) items.push({ server, label: f.cc }); } catch { /* lista rota */ }
  });
  const idxMirror = idx.fromCache ? -1 : (src.index ? idx.mirrorIndex : 0);
  const mirrorIndex = served.length ? minIdx(served) : idxMirror;
  const baseNow = src.mirrors[mirrorIndex >= 0 ? mirrorIndex : 0];
  const urls = {};
  for (const f of named) if (!(f.cc in urls)) urls[f.cc] = `${baseNow}/${src.pattern.replace('{name}', f.name)}`;
  const ok = wanted.length === 0 || items.length > 0;
  return result(src, {
    ok, mirrorIndex, count: items.length, cachedAt: oldest(cachedTs),
    fromCache: !served.length && (idx.fromCache || wanted.length > 0 || cachedFiles > 0),
    ...(ok ? {} : { error: 'sin listas' }),
    data: { items, urls },
  });
}

async function loadMixed(src, ctx) {
  const items = [];
  const served = [];
  let cached = 0;
  const cachedTs = [];
  await pool(src.files ?? [], 2, async (file) => {
    const got = await getText(ctx, `${src.id}:f:${file}`, src.mirrors.map((m) => `${m}/${file}`));
    if (got.text === null) return;
    if (got.fromCache) { cached++; cachedTs.push(got.cachedAt); } else served.push(got.mirrorIndex);
    try { for (const server of parseList(got.text)) items.push({ server, label: null }); } catch { /* lista rota */ }
  });
  const ok = items.length > 0;
  return result(src, {
    ok, mirrorIndex: minIdx(served), count: items.length, fromCache: ok && !served.length && cached > 0, cachedAt: oldest(cachedTs),
    ...(ok ? {} : { error: 'sin listas' }), data: { items },
  });
}

const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);

export function sanitizeOpinion(doc) {
  if (!doc || typeof doc !== 'object' || doc.schema !== 1 || !Number.isFinite(doc.generatedAt)) return null;
  const servers = {};
  for (const [fp, o] of Object.entries(doc.servers && typeof doc.servers === 'object' ? doc.servers : {})) {
    if (!/^[0-9a-f]{16}$/.test(fp) || !o || typeof o !== 'object' || !Number.isFinite(o.t)) continue;
    const nf = typeof o.video?.netflix === 'string' && /^[a-z_]{1,16}$/.test(o.video.netflix) ? o.video.netflix : null;
    servers[fp] = {
      ok: o.ok === true, cc: normalizeCC(o.cc), cdn: o.cdn === true,
      ms: num(o.ms), mbps: num(o.mbps), okRate: Math.min(1, Math.max(0, num(o.okRate) ?? 0)),
      video: { netflix: nf, youtube: typeof o.video?.youtube === 'boolean' ? o.video.youtube : null },
      t: o.t,
    };
  }
  return { schema: 1, generatedAt: doc.generatedAt, servers };
}

export const VPNGATE_MAX_AGE = 26 * 3600e3;

// El robot publica { schema, generatedAt, servers }; también se acepta la lista suelta (formato antiguo, sin fecha).
// Con fecha (`now`), una lista de más de 26 h se descarta entera: sus servidores ya no existen.
export function sanitizeVpngate(doc, { now = null, maxAgeMs = VPNGATE_MAX_AGE } = {}) {
  let list = doc;
  if (!Array.isArray(doc)) {
    if (!doc || typeof doc !== 'object' || !Array.isArray(doc.servers)) return [];
    if (now != null && !(Number.isFinite(doc.generatedAt) && now - doc.generatedAt <= maxAgeMs)) return [];
    list = doc.servers;
  }
  const out = [];
  for (const v of list) {
    if (!v || typeof v !== 'object' || !/^(?!\.+$)[A-Za-z0-9._-]{1,64}$/.test(String(v.id))) continue;
    const cc = normalizeCC(v.cc);
    if (!cc) continue;
    out.push({
      id: String(v.id), host: String(v.host ?? '').slice(0, 255), ip: String(v.ip ?? '').slice(0, 64), cc,
      mbps: num(v.mbps), sessions: num(v.sessions), uptimeMs: num(v.uptimeMs),
      logType: String(v.logType ?? '').slice(0, 32), proto: String(v.proto ?? '').slice(0, 8), port: num(v.port),
    });
  }
  return out;
}

async function loadOpinion(src, ctx) {
  const get = (file) => getText(ctx, `opinion:${file}`, src.mirrors.map((m) => `${m}/${file}`), { cache: 'no-cache' });
  const [op, vg, st] = await Promise.all((src.files ?? ['opinion.json', 'vpngate.json', 'status.json']).map(get));
  const opinion = op.text ? sanitizeOpinion(json(op.text)) : null;
  if (!opinion) {
    const missing = op.statuses.length > 0 && op.statuses.every((s) => s === 404);
    return result(src, { missing, error: missing ? 'sin publicar' : 'opinión no disponible' });
  }
  const vpngate = vg.text ? sanitizeVpngate(json(vg.text), { now: ctx.now() }) : [];
  const vgBase = vg.mirrorIndex >= 0 ? src.mirrors[vg.mirrorIndex] : null;
  const opBase = op.mirrorIndex >= 0 ? src.mirrors[op.mirrorIndex] : src.mirrors[0];
  return result(src, {
    ok: true, mirrorIndex: op.mirrorIndex, count: Object.keys(opinion.servers).length, fromCache: op.fromCache,
    cachedAt: oldest([op, vg, st].filter((x) => x.fromCache).map((x) => x.cachedAt)),
    data: { opinion, vpngate, status: st.text ? json(st.text) : null, base: vgBase ?? opBase },
  });
}

export const ONIONOO_MIN_AGE = 3600e3;

async function loadOnionoo(src, ctx) {
  const got = await getText(ctx, `${src.id}:details`, src.mirrors, { minAgeMs: ONIONOO_MIN_AGE });
  const doc = got.text ? json(got.text) : null;
  if (!doc || !Array.isArray(doc.relays)) return result(src, { error: 'Tor no disponible' });
  const tor = {};
  let count = 0;
  for (const r of doc.relays) {
    const cc = normalizeCC(r?.country);
    if (!cc) continue;
    const p = num(r.exit_probability) ?? 0;
    const t = (tor[cc] ??= { exits: 0, exitProb: 0 });
    t.exits++; t.exitProb += p; count++;
  }
  return result(src, { ok: true, mirrorIndex: got.mirrorIndex, count, fromCache: got.fromCache, cachedAt: got.cachedAt, ...(got.reusedAt ? { reusedAt: got.reusedAt } : {}), data: { tor } });
}

const LOADERS = { 'v2ray-by-country': loadByCountry, 'v2ray-mixed': loadMixed, opinion: loadOpinion, onionoo: loadOnionoo };

// wanted = { countries: ISO2[] | '*', except?: ISO2[], mixed: boolean, kinds?: string[], cacheOnly?: boolean }
// -> SourceResult[] = { id, ok, mirrorIndex, count, fromCache, error?, missing?, data? }
export async function loadSources(cfg, { fetchFn, memory, wanted, now = Date.now, timeoutMs = 15000, conditional = false }) {
  const ctx = { fetchFn, memory, now, timeoutMs, wanted, conditional, cacheOnly: Boolean(wanted.cacheOnly) };
  const todo = (cfg.sources ?? []).filter((s) => LOADERS[s.kind]
    && (!wanted.kinds || wanted.kinds.includes(s.kind)) && (s.kind !== 'v2ray-mixed' || wanted.mixed));
  return Promise.all(todo.map(async (src) => {
    try { return await LOADERS[src.kind](src, ctx); } catch (e) { return result(src, { error: String(e?.message ?? e) }); }
  }));
}
