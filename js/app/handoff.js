// Plan de entrega: una web no puede crear una VPN, así que pasa los servidores
// a una app cliente gratuita (Hiddify, OpenVPN, Orbot). Módulo puro.
import { renameLink } from '../shared/links.js';
import { countryName, flag } from '../shared/geo.js';

const PLAY = (id) => `https://play.google.com/store/apps/details?id=${id}`;

function latency(v) {
  for (const p of [...(v.local?.probes || [])].sort((a, b) => (Number(b.t) || 0) - (Number(a.t) || 0))) {
    if (p && Number.isFinite(p.ms)) return p.ms;
  }
  return Number.isFinite(v.opinion?.ms) ? v.opinion.ms : null;
}

export function clipboardText(best, { cc, max = 10 }) {
  const country = countryName(cc);
  const lines = [`#profile-title: Órbita · ${country}`];
  for (const v of (best || []).slice(0, max)) {
    const ms = latency(v);
    const name = `Órbita ${flag(v.cc || cc)} ${country} · ${v.proto}${ms != null ? ` · ${Math.round(ms)} ms` : ''}`;
    lines.push(renameLink(v.raw, name));
  }
  return lines.join('\n');
}

export function handoffPlan({ os, standalone, action, cc, subUrl, ovpnUrl, best }) {
  const country = cc ? countryName(cc) : '';
  if (action === 'vpn') {
    const iosPwa = os === 'ios' && standalone;
    return {
      steps: [
        'Instala Hiddify (gratis) si aún no lo tienes',
        'Hemos copiado los servidores: Órbita abre Hiddify por ti',
        'Pulsa + y elige “Añadir desde el portapapeles”',
        'Pulsa Conectar',
      ],
      primary: { kind: 'clipboard+open', href: 'hiddify://' },
      // kind = qué pintar; openInSafari = añadir además el aviso de abrir en Safari
      fallback: { kind: 'show-text', text: clipboardText(best, { cc }), openInSafari: iosPwa },
    };
  }
  if (action === 'vpn-sub') {
    const name = encodeURIComponent(`Órbita · ${country}`);
    const href = os === 'android'
      ? `intent://import/${subUrl}#Intent;scheme=hiddify;package=app.hiddify.com;S.browser_fallback_url=${encodeURIComponent(PLAY('app.hiddify.com'))};end`
      : `hiddify://import/${subUrl}#${name}`;
    return {
      steps: ['Abre Hiddify con el botón de abajo', 'Acepta añadir el perfil', 'Pulsa Conectar'],
      primary: { kind: 'link', href },
      fallback: { kind: 'show-text', text: subUrl },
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
