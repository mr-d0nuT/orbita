// Prueba desde el propio dispositivo: ¿responde el servidor y cuánto tarda?
// fetch('https://host:puerto/', {mode:'no-cors'}) se cronometra hasta la respuesta o el error.

// Puertos restringidos del Fetch estándar / Chromium (ERR_UNSAFE_PORT): el navegador ni lo intenta.
export const BLOCKED_PORTS = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102, 103, 104,
  109, 110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515,
  526, 530, 531, 532, 540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049,
  3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080,
]);

// Un error en < 3 ms no es una medición: el navegador lo rechazó en local o no hay red.
const MIN_MEASURABLE_MS = 3;

// floorMs: número o (servidor) => número. Una respuesta por debajo es un reinicio local, no un servidor: 'blocked'.
export async function probeServer(s, { fetchFn, now = Date.now, timeoutMs = 4000, floorMs = 0 } = {}) {
  if (!(s.tls === 'tls' || s.tls === 'reality') || BLOCKED_PORTS.has(s.port)) return { status: 'skip', ms: null };
  const ctl = new AbortController();
  const start = now();
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => { ctl.abort(); resolve('timeout'); }, timeoutMs);
  });
  const host = s.host.includes(':') ? `[${s.host}]` : s.host;
  const attempt = Promise.resolve()
    .then(() => fetchFn(`https://${host}:${s.port}/`, { mode: 'no-cors', cache: 'no-store', referrerPolicy: 'no-referrer', credentials: 'omit', signal: ctl.signal }))
    .then(() => 'done', (e) => (e?.name === 'AbortError' ? 'timeout' : 'done'));
  const outcome = await Promise.race([attempt, timeout]);
  clearTimeout(timer);
  ctl.abort();                                    // ya hay resultado: que no siga el apretón TLS en segundo plano
  if (outcome === 'timeout') return { status: 'timeout', ms: null };
  const ms = now() - start;
  if (ms < MIN_MEASURABLE_MS) return { status: 'skip', ms: null };
  const floor = typeof floorMs === 'function' ? floorMs(s) : floorMs;
  return ms < floor ? { status: 'blocked', ms: null } : { status: 'ok', ms };
}

// stop(): se consulta antes de cada servidor; true = no empezar más.
export async function probeMany(list, { concurrency = 8, stop, ...opts } = {}, onResult) {
  let i = 0;
  const worker = async () => {
    while (i < list.length && !(stop && stop())) {
      const s = list[i++];
      let r;
      try { r = await probeServer(s, opts); } catch { r = { status: 'skip', ms: null }; }
      onResult?.(s, r);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, list.length)) }, worker));
}

// Rechazo local: un cortafuegos que corta un puerto contesta igual de rápido sea cual sea el «servidor», así que
// muchos «ok» de países distintos casi con el mismo tiempo en un mismo puerto no son servidores, son el mismo reinicio.
// samples = [{ port, cc, ms }] (solo resultados ok). -> Set de los elementos de `samples` que son rechazo local.
// 443 se excluye: es el puerto normal de Cloudflare y de casi todo, y allí un grupo de tiempos parecidos es un CDN real.
export function findLocalRejections(samples, { minCount = 6, minCountries = 3, windowMs = 4, maxMs = 40, ignorePorts = [443] } = {}) {
  const bad = new Set();
  const byPort = new Map();
  for (const x of samples) {
    if (!Number.isFinite(x.ms) || x.ms > maxMs || ignorePorts.includes(x.port)) continue;
    if (!byPort.has(x.port)) byPort.set(x.port, []);
    byPort.get(x.port).push(x);
  }
  for (const list of byPort.values()) {
    list.sort((a, b) => a.ms - b.ms);
    for (let i = 0, j = 0; i < list.length; i++) {
      while (list[i].ms - list[j].ms > windowMs) j++;
      const win = list.slice(j, i + 1);
      if (win.length >= minCount && new Set(win.map((w) => w.cc).filter(Boolean)).size >= minCountries) for (const w of win) bad.add(w);
    }
  }
  return bad;
}
