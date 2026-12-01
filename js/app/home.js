// El país real del usuario («Tú»). Reglas (pura, sin DOM):
//  · El usuario manda: una elección manual («Mi país») gana a todo lo automático hasta que la cambie.
//  · Primera vez: la primera salida sin WARP.
//  · Después: una salida distinta solo cambia «casa» si, en reposo, dos comprobaciones separadas ≥ 10 min coinciden en el mismo país nuevo.
//  · Una salida igual a un país entregado a una app VPN en las últimas 24 h es «conectado», nunca viaje.
export const HANDOFF_WINDOW_MS = 24 * 3600e3;
export const TRAVEL_GAP_MS = 10 * 60e3;

// st = { homeKnown, home, manual, candidate: {cc,t}|null }; ctx = { eff, idle, handoffs: {cc: t}, now }
// -> { home: cc|null (nuevo valor a guardar), candidate }
export function homeUpdate(st, exit, ctx) {
  const keep = { home: null, candidate: st.candidate ?? null };
  if (!exit || exit.warp || !ctx.idle || st.manual) return keep;
  const t = ctx.handoffs?.[exit.cc];
  if (Number.isFinite(t) && ctx.now - t <= HANDOFF_WINDOW_MS) return { home: null, candidate: null };
  if (!st.homeKnown) return { home: exit.cc, candidate: null };
  if (exit.cc === st.home || exit.cc === ctx.eff) return { home: null, candidate: null };
  const c = st.candidate;
  if (c && c.cc === exit.cc) return ctx.now - c.t >= TRAVEL_GAP_MS ? { home: exit.cc, candidate: null } : keep;
  return { home: null, candidate: { cc: exit.cc, t: ctx.now } };
}
