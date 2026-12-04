// Puntuación de servidores y países, «Automático» y escalera de conexión inteligente.
// Módulo puro (sin E/S ni DOM). Pesos como constantes para poder afinarlos.
import { protocolWeight } from './censor.js';
import { countryName, flag, distanceKm, CENTROIDS } from './geo.js';

const H = 3600e3;
export const W = {
  // Los niveles están separados para que el orden del §7.1 se cumpla también
  // con factores combinados: el rango de los niveles inferiores
  // (latencia -40..30, estabilidad 0..4, protocolo ±5) es menor que cada salto.
  VERIFIED_OK: 1000,         // funcionó de verdad aquí (país correcto)
  VERIFIED_WRONG: -1000,     // salió por otro país
  VERIFIED_WINDOW: 7 * 24 * H,
  OPINION_OK: 100,
  OPINION_RATE: 20,
  OPINION_BAD: -100,
  OPINION_MAX_AGE: 30 * H,   // el robot corre ~una vez al día (GitHub frena el cron horario): la ventana cubre un ciclo
  OPINION_FULL_AGE: 3 * H,   // hasta aquí pesa entero; luego baja en línea recta
  OPINION_MIN_WEIGHT: 0.15,  // al final de la ventana aún pesa 15 % (≈18 pts): por debajo de lo medido aquí hace un rato
  CONFIRMED_MAX_AGE: 7 * 24 * H, // el país que el robot confirmó vale hasta 7 días aunque la opinión ya no puntúe
  PROBE_MAX_AGE: 24 * H,     // un sondeo más viejo no dice si «responde» ahora
  LATENCY: 30,
  LATENCY_CAP_MS: 1500,
  SILENT: -40,               // sin respuesta en las últimas SILENT_PROBES
  SILENT_PROBES: 3,
  STABILITY: 4,
  STABILITY_MIN_PROBES: 3,
  PROTOCOL_SCALE: 0.2,       // protocolWeight (±25) pasa a desempate (±5)
  COUNTRY_RESPONDING: 2,     // por servidor vivo (con tope)
  COUNTRY_RESPONDING_CAP: 10,
  DISTANCE_BONUS: 10,
  DISTANCE_CAP_KM: 10000,
};

function latestMs(probes, now = null) {
  const sorted = (Array.isArray(probes) ? probes : []).filter((p) => p && typeof p === 'object'
    && (now == null || now - (Number(p.t) || 0) <= W.PROBE_MAX_AGE))
    .sort((a, b) => (Number(b.t) || 0) - (Number(a.t) || 0));
  const hit = sorted.find((p) => Number.isFinite(p.ms));
  return { sorted, ms: hit ? hit.ms : null };
}

function opinionFresh(s, now) {
  return Boolean(s.opinion) && now - s.opinion.t <= W.OPINION_MAX_AGE;
}

// 1 con opinión reciente, baja en línea recta hasta OPINION_MIN_WEIGHT al borde de la ventana; 0 si ya caducó.
export function opinionWeight(opinion, now) {
  const age = now - Number(opinion?.t);
  if (!Number.isFinite(age) || age > W.OPINION_MAX_AGE) return 0;
  if (age <= W.OPINION_FULL_AGE) return 1;
  const f = (age - W.OPINION_FULL_AGE) / (W.OPINION_MAX_AGE - W.OPINION_FULL_AGE);
  return 1 - f * (1 - W.OPINION_MIN_WEIGHT);
}

export function scoreServer(s, ctx) {
  let score = 0;
  const verified = Array.isArray(s.local?.verified) ? s.local.verified : [];
  const recent = verified.filter((v) => v && ctx.now - v.t <= W.VERIFIED_WINDOW);
  if (recent.some((v) => v.ok && (s.cc == null || v.cc === s.cc))) score += W.VERIFIED_OK;
  else if (s.cc != null && recent.some((v) => v.cc !== s.cc)) score += W.VERIFIED_WRONG;

  if (opinionFresh(s, ctx.now)) {
    const rate = Math.min(Math.max(Number(s.opinion.okRate) || 0, 0), 1);
    score += opinionWeight(s.opinion, ctx.now) * (s.opinion.ok ? W.OPINION_OK + rate * W.OPINION_RATE : W.OPINION_BAD);
  }

  const { sorted, ms } = latestMs(s.local?.probes, ctx.now);
  if (ms != null) score += W.LATENCY * (1 - Math.min(Math.max(ms, 0), W.LATENCY_CAP_MS) / W.LATENCY_CAP_MS);
  const last = sorted.slice(0, W.SILENT_PROBES);
  if (last.length >= W.SILENT_PROBES && last.every((p) => !Number.isFinite(p.ms))) score += W.SILENT;
  if (sorted.length >= W.STABILITY_MIN_PROBES) {
    score += W.STABILITY * (sorted.filter((p) => Number.isFinite(p.ms)).length / sorted.length);
  }

  score += W.PROTOCOL_SCALE * protocolWeight(s, ctx.censor);
  return Number.isFinite(score) ? score : 0;
}

