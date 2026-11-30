import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseList } from '../js/shared/links.js';
import { toOutbound, buildConfig, bisectValid } from '../robot/singbox.mjs';

const servers = parseList(readFileSync(new URL('./fixtures/links.txt', import.meta.url), 'utf8'));
const by = (name) => servers.find((s) => s.name === name);
const TYPE = { vless: 'vless', vmess: 'vmess', ss: 'shadowsocks', trojan: 'trojan', hysteria2: 'hysteria2' };

test('toOutbound devuelve el type correcto para cada línea de la fixture', () => {
  assert.ok(servers.length >= 7);
  for (const s of servers) {
    const o = toOutbound(s, 't1');
    assert.equal(o.type, TYPE[s.proto], s.name);
    assert.equal(o.tag, 't1');
    assert.equal(o.server, s.host);
    assert.equal(o.server_port, s.port);
  }
});

test('reality: public_key, short_id, flow y huella uTLS', () => {
  const o = toOutbound(by('Reality-Test'), 'r');
  assert.equal(o.tls.reality.enabled, true);
  assert.equal(o.tls.reality.public_key, 'BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc');
  assert.equal(o.tls.reality.short_id, 'ab12');
  assert.equal(o.tls.server_name, 'www.microsoft.com');
  assert.equal(o.tls.utls.fingerprint, 'chrome');
  assert.equal(o.flow, 'xtls-rprx-vision');
  assert.equal(o.transport, undefined);
});

test('ws: transport ws con path y cabecera Host', () => {
  const o = toOutbound(by('WS-TLS'), 'w');
  assert.equal(o.transport.type, 'ws');
  assert.equal(o.transport.path, '/ws');
  assert.equal(o.transport.headers.Host, 'cdn.example.com');
  assert.equal(o.tls.enabled, true);
  assert.equal(o.tls.server_name, 'cdn.example.com');
});

test('vmess, ss, trojan y hysteria2 llevan sus campos', () => {
  const vm = toOutbound(by('VMess Test'), 'v');
  assert.equal(vm.uuid, '33333333-3333-4333-8333-333333333333');
  assert.equal(vm.transport.type, 'ws');
  assert.equal(vm.alter_id, 0);
  const ss = toOutbound(by('SS-Legacy'), 's');
  assert.equal(ss.method, 'aes-256-gcm');
  assert.ok(ss.password.length > 0);
  assert.equal(toOutbound(by('Trojan-Test'), 't').password, by('Trojan-Test').cred);
  const hy = toOutbound(by('Hy2-Test'), 'h');
  assert.equal(hy.tls.insecure, true);
  assert.equal(hy.tls.server_name, 'example.com');
  assert.equal(hy.password, by('Hy2-Test').cred);
});

test('grpc, http y httpupgrade; transportes desconocidos no son representables', () => {
  const base = parseList('vless://u1@example.com:443?security=tls&type=grpc&serviceName=svc')[0];
  assert.deepEqual(toOutbound(base, 'g').transport, { type: 'grpc', service_name: 'svc' });
  const h = parseList('vless://u1@example.com:443?security=tls&type=httpupgrade&path=/p&host=h.example.com')[0];
  assert.deepEqual(toOutbound(h, 'u').transport, { type: 'httpupgrade', host: 'h.example.com', path: '/p' });
  const ht = parseList('vless://u1@example.com:80?type=http&path=/p&host=a.example.com,b.example.com')[0];
  assert.deepEqual(toOutbound(ht, 'x').transport.host, ['a.example.com', 'b.example.com']);
  const bad = parseList('vless://u1@example.com:443?security=tls&type=kcp')[0];
  assert.equal(toOutbound(bad, 'k'), null);
});

test('no representable: reality sin clave pública, ss con método desconocido', () => {
  const r = parseList('vless://u1@example.com:443?security=reality&sni=a.com')[0];
  assert.equal(toOutbound(r, 'r'), null);
  const ss = { ...by('SS-Legacy'), cred: 'bogus-cipher:pw' };
  assert.equal(toOutbound(ss, 's'), null);
});

test('buildConfig: un inbound mixed por servidor en puertos consecutivos y una regla por cada uno', async () => {
  const three = [by('Reality-Test'), by('WS-TLS'), by('SS-Legacy')];
  const { config, ports } = await buildConfig(three, 20000);
  assert.equal(config.log.level, 'error');
  assert.equal(config.inbounds.length, 3);
  assert.equal(config.route.rules.length, 3);
  config.inbounds.forEach((ib, i) => {
    assert.equal(ib.type, 'mixed');
    assert.equal(ib.listen, '127.0.0.1');
    assert.equal(ib.listen_port, 20000 + i);
  });
  config.route.rules.forEach((r, i) => {
    assert.deepEqual(r.inbound, [config.inbounds[i].tag]);
    assert.equal(r.action, 'route');
    assert.ok(config.outbounds.some((o) => o.tag === r.outbound));
  });
  assert.equal(ports.size, 3);
  assert.deepEqual([...ports.values()], [20000, 20001, 20002]);
});

test('buildConfig omite los no representables sin desfasar puertos', async () => {
  const bad = parseList('vless://u1@example.com:443?security=tls&type=kcp')[0];
  const { config, ports } = await buildConfig([bad, by('WS-TLS')], 30000);
  assert.equal(config.inbounds.length, 1);
  assert.equal(config.inbounds[0].listen_port, 30000);
  assert.equal(ports.size, 1);
});

test('bisectValid descarta solo al servidor malo', async () => {
  const [a, bad, c] = [by('Reality-Test'), by('WS-TLS'), by('SS-Legacy')];
  let calls = 0;
  const check = async (subset) => { calls++; return !subset.includes(bad); };
  const out = await bisectValid([a, bad, c], check);
  assert.deepEqual(out, [a, c]);
  assert.ok(calls < 10);
  assert.deepEqual(await bisectValid([], check), []);
  assert.deepEqual(await bisectValid([a, c], check), [a, c]);
});

const KEY = Buffer.alloc(32, 9).toString('base64url');

test('uTLS: huella fuera de la lista se descarta (reality cae a chrome, TLS normal sin utls)', () => {
  const r = parseList(`vless://u1@example.com:443?security=reality&pbk=${KEY}&sid=ab&fp=unsafe`)[0];
  assert.equal(toOutbound(r, 'r').tls.utls.fingerprint, 'chrome');
  const t = parseList('vless://u1@example.com:443?security=tls&fp=unsafe')[0];
  assert.equal(toOutbound(t, 't').tls.utls, undefined);
  const ok = parseList('vless://u1@example.com:443?security=tls&fp=firefox')[0];
  assert.equal(toOutbound(ok, 't').tls.utls.fingerprint, 'firefox');
});

test('reality: pbk debe ser base64url de 32 bytes y sid hexadecimal de hasta 16 caracteres', () => {
  const mk = (q) => parseList(`vless://u1@example.com:443?security=reality&${q}`)[0];
  assert.ok(toOutbound(mk(`pbk=${KEY}&sid=0123456789abcdef`), 'r'));
  assert.ok(toOutbound(mk(`pbk=${KEY}`), 'r'));
  assert.equal(toOutbound(mk('pbk=not+base64/illegal=='), 'r'), null);
  assert.equal(toOutbound(mk('pbk=AAAA'), 'r'), null);
  assert.equal(toOutbound(mk(`pbk=${KEY}&sid=xyz1`), 'r'), null);
  assert.equal(toOutbound(mk(`pbk=${KEY}&sid=0123456789abcdef01`), 'r'), null);
});
