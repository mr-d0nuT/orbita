// Robot de apoyo: descarga fuentes, prueba túneles reales con sing-box y publica veredictos.
//   node robot/run.mjs --out out --prev prev [--dry] [--budget 15] [--singbox sing-box]
// --dry: solo fuentes y VPN Gate, sin pruebas TCP, sin sing-box ni túneles.
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import os from 'node:os';
import { spawn, execFile } from 'node:child_process';
import { parseList, fingerprint } from '../js/shared/links.js';
import { normalizeCC } from '../js/shared/geo.js';
import { parseVpnGateCsv, isCloudflareIp } from './vpngate.mjs';
import { mergeHistory, buildOpinion, shouldPublish } from './publish.mjs';
import { toOutbound, buildConfig, bisectValid } from './singbox.mjs';
import { testThrough, speedThrough, videoThrough, pool } from './tester.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const VPNGATE_URL = 'https://www.vpngate.net/api/iphone/';
const CF_FALLBACK = [
  '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18',
  '108.162.192.0/18', '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17',
  '162.158.0.0/15', '104.16.0.0/13', '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
];

function args(argv) {
  const a = { out: 'out', prev: 'prev', dry: false, budget: 15, singbox: 'sing-box' };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--dry') a.dry = true;
    else if (['--out', '--prev', '--budget', '--singbox'].includes(k)) a[k.slice(2)] = argv[++i];
  }
  a.budget = Number(a.budget);
  return a;
}

const log = (...m) => console.log('[robot]', ...m);

async function fetchText(url, timeoutMs = 30000) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), headers: { 'user-agent': 'orbita-robot' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

async function fetchMirrors(mirrors, rel, timeoutMs) {
  let last;
  for (const base of mirrors) {
    try { return await fetchText(rel ? `${base}/${rel}` : base, timeoutMs); } catch (e) { last = e; }
  }
  throw last;
}

// Nombres de archivo de un origen por países: index JSON o listado plano de jsDelivr.
async function countryNames(src) {
  if (src.index) {
    const j = JSON.parse(await fetchMirrors(src.mirrors, src.index));
    return (j.countries ?? []).map((c) => path.basename(String(c.file), '.txt'));
  }
  if (src.listing) {
    const j = JSON.parse(await fetchText(src.listing.url));
    const { dir, ext } = src.listing;
    return (j.files ?? []).map((f) => f.name)
      .filter((n) => n.startsWith(dir) && n.endsWith(ext) && !n.slice(dir.length).includes('/'))
      .map((n) => n.slice(dir.length, -ext.length));
  }
  return [];
}

// -> { status:{id,ok,count}, items:[{server, label}] }
async function loadSource(src) {
  const items = [];
  try {
    if (src.kind === 'v2ray-by-country') {
      const names = await countryNames(src);
      await pool(names, 8, async (name) => {
        const text = await fetchMirrors(src.mirrors, src.pattern.replace('{name}', name));
        const label = normalizeCC(name);
        for (const server of parseList(text)) items.push({ server, label });
      });
    } else if (src.kind === 'v2ray-mixed') {
      await pool(src.files, 4, async (f) => {
        for (const server of parseList(await fetchMirrors(src.mirrors, f, 60000))) items.push({ server, label: null });
      });
    }
  } catch (e) {
    log(`fuente ${src.id}: ${e.message}`);
  }
  return { status: { id: src.id, ok: items.length > 0, count: items.length }, items };
}

function tcpOpen(host, port, timeoutMs = 3000) {
  return new Promise((resolve) => {
    const s = net.connect({ host, port });
    const done = (ok) => { s.destroy(); resolve(ok); };
    s.setTimeout(timeoutMs, () => done(false));
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
  });
}

const readJson = (p, fallback) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fallback; } };
const writeJson = (p, v) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(v)); };

function carryForward(prevDir, outDir, names) {
  for (const n of names) {
    const from = path.join(prevDir, n);
    if (fs.existsSync(from)) fs.cpSync(from, path.join(outDir, n), { recursive: true });
  }
}

