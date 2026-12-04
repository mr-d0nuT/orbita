// Hoja del flujo de conexión: el plan B si la otra app no se abre, y el desajuste de país con el siguiente paso
// propuesto por la escalera (nextRung). Todo lo que viene de datos se pinta con textContent.
import { h, fill } from './dom.js';
import { planView } from './plan-view.js';
import { countryName, flag } from '../../shared/geo.js';

const NEXT = {
  batch: { title: 'Probar otro lote de servidores', desc: 'Dejamos de lado los que no salieron por el país y copiamos los siguientes mejores.', cta: 'Copiar otro lote' },
  censor: { title: 'Activar el modo censura', desc: 'Prioriza los protocolos más difíciles de bloquear (Reality, TLS en el 443).', cta: 'Activar y copiar' },
  vpngate: { title: 'Probar con VPN Gate', desc: 'Servidores OpenVPN voluntarios, con otro tipo de conexión.', cta: 'Ver VPN Gate' },
  tor: { title: 'Probar con Tor', desc: 'Más lento, pero muy difícil de bloquear. Se usa con la app Orbot.', cta: 'Ver Tor' },
  'other-country': { title: 'Probar otro país', desc: 'Con este país ya no quedan más vías: elige otro.', cta: 'Elegir otro país' },
};

export function createFlowSheet({ sheets }) {
  const body = document.getElementById('flowBody'), title = document.getElementById('hF'), sub = document.getElementById('flowSub');
  return {
    // La otra app no se abrió (o el portapapeles falló): pasos y texto para copiar a mano.
    showHandoff({ plan, country, copied, onCheck, onOtras }) {
      title.textContent = copied ? 'Ya están copiados' : 'Copia los servidores';
      sub.textContent = `Servidores de ${flag(country)} ${countryName(country)}`;
      fill(body, planView(plan, { note: copied ? 'Si la app no se abrió sola, ábrela tú y sigue los pasos.' : 'No hemos podido copiar solos: pulsa «Copiar y abrir» o copia el texto a mano.' }),
        h('div', { class: 'btns' },
          h('button', { class: 'btn ghost', type: 'button', onclick: () => { sheets.close(); onCheck(); } }, 'Ya está conectado: comprobar'),
          onOtras ? h('button', { class: 'btn ghost', type: 'button', onclick: () => { sheets.close(); onOtras(); } }, 'Probar otra app o vía') : null));
      sheets.open('sheetFlow');
    },
    // El país no tiene servidores v2ray (solo Tor, o elegido en el globo): sin lote que copiar, siguiente vía.
    showNoServers({ eff, next, onNext, onOtras }) {
      title.textContent = `Sin servidores v2ray en ${countryName(eff)}`;
      sub.textContent = `${flag(eff)} ${countryName(eff)}: no hay nada que copiar para este país`;
      const n = NEXT[next] || NEXT['other-country'];
      fill(body,
        h('p', { class: 'lead' }, 'Las listas no traen servidores de este país. Puedes usar otra vía o elegir otro país.'),
        h('div', { class: 'next-card' }, h('span', { class: 'sec-h' }, 'Siguiente paso'), h('b', {}, n.title), h('p', {}, n.desc),
          h('div', { class: 'btns' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { sheets.close(); onNext(next); } }, n.cta),
            next !== 'other-country' ? h('button', { class: 'btn ghost', type: 'button', onclick: () => { sheets.close(); onNext('other-country'); } }, 'Elegir otro país') : null,
            onOtras ? h('button', { class: 'btn ghost', type: 'button', onclick: () => { sheets.close(); onOtras(); } }, 'Ver otras vías') : null,
            h('button', { class: 'btn ghost', type: 'button', 'data-close': '' }, 'Ahora no'))));
      sheets.open('sheetFlow');
    },
    // exit: { cc } | null (sin respuesta)
    showMismatch({ exit, eff, next, userCC, onNext, onOtras }) {
      const want = `${flag(eff)} ${countryName(eff)}`;
      title.textContent = exit ? `No sales por ${countryName(eff)}` : 'No hay conexión por ese camino';
      sub.textContent = exit
        ? (exit.cc === userCC ? 'Sigues saliendo por tu país: la app aún no está conectada' : `Ahora sales por ${flag(exit.cc)} ${countryName(exit.cc)}, no por ${want}`)
        : 'No hemos podido saber por dónde sales';
      const n = NEXT[next] || NEXT['other-country'];
      fill(body,
        h('p', { class: 'lead' }, exit?.cc === userCC
          ? 'Abre la app, elige el perfil “Órbita” y pulsa Conectar. Si ya lo hiciste, prueba con el siguiente paso.'
          : 'Puede que la app siga con un perfil anterior o que esos servidores ya no respondan.'),
        h('div', { class: 'next-card' }, h('span', { class: 'sec-h' }, 'Siguiente paso'), h('b', {}, n.title), h('p', {}, n.desc),
          h('div', { class: 'btns' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { sheets.close(); onNext(next); } }, n.cta),
            onOtras ? h('button', { class: 'btn ghost', type: 'button', onclick: () => { sheets.close(); onOtras(); } }, 'Ver otras vías') : null,
            h('button', { class: 'btn ghost', type: 'button', 'data-close': '' }, 'Ahora no'))));
      sheets.open('sheetFlow');
    },
  };
}