function isResponding(s, now) {
  const { sorted } = latestMs(s.local?.probes, now);
  if (sorted.length) return Number.isFinite(sorted[0].ms);
  return Boolean(opinionFresh(s, now) && s.opinion.ok);
}

export function summarizeCountry(cc, views, extra, ctx) {
  const mine = (Array.isArray(views) ? views : []).filter((v) => v && v.cc === cc);
  const live = mine.filter((v) => isResponding(v, ctx.now));
  const msList = mine.map((v) => latestMs(v.local?.probes, ctx.now).ms).filter((m) => m != null);
  const fresh = mine.filter((v) => opinionFresh(v, ctx.now));
  const best = mine.reduce((m, v) => Math.max(m, scoreServer(v, ctx)), -Infinity);
  const score = (mine.length ? best : 0) + W.COUNTRY_RESPONDING * Math.min(live.length, W.COUNTRY_RESPONDING_CAP);
  return {
    cc,
    name: countryName(cc),
    flag: flag(cc),
    total: mine.length,
    responding: live.length,
    bestMs: msList.length ? Math.min(...msList) : null,
    vias: { vpn: mine.length, vpngate: Number(extra?.vpngate) || 0, tor: Number(extra?.tor) || 0 },
    video: {
      netflix: fresh.some((v) => v.opinion.video?.netflix === 'full' || v.opinion.video?.netflix === 'originals'),
      youtube: fresh.some((v) => v.opinion.video?.youtube === true),
    },
    score: Number.isFinite(score) ? score : 0,
  };
}

export function pickAuto(countries, { userCC, videoOnly, userLoc }) {
  let bestCC = null;
  let bestScore = -Infinity;
  for (const c of countries) {
    if (userCC && c.cc === userCC) continue;
    if (!(c.responding > 0)) continue; // sin servidores vivos no se elige
    if (videoOnly && !(c.video.netflix || c.video.youtube)) continue;
    let sc = c.score;
    if (userLoc && CENTROIDS[c.cc]) {
      const d = Math.min(distanceKm(userLoc, CENTROIDS[c.cc]), W.DISTANCE_CAP_KM);
      sc += W.DISTANCE_BONUS * (1 - d / W.DISTANCE_CAP_KM);
    }
    if (sc > bestScore) { bestScore = sc; bestCC = c.cc; }
  }
  return bestCC;
}

export function opinionUsable(meta, now) {
  return meta.schema === 1 && now - meta.generatedAt <= W.OPINION_MAX_AGE;
}

export function nextRung({ triedBatches, censor, hasVpngate, hasTor }) {
  if (triedBatches < 2) return 'batch';
  if (!censor) return 'censor';
  if (hasVpngate) return 'vpngate';
  if (hasTor) return 'tor';
  return 'other-country';
}

// País sin servidores v2ray (solo Tor, o elegido en el globo): no hay lote que copiar, el siguiente paso es otra vía.
export function noServersRung({ hasVpngate, hasTor }) {
  return hasVpngate ? 'vpngate' : hasTor ? 'tor' : 'other-country';
}

// Un lote distinto cada vez: de `best` (ordenado) se saltan los que ya fallaron (`failed`: Set de huellas).
// Si quedan menos de `min`, se da la vuelta (se vacía `failed`) para no dejar al usuario sin nada.
export function nextBatch(best, failed, { size = 10, min = 3 } = {}) {
  const list = Array.isArray(best) ? best : [];
  let pool = list.filter((v) => !failed.has(v.fp));
  if (pool.length < Math.min(min, list.length)) { failed.clear(); pool = list; }
  return pool.slice(0, size);
}
