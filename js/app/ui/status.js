// La línea de estado («Sin proteger · sales por España») y su subtítulo. Cambia con un fundido corto.
// parts = [{ t: 'texto', c: 'okc'|'dim' }]. Todo va con textContent.
import { h, fill } from './dom.js';

export function createStatus({ statusEl, subEl, reduced }) {
  let key = '', timer = 0;
  const paint = (parts, sub) => {
    fill(statusEl, parts.map((p) => (p.c ? h('span', { class: p.c }, p.t) : p.t)));
    subEl.textContent = sub || '';
    statusEl.classList.remove('out'); subEl.classList.remove('out');
  };
  return {
    set(parts, sub = '', { instant = false } = {}) {
      const k = JSON.stringify([parts, sub]);
      if (k === key) return;
      key = k;
      clearTimeout(timer);
      if (instant || reduced() || !statusEl.textContent) { paint(parts, sub); return; }
      statusEl.classList.add('out'); subEl.classList.add('out');
      timer = setTimeout(() => paint(parts, sub), 200);
    },
  };
}
