// Qué candidatos se prueban en cada pasada. Puro (sin E/S): antes de abrir ninguna conexión.
// Primero lo que ya está en el historial (para seguir su pista), luego 25 por país y una muestra rotatoria sin país.
// El orden rota cada hora para que, con el tiempo, se cubra todo sin tocar miles de servidores por pasada.

export const PER_COUNTRY = 25;
export const UNLABELED = 300;
export const MAX_HISTORY = 1200;

// entries: [[fp, { server, label }]]; history: { fp: '0101…' }. -> [{ fp, server, label }]
export function selectCandidates(entries, history, { hour = 0, perCountry = PER_COUNTRY, unlabeled = UNLABELED, maxHistory = MAX_HISTORY } = {}) {
  const rot = (fp) => Number((BigInt('0x' + fp) + BigInt(hour) * 2654435761n) % 4294967296n);
  const all = entries.map(([fp, c]) => ({ fp, ...c })).sort((x, y) => rot(x.fp) - rot(y.fp));
  // Historial: primero los que tuvieron un ok más reciente (el último carácter es el resultado más nuevo), luego los de todo ceros;
  // dentro de cada grupo, el orden rotatorio. Así el tope no deja sin opinión a los que siguen vivos.
  const age = (fp) => { const h = String(history[fp]).slice(-12); const i = h.lastIndexOf('1'); return i < 0 ? Infinity : h.length - 1 - i; };
  const chosen = all.filter((c) => history?.[c.fp] !== undefined)
    .map((c, i) => ({ c, i, a: age(c.fp) })).sort((x, y) => x.a - y.a || x.i - y.i).map((x) => x.c).slice(0, maxHistory);
  const perLabel = new Map();
  let free = 0;
  for (const c of all) {
    if (history?.[c.fp] !== undefined) continue;
    if (c.label) {
      const n = perLabel.get(c.label) ?? 0;
      if (n < perCountry) { perLabel.set(c.label, n + 1); chosen.push(c); }
    } else if (free < unlabeled) { free++; chosen.push(c); }
  }
  return chosen;
}
