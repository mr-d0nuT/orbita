// Plan de entrega: una web no puede crear una VPN, así que pasa los servidores
// a una app cliente gratuita (Hiddify, OpenVPN, Orbot). Módulo puro.
import { renameLink } from '../shared/links.js';
import { countryName, flag } from '../shared/geo.js';
import { plausibleMs } from '../shared/latency.js';
import { pickLinks } from './native.js';

const PLAY = (id) => `https://play.google.com/store/apps/details?id=${id}`;

// Apps cliente que pueden recibir los servidores. «copy» no es una app: copia los enlaces para pegarlos en cualquiera.
// Karing: iOS/Mac/Android. v2rayNG: solo Android. Los enlaces de instalación son las webs oficiales (no se comprobó cada tienda).
export const CLIENTS = {
  hiddify: { id: 'hiddify', name: 'Hiddify', os: ['ios', 'mac', 'android', 'other'], install: (os) => (os === 'android' ? PLAY('app.hiddify.com') : 'https://hiddify.com/') },
  karing: { id: 'karing', name: 'Karing', os: ['ios', 'mac', 'android'], install: () => 'https://karing.app/' },
  v2rayng: { id: 'v2rayng', name: 'v2rayNG', os: ['android'], install: () => PLAY('com.v2ray.ang') },
  copy: { id: 'copy', name: 'Copiar enlaces', os: ['ios', 'mac', 'android', 'other'], install: () => null },
};
export const clientsFor = (os) => Object.values(CLIENTS).filter((c) => c.os.includes(os));
export const isClient = (id) => Object.hasOwn(CLIENTS, id);

const SCHEME = { karing: 'karing://', v2rayng: 'v2rayng://' };
function subLink(client, subUrl, country) {
  const url = encodeURIComponent(subUrl);
  const name = encodeURIComponent(`Órbita · ${country}`);
  return client === 'karing'
    ? `karing://install-config?url=${url}&name=${name}`
    : `v2rayng://install-sub?url=${url}&name=${name}`;
}

function latency(v, floor) {
  for (const p of [...(v.local?.probes || [])].sort((a, b) => (Number(b.t) || 0) - (Number(a.t) || 0))) {
    if (p && Number.isFinite(p.ms)) return plausibleMs(p.ms, floor, v.cc);
  }
  return plausibleMs(v.opinion?.ms, floor, v.cc);
}

export function clipboardText(best, { cc, max = 10, floor = null }) {
  const country = countryName(cc);
  const lines = [`#profile-title: Órbita · ${country}`];
  for (const v of (best || []).slice(0, max)) {
    const ms = latency(v, floor);
    const name = `Órbita ${flag(v.cc || cc)} ${country} · ${v.proto}${ms != null ? ` · ${Math.round(ms)} ms` : ''}`;
    lines.push(renameLink(v.raw, name));
  }
  return lines.join('\n');
}

