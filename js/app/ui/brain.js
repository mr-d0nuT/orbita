// Panel «Cerebro» (spec §7.5): cuántos servidores se conocen, por qué se eligió este, fuentes vivas o caídas,
// últimas pruebas, la escalera de conexión inteligente y la segunda opinión del robot.
// Nada de esto es de confianza: nombres de host, etiquetas y errores se pintan con textContent.
import { h, fill } from './dom.js';
import { W, opinionWeight } from '../../shared/score.js';
import { protocolWeight } from '../../shared/censor.js';
import { countryName, flag } from '../../shared/geo.js';
import { plausibleMs } from '../../shared/latency.js';
import { ago, clock, mmss, fmtInt } from './format.js';

const EVERY = 5 * 60e3;
const RUNGS = ['Mejores servidores del país', 'Otro lote del mismo país', 'Protocolos anticensura', 'VPN Gate', 'Tor con Snowflake'];

// Qué aporta cada factor a la puntuación de un servidor (mismos pesos que score.js).
export function factors(s, { now, censor, lat = null }) {
  const out = [];
  const ver = (s.local?.verified || []).filter((v) => v && now - v.t <= W.VERIFIED_WINDOW);
  const okN = ver.filter((v) => v.ok && v.cc === s.cc).length;
  if (okN) out.push({ text: `Te funcionó en este dispositivo, ${okN} de ${ver.length} veces`, pts: W.VERIFIED_OK, max: W.VERIFIED_OK });
  else if (ver.length) out.push({ text: 'En este dispositivo salió por otro país', pts: W.VERIFIED_WRONG, max: W.VERIFIED_OK });
  const op = s.opinion;
  if (op && now - op.t <= W.OPINION_MAX_AGE) {
    const rate = Math.min(Math.max(Number(op.okRate) || 0, 0), 1);
    const w = opinionWeight(op, now);
    const old = w < 1 ? ` (de ${ago(op.t, now)}, pesa ${Math.round(w * 100)} %)` : '';
    out.push(op.ok
      ? { text: `El robot confirma: sale por ${countryName(s.cc)}${op.video?.netflix === 'full' ? ' y Netflix completo' : ''}${old}`, pts: w * (W.OPINION_OK + rate * W.OPINION_RATE), max: W.OPINION_OK + W.OPINION_RATE }
      : { text: `El robot lo ve caído${old}`, pts: w * W.OPINION_BAD, max: W.OPINION_OK + W.OPINION_RATE });
  }
  const probes = [...(s.local?.probes || [])].sort((a, b) => (Number(b.t) || 0) - (Number(a.t) || 0));
  const hit = probes.find((p) => plausibleMs(p.ms, lat, s.cc) != null);
  if (hit) out.push({ text: `${Math.round(hit.ms)} ms medidos desde tu conexión`, pts: W.LATENCY * (1 - Math.min(Math.max(hit.ms, 0), W.LATENCY_CAP_MS) / W.LATENCY_CAP_MS), max: W.LATENCY });
  if (probes.length >= W.STABILITY_MIN_PROBES) {
    const up = probes.filter((p) => plausibleMs(p.ms, lat, s.cc) != null).length;
    out.push({ text: `Responde ${up} de ${probes.length} veces en tu memoria`, pts: W.STABILITY * (up / probes.length), max: W.STABILITY });
  }
  const pw = W.PROTOCOL_SCALE * protocolWeight(s, censor);
  out.push({ text: `${s.proto}${s.tls && s.tls !== 'none' ? ' · ' + s.tls : ''} en el ${s.port}${censor ? ' (modo censura)' : ''}`, pts: pw, max: 5 });
  return out;
}

export function currentRung(triedBatches, state, eff) {
  const hasVpngate = (state.vpngate || []).length > 0;
  const hasTor = Boolean(state.tor?.[eff]?.exits);
  if (triedBatches < 1) return 0;
  if (triedBatches < 2) return 1;
  if (!state.censor) return 2;
  if (hasVpngate) return 3;
  if (hasTor) return 4;
  return -1;
}

