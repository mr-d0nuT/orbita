// Primera vez en este dispositivo: una web no puede crear una VPN, así que Órbita pasa los servidores a una app
// gratuita. Aquí se elige y se instala esa app (según la plataforma) y se recuerda la elección.
import { h, fill, store } from './dom.js';
import { clientsFor, CLIENTS } from '../handoff.js';

const SEEN = 'orbita.onboarded';
const BLURB = {
  hiddify: 'Gratis y de código abierto. La opción por defecto.',
  karing: 'Gratis. Funciona en iPhone, Mac y Android.',
  v2rayng: 'Gratis, solo Android.',
  copy: 'Copia los enlaces y pégalos en la app que ya uses.',
};

export function createOnboarding({ sheets, platform, getClient, setClient }) {
  const body = document.getElementById('flowBody');
  const title = document.getElementById('hF');
  const sub = document.getElementById('flowSub');
  return {
    seen: () => store.get(SEEN) === '1',
    show(onContinue) {
      title.textContent = 'Primero, una app que haga de VPN';
      sub.textContent = 'Una web no puede crear una VPN: Órbita elige los servidores y se los pasa';
      const render = () => {
        const cur = getClient();
        fill(body,
          h('p', { class: 'lead' }, 'Instala una de estas apps (solo la primera vez). Órbita le entregará los mejores servidores del país que elijas.'),
          h('div', { class: 'choice', role: 'radiogroup', 'aria-label': 'App cliente' }, clientsFor(platform.os).map((c) => h('div', { class: 'opt', 'aria-checked': String(c.id === cur) },
            h('button', { class: 'opt-main', type: 'button', role: 'radio', 'aria-checked': String(c.id === cur), onclick: () => { setClient(c.id); render(); } },
              h('span', { class: 'opt-dot', 'aria-hidden': 'true' }),
              h('span', {}, h('b', {}, c.id === 'hiddify' ? 'Hiddify · recomendada' : c.name), h('small', {}, BLURB[c.id]))),
            CLIENTS[c.id].install(platform.os) ? h('a', { class: 'opt-link', href: CLIENTS[c.id].install(platform.os), target: '_blank', rel: 'noopener' }, 'Instalar') : null))),
          h('div', { class: 'btns' },
            h('button', { class: 'btn primary', type: 'button', onclick: () => { store.set(SEEN, '1'); sheets.close(); onContinue(); } }, 'Ya la tengo, continuar'),
            h('button', { class: 'btn ghost', type: 'button', 'data-close': '' }, 'Ahora no')));
      };
      render();
      sheets.open('sheetFlow');
    },
  };
}
