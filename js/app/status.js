// Detección de la salida real: IP y país por los que sale el usuario ahora mismo.
const ENDPOINTS = [
  { via: 'trace', url: 'https://1.1.1.1/cdn-cgi/trace', parse: parseTrace },
  { via: 'country.is', url: 'https://api.country.is/', parse: (t) => fromJson(t, 'country', false) },
  { via: 'ipwho.is', url: 'https://ipwho.is/', parse: (t) => fromJson(t, 'country_code', false) },
];

function parseTrace(text) {
  const kv = {};
  for (const line of String(text).split('\n')) {
    const i = line.indexOf('=');
    if (i > 0) kv[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  if (!kv.ip || !/^[A-Za-z]{2}$/.test(kv.loc || '')) return null;
  return { ip: kv.ip, cc: kv.loc.toUpperCase(), warp: kv.warp === 'on' || kv.warp === 'plus' };
}

function fromJson(text, key, warp) {
  const o = JSON.parse(text);
  if (!o || !o.ip || !/^[A-Za-z]{2}$/.test(String(o[key] || ''))) return null;
  return { ip: String(o.ip), cc: String(o[key]).toUpperCase(), warp };
}

async function tryEndpoint(ep, fetchFn, timeoutMs) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchFn(ep.url, { signal: ctl.signal, cache: 'no-store', referrerPolicy: 'no-referrer', credentials: 'omit' });
    if (!res || !res.ok) return null;
    const parsed = ep.parse(await res.text());
    return parsed ? { ...parsed, via: ep.via } : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function getExit({ fetchFn, timeoutMs = 4000 }) {
  for (const ep of ENDPOINTS) {
    const r = await tryEndpoint(ep, fetchFn, timeoutMs);
    if (r) return r;
  }
  return null;
}
