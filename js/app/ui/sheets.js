// Hojas (paneles que suben) y diálogo de aviso: abrir/cerrar, foco, Escape, telón. Una sola abierta a la vez.
export function createSheets({ app, scrim }) {
  let current = null, opener = null;
  const closers = [];
  const el = (id) => document.getElementById(id);

  function close({ silent = false } = {}) {
    if (!current) return;
    const node = el(current);
    node.classList.remove('open');
    scrim.classList.remove('show');
    app.inert = false;
    const back = opener, was = current; current = null; opener = null;
    for (const f of closers) f(was);
    if (!silent && back && document.contains(back)) back.focus({ preventScroll: true });
  }

  function open(id) {
    if (current === id) return;
    if (current) close({ silent: true });
    const node = el(id);
    opener = document.activeElement;
    current = id;
    node.classList.add('open');
    scrim.classList.add('show');
    app.inert = true;
    (node.querySelector('.card') || node).focus({ preventScroll: true });
  }

  scrim.addEventListener('click', () => close());
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && current) { e.preventDefault(); close(); } });
  document.addEventListener('click', (e) => { if (e.target.closest?.('[data-close]') && current) close(); });

  return { open, close, onClose: (f) => closers.push(f), get current() { return current; } };
}
