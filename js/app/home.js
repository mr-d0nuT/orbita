// El país real del usuario («TÚ»). Se toma de la primera salida sin túnel (WARP no cuenta) y se corrige si viaja.
// Devuelve el país a guardar o null. idle = sin conexión en curso ni activa.
export function homeUpdate({ homeKnown, home, exit, eff, idle }) {
  if (!exit || exit.warp || !idle) return null;
  if (!homeKnown) return exit.cc;
  return eff && exit.cc !== home && exit.cc !== eff ? exit.cc : null;
}
