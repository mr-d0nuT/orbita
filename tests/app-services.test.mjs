import test from 'node:test';
import assert from 'node:assert/strict';
import { getExit } from '../js/app/status.js';
import { detectPlatform } from '../js/app/platform.js';
import { clipboardText, handoffPlan, clientsFor } from '../js/app/handoff.js';
import { DNS_PROVIDERS, buildDnsProfile } from '../js/app/dns.js';

const okText = (body) => async () => ({ ok: true, status: 200, text: async () => body, json: async () => JSON.parse(body) });

test('getExit parses cdn-cgi/trace', async () => {
  const urls = [];
  const fetchFn = async (u) => { urls.push(u); return okText('fl=1\nip=1.2.3.4\nloc=DE\nwarp=off\n')(); };
  const r = await getExit({ fetchFn });
  assert.deepEqual(r, { ip: '1.2.3.4', cc: 'DE', warp: false, via: 'trace' });
  assert.equal(urls[0], 'https://1.1.1.1/cdn-cgi/trace');
});

test('getExit falls back to the next endpoint', async () => {
  const fetchFn = async (u) => {
    if (u.includes('1.1.1.1')) throw new Error('down');
    if (u.includes('country.is')) return okText('{"ip":"5.6.7.8","country":"FR"}')();
    throw new Error('unexpected');
  };
  assert.deepEqual(await getExit({ fetchFn }), { ip: '5.6.7.8', cc: 'FR', warp: false, via: 'country.is' });
});

test('getExit uses ipwho.is third and returns null when all fail', async () => {
  const third = async (u) => {
    if (u.includes('ipwho.is')) return okText('{"ip":"9.9.9.1","country_code":"NL"}')();
    return { ok: false, status: 500 };
  };
  assert.equal((await getExit({ fetchFn: third })).cc, 'NL');
  assert.equal(await getExit({ fetchFn: async () => { throw new Error('x'); } }), null);
});

test('getExit times out a hanging endpoint', async () => {
  const fetchFn = (u, { signal }) => new Promise((_, rej) => signal.addEventListener('abort', () => rej(new Error('abort'))));
  assert.equal(await getExit({ fetchFn, timeoutMs: 10 }), null);
});

test('detectPlatform', () => {
  const iph = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15';
  const and = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120 Mobile';
  const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15';
  assert.deepEqual(detectPlatform({ ua: iph, maxTouchPoints: 5, standalone: true }), { os: 'ios', standalone: true });
  assert.equal(detectPlatform({ ua: and, maxTouchPoints: 5 }).os, 'android');
  assert.deepEqual(detectPlatform({ ua: mac, maxTouchPoints: 0 }), { os: 'mac', standalone: false });
  assert.equal(detectPlatform({ ua: mac, maxTouchPoints: 5 }).os, 'ios');
  assert.equal(detectPlatform({ ua: 'Mozilla/5.0 (X11; Linux x86_64)', maxTouchPoints: 0 }).os, 'other');
});

const view = (i, ms, extra = {}) => ({
  proto: 'trojan', host: `h${i}`, port: 443, raw: `trojan://pw@h${i}:443#old${i}`, cc: 'DE',
  local: { probes: ms == null ? [] : [{ t: 1, ms }] }, ...extra,
});

test('clipboardText header, rename and max', () => {
  const best = Array.from({ length: 14 }, (_, i) => view(i, 100 + i));
  const lines = clipboardText(best, { cc: 'DE' }).split('\n');
  assert.equal(lines[0], '#profile-title: Órbita · Alemania');
  assert.equal(lines.length, 11);
  assert.ok(lines[1].startsWith('trojan://pw@h0:443#'));
  assert.equal(decodeURIComponent(lines[1].split('#')[1]), 'Órbita 🇩🇪 Alemania · trojan · 100 ms');
});

test('clipboardText omits ms when unknown and falls back to opinion.ms', () => {
  const t = clipboardText([view(0, null), view(1, null, { opinion: { ms: 77 } })], { cc: 'DE' }).split('\n');
  assert.equal(decodeURIComponent(t[1].split('#')[1]), 'Órbita 🇩🇪 Alemania · trojan');
  assert.equal(decodeURIComponent(t[2].split('#')[1]), 'Órbita 🇩🇪 Alemania · trojan · 77 ms');
});

test('handoffPlan vpn', () => {
  const p = handoffPlan({ os: 'ios', standalone: true, action: 'vpn', cc: 'DE' });
  assert.equal(p.primary.kind, 'clipboard+open');
  assert.equal(p.primary.href, 'hiddify://');
  assert.ok(p.steps.length > 0 && p.steps.every((s) => typeof s === 'string'));
});

