import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseLink, renameLink, fingerprint, parseList } from '../js/shared/links.js';

const lines = readFileSync(new URL('./fixtures/links.txt', import.meta.url), 'utf8').split('\n');
const links = lines.filter((l) => l && !l.startsWith('#'));
const find = (prefix) => links.find((l) => l.startsWith(prefix));
const valid = links.slice(0, 7); // one per type (ss twice)
const hostile = links.find((l) => l.includes('<img'));
const oversized = links.find((l) => l.length > 4096);
const malformed = 'vless://not a valid link';

test('parseLink parses each protocol', () => {
  const expected = [
    ['vless', '203.0.113.10', 443, 'reality'],
    ['vless', 'example.com', 443, 'tls'],
    ['vmess', '203.0.113.20', 443, 'tls'],
    ['ss', '203.0.113.30', 8388, 'none'],
    ['ss', 'example.net', 8389, 'none'],
    ['trojan', 'example.org', 443, 'tls'],
    ['hysteria2', '203.0.113.40', 8443, 'tls'],
  ];
  valid.forEach((line, i) => {
    const s = parseLink(line);
    assert.ok(s, `line ${i} should parse`);
    const [proto, host, port, tls] = expected[i];
    assert.equal(s.proto, proto);
    assert.equal(s.host, host);
    assert.equal(s.port, port);
    assert.equal(typeof s.port, 'number');
    assert.equal(s.tls, tls);
    assert.equal(s.raw, line);
  });
});

test('parseLink extracts details', () => {
  const r = parseLink(valid[0]);
  assert.equal(r.cred, '11111111-1111-4111-8111-111111111111');
  assert.equal(r.sni, 'www.microsoft.com');
  assert.equal(r.transport, 'tcp');
  assert.equal(r.params.flow, 'xtls-rprx-vision');
  const w = parseLink(valid[1]);
  assert.equal(w.transport, 'ws');
  assert.equal(w.path, '/ws');
  assert.equal(w.hostHeader, 'cdn.example.com');
  const v = parseLink(valid[2]);
  assert.equal(v.transport, 'ws');
  assert.equal(v.name, 'VMess Test');
  assert.equal(v.path, '/vm');
  assert.equal(parseLink(valid[3]).cred, 'aes-256-gcm:passw0rd');
  assert.equal(parseLink(valid[4]).cred, 'chacha20-ietf-poly1305:pa/ss+word');
});

test('parseLink rejects oversized and malformed', () => {
  assert.equal(parseLink(oversized), null);
  assert.equal(parseLink(malformed), null);
  assert.equal(parseLink(''), null);
  assert.equal(parseLink('http://example.com:80/'), null);
  assert.equal(parseLink('vless://u@example.com:0?security=tls#a'), null);
  assert.equal(parseLink('vless://u@example.com:65536?security=tls#a'), null);
  assert.equal(parseLink('trojan://p@example.com:99999#a'), null);
});

test('parseLink keeps hostile name as plain data', () => {
  assert.equal(parseLink(hostile).name, '<img src=x onerror=alert(1)>');
});

test('renameLink round-trips', () => {
  for (const raw of [valid[0], valid[2], valid[3], valid[5]]) {
    const out = renameLink(raw, 'Órbita 🇩🇪');
    assert.equal(parseLink(out).name, 'Órbita 🇩🇪');
    assert.equal(parseLink(out).host, parseLink(raw).host);
  }
});

test('fingerprint is stable and 16 hex', async () => {
  const a = parseLink(valid[0]);
  const b = parseLink(renameLink(valid[0], 'otro nombre'));
  const fa = await fingerprint(a);
  assert.match(fa, /^[0-9a-f]{16}$/);
  assert.equal(fa, await fingerprint(b));
  assert.notEqual(fa, await fingerprint(parseLink(valid[1])));
});

test('parseList accepts base64 and dedupes', () => {
  const text = valid.join('\n');
  const flat = parseList(`# comentario\n\n${text}\n${text}\n${malformed}\n${oversized}\n`);
  assert.equal(flat.length, 7);
  const b64 = Buffer.from(text + '\n' + text).toString('base64');
  assert.equal(parseList(b64).length, 7);
  assert.equal(parseList('').length, 0);
});

test('parseLink accepts percent-encoded base64 padding in ss userinfo', () => {
  const s = parseLink('ss://YWVzLTI1Ni1nY206cHc%3D@example.com:8388#x');
  assert.equal(s.cred, 'aes-256-gcm:pw');
  assert.equal(s.host, 'example.com');
});

test('parseLink accepts uppercase scheme', () => {
  const s = parseLink(valid[0].replace(/^vless/, 'VLESS'));
  assert.equal(s.proto, 'vless');
  assert.equal(s.host, '203.0.113.10');
});

test('parseLink accepts hy2 alias', () => {
  const s = parseLink('hy2://hy2pass@203.0.113.40:8443?sni=example.com#h');
  assert.equal(s.proto, 'hysteria2');
  assert.equal(s.tls, 'tls');
});

test('renameLink never throws on malformed vmess', () => {
  assert.equal(renameLink('vmess://!!!', 'x'), 'vmess://!!!');
  const bad = 'vmess://' + Buffer.from('not json').toString('base64');
  assert.equal(renameLink(bad, 'x'), bad);
});

test('isPublicHost: private, loopback, link-local, CGNAT, multicast, reserved and non-DNS names are refused', async () => {
  const { isPublicHost } = await import('../js/shared/links.js');
  for (const h of ['127.0.0.1', '10.1.2.3', '192.168.0.1', '172.16.0.9', '172.31.255.1', '100.64.0.1', '169.254.1.1', '224.0.0.1', '0.0.0.0', '0.1.2.3', '255.255.255.255', '192.0.0.8',
    'localhost', 'router.local', 'a.b.internal', 'example', '0x7f.1', '2130706433', 'a_b.example.com', '-a.example.com', 'a..example.com', `${'a'.repeat(64)}.example.com`, `${'a.'.repeat(130)}com`,
    '::', '::1', 'fe80::1', 'fd00::1', 'fc00::1', 'ff02::1', '::ffff:10.0.0.1', '::ffff:127.0.0.1', 'not:an:ip', '']) assert.equal(isPublicHost(h), false, h);
  for (const h of ['8.8.8.8', '172.32.0.1', '100.63.255.255', '203.0.113.5', 'example.com', 'a-b.c1.example.org', 'x.example', '2606:4700:4700::1111', '::ffff:8.8.8.8', 'public-vpn-1.opengw.net']) assert.equal(isPublicHost(h), true, h);
});

test('parseLink drops servers pointing at private or malformed hosts', () => {
  const id = '00000000-0000-4000-8000-000000000001';
  assert.equal(parseLink(`vless://${id}@127.0.0.1:443?security=tls#x`), null);
  assert.equal(parseLink(`vless://${id}@192.168.1.1:443?security=tls#x`), null);
  assert.equal(parseLink(`vless://${id}@[::1]:443?security=tls#x`), null);
  assert.equal(parseLink(`trojan://pw@localhost:443#x`), null);
  assert.equal(parseLink(`vmess://${Buffer.from(JSON.stringify({ add: '10.0.0.5', port: 443, id, ps: 'x' })).toString('base64')}`), null);
  assert.equal(parseLink(`ss://${Buffer.from('aes-256-gcm:pw@10.0.0.5:8388').toString('base64')}#x`), null);
  assert.ok(parseLink(`vless://${id}@203.0.113.7:443?security=tls#x`));
});
