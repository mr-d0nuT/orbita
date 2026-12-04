// Suelo físico de latencia (Ruling 22). Una respuesta más rápida que la luz por fibra ida y vuelta (~200 000 km/s)
// hasta ese país no es un servidor: es un reinicio local (cortafuegos, proxy, caja de censura). Módulo puro.
import { CENTROIDS, distanceKm } from './geo.js';

export const FLOOR_MIN_MS = 3;       // por debajo, el navegador lo rechazó en local
export const FLOOR_UNKNOWN_MS = 5;   // sin ubicación del usuario: suelo prudente para otros países
export const FOREIGN_MIN_MS = 12;    // otro país: ni el vecino más cercano contesta en menos (el rechazo local de un puerto bloqueado sí)
export const TOLERANCE = 0.6;        // los centroides no son la dirección real del servidor

// ctx = { userLoc: [lat, lon] | null, userCC: 'ES' | null }; cc = país del servidor.
export function minPlausibleMs(ctx, cc) {
  const loc = ctx?.userLoc;
  const c = cc && CENTROIDS[cc];
  const foreign = Boolean(ctx?.userCC && cc && cc !== ctx.userCC);
  if (Array.isArray(loc) && loc.length === 2 && c) {
    const rtt = (2 * distanceKm(loc, c)) / 200_000 * 1000;          // ms
    return Math.max(foreign ? FOREIGN_MIN_MS : FLOOR_MIN_MS, rtt * TOLERANCE);
  }
  if (ctx?.userCC && cc === ctx.userCC) return FLOOR_MIN_MS;
  return foreign ? FOREIGN_MIN_MS : FLOOR_UNKNOWN_MS;
}

// ms utilizable (número) o null si no es plausible.
export function plausibleMs(ms, ctx, cc) {
  return Number.isFinite(ms) && ms >= minPlausibleMs(ctx, cc) ? ms : null;
}

// El único formato de latencia de la interfaz: «—» por debajo del suelo.
export function fmtMs(ms, ctx, cc) {
  const v = plausibleMs(ms, ctx, cc);
  return v == null ? '—' : `${Math.round(v)} ms`;
}
