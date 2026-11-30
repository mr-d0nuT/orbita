// Pruebas de punta a punta a través de un puerto SOCKS local de sing-box, con curl.
import { execFile } from 'node:child_process';
import { normalizeCC } from '../js/shared/geo.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

// Ejecuta curl por el proxy; devuelve { stdout, body } sin lanzar nunca (fallo = null).
function curl(port, url, { timeoutMs = 8000, args = [], writeOut = '%{http_code} %{time_total}', maxBody = 4096 } = {}) {
  const a = [
    '-sS', '-x', `socks5h://127.0.0.1:${port}`, '--max-time', String(Math.ceil(timeoutMs / 1000)),
    '-A', UA, '-w', `\n@@${writeOut}`, ...args, url,
  ];
  return new Promise((resolve) => {
    execFile('curl', a, { timeout: timeoutMs + 3000, maxBuffer: 1 << 20, encoding: 'utf8' }, (err, out) => {
      if (err && !out) return resolve(null);
      const i = out.lastIndexOf('\n@@');
      if (i < 0) return resolve(null);
      resolve({ body: out.slice(0, i).slice(0, maxBody), stats: out.slice(i + 3).trim() });
    });
  });
}

export async function testThrough(port, { timeoutMs = 8000 } = {}) {
  const r = await curl(port, 'https://www.gstatic.com/generate_204', { timeoutMs, args: ['-o', '/dev/null'] });
  const [code, sec] = (r?.stats ?? '').split(' ');
  if (code !== '204') return { ok: false, ms: null, ip: null, cc: null, warp: false };
  const ms = Math.round(Number(sec) * 1000);
  const t = await curl(port, 'https://1.1.1.1/cdn-cgi/trace', { timeoutMs });
  const kv = Object.fromEntries((t?.body ?? '').split('\n').map((l) => l.split('=')).filter((p) => p.length === 2));
  return { ok: true, ms, ip: kv.ip ?? null, cc: normalizeCC(kv.loc ?? ''), warp: kv.warp === 'on' || kv.warp === 'plus' };
}

// Mbit/s con una descarga de `bytes`; null si no llegó entera.
export async function speedThrough(port, bytes = 5_000_000, { timeoutMs = 20000 } = {}) {
  const r = await curl(port, `https://speed.cloudflare.com/__down?bytes=${bytes}`, {
    timeoutMs, args: ['-o', '/dev/null'], writeOut: '%{http_code} %{size_download} %{speed_download}',
  });
  const [code, size, speed] = (r?.stats ?? '').split(' ');
  if (code !== '200' || Number(size) < bytes * 0.95 || !(Number(speed) > 0)) return null;
  return Math.round((Number(speed) * 8) / 1e5) / 10;
}

async function status(port, url, timeoutMs) {
  const r = await curl(port, url, { timeoutMs, args: ['-o', '/dev/null', '-L', '--max-redirs', '3'], writeOut: '%{http_code} %{url_effective}' });
  const [code, eff] = (r?.stats ?? '').split(' ');
  return { code: Number(code) || 0, url: eff ?? '' };
}

export async function videoThrough(port, { timeoutMs = 10000 } = {}) {
  const [full, orig, yt] = await Promise.all([
    status(port, 'https://www.netflix.com/title/70143836', timeoutMs),
    status(port, 'https://www.netflix.com/title/81280792', timeoutMs),
    status(port, 'https://www.youtube.com/', timeoutMs),
  ]);
  const netflix = full.code === 200 ? 'full' : orig.code === 200 ? 'originals' : 'blocked';
  const youtube = yt.code === 200 && !/google\.com\/sorry/.test(yt.url);
  return { netflix: full.code === 0 && orig.code === 0 ? null : netflix, youtube: yt.code === 0 ? null : youtube };
}

// Reparte `items` entre `n` trabajadores; conserva el orden del resultado.
export async function pool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      try { out[i] = await fn(items[i], i); } catch { out[i] = null; }
    }
  }));
  return out;
}
