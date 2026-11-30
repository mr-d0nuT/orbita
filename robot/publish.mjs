// Historial móvil, opinion.json y regla «conservar lo último bueno». Módulo puro (sin E/S).

const HISTORY_LEN = 12;

export function mergeHistory(prev, results) {
  const next = {};
  for (const [fp, h] of Object.entries(prev ?? {})) next[fp] = String(h);
  for (const r of results) next[r.fp] = ((next[r.fp] ?? '') + (r.ok ? '1' : '0')).slice(-HISTORY_LEN);
  for (const fp of Object.keys(next)) if (!next[fp].includes('1')) delete next[fp];
  return next;
}

export function buildOpinion(results, history, now) {
  const servers = {};
  for (const r of results) {
    const h = history?.[r.fp];
    const okRate = h ? [...h].filter((c) => c === '1').length / h.length : (r.ok ? 1 : 0);
    servers[r.fp] = { ok: r.ok, cc: r.cc, cdn: r.cdn, ms: r.ms, mbps: r.mbps, okRate, video: r.video, t: now };
  }
  return { schema: 1, generatedAt: now, servers };
}

export function shouldPublish(prevWorking, newWorking) {
  return prevWorking === 0 || newWorking >= 0.3 * prevWorking;
}
