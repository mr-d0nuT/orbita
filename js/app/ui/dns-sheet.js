// DNS cifrado (spec §7.4): Apple → perfil .mobileconfig generado aquí (Blob application/x-apple-aspen-config);
// Android → copiar el nombre del DNS privado (DoT) y los pasos; el resto → dirección DoH para copiar.
import { h, fill } from './dom.js';
import { DNS_PROVIDERS, buildDnsProfile } from '../dns.js';
import { copyText, downloadBlob } from '../deliver.js';

export const PROFILE_TYPE = 'application/x-apple-aspen-config';

export function createDnsSheet({ body, platform }) {
  let sel = 'cloudflare';
  const prov = () => DNS_PROVIDERS.find((d) => d.id === sel);
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID().toUpperCase() : 'A1B2C3D4-0000-4000-8000-' + String(Date.now()).padStart(12, '0'));

  function actions() {
    const p = prov(), os = platform.os;
    if (os === 'ios' || os === 'mac') {
      return h('div', {}, h('ol', { class: 'steps' },
        h('li', {}, 'Pulsa «Descargar perfil».'),
        h('li', {}, os === 'ios' ? 'Ajustes → «Perfil descargado» → Instalar (hazlo antes de 8 minutos).' : 'Ajustes del Sistema → Privacidad y seguridad → Perfiles → Instalar.'),
        h('li', {}, os === 'ios' ? 'Ajustes → General → VPN y gestión de dispositivos: comprueba que está activo.' : 'Comprueba que el DNS cifrado aparece activo en Red.')),
      h('div', { class: 'btns' }, h('button', { class: 'btn primary', type: 'button', onclick: (e) => { downloadBlob(buildDnsProfile(p.id, uuid), PROFILE_TYPE, `orbita-dns-${p.id}.mobileconfig`); e.currentTarget.textContent = 'Perfil descargado ✓'; } }, 'Descargar perfil')),
      h('p', { class: 'plan-note' }, 'Apple marca estos perfiles como obsoletos desde iOS/macOS 27, aunque sigue instalándose a mano.'));
    }
    if (os === 'android') {
      return h('div', {}, h('ol', { class: 'steps' },
        h('li', {}, 'Copia el nombre del servidor con el botón.'),
        h('li', {}, 'Ajustes → Red e internet → DNS privado.'),
        h('li', {}, 'Elige «Nombre de host del proveedor de DNS privado» y pega el nombre.')),
      h('div', { class: 'btns' }, h('button', { class: 'btn primary', type: 'button', onclick: async (e) => { e.currentTarget.textContent = (await copyText(p.dot)) ? 'Copiado ✓' : 'Cópialo a mano'; } }, `Copiar ${p.dot}`)));
    }
    return h('div', {}, h('p', { class: 'plan-note' }, 'En tu navegador o sistema, activa «DNS seguro» y usa esta dirección (DoH):'),
      h('div', { class: 'btns' }, h('button', { class: 'btn primary', type: 'button', onclick: async (e) => { e.currentTarget.textContent = (await copyText(p.url)) ? 'Copiado ✓' : 'Cópiala a mano'; } }, 'Copiar dirección DoH')),
      h('p', { class: 'fine' }, p.url));
  }

  function render() {
    fill(body,
      h('p', { class: 'lead' }, 'Cifra las consultas de nombres para que tu operador no vea qué páginas buscas. No cambia tu país; complementa a la VPN.'),
      h('div', { class: 'choice', role: 'radiogroup', 'aria-label': 'Proveedor de DNS' }, DNS_PROVIDERS.map((d) => h('div', { class: 'opt' },
        h('button', { class: 'opt-main', type: 'button', role: 'radio', 'aria-checked': String(d.id === sel), onclick: () => { sel = d.id; render(); } },
          h('span', { class: 'opt-dot', 'aria-hidden': 'true' }), h('span', {}, h('b', {}, d.name)))))),
      actions());
  }
  return { render };
}
