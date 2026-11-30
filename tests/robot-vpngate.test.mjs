import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseVpnGateCsv, isCloudflareIp } from '../robot/vpngate.mjs';

const csv = readFileSync(new URL('./fixtures/vpngate.csv', import.meta.url), 'utf8');

test('parseVpnGateCsv lee las filas con proto y puerto del config', () => {
  const list = parseVpnGateCsv(csv);
  assert.equal(list.length, 2);
  const [a, b] = list;
  assert.equal(a.id, 'vpn100000001');
  assert.ok(a.host.endsWith('.opengw.net'));
  assert.equal(a.host, 'vpn100000001.opengw.net');
  assert.equal(a.ip, '203.0.113.5');
  assert.equal(a.cc, 'JP');
  assert.equal(a.proto, 'tcp');
  assert.equal(a.port, 443);
  assert.equal(a.mbps, 87.806114);
  assert.equal(a.sessions, 40);
  assert.equal(a.uptimeMs, 7760404137);
  assert.equal(a.logType, '2weeks');
  assert.match(a.ovpn, /remote 203\.0\.113\.5 443/);
  assert.equal(b.proto, 'udp');
  assert.equal(b.port, 1195);
});

test('parseVpnGateCsv tolera vacío y basura', () => {
  assert.deepEqual(parseVpnGateCsv(''), []);
  assert.deepEqual(parseVpnGateCsv('*vpn_servers\r\n#H,IP\r\n*\r\n'), []);
});

test('isCloudflareIp', () => {
  const c = ['104.16.0.0/13'];
  assert.equal(isCloudflareIp('104.16.1.1', c), true);
  assert.equal(isCloudflareIp('104.24.0.1', c), false);
  assert.equal(isCloudflareIp('8.8.8.8', c), false);
  assert.equal(isCloudflareIp('no-es-ip', c), false);
});

test('parseVpnGateCsv descarta configs con directivas que ejecutan código', () => {
  const row = (id, extra) => {
    const ovpn = `client\r\ndev tun\r\nproto tcp\r\nremote 203.0.113.9 443\r\n${extra}\r\n`;
    return `${id},203.0.113.9,1,1,1000000,Japan,JP,1,1,1,1,2weeks,Op,,${Buffer.from(ovpn).toString('base64')}`;
  };
  const text = ['*vpn_servers', '#HostName,IP', row('ok1', 'cipher AES-128-CBC'), row('bad1', 'up /tmp/x.sh'),
    row('bad2', 'Script-Security 2'), row('bad3', 'plugin /tmp/p.so'), row('bad4', '  tls-verify /x'), row('ok2', 'upfoo-not-a-directive 1')].join('\n');
  assert.deepEqual(parseVpnGateCsv(text).map((r) => r.id), ['ok1', 'ok2']);
});
