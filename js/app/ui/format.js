// Formato de tiempos y cifras (puro, sin DOM).
export function ago(ts, now = Date.now()) {
  if (!Number.isFinite(ts)) return null;
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 45) return 'hace un momento';
  const m = Math.round(s / 60);
  if (m < 60) return `hace ${m} min`;
  const hr = Math.round(m / 60);
  if (hr < 36) return `hace ${hr} h`;
  return `hace ${Math.round(hr / 24)} días`;
}
export function clock(ts) {
  return new Date(ts).toLocaleTimeString('es-ES', { hour12: false });
}
export function mmss(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
export const fmtInt = (n) => (Number.isFinite(n) ? n.toLocaleString('es-ES') : '—');