test('handoffPlan fallback', () => {
  const best = [view(0, 100), view(1, 120)];
  const text = clipboardText(best, { cc: 'DE' });
  const ios = handoffPlan({ os: 'ios', standalone: true, action: 'vpn', cc: 'DE', best }).fallback;
  assert.equal(ios.kind, 'show-text');
  assert.equal(ios.text, text);
  assert.equal(ios.openInSafari, true);
  const and = handoffPlan({ os: 'android', standalone: true, action: 'vpn', cc: 'DE', best }).fallback;
  assert.equal(and.kind, 'show-text');
  assert.equal(and.text, text);
  assert.equal(and.openInSafari, false);
  assert.equal(handoffPlan({ os: 'ios', standalone: false, action: 'vpn', cc: 'DE', best }).fallback.openInSafari, false);
});

test('handoffPlan vpn-sub', () => {
  const subUrl = 'https://x.test/sub/DE.txt';
  const ios = handoffPlan({ os: 'ios', standalone: false, action: 'vpn-sub', cc: 'DE', subUrl });
  assert.equal(ios.primary.kind, 'link');
  assert.equal(ios.primary.href, `hiddify://import/${subUrl}#${encodeURIComponent('Órbita · Alemania')}`);
  const and = handoffPlan({ os: 'android', standalone: false, action: 'vpn-sub', cc: 'DE', subUrl });
  assert.ok(and.primary.href.startsWith('intent://import/'));
  assert.ok(and.primary.href.includes('scheme=hiddify;package=app.hiddify.com;'));
  assert.ok(and.primary.href.includes('S.browser_fallback_url=' + encodeURIComponent('https://play.google.com/store/apps/details?id=app.hiddify.com')));
  assert.ok(and.primary.href.endsWith(';end'));
});

test('handoffPlan vpngate and tor', () => {
  const ovpnUrl = 'https://x.test/a.ovpn';
  assert.equal(handoffPlan({ os: 'android', action: 'vpngate', ovpnUrl }).primary.href, `openvpn://import-profile/${ovpnUrl}`);
  const d = handoffPlan({ os: 'ios', action: 'vpngate', ovpnUrl });
  assert.equal(d.primary.kind, 'download');
  assert.equal(d.primary.href, ovpnUrl);
  assert.equal(handoffPlan({ os: 'mac', action: 'tor', cc: 'DE' }).primary.href, 'https://orbot.app/rc/start');
  assert.equal(handoffPlan({ os: 'ios', action: 'tor', cc: 'DE' }).primary.href, 'https://orbot.app/rc/start');
  const a = handoffPlan({ os: 'android', action: 'tor', cc: 'DE' });
  assert.equal(a.primary.kind, 'store');
  assert.equal(a.primary.href, 'https://play.google.com/store/apps/details?id=org.torproject.android');
  assert.ok(a.steps.some((s) => s.includes('Alemania')));
});

test('buildDnsProfile', () => {
  assert.equal(DNS_PROVIDERS.length, 5);
  let n = 0;
  const xml = buildDnsProfile('cloudflare', () => `UUID-${++n}`);
  assert.ok(xml.includes('<string>HTTPS</string>'));
  assert.ok(xml.includes('<string>https://cloudflare-dns.com/dns-query</string>'));
  assert.ok(xml.includes('<string>com.apple.dnsSettings.managed</string>'));
  assert.ok(xml.includes('<string>app.orbita.dns.cloudflare</string>'));
  assert.ok(xml.includes('<string>Órbita DNS · Cloudflare 1.1.1.1</string>'));
  assert.ok(xml.includes('<string>2606:4700:4700::1111</string>'));
  assert.ok(xml.includes('<string>UUID-1</string>') && xml.includes('<string>UUID-2</string>'));
  assert.ok(!/&(?!amp;|lt;|gt;)/.test(xml));
  assert.throws(() => buildDnsProfile('nope', () => 'x'));
});

test('buildDnsProfile escapes XML', () => {
  const xml = buildDnsProfile('quad9', () => 'a&b<c>');
  assert.ok(xml.includes('a&amp;b&lt;c&gt;'));
  assert.ok(!xml.includes('a&b'));
});

test('handoffPlan copy-links is universal', () => {
  const best = [view(0, 100)];
  const p = handoffPlan({ os: 'other', standalone: false, action: 'copy-links', cc: 'DE', best });
  assert.equal(p.primary.kind, 'clipboard');
  assert.equal(p.primary.text, clipboardText(best, { cc: 'DE' }));
  assert.equal(p.fallback.kind, 'show-text');
  assert.equal(p.fallback.text, p.primary.text);
  assert.equal(handoffPlan({ os: 'ios', standalone: true, action: 'vpn', client: 'copy', cc: 'DE', best }).fallback.openInSafari, true);
  assert.equal(handoffPlan({ os: 'mac', action: 'vpn-sub', client: 'copy', cc: 'DE', subUrl: 'https://x.test/s' }).primary.text, 'https://x.test/s');
});

