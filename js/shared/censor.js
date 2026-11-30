// Detección de censura y peso de protocolo según el modo. Módulo puro.

const SOURCE_FAIL_OR_MIRROR_RATIO = 0.5;
const MIN_PROBES = 20;
const PROBE_FAIL_RATIO = 0.7;

export function detectCensorship({ sources, probes } = {}) {
  const list = Array.isArray(sources) ? sources.filter((x) => x && typeof x === 'object') : [];
  if (list.length > 0) {
    const bad = list.filter((x) => !x.ok || (Number(x.viaMirrorIndex) || 0) > 0).length;
    if (bad / list.length >= SOURCE_FAIL_OR_MIRROR_RATIO) return true;
  }
  const tried = Number(probes?.tried) || 0;
  const failed = Number(probes?.failed) || 0;
  return tried >= MIN_PROBES && failed / tried >= PROBE_FAIL_RATIO;
}

export function protocolWeight(s, censor) {
  if (!censor) return s.cdn ? -15 : 0;
  if (s.proto === 'hysteria2') return 10;
  if (s.tls === 'reality' || (s.tls === 'tls' && s.port === 443)) return 25;
  if ((s.proto === 'ss' || s.proto === 'vmess') && s.tls === 'none') return -25;
  return 0;
}
