// «Otras vías» (controlador, regla 18): si Hiddify falla o no se quiere, se puede copiar los enlaces para cualquier app,
// usar Karing (iPhone/Mac/Android) o v2rayNG (Android), VPN Gate (OpenVPN) o Tor (Orbot).
import { h, fill } from './dom.js';
import { clientsFor, CLIENTS, handoffPlan } from '../handoff.js';
import { safeUrl } from '../deliver.js';
import { planView } from './plan-view.js';
import { countryName, flag } from '../../shared/geo.js';

// Una tarjeta plegable cuyo contenido (el plan) se construye al abrirla, con los datos de ese momento.
function card(id, title, desc, build, { open = false, badge = null } = {}) {
  const d = h('details', { class: 'alt', id, open: open ? '' : null },
    h('summary', {}, h('span', { class: 'alt-t' }, h('b', {}, title), h('small', {}, desc)), badge ? h('span', { class: 'alt-badge' }, badge) : null));
  const inner = h('div', { class: 'alt-body' });
  d.append(inner);
  const fillIt = () => fill(inner, build());
  d.addEventListener('toggle', () => { if (d.open) fillIt(); });
  if (open) fillIt();
  return d;
}

// render() se llama al abrir la hoja y al cambiar de app preferida, no en cada estado (así no se pierde lo que el usuario está haciendo).
export function createAlternatives({ sheets, body, getClient, setClient }) {
  let model = null, openId = null;

  function render(m) {
    model = m;
    const { platform: p, eff, best, subUrl, vpngate, tor, lat } = m;
    const ccName = eff ? countryName(eff) : '';
    const cur = getClient();
    const safeSub = safeUrl(subUrl);
    const plan = (action, extra = {}) => handoffPlan({ os: p.os, standalone: p.standalone, action, cc: eff, subUrl: safeSub, best, client: cur, floor: lat, ...extra });
    const cards = [];

    cards.push(h('p', { class: 'lead' }, eff ? `Para ${flag(eff)} ${ccName}. Elige tu app y usa la vía que mejor te vaya.` : 'Elige un país primero para ver las vías disponibles.'));
    cards.push(h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'App preferida' }, clientsFor(p.os).map((c) =>
      h('button', { type: 'button', role: 'radio', 'aria-checked': String(c.id === cur), class: c.id === cur ? 'on' : '', onclick: () => { setClient(c.id); render(model); } }, c.name))));

    if (eff && best?.length) {
      cards.push(card('alt-copy', 'Copiar enlaces', 'Universal: pégalos en cualquier app compatible', () => planView(handoffPlan({ os: p.os, standalone: p.standalone, action: 'copy-links', cc: eff, best, client: 'copy', floor: lat })), { open: openId === 'alt-copy' }));
      if (cur !== 'copy') cards.push(card('alt-client', `Abrir en ${CLIENTS[cur].name}`, 'Copia los 10 mejores y abre la app', () => planView(plan('vpn')), { open: openId === 'alt-client' }));
    }
    if (eff && safeSub) {
      cards.push(card('alt-sub', 'Siempre al día', 'Suscripción: la app se actualiza sola cada hora', () => planView(plan('vpn-sub')), { open: openId === 'alt-sub' }));
    }
    if (eff) {
      const gate = (vpngate || []).slice(0, 4);
      cards.push(card('alt-gate', 'VPN Gate', gate.length ? `${vpngate.length} servidores OpenVPN voluntarios` : 'Sin servidores de este país ahora', () => {
        if (!gate.length) return h('p', { class: 'empty' }, 'Ahora mismo no hay servidores de VPN Gate en este país. Prueba con otro.');
        return h('div', { class: 'gate' }, h('p', { class: 'plan-note' }, 'VPN Gate guarda registros de conexión. Úsalo solo para cosas sin importancia.'),
          gate.map((g) => {
            const url = safeUrl(g.ovpnUrl);
            const pl = url ? handoffPlan({ os: p.os, standalone: p.standalone, action: 'vpngate', cc: eff, ovpnUrl: url }) : null;
            return h('div', { class: 'gate-row' }, h('span', { class: 'gate-i' }, h('b', {}, String(g.id)), h('small', {}, `${Number.isFinite(g.mbps) ? Math.round(g.mbps) + ' Mbps · ' : ''}${g.proto || ''} ${g.port || ''}`)),
              pl ? h('button', { class: 'btn small', type: 'button', onclick: () => { fill(gateView, planView(pl)); } }, p.os === 'android' ? 'Abrir' : 'Descargar') : null);
          }), (gateView = h('div', { class: 'gate-view' })));
      }, { open: openId === 'alt-gate', badge: gate.length ? String(gate.length) : null }));

      const exits = tor?.[eff]?.exits;
      cards.push(card('alt-tor', 'Tor con Orbot', exits ? `${exits} salidas de Tor en ${ccName}` : 'Sin salidas de Tor conocidas en este país', () => h('div', {},
        planView(handoffPlan({ os: p.os, standalone: p.standalone, action: 'tor', cc: eff })),
        h('p', { class: 'plan-note' }, 'Si tu red bloquea Tor: en Orbot activa Snowflake como puente y vuelve a empezar.')), { open: openId === 'alt-tor' }));
    }
    fill(body, cards);
  }
  let gateView = null;
  body.addEventListener('toggle', (e) => { if (e.target.tagName === 'DETAILS') openId = e.target.open ? e.target.id : (openId === e.target.id ? null : openId); }, true);

  return {
    render,
    open(id) { openId = id || null; if (model) render(model); sheets.open('sheetOtras'); },
  };
}