export function handoffPlan({ os, standalone, action, cc, subUrl, ovpnUrl, best, client = 'hiddify', floor = null }) {
  const country = cc ? countryName(cc) : '';
  if (!isClient(client)) throw new Error(`cliente desconocido: ${client}`);
  const cl = CLIENTS[client];
  const install = cl.install(os) ? { name: cl.name, href: cl.install(os) } : null;
  const iosPwa = os === 'ios' && standalone;
  // App de Android: la propia Órbita crea la VPN con los mejores enlaces (sin portapapeles ni otra app).
  if (action === 'native') {
    return {
      steps: ['Órbita crea la VPN en tu móvil con los mejores servidores', 'La primera vez, acepta el aviso de Android', 'Se conecta sola: no hace falta otra app'],
      primary: { kind: 'native', cc, name: country, links: pickLinks(best) },
      fallback: null,
      install: null,
    };
  }
  // Universal: copiar los enlaces y pegarlos en cualquier app compatible (también valen la suscripción o el texto).
  if (action === 'copy-links' || (action === 'vpn' && client === 'copy')) {
    const text = clipboardText(best, { cc, floor });
    return {
      steps: ['Pega los enlaces en tu app (Hiddify, Karing, v2rayNG, Streisand, Shadowrocket…)', 'Elige «Añadir desde el portapapeles»', 'Pulsa Conectar'],
      primary: { kind: 'clipboard', text },
      fallback: { kind: 'show-text', text, openInSafari: iosPwa },
      install,
    };
  }
  if (action === 'vpn' && client !== 'hiddify') {
    const text = clipboardText(best, { cc, floor });
    return {
      steps: [`Instala ${cl.name} (gratis) si aún no lo tienes`, 'Hemos copiado los servidores: Órbita abre la app por ti', 'Añade el perfil desde el portapapeles', 'Pulsa Conectar'],
      primary: { kind: 'clipboard+open', href: SCHEME[client], text },
      fallback: { kind: 'show-text', text, openInSafari: iosPwa },
      install,
    };
  }
  if (action === 'vpn-sub' && client === 'copy') {
    return {
      steps: ['Pega la dirección en tu app como suscripción', 'Actualiza la suscripción', 'Pulsa Conectar'],
      primary: { kind: 'clipboard', text: subUrl },
      fallback: { kind: 'show-text', text: subUrl },
      install,
    };
  }
  if (action === 'vpn-sub' && client !== 'hiddify') {
    return {
      steps: [`Abre ${cl.name} con el botón de abajo`, 'Acepta añadir la suscripción', 'Pulsa Conectar'],
      primary: { kind: 'link', href: subLink(client, subUrl, country) },
      fallback: { kind: 'show-text', text: subUrl },
      install,
    };
  }
  if (action === 'vpn') {
    return {
      steps: [
        'Instala Hiddify (gratis) si aún no lo tienes',
        'Hemos copiado los servidores: Órbita abre Hiddify por ti',
        'Pulsa + y elige “Añadir desde el portapapeles”',
        'Pulsa Conectar',
      ],
      primary: { kind: 'clipboard+open', href: 'hiddify://', text: clipboardText(best, { cc, floor }) },
      // kind = qué pintar; openInSafari = añadir además el aviso de abrir en Safari
      fallback: { kind: 'show-text', text: clipboardText(best, { cc, floor }), openInSafari: iosPwa },
      install,
    };
  }
  if (action === 'vpn-sub') {
    const name = encodeURIComponent(`Órbita · ${country}`);
    const href = os === 'android'
      ? `intent://import/${encodeURIComponent(subUrl)}#Intent;scheme=hiddify;package=app.hiddify.com;S.browser_fallback_url=${encodeURIComponent(PLAY('app.hiddify.com'))};end`
      : `hiddify://import/${subUrl}#${name}`;
    return {
      steps: ['Abre Hiddify con el botón de abajo', 'Acepta añadir el perfil', 'Pulsa Conectar'],
      primary: { kind: 'link', href },
      fallback: { kind: 'show-text', text: subUrl },
      install,
    };
  }
  if (action === 'vpngate') {
    if (os === 'android') {
      return {
        steps: ['Instala OpenVPN para Android (gratis) si aún no lo tienes', 'Pulsa el botón para abrir el perfil en OpenVPN', 'Pulsa Conectar'],
        primary: { kind: 'link', href: `openvpn://import-profile/${ovpnUrl}` },
        fallback: { kind: 'download', href: ovpnUrl },
      };
    }
    return {
      steps: ['Instala OpenVPN Connect (gratis) si aún no lo tienes', 'Descarga el perfil', 'Ábrelo con OpenVPN y pulsa Conectar'],
      primary: { kind: 'download', href: ovpnUrl },
      fallback: { kind: 'download', href: ovpnUrl },
    };
  }
  if (action === 'tor') {
    if (os === 'android') {
      return {
        steps: [
          'Instala Orbot (gratis) desde Google Play',
          'Ábrelo y entra en Ajustes',
          `Elige ${country || 'el país'} como país de salida`,
          'Pulsa Iniciar',
        ],
        primary: { kind: 'store', href: PLAY('org.torproject.android') },
        fallback: { kind: 'show-text' },
      };
    }
    return {
      steps: [
        'Instala Orbot (gratis) si aún no lo tienes',
        'Pulsa el botón para abrir Orbot',
        `Elige ${country || 'el país'} como país de salida`,
        'Pulsa Iniciar',
      ],
      primary: { kind: 'link', href: 'https://orbot.app/rc/start' },
      fallback: { kind: 'show-text' },
    };
  }
  throw new Error(`acción desconocida: ${action}`);
}
