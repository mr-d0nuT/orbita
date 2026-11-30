// Traducción de servidores (js/shared/links.js) a la configuración de sing-box.
// Sintaxis de sing-box 1.14.x: acción `route` en las reglas, `dns.servers` con `type`, `default_domain_resolver`.
// Módulo puro salvo `bisectValid`, que recibe la función de comprobación (sing-box check) ya hecha.
import { fingerprint } from '../js/shared/links.js';

const SS_METHODS = new Set([
  '2022-blake3-aes-128-gcm', '2022-blake3-aes-256-gcm', '2022-blake3-chacha20-poly1305', 'none',
  'aes-128-gcm', 'aes-192-gcm', 'aes-256-gcm', 'chacha20-ietf-poly1305', 'xchacha20-ietf-poly1305',
  'aes-128-ctr', 'aes-192-ctr', 'aes-256-ctr', 'aes-128-cfb', 'aes-192-cfb', 'aes-256-cfb',
  'rc4-md5', 'chacha20-ietf', 'xchacha20',
]);
const VMESS_SECURITY = new Set(['auto', 'none', 'zero', 'aes-128-gcm', 'chacha20-poly1305']);
const UTLS_FP = new Set(['chrome', 'firefox', 'edge', 'safari', '360', 'qq', 'ios', 'android', 'random', 'randomized']);
const validPbk = (k) => typeof k === 'string' && /^[A-Za-z0-9_-]{43}$/.test(k)
  && Buffer.from(k, 'base64url').length === 32 && Buffer.from(k, 'base64url').toString('base64url') === k;
const validSid = (v) => /^([0-9a-fA-F]{2}){0,8}$/.test(v);
const truthy = (v) => v === '1' || v === 'true' || v === true;
const list = (v) => String(v).split(',').map((x) => x.trim()).filter(Boolean);

function tlsOf(s) {
  if (s.tls === 'none') return undefined;
  const p = s.params ?? {};
  const tls = { enabled: true };
  const sni = s.sni || s.hostHeader;
  if (sni) tls.server_name = sni;
  if (truthy(p.insecure) || truthy(p.allowInsecure)) tls.insecure = true;
  if (p.alpn) tls.alpn = list(p.alpn);
  if (s.tls === 'reality') {
    if (!validPbk(p.pbk) || !validSid(p.sid ?? '')) return null;
    tls.reality = { enabled: true, public_key: p.pbk, short_id: p.sid ?? '' };
    tls.utls = { enabled: true, fingerprint: UTLS_FP.has(p.fp) ? p.fp : 'chrome' };
  } else if (UTLS_FP.has(p.fp) && s.proto !== 'hysteria2') {
    tls.utls = { enabled: true, fingerprint: p.fp };
  }
  return tls;
}

// undefined = sin transporte (TCP plano); null = no representable.
function transportOf(s) {
  const p = s.params ?? {};
  switch (s.transport) {
    case 'tcp': case 'raw': case 'quic':
      return p.headerType === 'http' ? null : undefined;
    case 'ws': {
      const t = { type: 'ws', path: s.path || '/' };
      if (s.hostHeader) t.headers = { Host: s.hostHeader };
      return t;
    }
    case 'grpc':
      return { type: 'grpc', service_name: p.serviceName || p.path || '' };
    case 'http': case 'h2': {
      const t = { type: 'http', path: s.path || '/' };
      if (s.hostHeader) t.host = list(s.hostHeader);
      return t;
    }
    case 'httpupgrade': {
      const t = { type: 'httpupgrade', path: s.path || '/' };
      if (s.hostHeader) t.host = s.hostHeader;
      return t;
    }
    default:
      return null;
  }
}

export function toOutbound(s, tag) {
  if (!s || !s.host || !s.port) return null;
  const base = { tag, server: s.host, server_port: s.port };
  const p = s.params ?? {};
  let o;
  switch (s.proto) {
    case 'vless': {
      if (p.encryption && p.encryption !== 'none') return null;
      o = { type: 'vless', ...base, uuid: s.cred, packet_encoding: 'xudp' };
      if (p.flow) o.flow = p.flow;
      break;
    }
    case 'vmess': {
      const security = p.scy || p.security || 'auto';
      o = {
        type: 'vmess', ...base, uuid: s.cred, alter_id: Number(p.aid) || 0,
        security: VMESS_SECURITY.has(security) ? security : 'auto',
      };
      break;
    }
    case 'trojan':
      o = { type: 'trojan', ...base, password: s.cred };
      break;
    case 'ss': {
      const i = s.cred.indexOf(':');
      const method = s.cred.slice(0, i);
      if (i < 0 || !SS_METHODS.has(method)) return null;
      o = { type: 'shadowsocks', ...base, method, password: s.cred.slice(i + 1) };
      if (p.plugin) {
        const [name, ...opts] = decodeURIComponent(p.plugin).split(';');
        if (name !== 'obfs-local' && name !== 'v2ray-plugin') return null;
        o.plugin = name;
        o.plugin_opts = opts.join(';');
      }
      return o;
    }
    case 'hysteria2': {
      o = { type: 'hysteria2', ...base, password: s.cred };
      if (p.obfs) {
        if (p.obfs !== 'salamander') return null;
        o.obfs = { type: 'salamander', password: p['obfs-password'] ?? '' };
      }
      const tls = tlsOf(s);
      if (!tls) return null;
      o.tls = tls;
      return o;
    }
    default:
      return null;
  }
  const tls = tlsOf(s);
  if (tls === null) return null;
  if (tls) o.tls = tls;
  const transport = transportOf(s);
  if (transport === null) return null;
  if (transport) o.transport = transport;
  return o;
}

// Una entrada `mixed` por servidor (127.0.0.1:basePort+i) y una regla inbound → outbound.
// Los no representables se omiten sin dejar huecos de puertos. `ports`: huella → puerto.
export async function buildConfig(servers, basePort) {
  const inbounds = [];
  const outbounds = [];
  const rules = [];
  const ports = new Map();
  for (const s of servers) {
    const i = inbounds.length;
    const out = toOutbound(s, `out-${i}`);
    if (!out) continue;
    const port = basePort + i;
    inbounds.push({ type: 'mixed', tag: `in-${i}`, listen: '127.0.0.1', listen_port: port });
    outbounds.push(out);
    rules.push({ inbound: [`in-${i}`], action: 'route', outbound: `out-${i}` });
    ports.set(await fingerprint(s), port);
  }
  const config = {
    log: { level: 'error' },
    dns: { servers: [{ type: 'local', tag: 'local' }] },
    inbounds,
    outbounds,
    route: { rules, default_domain_resolver: 'local' },
  };
  return { config, ports };
}

// Deja fuera a los servidores que hacen fallar `sing-box check`: bisección, O(k·log n) comprobaciones.
export async function bisectValid(servers, check) {
  if (servers.length === 0) return [];
  if (await check(servers)) return servers;
  if (servers.length === 1) return [];
  const mid = servers.length >> 1;
  const left = await bisectValid(servers.slice(0, mid), check);
  const right = await bisectValid(servers.slice(mid), check);
  return [...left, ...right];
}
