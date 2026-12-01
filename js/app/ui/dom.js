// Constructor DOM seguro. Todo lo que viene de las fuentes (nombres, etiquetas, errores) es dato hostil:
// aquí solo hay textContent y atributos; no existe ninguna ruta a innerHTML.
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// h('div', { class: 'x', onclick: fn, 'aria-label': '…' }, 'texto' | Node | [..] | null)
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'text') el.textContent = String(v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  add(el, kids);
  return el;
}

function add(el, kids) {
  for (const k of kids) {
    if (k == null || k === false) continue;
    if (Array.isArray(k)) add(el, k);
    else el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}

// Sustituye el contenido de un elemento (vacía y añade) sin innerHTML.
export function fill(el, ...kids) {
  el.replaceChildren();
  add(el, kids);
  return el;
}

const SVGNS = 'http://www.w3.org/2000/svg';
// Iconos fijos del propio código (no vienen de datos): path d de un viewBox 0 0 N N.
export function icon(d, { size = 16, stroke = 1.6, fill: f = 'none', cls = '' } = {}) {
  const s = document.createElementNS(SVGNS, 'svg');
  if (cls) s.setAttribute('class', cls);
  s.setAttribute('viewBox', `0 0 ${size} ${size}`); s.setAttribute('fill', f);
  s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', String(stroke));
  s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round'); s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(SVGNS, 'path'); p.setAttribute('d', d); s.append(p);
  return s;
}

// localStorage que nunca lanza (modo privado, datos bloqueados).
export const store = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* sin almacenamiento */ } },
};
