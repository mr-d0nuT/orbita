// Elige enlaces REALES para la prueba de emulador (e2e): servidores que el robot de Órbita ya avaló
// (opinion.json, ok:true) y que salen por un país distinto del de este runner.
//   node .github/scripts/pick-links.mjs <links.txt> <e2e.env>
// Escribe los enlaces (uno por línea) y las variables EXPECT_CC, RUNNER_LOC, RUNNER_IP, N_LINKS, MODE.
// Usa las mismas funciones que la app (js/shared/links.js) para calcular la huella de cada enlace.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseList, fingerprint } from '../../js/shared/links.js';
import { normalizeCC } from '../../js/shared/geo.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const [linksOut, envOut] = process.argv.slice(2);
if (!linksOut || !envOut) { console.error('uso: pick-links.mjs <links.txt> <e2e.env>'); process.exit(2); }

const OPINION = 'https://raw.githubusercontent.com/mr-d0nut/orbita/data/opinion.json';
const WANT_COUNTRY = 10;
const PER_COUNTRY = 40;
const FALLBACK = 30;

async function text(url, ms = 40000) {
  const r = await fetch(url, { signal: AbortSignal.timeout(ms), headers: { 'user-agent': 'orbita-e2e' } });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${url}`);
  return r.text();
}
async function mirrors(list, rel, ms) {
  let last;
  for (const b of list) { try { return await text(`${b}/${rel}`, ms); } catch (e) { last = e; } }
  throw last;
}
async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const x = items[i++]; try { await fn(x); } catch (e) { console.log('aviso:', e.message); } } }));
}

// País y IP de este runner (si 1.1.1.1 no contesta, se prueba con otro servicio).
let runner = { loc: '', ip: '' };
for (let i = 0; i < 4 && !runner.loc; i++) {
  try {
    const kv = Object.fromEntries((await text('https://1.1.1.1/cdn-cgi/trace', 15000)).split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
    runner = { loc: (kv.loc || '').toUpperCase(), ip: kv.ip || '' };
  } catch (e) { console.log('traza del runner:', e.message); await new Promise((r) => setTimeout(r, 3000)); }
}
if (!runner.loc) { console.error('No se pudo saber el país del runner'); process.exit(1); }
console.log(`runner: loc=${runner.loc}`);

const opinion = JSON.parse(await text(OPINION)).servers ?? {};
const okFps = Object.entries(opinion).filter(([, v]) => v && v.ok === true && v.cc && !v.cdn);
console.log(`opinion: ${Object.keys(opinion).length} servidores, ${okFps.length} con ok:true y país`);

// Listas públicas por país (las mismas fuentes que usa la app).
const fuentes = JSON.parse(fs.readFileSync(path.join(ROOT, 'fuentes.json'), 'utf8'));
const byFp = new Map();   // fp -> { raw }
async function addList(body) {
  for (const s of parseList(body)) {
    const fp = await fingerprint(s);
    if (opinion[fp]?.ok === true && !byFp.has(fp)) byFp.set(fp, { raw: s.raw, fp });
  }
}
for (const src of fuentes.sources.filter((s) => s.kind === 'v2ray-by-country')) {
  let names = [];
  try {
    if (src.index) names = (JSON.parse(await mirrors(src.mirrors, src.index)).countries ?? []).map((c) => path.basename(String(c.file), '.txt'));
    else if (src.listing) {
      const { dir, ext } = src.listing;
      names = (JSON.parse(await text(src.listing.url)).files ?? []).map((f) => f.name).filter((n) => n.startsWith(dir) && n.endsWith(ext) && !n.slice(dir.length).includes('/')).map((n) => n.slice(dir.length, -ext.length));
    }
  } catch (e) { console.log(`fuente ${src.id}: ${e.message}`); }
  await pool(names, 6, async (name) => addList(await mirrors(src.mirrors, src.pattern.replace('{name}', name))));
  console.log(`tras ${src.id}: ${byFp.size} enlaces con veredicto ok`);
}

// Candidatos con país de salida verificado ≠ país del runner.
const foreign = [...byFp.values()]
  .map((c) => ({ ...c, cc: normalizeCC(opinion[c.fp].cc) || String(opinion[c.fp].cc).toUpperCase(), ms: opinion[c.fp].ms ?? 9e9, rate: opinion[c.fp].okRate ?? 0 }))
  .filter((c) => /^[A-Z]{2}$/.test(c.cc) && c.cc !== runner.loc)
  .sort((a, b) => b.rate - a.rate || a.ms - b.ms);
const groups = new Map();
for (const c of foreign) { if (!groups.has(c.cc)) groups.set(c.cc, []); groups.get(c.cc).push(c); }
console.log('por país:', [...groups].map(([k, v]) => `${k}:${v.length}`).join(' '));

let mode, expect, chosen;
const best = [...groups].filter(([, v]) => v.length >= WANT_COUNTRY).sort((a, b) => b[1].length - a[1].length)[0];
if (best) { mode = 'country'; expect = best[0]; chosen = best[1].slice(0, PER_COUNTRY); }
else { mode = 'mixed'; expect = ''; chosen = foreign.slice(0, FALLBACK); }
if (chosen.length < 3) { console.error(`Solo ${chosen.length} enlaces válidos con veredicto: no hay prueba posible`); process.exit(1); }

fs.writeFileSync(linksOut, chosen.map((c) => c.raw).join('\n') + '\n');
fs.writeFileSync(envOut, `EXPECT_CC=${expect}\nRUNNER_LOC=${runner.loc}\nRUNNER_IP=${runner.ip}\nN_LINKS=${chosen.length}\nMODE=${mode}\n`);
console.log(`elegidos: ${chosen.length} (${mode}${expect ? ' ' + expect : ''})`);