const stat = (id, label, cls = '') => h('div', { class: `stat ${cls}` }, h('b', { id }, '—'), h('span', {}, label));

export function createBrain({ body }) {
  let timer = 0;
  let last = null;
  const root = body;
  fill(root,
    h('div', { class: 'stats' }, stat('sKnown', 'conocidos'), stat('sTested', 'probados'), stat('sOk', 'responden', 'okk')),
    h('div', { class: 'sec-h', id: 'liveH', hidden: true }, h('span', {}, 'En vivo desde la VPN'), h('span', { class: 'r', id: 'liveR' })),
    h('div', { class: 'log', id: 'liveBox', hidden: true }),
    h('div', { class: 'sec-h' }, h('span', {}, 'Por qué este servidor'), h('span', { class: 'r', id: 'whyR' })),
    h('div', { id: 'why' }),
    h('div', { class: 'sec-h' }, h('span', {}, 'Fuentes'), h('span', { class: 'r', id: 'srcR' })),
    h('div', { id: 'fuentes' }),
    h('div', { class: 'sec-h' }, h('span', {}, 'Últimas pruebas'), h('span', { class: 'r', id: 'logR' })),
    h('div', { class: 'log', id: 'log', 'aria-live': 'off' }),
    h('div', { class: 'sec-h' }, h('span', {}, 'Conexión inteligente'), h('span', { class: 'r' }, 'si algo falla, pasa al siguiente')),
    h('div', { class: 'ladder', id: 'ladder' }),
    h('p', { class: 'fine', id: 'fine' }));
  const $ = (id) => root.querySelector('#' + id);

  function why(state, eff, now, ctx) {
    const box = $('why');
    const s = state.best?.[0];
    if (!eff || !s) { fill(box, h('p', { class: 'empty' }, 'Todavía no hay servidores del país elegido.')); $('whyR').textContent = ''; return; }
    $('whyR').textContent = state.autoPick === eff && state.selected === 'AUTO' ? 'elegido en Automático' : 'elegido por ti';
    const fs = factors(s, { now, censor: state.censor, lat: ctx.lat });
    fill(box, h('div', { class: 'why' },
      h('div', { class: 'why-h' },
        h('span', { class: 'flag-ball' }, flag(eff)),
        h('div', { class: 'why-id' }, h('b', {}, `${countryName(eff)} · nº 1`), h('small', {}, `${s.host}:${s.port}`)),
        h('div', { class: 'score' }, String(Math.min(state.best.length, 10)), h('small', {}, 'mejores'))),
      ...fs.map((f) => h('div', { class: 'factor' },
        h('span', {}, f.text), h('span', {}, `${f.pts >= 0 ? '+' : '−'}${Math.round(Math.abs(f.pts))}`),
        h('span', { class: 'bar' }, h('i', { style: `width:${Math.max(3, Math.min(100, (Math.max(f.pts, 0) / f.max) * 100))}%` })))),
      state.best[1] && state.best[1].cc === eff ? h('p', { class: 'note' }, `El segundo (${state.best[1].host}:${state.best[1].port}) queda a ${Math.max(0, Math.round(s.score - state.best[1].score))} puntos.`) : null));
  }

  // Latencias medidas por la VPN de la app de Android (solo con puente): rows = [{label, proto, ms, active}]
  function live(rows) {
    const on = Array.isArray(rows) && rows.length > 0;
    $('liveH').hidden = !on; $('liveBox').hidden = !on;
    if (!on) return;
    $('liveR').textContent = `${rows.length} ${rows.length === 1 ? 'servidor' : 'servidores'} en el túnel`;
    fill($('liveBox'), rows.map((r) => h('div', {}, h('span', { class: 't' }, r.active ? 'activo' : ''), h('span', { class: 's' }, `${r.proto ? r.proto + ' · ' : ''}${r.label}`), h('span', { class: 'okr' }, `${Math.round(r.ms)} ms`))));
  }

  function sources(state, now) {
    const list = state.brain.sources || [];
    const up = list.filter((r) => r.ok).length;
    $('srcR').textContent = list.length ? `${up} de ${list.length} vivas` : '';
    fill($('fuentes'), list.length ? list.map((r) => {
      const how = r.ok
        ? (r.fromCache ? `copia guardada${r.cachedAt ? ' ' + ago(r.cachedAt, now) : ''}` : r.reusedAt ? `consultada ${ago(r.reusedAt, now)} (1 vez por hora)` : r.mirrorIndex > 0 ? `llegó por el espejo ${r.mirrorIndex + 1}` : 'directa')
        : (r.error || 'no responde');
      return h('div', { class: `src${r.ok ? '' : ' down'}` },
        h('span', { class: `dot${r.ok ? '' : ' down'}` }), h('span', { class: 'n' }, String(r.id)),
        h('span', { class: 'c' }, r.count ? `${fmtInt(r.count)}` : ''), h('span', { class: 'v' }, how));
    }) : h('p', { class: 'empty' }, 'Aún sin respuesta de las fuentes.'));
  }

  function log(state, ctx) {
    const rows = [];
    for (const s of state.best || []) for (const p of s.local?.probes || []) rows.push({ t: Number(p.t) || 0, host: `${s.host}:${s.port}`, ms: plausibleMs(p.ms, ctx.lat, s.cc) });
    rows.sort((a, b) => b.t - a.t);
    $('logR').textContent = state.brain.lastProbeAt ? clock(state.brain.lastProbeAt) : '';
    fill($('log'), rows.length ? rows.slice(0, 9).map((r) => h('div', {}, h('span', { class: 't' }, r.t ? clock(r.t) : '—'), h('span', { class: 's' }, r.host),
      h('span', { class: Number.isFinite(r.ms) ? 'okr' : 'bad' }, Number.isFinite(r.ms) ? `${Math.round(r.ms)} ms` : 'sin respuesta'))) : h('div', {}, h('span', { class: 's' }, 'Aún no hay pruebas.')));
  }

  function ladder(state, eff, tried) {
    const cur = currentRung(tried, state, eff);
    fill($('ladder'), RUNGS.map((r, i) => h('div', { class: i === cur ? 'cur' : '' }, r, i === cur ? h('small', {}, 'ahora') : null)));
  }

  function fine(state, now, censorChoice) {
    const b = state.brain;
    const mode = censorChoice === true ? 'activado por ti' : censorChoice === false ? 'desactivado por ti'
      : state.censor ? 'automático, se detectan bloqueos' : 'automático, no se detectan bloqueos';
    const next = b.lastProbeAt ? ` Próxima ronda de pruebas en <T>.` : '';
    const robot = b.robotAt
      ? `Segunda opinión del robot: ${ago(b.robotAt, now)}${b.robotUsable ? '' : ' (demasiado antigua, no se usa)'}.`
      : 'Segunda opinión no disponible.';
    const el = $('fine');
    const parts = (`Modo censura: ${mode}.${next} ${robot}`).split('<T>');
    fill(el, parts[0], parts[1] != null ? h('span', { id: 'nextRound' }, '') : null, parts[1] ?? '');
    tick();
  }

  function tick() {
    const el = root.querySelector('#nextRound');
    if (!el || !last) return;
    el.textContent = mmss(Math.max(0, (last.state.brain.lastProbeAt ?? 0) + EVERY - Date.now()));
  }

  return {
    render(state, ctx) {
      last = { state, ctx };
      const now = Date.now(), b = state.brain;
      $('sKnown').textContent = fmtInt(b.known); $('sTested').textContent = fmtInt(b.probed); $('sOk').textContent = fmtInt(b.responding);
      live(ctx.live); why(state, ctx.eff, now, ctx); sources(state, now); log(state, ctx); ladder(state, ctx.eff, ctx.triedBatches); fine(state, now, ctx.censorChoice);
    },
    setOpen(open) { clearInterval(timer); if (open) timer = setInterval(tick, 1000); },
  };
}
