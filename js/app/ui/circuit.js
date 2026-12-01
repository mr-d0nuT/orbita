// El circuito: Tú → Servidor → Internet. Se pinta con textContent a partir de un modelo plano.
import { h, fill } from './dom.js';

export function createCircuit() {
  const $ = (id) => document.getElementById(id);
  const e = { title: $('cTitle'), right: $('cRight'), youFlag: $('nYouFlag'), you: $('nYou'), srvFlag: $('nSrvFlag'), srv: $('nSrvCity'), srvMeta: $('nSrvMeta'), net: $('nNet') };
  // m = { on, rightText, homeFlag, homeName, srvFlag, srvName, proto, ms, srvNameShort }
  return {
    render(m) {
      e.title.textContent = m.on ? 'Circuito activo' : 'Circuito previsto';
      e.right.textContent = m.rightText;
      e.youFlag.textContent = m.homeFlag;
      e.you.textContent = m.on ? `${m.homeName} · oculto` : `${m.homeName} · a la vista`;
      e.srvFlag.textContent = m.srvFlag || '·';
      e.srv.textContent = m.srvName || '—';
      fill(e.srvMeta, m.proto ? h('span', { class: 'mono' }, m.proto) : '', m.proto ? h('br') : '', m.msText && m.msText !== '—' ? m.msText : '—');
      e.net.textContent = m.on ? `te ve en ${m.srvName}` : `te ve en ${m.homeName}`;
    },
  };
}
