// Detección de censura y peso de protocolo según el modo. Módulo puro.

const SOURCE_FAIL_OR_MIRROR_RATIO = 0.5;
const MIN_PROBES = 20;
const PROBE_FAIL_RATIO = 0.7;

export function detectCensorship({ sources, probes }) {
  if (sources.length > 0) {
    const bad = sources.filter((s) => !s.ok || s.viaMirrorIndex > 0).length;
    if (bad / sources.length >= SOURCE_FAIL_OR_MIRROR_RATIO) return true;
  }
  return probes.tried >= MIN_PROBES && probes.failed / probes.tried >= PROBE_FAIL_RATIO;
}

export function protocolWeight(s, censor) {
  if (!censor) return s.cdn ? -15 : 0;
  if (s.tls === 'reality' || (s.tls === 'tls' && s.port === 443)) return 25;
  if (s.proto === 'hysteria2') return 10;
  if ((s.proto === 'ss' || s.proto === 'vmess') && s.tls === 'none') return -25;
  return 0;
}
