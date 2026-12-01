// Hoja «Más»: puertas a Otras vías y DNS, el interruptor manual del modo censura y «probar de nuevo».
import { h, fill, icon } from './dom.js';

const CHEV = 'M8 5l5 5-5 5';

export function createMenu({ body, onOtras, onDns, onCensor, onProbe, getCensor }) {
  function row(title, desc, fn) {
    return h('button', { class: 'menu-row', type: 'button', onclick: fn }, h('span', {}, h('b', {}, title), h('small', {}, desc)), icon(CHEV, { size: 20, cls: 'chev' }));
  }
  function render() {
    const cur = getCensor();
    fill(body,
      h('div', { class: 'menu' },
        row('Otras vías', 'Copiar enlaces, Karing, v2rayNG, VPN Gate, Tor', onOtras),
        row('DNS cifrado', 'Cloudflare, AdGuard, Quad9', onDns),
        row('Probar de nuevo', 'Vuelve a medir los servidores ahora', onProbe)),
      h('div', { class: 'sec-h' }, h('span', {}, 'Modo censura'), h('span', { class: 'r' }, 'prioriza protocolos difíciles de bloquear')),
      h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Modo censura' },
        [[null, 'Automático'], [true, 'Activado'], [false, 'Desactivado']].map(([v, label]) =>
          h('button', { type: 'button', role: 'radio', 'aria-checked': String(cur === v), class: cur === v ? 'on' : '', onclick: () => { onCensor(v); render(); } }, label))),
      h('p', { class: 'fine' }, 'Automático lo activa solo si detecta que las fuentes o los servidores están bloqueados.'));
  }
  return { render };
}
