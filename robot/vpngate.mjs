// VPN Gate: lectura del CSV de la API y detección de IPs de Cloudflare. Módulo puro (sin E/S).

// Columnas: #HostName,IP,Score,Ping,Speed,CountryLong,CountryShort,NumVpnSessions,Uptime,
// TotalUsers,TotalTraffic,LogType,Operator,Message,OpenVPN_ConfigData_Base64
// Operator/Message son texto libre (pueden llevar comas), así que se toman las 12 primeras
// columnas desde el principio y la configuración desde el final.
import { isPublicHost } from '../js/shared/links.js';

// Directivas de OpenVPN que ejecutan código o abren puertas en el cliente: la configuración entera se descarta.
const DANGEROUS = /^\s*(script-security|up|down|route-up|route-pre-down|ipchange|learn-address|client-connect|client-disconnect|tls-verify|auth-user-pass-verify|plugin|setenv|management|dev-node|config|push)\b/im;

export function parseVpnGateCsv(text) {
  const out = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('*') || line.startsWith('#')) continue;
    const f = line.split(',');
    if (f.length < 15) continue;
    const b64 = f[f.length - 1].trim();
    let ovpn;
    try { ovpn = Buffer.from(b64, 'base64').toString('utf8'); } catch { continue; }
    if (DANGEROUS.test(ovpn)) continue;
    const proto = /^\s*proto\s+(tcp|udp)/im.exec(ovpn)?.[1].toLowerCase();
    const remote = /^\s*remote\s+\S+\s+(\d+)/im.exec(ovpn);
    const port = remote ? Number(remote[1]) : NaN;
    if (!proto || !Number.isInteger(port) || !f[0] || !isPublicHost(f[1].trim())) continue;   // IP privada o inválida: no es un servidor público
    out.push({
      id: f[0],
      host: `${f[0]}.opengw.net`,
      ip: f[1],
      cc: f[6],
      mbps: (Number(f[4]) || 0) / 1e6,
      sessions: Number(f[7]) || 0,
      uptimeMs: Number(f[8]) || 0,
      logType: f[11],
      proto,
      port,
      ovpn,
    });
  }
  return out;
}

function ip4(s) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(s).trim());
  if (!m) return null;
  const p = m.slice(1).map(Number);
  if (p.some((n) => n > 255)) return null;
  return ((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0;
}

export function isCloudflareIp(ip, cidrs) {
  const n = ip4(ip);
  if (n == null) return false;
  return cidrs.some((c) => {
    const [base, bitsStr] = String(c).trim().split('/');
    const b = ip4(base);
    const bits = Number(bitsStr);
    if (b == null || !Number.isInteger(bits) || bits < 0 || bits > 32) return false;
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    return ((n & mask) >>> 0) === ((b & mask) >>> 0);
  });
}

// Documento publicado en la rama data: { schema, generatedAt (ms), servers[] } y, aparte, un .ovpn por id.
// reach[i] === false descarta la fila; null = sin comprobar (modo --dry o UDP). Puro: lo usa run.mjs y el test de contrato.
export function buildVpnGateDoc(rows, reach, now) {
  const servers = [];
  const ovpn = {};
  rows.forEach((r, i) => {
    if (!/^[\w.-]+$/.test(r.id) || reach?.[i] === false) return;
    const { ovpn: text, ...pub } = r;
    servers.push({ ...pub, tcp: reach?.[i] ?? null });
    ovpn[r.id] = text;
  });
  return { doc: { schema: 1, generatedAt: now, servers }, ovpn };
}
