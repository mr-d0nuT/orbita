// Puntuación de servidores y países, «Automático» y escalera de conexión inteligente.
// Módulo puro (sin E/S ni DOM). Pesos como constantes para poder afinarlos.
import { protocolWeight } from './censor.js';
import { countryName, flag, distanceKm, CENTROIDS } from './geo.js';

const H = 3600e3;
export const W = {
  VERIFIED_OK: 100,          // funcionó de verdad aquí (país correcto)
  VERIFIED_WRONG: -100,      // salió por otro país
  VERIFIED_WINDOW: 7 * 24 * H,
  OPINION_OK: 40,
  OPINION_RATE: 20,
  OPINION_BAD: -60,
  OPINION_MAX_AGE: 3 * H,
  LATENCY: 30,
  LATENCY_CAP_MS: 1500,
  SILENT: -40,               // sin respuesta en las últimas SILENT_PROBES
  SILENT_PROBES: 3,
  STABILITY: 10,
  STABILITY_MIN_PROBES: 3,
  COUNTRY_RESPONDING: 2,     // por servidor vivo (con tope)
  COUNTRY_RESPONDING_CAP: 10,
  DISTANCE_BONUS: 10,
  DISTANCE_CAP_KM: 10000,
};

function latestMs(probes) {
  const sorted = [...probes].sort((a, b) => b.t - a.t);
  const hit = sorted.find((p) => p.ms != null);
  return { sorted, ms: hit ? hit.ms : null };
}

function opinionFresh(s, now) {
  return s.opinion && now - s.opinion.t <= W.OPINION_MAX_AGE;
}

export function scoreServer(s, ctx) {
  let score = 0;
  const recent = (s.local?.verified ?? []).filter((v) => ctx.now - v.t <= W.VERIFIED_WINDOW);
  if (recent.some((v) => v.ok && (s.cc == null || v.cc === s.cc))) score += W.VERIFIED_OK;
  else if (s.cc != null && recent.some((v) => v.cc !== s.cc)) score += W.VERIFIED_WRONG;

  if (opinionFresh(s, ctx.now)) {
    score += s.opinion.ok ? W.OPINION_OK + s.opinion.okRate * W.OPINION_RATE : W.OPINION_BAD;
  }

  const probes = s.local?.probes ?? [];
  const { sorted, ms } = latestMs(probes);
  if (ms != null) score += W.LATENCY * (1 - Math.min(ms, W.LATENCY_CAP_MS) / W.LATENCY_CAP_MS);
  const last = sorted.slice(0, W.SILENT_PROBES);
  if (last.length >= W.SILENT_PROBES && last.every((p) => p.ms == null)) score += W.SILENT;
  if (probes.length >= W.STABILITY_MIN_PROBES) {
    score += W.STABILITY * (probes.filter((p) => p.ms != null).length / probes.length);
  }

  return score + protocolWeight(s, ctx.censor);
}

function isResponding(s, now) {
  const probes = s.local?.probes ?? [];
  if (probes.length) return latestMs(probes).sorted[0].ms != null;
  return Boolean(opinionFresh(s, now) && s.opinion.ok);
}

export function summarizeCountry(cc, views, extra, ctx) {
  const mine = views.filter((v) => v.cc === cc);
  const live = mine.filter((v) => isResponding(v, ctx.now));
  const msList = mine.map((v) => latestMs(v.local?.probes ?? []).ms).filter((m) => m != null);
  const fresh = mine.filter((v) => opinionFresh(v, ctx.now));
  const best = mine.reduce((m, v) => Math.max(m, scoreServer(v, ctx)), -Infinity);
  return {
    cc,
    name: countryName(cc),
    flag: flag(cc),
    total: mine.length,
    responding: live.length,
    bestMs: msList.length ? Math.min(...msList) : null,
    vias: { vpn: mine.length, vpngate: extra.vpngate, tor: extra.tor },
    video: {
      netflix: fresh.some((v) => v.opinion.video.netflix === 'full' || v.opinion.video.netflix === 'originals'),
      youtube: fresh.some((v) => v.opinion.video.youtube === true),
    },
    score: (mine.length ? best : 0) + W.COUNTRY_RESPONDING * Math.min(live.length, W.COUNTRY_RESPONDING_CAP),
  };
}

export function pickAuto(countries, { userCC, videoOnly, userLoc }) {
  let bestCC = null;
  let bestScore = -Infinity;
  for (const c of countries) {
    if (userCC && c.cc === userCC) continue;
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