// ---- sing-box -------------------------------------------------------------------------------

function exec(cmd, argv) {
  return new Promise((resolve) => execFile(cmd, argv, { timeout: 30000 }, (err) => resolve(!err)));
}

// Prepara servidores válidos (sing-box check + bisección), arranca sing-box y llama a fn(ports).
async function withSingbox(servers, { singbox, tmp, basePort }, fn) {
  const rep = servers.filter((s) => toOutbound(s, 'x'));
  let n = 0;
  const check = async (subset) => {
    const { config } = await buildConfig(subset, basePort);
    const f = path.join(tmp, `check-${n++}.json`);
    fs.writeFileSync(f, JSON.stringify(config));
    return exec(singbox, ['check', '-c', f]);
  };
  const valid = await bisectValid(rep, check);
  log(`lote: ${servers.length} candidatos, ${rep.length} representables, ${valid.length} válidos`);
  if (valid.length === 0) return new Map();
  const { config, ports } = await buildConfig(valid, basePort);
  const cfg = path.join(tmp, 'run.json');
  fs.writeFileSync(cfg, JSON.stringify(config));
  const child = spawn(singbox, ['run', '-c', cfg], { stdio: ['ignore', 'ignore', 'pipe'] });
  let exited = false;
  let errBuf = '';
  child.stderr.on('data', (d) => {
    errBuf += d;
    const lines = errBuf.split('\n');
    errBuf = lines.pop();
    for (const l of lines) if (l.trim()) console.log('[sing-box]', l);
  });
  child.on('error', (e) => { exited = true; log(`sing-box no arrancó: ${e.message}`); });
  const exit = new Promise((r) => { child.once('exit', () => { exited = true; r(); }); child.once('error', r); });
  try {
    const last = Math.max(...ports.values());
    for (let i = 0; i < 75 && !exited && !(await tcpOpen('127.0.0.1', last, 300)); i++) {
      await new Promise((r) => setTimeout(r, 200));
    }
    if (exited) { log('sing-box terminó antes de tiempo'); return new Map(); }
    await fn(ports);
  } finally {
    child.kill('SIGTERM');
    await Promise.race([exit, new Promise((r) => setTimeout(r, 3000))]);
    if (!exited) { child.kill('SIGKILL'); await exit; }
  }
  return ports;
}

// ---- VPN Gate ---------------------------------------------------------------------------------

async function doVpnGate({ out, prev, dry, now }) {
  try {
    const rows = parseVpnGateCsv(await fetchText(VPNGATE_URL, 60000));
    const usable = rows.filter((r) => /^[\w.-]+$/.test(r.id));
    const reach = dry ? usable.map(() => null)
      : await pool(usable, 300, (r) => (r.proto === 'tcp' ? tcpOpen(r.ip, r.port) : null));
    const servers = [];
    usable.forEach((r, i) => {
      if (reach[i] === false) return;
      const { ovpn, ...pub } = r;
      servers.push({ ...pub, tcp: reach[i] });
      fs.mkdirSync(path.join(out, 'ovpn'), { recursive: true });
      fs.writeFileSync(path.join(out, 'ovpn', `${r.id}.ovpn`), ovpn);
    });
    if (servers.length === 0) throw new Error('lista vacía');
    writeJson(path.join(out, 'vpngate.json'), { schema: 1, generatedAt: now, servers });
    return servers.length;
  } catch (e) {
    log(`VPN Gate: ${e.message}; se conserva la última lista`);
    carryForward(prev, out, ['vpngate.json', 'ovpn']);
    return 0;
  }
}

// ---- pasada -------------------------------------------------------------------------------------

