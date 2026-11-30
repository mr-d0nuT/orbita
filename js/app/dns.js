// DNS cifrado: perfil sin firmar de Apple (com.apple.dnsSettings.managed).
const P = (id, name, url, ips, dot) => ({ id, name, url, ips, dot });
export const DNS_PROVIDERS = [
  P('cloudflare', 'Cloudflare 1.1.1.1', 'https://cloudflare-dns.com/dns-query', ['1.1.1.1', '1.0.0.1', '2606:4700:4700::1111', '2606:4700:4700::1001'], 'one.one.one.one'),
  P('cloudflare-security', 'Cloudflare 1.1.1.2 (bloquea malware)', 'https://security.cloudflare-dns.com/dns-query', ['1.1.1.2', '1.0.0.2'], 'security.cloudflare-dns.com'),
  P('cloudflare-family', 'Cloudflare 1.1.1.3 (familia)', 'https://family.cloudflare-dns.com/dns-query', ['1.1.1.3', '1.0.0.3'], 'family.cloudflare-dns.com'),
  P('adguard', 'AdGuard DNS', 'https://dns.adguard-dns.com/dns-query', ['94.140.14.14', '94.140.15.15'], 'dns.adguard-dns.com'),
  P('quad9', 'Quad9', 'https://dns.quad9.net/dns-query', ['9.9.9.9', '149.112.112.112'], 'dns.quad9.net'),
];

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const str = (s) => `<string>${esc(s)}</string>`;

export function buildDnsProfile(id, uuid) {
  const p = DNS_PROVIDERS.find((d) => d.id === id);
  if (!p) throw new Error(`proveedor DNS desconocido: ${id}`);
  const title = `Órbita DNS · ${p.name}`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>DNSSettings</key>
      <dict>
        <key>DNSProtocol</key>
        ${str('HTTPS')}
        <key>ServerAddresses</key>
        <array>
${p.ips.map((ip) => `          ${str(ip)}`).join('\n')}
        </array>
        <key>ServerURL</key>
        ${str(p.url)}
      </dict>
      <key>PayloadDisplayName</key>
      ${str(title)}
      <key>PayloadIdentifier</key>
      ${str(`app.orbita.dns.${p.id}.settings`)}
      <key>PayloadType</key>
      ${str('com.apple.dnsSettings.managed')}
      <key>PayloadUUID</key>
      ${str(uuid())}
      <key>PayloadVersion</key>
      <integer>1</integer>
    </dict>
  </array>
  <key>PayloadDisplayName</key>
  ${str(title)}
  <key>PayloadIdentifier</key>
  ${str(`app.orbita.dns.${p.id}`)}
  <key>PayloadType</key>
  ${str('Configuration')}
  <key>PayloadUUID</key>
  ${str(uuid())}
  <key>PayloadVersion</key>
  <integer>1</integer>
</dict>
</plist>
`;
}
