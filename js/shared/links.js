// Parseo de enlaces de compartir (vless, vmess, ss, trojan, hysteria2).
// Módulo ES puro: solo APIs web (atob, TextDecoder, URL, crypto.subtle).
// Todo lo que llega de las fuentes es dato hostil: se parsea, nunca se transforma.

const MAX_LINE = 4096;
const PROTOS = new Set(['vless', 'vmess', 'ss', 'trojan', 'hysteria2']);

function b64decode(str) {
  try {
    let s = str.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    const bin = atob(s);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

function b64encode(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function safeDecode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function validPort(n) {
  return Number.isInteger(n) && n >= 1 && n <= 65535;
}

function splitHostPort(hp) {
  const m = /^(\[[^\]]+\]|[^:\s\/?#@]+):(\d{1,5})$/.exec(hp);
  if (!m) return null;
  const host = m[1].startsWith('[') ? m[1].slice(1, -1) : m[1];
  return { host, port: Number(m[2]) };
}

function make(fields) {
  return {
    sni: null, transport: 'tcp', path: null, hostHeader: null, params: {}, ...fields,
  };
}

function parseVmess(line) {
  const json = b64decode(line.slice('vmess://'.length).split('#')[0]);
  if (!json) return null;
  let o;
  try { o = JSON.parse(json); } catch { return null; }
  if (!o || typeof o !== 'object' || !o.add || !o.id) return null;
  const port = Number(o.port);
  if (!validPort(port)) return null;
  const params = {};
  for (const [k, v] of Object.entries(o)) {
    if (v !== null && typeof v !== 'object') params[k] = String(v);
  }
  const tls = o.tls === 'tls' ? 'tls' : 'none';
  return make({
    proto: 'vmess', host: String(o.add), port, cred: String(o.id), tls,
    sni: o.sni ? String(o.sni) : null,
    transport: o.net ? String(o.net) : 'tcp',
    path: o.path ? String(o.path) : null,
    hostHeader: o.host ? String(o.host) : null,
    name: o.ps !== undefined ? String(o.ps) : '',
    raw: line, params,
  });
}

function parseSs(line) {
  let rest = line.slice('ss://'.length);
  let name = '';
  const hash = rest.indexOf('#');
  if (hash >= 0) { name = safeDecode(rest.slice(hash + 1)); rest = rest.slice(0, hash); }
  const q = rest.indexOf('?');
  const params = {};
  if (q >= 0) {
    for (const [k, v] of new URLSearchParams(rest.slice(q + 1))) params[k] = v;
    rest = rest.slice(0, q);
  }
  rest = rest.replace(/\/$/, '');
  let cred; let hp;
  const at = rest.lastIndexOf('@');
  if (at >= 0) {
    const userinfo = rest.slice(0, at);
    hp = splitHostPort(rest.slice(at + 1));
    const plain = safeDecode(userinfo);
    cred = plain.includes(':') ? plain : b64decode(plain);
  } else {
    const whole = b64decode(rest);
    const i = whole ? whole.lastIndexOf('@') : -1;
    if (i < 0) return null;
    cred = whole.slice(0, i);
    hp = splitHostPort(whole.slice(i + 1));
  }
  if (!hp || !cred || !cred.includes(':') || !validPort(hp.port)) return null;
  return make({
    proto: 'ss', host: hp.host, port: hp.port, cred, tls: 'none', name, raw: line, params,
  });
}

function parseUrlLike(line, proto) {
  let u;
  try { u = new URL(line); } catch { return null; }
  if (!u.hostname || !u.port) return null;
  const port = Number(u.port);
  if (!validPort(port)) return null;
  const host = u.hostname.startsWith('[') ? u.hostname.slice(1, -1) : u.hostname;
  const params = Object.fromEntries(u.searchParams);
  const user = safeDecode(u.username);
  const cred = u.password ? `${user}:${safeDecode(u.password)}` : user;
  if (!cred) return null;
  let tls;
  if (proto === 'hysteria2') tls = 'tls';
  else if (params.security === 'reality') tls = 'reality';
  else if (params.security === 'tls') tls = 'tls';
  else if (proto === 'trojan' && params.security !== 'none') tls = 'tls';
  else tls = 'none';
  return make({
    proto, host, port, cred, tls,
    sni: params.sni || params.peer || null,
    transport: params.type || (proto === 'hysteria2' ? 'quic' : 'tcp'),
    path: params.path || null,
    hostHeader: params.host || null,
    name: safeDecode(u.hash.replace(/^#/, '')),
    raw: line, params,
  });
}

export function parseLink(line) {
  if (typeof line !== 'string') return null;
  const s = line.trim();
  if (!s || s.length > MAX_LINE) return null;
  const m = /^([a-z0-9]+):\/\//i.exec(s);
  if (!m) return null;
  let proto = m[1].toLowerCase();
  if (proto === 'hy2') proto = 'hysteria2';
  if (!PROTOS.has(proto)) return null;
  if (proto === 'vmess') return parseVmess(s);
  if (proto === 'ss') return parseSs(s);
  return parseUrlLike(s, proto);
}

export function renameLink(raw, name) {
  if (/^vmess:\/\//i.test(raw)) {
    try {
      const o = JSON.parse(b64decode(raw.slice('vmess://'.length).split('#')[0]));
      if (!o || typeof o !== 'object') return raw;
      o.ps = name;
      return 'vmess://' + b64encode(JSON.stringify(o));
    } catch {
      return raw;
    }
  }
  const hash = raw.indexOf('#');
  const base = hash >= 0 ? raw.slice(0, hash) : raw;
  return `${base}#${encodeURIComponent(name)}`;
}

function textKey(s) {
  return `${s.proto}|${s.host}|${s.port}|${s.cred}`;
}

export async function fingerprint(s) {
  const data = new TextEncoder().encode(
    `${s.proto}|${s.host.toLowerCase()}|${s.port}|${s.cred}`,
  );
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest).slice(0, 8)]
    .map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function parseList(text) {
  let body = String(text).trim();
  if (body && !body.includes('://')) {
    const decoded = b64decode(body);
    if (decoded && decoded.includes('://')) body = decoded;
  }
  const seen = new Set();
  const out = [];
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const s = parseLink(line);
    if (!s) continue;
    const k = textKey(s);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(s);
  }
  return out;
}