async function main() {
  const a = args(process.argv.slice(2));
  const t0 = Date.now();
  const deadline = t0 + a.budget * 60000;
  const left = () => deadline - Date.now();
  const now = t0;
  fs.rmSync(a.out, { recursive: true, force: true });
  fs.mkdirSync(a.out, { recursive: true });
  const status = { generatedAt: new Date(t0).toISOString(), durationS: 0, sources: [], tested: 0, working: 0, countries: 0, degraded: false };
  const finish = () => {
    status.durationS = Math.round((Date.now() - t0) / 1000);
    writeJson(path.join(a.out, 'status.json'), status);
    log('status', JSON.stringify(status));
  };

  const fuentes = readJson(path.join(ROOT, 'fuentes.json'), null);
  if (!fuentes) throw new Error('fuentes.json ilegible');

  // 1. Fuentes
  const loaded = await Promise.all(fuentes.sources.filter((s) => s.kind.startsWith('v2ray')).map(loadSource));
  status.sources = loaded.map((l) => l.status);
  const cand = new Map(); // fp -> { server, label }
  for (const { items } of loaded) {
    for (const { server, label } of items) {
      const fp = await fingerprint(server);
      const c = cand.get(fp);
      if (!c) cand.set(fp, { server, label });
      else if (!c.label && label) c.label = label;
    }
  }
  log(`candidatos únicos: ${cand.size}`);

  // 2. VPN Gate (independiente del resto)
  const vg = await doVpnGate({ out: a.out, prev: a.prev, dry: a.dry, now });
  status.vpngate = vg;

  if (a.dry) { status.dry = true; finish(); return; }

  const prevHistory = readJson(path.join(a.prev, 'history.json'), {});
  const prevOpinion = readJson(path.join(a.prev, 'opinion.json'), { servers: {} });
  const prevWorking = Object.values(prevOpinion.servers ?? {}).filter((s) => s.ok).length;
  const degrade = (why) => {
    log(`pasada degradada: ${why}; se conserva lo último bueno`);
    carryForward(a.prev, a.out, ['opinion.json', 'history.json']);
    status.degraded = true;
    finish();
  };
  if (cand.size === 0 || !status.sources.some((s) => s.ok)) return degrade('sin fuentes');

  // Ruling 8: fuera del historial lo que ya no está en ninguna fuente (solo si todas respondieron).
  const history = { ...prevHistory };
  if (status.sources.every((s) => s.ok)) for (const fp of Object.keys(history)) if (!cand.has(fp)) delete history[fp];

  // 3. Filtro TCP (hysteria2 va por UDP: no se puede probar así)
  const entries = [...cand.entries()];
  const tcp = await pool(entries, 300, ([, c]) => (c.server.proto === 'hysteria2' ? true : tcpOpen(c.server.host, c.server.port)));
  const attempted = []; // { fp, ok, ... } todo lo intentado, para el historial
  const live = [];
  entries.forEach(([fp, c], i) => {
    if (tcp[i]) live.push({ fp, ...c });
    else if (history[fp] !== undefined) attempted.push({ fp, ok: false, cc: null, cdn: false, ms: null, mbps: null, video: { netflix: null, youtube: null } });
  });
  log(`TCP: ${live.length}/${entries.length} responden`);

  // 4. Candidatos: historial primero, luego 25 por país y una muestra rotatoria sin país
  const hour = Math.floor(t0 / 3600000);
  const rot = (fp) => Number((BigInt('0x' + fp) + BigInt(hour) * 2654435761n) % 4294967296n);
  live.sort((x, y) => rot(x.fp) - rot(y.fp));
  const chosen = live.filter((c) => history[c.fp] !== undefined);
  const perCountry = new Map();
  let unlabeled = 0;
  for (const c of live) {
    if (history[c.fp] !== undefined) continue;
    if (c.label) {
      const n = perCountry.get(c.label) ?? 0;
      if (n < 25) { perCountry.set(c.label, n + 1); chosen.push(c); }
    } else if (unlabeled < 300) { unlabeled++; chosen.push(c); }
  }
  log(`a probar en túnel: ${chosen.length}`);

  // 5. Túneles en lotes de 200
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'orbita-'));
  const opts = { singbox: a.singbox, tmp, basePort: 20000 };
  const results = new Map(); // fp -> TestResult
  const empty = { netflix: null, youtube: null };
  const cidrs = await fetchText('https://www.cloudflare.com/ips-v4', 15000)
    .then((t) => t.split(/\s+/).filter(Boolean)).catch(() => CF_FALLBACK);
  for (let i = 0; i < chosen.length && left() > 120000; i += 200) {
    const batch = chosen.slice(i, i + 200);
    const byFp = new Map(batch.map((c) => [c.fp, c]));
    await withSingbox(batch.map((c) => c.server), opts, async (ps) => {
      await pool([...ps.entries()], 50, async ([fp, port]) => {
        const r = await testThrough(port, { timeoutMs: 8000 });
        const cdn = r.ok && (r.warp || isCloudflareIp(r.ip, cidrs));
        results.set(fp, {
          fp, ok: r.ok, cc: r.ok && !cdn ? r.cc : null, cdn: !!cdn, ms: r.ms, mbps: null, video: { ...empty },
        });
      });
    }).catch((e) => log(`lote falló: ${e.message}`));
    for (const [fp] of byFp) if (!results.has(fp)) results.set(fp, { fp, ok: false, cc: null, cdn: false, ms: null, mbps: null, video: { ...empty } });
  }

  // 6. Velocidad (5 mejores por país) y vídeo (los que superan 5 Mbit/s)
  const labelOf = new Map(chosen.map((c) => [c.fp, c.label]));
  const okRes = [...results.values()].filter((r) => r.ok);
  const top = [];
  const groups = new Map();
  for (const r of okRes.sort((x, y) => x.ms - y.ms)) {
    const cc = r.cc ?? labelOf.get(r.fp) ?? '??';
    const g = groups.get(cc) ?? [];
    if (g.length < 5) { g.push(r); groups.set(cc, g); top.push(r); }
  }
  if (top.length && left() > 90000) {
    const servers = top.map((r) => cand.get(r.fp).server);
    await withSingbox(servers, opts, async (ps) => {
      const speedItems = top.filter((r) => ps.has(r.fp));
      await pool(speedItems, 10, async (r) => { if (left() > 30000) r.mbps = await speedThrough(ps.get(r.fp), 5_000_000); });
      const fast = speedItems.filter((r) => r.mbps != null && r.mbps > 5);
      await pool(fast, 10, async (r) => { if (left() > 15000) r.video = await videoThrough(ps.get(r.fp)); });
    }).catch((e) => log(`velocidad/vídeo falló: ${e.message}`));
  }
  fs.rmSync(tmp, { recursive: true, force: true });

  // 7. Historial y opinión
  const tested = [...results.values()];
  const newWorking = tested.filter((r) => r.ok).length;
  status.tested = tested.length;
  status.working = newWorking;
  status.countries = new Set(tested.filter((r) => r.ok && r.cc).map((r) => r.cc)).size;
  if (!shouldPublish(prevWorking, newWorking)) return degrade(`solo ${newWorking} funcionan (antes ${prevWorking})`);
  const merged = mergeHistory(history, [...attempted, ...tested]);
  writeJson(path.join(a.out, 'history.json'), merged);
  writeJson(path.join(a.out, 'opinion.json'), buildOpinion([...attempted, ...tested], merged, now));
  finish();
}

main().catch((e) => {
  console.error('[robot] error:', e);
  try {
    const a = args(process.argv.slice(2));
    fs.mkdirSync(a.out, { recursive: true });
    carryForward(a.prev, a.out, ['opinion.json', 'history.json', 'vpngate.json', 'ovpn']);
    writeJson(path.join(a.out, 'status.json'), { generatedAt: new Date().toISOString(), durationS: 0, sources: [], tested: 0, working: 0, countries: 0, degraded: true, error: String(e.message ?? e) });
  } catch { /* nada más que hacer */ }
  process.exit(0);
});