test('handoffPlan Karing and v2rayNG subscriptions', () => {
  const subUrl = 'https://x.test/sub/DE.txt?a=1&b=2';
  const k = handoffPlan({ os: 'ios', action: 'vpn-sub', client: 'karing', cc: 'DE', subUrl });
  assert.equal(k.primary.kind, 'link');
  assert.equal(k.primary.href, `karing://install-config?url=${encodeURIComponent(subUrl)}&name=${encodeURIComponent('Órbita · Alemania')}`);
  assert.equal(k.fallback.text, subUrl);
  const v = handoffPlan({ os: 'android', action: 'vpn-sub', client: 'v2rayng', cc: 'DE', subUrl });
  assert.equal(v.primary.href, `v2rayng://install-sub?url=${encodeURIComponent(subUrl)}&name=${encodeURIComponent('Órbita · Alemania')}`);
  assert.equal(v.install.href, 'https://play.google.com/store/apps/details?id=com.v2ray.ang');
});

test('handoffPlan clipboard for other clients, Hiddify unchanged, unknown client throws', () => {
  const best = [view(0, 100)];
  const k = handoffPlan({ os: 'android', action: 'vpn', client: 'karing', cc: 'DE', best });
  assert.equal(k.primary.kind, 'clipboard+open');
  assert.equal(k.primary.href, 'karing://');
  assert.equal(k.primary.text, clipboardText(best, { cc: 'DE' }));
  assert.equal(handoffPlan({ os: 'android', action: 'vpn', client: 'v2rayng', cc: 'DE', best }).primary.href, 'v2rayng://');
  assert.equal(handoffPlan({ os: 'ios', action: 'vpn', cc: 'DE', best }).primary.href, 'hiddify://');
  assert.throws(() => handoffPlan({ os: 'ios', action: 'vpn', client: 'nope', cc: 'DE', best }));
});

test('clientsFor lists what each platform can use', () => {
  const ids = (os) => clientsFor(os).map((c) => c.id);
  assert.deepEqual(ids('android'), ['hiddify', 'karing', 'v2rayng', 'copy']);
  assert.deepEqual(ids('ios'), ['hiddify', 'karing', 'copy']);
  assert.deepEqual(ids('other'), ['hiddify', 'copy']);
});

test('Android Hiddify subscription URL is encoded inside the intent (no injection)', () => {
  const evil = 'https://x.test/Countries/a#Intent;S.browser_fallback_url=https://evil.test;end';
  const h = handoffPlan({ os: 'android', action: 'vpn-sub', cc: 'DE', subUrl: evil }).primary.href;
  assert.ok(h.startsWith('intent://import/https%3A%2F%2Fx.test'));
  assert.equal(h.split('#Intent;').length, 2);
  assert.ok(!h.includes('evil.test;end') && !h.includes('https://evil'));
  assert.equal(h.split(';end').length, 2);
});

test('clipboardText leaves out latencies below the physics floor', () => {
  const best = [view(0, 7, { cc: 'NO' }), view(1, 52, { cc: 'NO' })];
  const floor = { userLoc: [40.46, -3.75], userCC: 'ES' };
  const t = clipboardText(best, { cc: 'NO', floor }).split('\n');
  assert.equal(decodeURIComponent(t[1].split('#')[1]), 'Órbita 🇳🇴 Noruega · trojan');
  assert.equal(decodeURIComponent(t[2].split('#')[1]), 'Órbita 🇳🇴 Noruega · trojan · 52 ms');
});

test('downloadOvpn fetches the text and saves it as an .ovpn file', async () => {
  const { downloadOvpn } = await import('../js/app/deliver.js');
  const saved = [];
  const ok = await downloadOvpn('https://raw.example.com/data/ovpn/public-vpn-1.ovpn', {
    fetchFn: async (u, init) => { assert.equal(init.referrerPolicy, 'no-referrer'); return { ok: true, text: async () => 'client\nremote 203.0.113.5 443\n' }; },
    save: (text, type, name) => saved.push([type, name, text.length]),
  });
  assert.equal(ok, true);
  assert.deepEqual(saved, [['application/x-openvpn-profile', 'public-vpn-1.ovpn', 30]]);
  const bad = (text) => downloadOvpn('https://raw.example.com/ovpn/a.ovpn', { fetchFn: async () => ({ ok: true, text: async () => text }), save: () => assert.fail('must not save') });
  assert.equal(await bad('<html>not a profile</html>'), false);
  assert.equal(await downloadOvpn('http://raw.example.com/ovpn/a.ovpn', { fetchFn: async () => assert.fail('http'), save: () => {} }), false);
  assert.equal(await downloadOvpn('https://raw.example.com/ovpn/..ovpn', { fetchFn: async () => assert.fail('name'), save: () => {} }), false);
});
