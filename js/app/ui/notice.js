// Avisos: el cartel de riesgo (copia exacta del encargo) y el aviso flotante sobre el globo.
import { store } from './dom.js';

export const RISK_COPY = 'Los servidores son de desconocidos: pueden ver qué webs visitas, no el contenido de las webs con candado (https). No los uses para el banco ni para nada sensible.';
const KEY = 'orbita.aviso';

export function createNotice({ sheets, toastEl }) {
  let timer = 0, pending = null;
  const dialog = document.getElementById('aviso');
  const ok = document.getElementById('avisoOk');
  const no = document.getElementById('avisoNo');
  // el texto vive en index.html para verse sin JS; aquí solo se garantiza que no se desvíe
  document.getElementById('tA').textContent = RISK_COPY;

  function resolve(v) {
    if (v && no.checked) store.set(KEY, '1');
    const p = pending; pending = null; p?.(v);
    sheets.close();
  }
  sheets.onClose((id) => { if (id === 'aviso' && pending) { const p = pending; pending = null; p(false); } });
  ok.addEventListener('click', () => resolve(true));
  dialog.addEventListener('click', (e) => { if (e.target === dialog) resolve(false); });
  for (const b of dialog.querySelectorAll('[data-close]')) b.addEventListener('click', () => resolve(false));

  return {
    seen: () => store.get(KEY) === '1',
    // true si el usuario acepta (o ya había marcado «no volver a mostrar»)
    askRisk() {
      if (store.get(KEY) === '1') return Promise.resolve(true);
      return new Promise((res) => { pending = res; sheets.open('aviso'); });
    },
    toast(msg) {
      toastEl.textContent = msg; toastEl.classList.add('show');
      clearTimeout(timer); timer = setTimeout(() => toastEl.classList.remove('show'), 2300);
    },
  };
}
