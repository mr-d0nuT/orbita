// Órbita · pantalla principal. Arranca el motor (Web Worker), guarda su EngineState y el país de salida real,
// pinta cada componente y lleva el flujo de conexión (spec §7.3): aviso → primera vez → copiar y abrir la app →
// volver y comprobar la IP → Conectado, o desajuste + siguiente paso de la escalera.
// Ningún dato de fuente pasa por innerHTML: los componentes de ui/ solo usan textContent.
import { getExit } from './status.js';
import { detectPlatform } from './platform.js';
import { handoffPlan, CLIENTS, isClient, clientsFor } from './handoff.js';
import { safeUrl, waitLeft, openLink } from './deliver.js';
import { homeUpdate, TRAVEL_GAP_MS } from './home.js';
import { nextRung, noServersRung, nextBatch } from '../shared/score.js';
import { countryName, flag, CENTROIDS } from '../shared/geo.js';
import { fmtMs, plausibleMs } from '../shared/latency.js';
import { $, store } from './ui/dom.js';
import { createSheets } from './ui/sheets.js';
import { createNotice } from './ui/notice.js';
import { createStatus } from './ui/status.js';
import { createCircuit } from './ui/circuit.js';
import { createPicker, respText } from './ui/picker.js';
import { createBrain } from './ui/brain.js';
import { createToggle } from './ui/toggle.js';
import { createOnboarding } from './ui/onboarding.js';
import { createFlowSheet } from './ui/flow-sheet.js';
import { createAlternatives } from './ui/alternatives.js';
import { createDnsSheet } from './ui/dns-sheet.js';
import { createMenu } from './ui/menu.js';
import { runPrimary } from './ui/plan-view.js';

const V = new URL(import.meta.url).searchParams.get('v') || '1';
const root = document.documentElement;
const app = $('#app');
const mqRM = matchMedia('(prefers-reduced-motion: reduce)');
const reduced = () => mqRM.matches;
const applyMotion = () => { root.dataset.motion = reduced() ? 'reduce' : 'full'; };
applyMotion();

// ---------- estado de la interfaz ----------
const platform = detectPlatform({
  ua: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints || 0,
  standalone: Boolean(navigator.standalone) || matchMedia('(display-mode: standalone)').matches,
});
const guessHome = () => { const m = /[-_]([A-Za-z]{2})\b/.exec(navigator.language || ''); const cc = m ? m[1].toUpperCase() : 'ES'; return CENTROIDS[cc] ? cc : 'ES'; };   // solo hasta conocer la salida real
const censorSaved = () => { const v = store.get('orbita.censor'); return v === '1' ? true : v === '0' ? false : null; };
function jget(k) { try { return JSON.parse(store.get(k) || 'null'); } catch { return null; } }
const S = {
  eng: null,                                   // último EngineState
  home: store.get('orbita.home') || guessHome(), // país real del usuario («TÚ»)
  homeKnown: Boolean(store.get('orbita.home')), homeManual: store.get('orbita.homeManual') === '1',
  homeCandidate: jget('orbita.homeCandidate'), handoffs: jget('orbita.lastHandoff') || {},
  on: false, onCC: null, busy: false,          // conectado, país de salida, secuencia en marcha
  pending: false, pendingOff: false,           // esperando a la otra app (conectar / desconectar)
  attempt: null,                               // { cc, fps } de la última entrega
  tried: {},                                   // triedBatches por país
  failed: {},                                  // país -> Set de huellas de lotes que no funcionaron (cada «otro lote» es distinto)
  client: isClient(store.get('orbita.client')) ? store.get('orbita.client') : 'hiddify',
  censorChoice: censorSaved(), video: false,
  flowMsg: null, verifiedAt: null, verifying: false, lastGlobeKey: '',
};
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
// suelo físico de latencia; sin casa conocida, el suelo prudente de ubicación desconocida (no el país supuesto por el idioma)
const lat = () => (S.homeKnown ? { userLoc: CENTROIDS[S.home] || null, userCC: S.home } : { userLoc: null, userCC: null });
// Cómo se llama la app destino en los textos: con «Copiar enlaces» no hay app concreta.
const appName = () => (S.client === 'copy' ? 'tu app' : CLIENTS[S.client].name);
const failedSet = (cc) => (S.failed[cc] ??= new Set());
const effCC = () => (S.eng ? (S.eng.selected === 'AUTO' ? S.eng.autoPick : S.eng.selected) : null);
const clientOk = (id) => clientsFor(platform.os).some((c) => c.id === id);
if (!clientOk(S.client)) S.client = 'hiddify';

// ---------- motor ----------
const worker = new Worker(`js/engine/worker.js?v=${V}`, { type: 'module' });
const send = (m) => worker.postMessage(m);
let stateWaiters = [];
worker.onmessage = (e) => {
  if (e.data?.type !== 'state') return;
  S.eng = e.data.state;
  const w = stateWaiters; stateWaiters = []; w.forEach((f) => f());
  reconcileInitial();
  schedule();
};
worker.onerror = () => { S.engineError = true; schedule(); };
// Si al abrir Órbita ya se salía por el país elegido (la otra app seguía conectada), se muestra Conectado sin espectáculo.
function reconcileInitial() {
  const x = S.initialExit, eff = effCC();
  if (!x || !eff) return;
  S.initialExit = null;
  if (!S.on && !S.pending && !S.busy && x.cc === eff && x.cc !== S.home && !x.warp) { S.on = true; S.onCC = x.cc; app.classList.add('on'); toggle.showOn(); }
}
const nextState = (ms) => new Promise((res) => { const t = setTimeout(res, ms); stateWaiters.push(() => { clearTimeout(t); res(); }); });
send({ type: 'init' });
if (S.censorChoice !== null) send({ type: 'censor', on: S.censorChoice });

// ---------- componentes ----------
const sheets = createSheets({ app, scrim: $('#scrim') });
const notice = createNotice({ sheets, toastEl: $('#toast') });
const status = createStatus({ statusEl: $('#status'), subEl: $('#sub'), reduced });
const circuit = createCircuit();
const toggle = createToggle({ app, orbEl: $('#orb'), reduced });
const picker = createPicker({
  sheets,
  onSelect: (cc) => select(cc, 'lista'),
  onVideo: (on) => { S.video = on; send({ type: 'video', on }); },
});
$('#nYouBtn').addEventListener('click', () => picker.openHome((cc) => { setHome(cc, { manual: true }); schedule(); notice.toast(`Tu país: ${flag(cc)} ${countryName(cc)}`); }));
const brain = createBrain({ body: $('#brainBody') });
const onboarding = createOnboarding({ sheets, platform, getClient: () => S.client, setClient: (c) => { S.client = c; store.set('orbita.client', c); } });
const flowSheet = createFlowSheet({ sheets });
const alternatives = createAlternatives({
  sheets, body: $('#otrasBody'), getClient: () => S.client,
  setClient: (c) => { S.client = c; store.set('orbita.client', c); },
});
const dns = createDnsSheet({ body: $('#dnsBody'), platform });
const menu = createMenu({
  body: $('#masBody'),
  getCensor: () => S.censorChoice,
  onCensor: (v) => setCensor(v),
  onOtras: () => openOtras(),
  onDns: () => { dns.render(); sheets.open('sheetDns'); },
  onProbe: () => { send({ type: 'probe' }); sheets.close(); notice.toast('Probando de nuevo…'); },
});

function setCensor(v) {
  S.censorChoice = v;
  store.set('orbita.censor', v === null ? '' : v ? '1' : '0');
  send({ type: 'censor', on: v });
}
function openOtras(id) {
  alternatives.render(otrasModel());
  alternatives.open(id);
}
const otrasModel = () => ({ platform, eff: effCC(), best: S.eng?.best || [], subUrl: S.eng?.subUrl || null, vpngate: S.eng?.vpngate || [], tor: S.eng?.tor || {}, lat: lat() });

$('#openCerebro').addEventListener('click', () => { brain.render(...brainArgs()); sheets.open('sheetCerebro'); brain.setOpen(true); });
$('#openMas').addEventListener('click', () => { menu.render(); sheets.open('sheetMas'); });
sheets.onClose((id) => { if (id === 'sheetCerebro') brain.setOpen(false); });
function brainArgs() {
  const st = S.eng || { brain: { sources: [], known: 0, probed: 0, responding: 0 }, best: [], countries: [], vpngate: [], tor: {}, censor: false };
  const eff = effCC();
  return [st, { lat: lat(), eff, triedBatches: S.tried[eff] || 0, censorChoice: S.censorChoice }];
}

// ---------- globo (después del primer pintado) ----------
let globe = null, globeMod = null;
async function mountGlobeNow() {
  try {
    globeMod = globeMod || await import('./globe.js');
    globe?.destroy();
    globe = globeMod.mountGlobe($('#globeLayer'), {
      centerOn: $('#globeArea'),
      reducedMotion: reduced(), home: S.home,
      onSelect: (cc) => select(cc, 'mapa'),
    });
    S.lastGlobeKey = '';
    schedule();
  } catch { /* sin globo la app sigue funcionando: chip, lista y botón */ }
}
$('#zIn').addEventListener('click', () => globe?.zoomBy(1.6));
$('#zOut').addEventListener('click', () => globe?.zoomBy(1 / 1.6));
$('#zHome').addEventListener('click', () => globe?.center());
mqRM.addEventListener('change', () => { applyMotion(); toggle.refresh(); if (globe) mountGlobeNow(); schedule(); });

function updateGlobe() {
  if (!globe) return;
  const e = S.eng, eff = effCC();
  const pts = (e?.countries || []).map((c) => ({ cc: c.cc, weight: c.responding }));
  const busy = e && (e.phase === 'probing' || e.phase === 'fetching');
  const pulses = busy ? (e.countries || []).filter((c) => c.responding > 0).slice(0, 6).map((c) => c.cc) : [];
  const key = JSON.stringify([pts, S.home, eff, pulses]);
  if (key === S.lastGlobeKey) return;
  S.lastGlobeKey = key;
  globe.update(pts, { from: S.home, to: eff }, pulses);
}

// ---------- pintado ----------
let rafId = 0;
function schedule() { if (!rafId) rafId = requestAnimationFrame(() => { rafId = 0; render(); }); }

function render() {
  const e = S.eng, eff = effCC();
  const cview = e?.countries.find((c) => c.cc === eff) || null;
  const robotUsable = Boolean(e?.brain?.robotUsable);
  const best0 = e?.best?.[0] || null;
  const loading = !e || (!e.countries.length && e.phase !== 'error');
  const shown = S.on ? (S.onCC || eff) : eff;

  picker.render({
    countries: e?.countries || [], selected: e?.selected || 'AUTO', autoPick: e?.autoPick || null, eff,
    robotUsable, connected: S.on && eff === S.onCC, loading, lat: lat(), home: S.home,
  });
  circuit.render({
    on: S.on, rightText: S.on ? (S.client === 'copy' ? 'con tus enlaces' : `vía ${CLIENTS[S.client].name}`) : (e?.selected === 'AUTO' || !e ? 'Automático' : 'Elegido por ti'),
    homeFlag: flag(S.home), homeName: countryName(S.home),
    srvFlag: shown ? flag(shown) : '', srvName: shown ? countryName(shown) : '', proto: best0?.proto || '', msText: shown ? fmtMs(cview?.bestMs, lat(), shown) : '—',
  });
  $('#orbFlag').textContent = shown ? flag(shown) : '';
  const orb = $('#orb');
  orb.setAttribute('aria-checked', String(S.on));
  orb.setAttribute('aria-label', S.on ? 'Desconectar' : S.pending ? 'Cancelar' : 'Conectar');

  // texto de estado
  let parts, sub;
  if (S.flowMsg) ({ parts, sub } = S.flowMsg);
  else if (S.on) {
    parts = [{ t: 'Conectado', c: 'okc' }, { t: ` desde ${flag(shown)} ${countryName(shown)}` }];
    sub = S.pendingOff ? `Apaga la VPN en ${appName()} y vuelve aquí`
      : `${S.client === 'copy' ? 'Con tus enlaces' : 'Vía ' + CLIENTS[S.client].name}${best0 ? ' · ' + best0.proto : ''} · comprobado ${S.verifiedAt && Date.now() - S.verifiedAt < 90e3 ? 'ahora mismo' : 'hace un rato'}`;
  } else if (S.engineError) { parts = [{ t: 'El motor no arrancó' }]; sub = 'Recarga la página o prueba en otro navegador.'; }
  else if (loading) { parts = [{ t: 'Buscando servidores…' }]; sub = e?.brain?.known ? `${e.brain.known} conocidos, probándolos` : 'Descargando las listas'; }
  else if (!eff) { parts = [{ t: 'Sin proteger', c: null }, { t: ` · sales por ${countryName(S.home)}`, c: 'dim' }]; sub = e.phase === 'error' ? 'No se pudo llegar a las fuentes. Se reintentará solo.' : 'Aún no hay un país con servidores vivos.'; }
  else {
    parts = [{ t: 'Sin proteger' }, { t: ` · sales por ${countryName(S.home)}`, c: 'dim' }];
    sub = cview?.responding > 0 ? `Listo: ${plural(cview.responding, 'servidor', 'servidores')} de ${countryName(eff)} ${cview.responding === 1 ? 'responde' : 'responden'} desde aquí` : `Probando servidores de ${countryName(eff)}…`;
  }
  status.set(parts, sub);

  // acción bajo el estado: comprobar mientras se espera la otra app, o cambiar de país ya conectado
  const act = $('#subAct');
  if (S.pending || S.pendingOff) { act.hidden = false; act.textContent = 'Comprobar ahora'; act.dataset.k = 'check'; }
  else if (S.on && !S.busy && eff && S.onCC && eff !== S.onCC) { act.hidden = false; act.textContent = `Cambiar a ${flag(eff)} ${countryName(eff)}`; act.dataset.k = 'change'; }
  else act.hidden = true;

  updateGlobe();
  if (sheets.current === 'sheetCerebro') brain.render(...brainArgs());
}

// ---------- elegir país ----------
function select(cc, from) {
  const prev = effCC();
  send({ type: 'select', cc });
  if (S.eng) S.eng = { ...S.eng, selected: cc };       // al instante; el motor confirma enseguida
  $('#hint').classList.add('gone');
  const chip = $('#chip'); chip.classList.remove('flash'); void chip.offsetWidth; chip.classList.add('flash');
  const eff = effCC();
  if (from === 'mapa' && eff) {
    const c = S.eng?.countries.find((x) => x.cc === eff);
    notice.toast(`${flag(eff)} ${countryName(eff)}${c ? ` · ${respText(c.responding)}${plausibleMs(c.bestMs, lat(), eff) != null ? ` · ${fmtMs(c.bestMs, lat(), eff)}` : ''}` : ''}`);
  }
  if (S.pending && eff !== prev) cancelPending(true);
  schedule();
}

// ---------- flujo de conexión ----------
$('#orb').addEventListener('click', async () => {
  if (S.busy) return;
  if (S.pending) { cancelPending(); return; }
  if (S.pendingOff) { S.pendingOff = false; schedule(); return; }
  if (S.on) { disconnect(); return; }
  const eff = effCC();
  if (eff && S.eng && !S.eng.best?.length && noServers(eff)) { showNoServers(eff); return; }
  if (!eff || !S.eng?.best?.length) {
    send({ type: 'probe' });
    notice.toast(S.eng ? 'Aún no hay servidores listos. Probando…' : 'Aún estoy buscando servidores…');
    return;
  }
  if (!(await notice.askRisk())) return;
  if (!onboarding.seen()) { onboarding.show(() => handoff()); return; }
  handoff();
});

// País sin ningún servidor v2ray (Tor, VPN Gate o elegido en el globo) y sin descarga en curso.
function noServers(eff) {
  const c = S.eng.countries.find((x) => x.cc === eff);
  return (!c || c.total === 0) && !S.eng.loadingEff && S.eng.phase !== 'fetching';
}
function showNoServers(eff) {
  const next = noServersRung({ hasVpngate: (S.eng.vpngate || []).length > 0, hasTor: Boolean(S.eng.tor?.[eff]?.exits) });
  flowSheet.showNoServers({ eff, next, onNext: (r) => escalate(r, eff), onOtras: () => openOtras() });
}

async function handoff() {
  const e = S.eng, eff = effCC();
  if (!e || !eff || !e.best.length) { notice.toast('Aún no hay servidores listos.'); return; }
  const best = nextBatch(e.best, failedSet(eff));       // un lote distinto en cada intento
  const cl = CLIENTS[S.client];
  const plan = handoffPlan({ os: platform.os, standalone: platform.standalone, action: 'vpn', cc: eff, subUrl: safeUrl(e.subUrl), best, client: S.client, floor: lat() });
  S.handoffs[eff] = Date.now(); store.set('orbita.lastHandoff', JSON.stringify(S.handoffs));
  S.pending = true; S.attempt = { cc: eff, fps: best.map((v) => v.fp).filter(Boolean) };
  toggle.pending(true);
  S.flowMsg = { parts: [{ t: `Copiando los ${best.length} mejores…` }], sub: `Servidores de ${countryName(eff)} probados desde tu conexión` };
  render();
  const r = await runPrimary(plan.primary);      // copiar dentro del gesto y abrir la otra app
  if (!S.pending) return;
  if (!r.copied && plan.primary.kind !== 'link') {
    flowSheet.showHandoff({ plan, country: eff, copied: false, onCheck: () => verify(true), onOtras: () => openOtras() });
  } else {
    S.flowMsg = S.client === 'copy'
      ? { parts: [{ t: 'Enlaces copiados' }], sub: 'Pega los enlaces en tu app y conecta' }
      : { parts: [{ t: `Abriendo ${cl.name}…` }], sub: '«+» → «Desde el portapapeles» → conectar' };
    render();
    if (plan.primary.kind === 'clipboard') flowSheet.showHandoff({ plan, country: eff, copied: r.copied, onCheck: () => verify(true), onOtras: () => openOtras() });
    else if (!(await waitLeft(1800)) && S.pending) flowSheet.showHandoff({ plan, country: eff, copied: r.copied, onCheck: () => verify(true), onOtras: () => openOtras() });
  }
  if (S.pending) { S.flowMsg = { parts: [{ t: '¿Ya estás conectado?' }], sub: S.client === 'copy' ? 'Pega los enlaces en tu app, conecta y vuelve aquí: lo comprobaremos' : `Conecta en ${cl.name} y vuelve aquí: lo comprobaremos` }; render(); }
}

function cancelPending(silent) {
  S.pending = false; S.flowMsg = null; S.attempt = null;
  toggle.pending(false);
  if (!silent) notice.toast('Cancelado');
  schedule();
}

function disconnect() {
  const href = { hiddify: 'hiddify://', karing: 'karing://', v2rayng: 'v2rayng://' }[S.client];
  S.pendingOff = true; schedule();
  if (href) openLink(href);
}

$('#subAct').addEventListener('click', () => {
  const k = $('#subAct').dataset.k;
  if (k === 'check') verify(true);
  else if (k === 'change') {
    // ya conectado a otro país: nueva entrega con los servidores del país elegido
    S.on = false; S.onCC = null; toggle.disconnect(true); app.classList.remove('on', 'eclipse');
    notice.askRisk().then((ok) => ok && handoff());
  }
});

// Volver a la app (o «Comprobar ahora»): ¿por qué país sale la conexión de verdad?
async function verify(manual) {
  if (S.verifying || S.busy) return;
  const quiet = !S.pending && !S.on && !S.pendingOff;
  if (!manual && quiet && S.homeKnown && Date.now() - (S.lastIdleCheck || 0) < TRAVEL_GAP_MS) return;   // en reposo, a lo sumo cada 10 min
  if (quiet) S.lastIdleCheck = Date.now();
  S.verifying = true;
  if (S.pending) { S.flowMsg = { parts: [{ t: '¿Por qué país sales?' }], sub: 'Comprobando tu IP de salida…' }; render(); }
  const x = await getExit({ fetchFn: (...a) => fetch(...a) });
  S.verifying = false;
  const eff = effCC();
  if (x) S.verifiedAt = Date.now();

  const r = homeUpdate({ homeKnown: S.homeKnown, home: S.home, manual: S.homeManual, candidate: S.homeCandidate }, x,
    { eff, idle: quiet && !S.pending && !S.on && !S.pendingOff, handoffs: S.handoffs, now: Date.now() });
  S.homeCandidate = r.candidate; store.set('orbita.homeCandidate', JSON.stringify(r.candidate));
  if (r.home) { const first = !S.homeKnown; setHome(r.home); if (first && store.get('orbita.homeHint') !== '1') { store.set('orbita.homeHint', '1'); notice.toast(`¿No estás en ${countryName(r.home)}? Toca «Tú» para cambiarlo`); } }
  if (x && !S.pending && !S.on && !S.pendingOff && !S.exitSeen) { S.exitSeen = true; S.initialExit = x; reconcileInitial(); }

  if (S.pending) {
    const att = S.attempt || { cc: eff, fps: [] };
    if (sheets.current === 'sheetFlow') sheets.close();          // el plan B ya no hace falta
    S.pending = false; S.flowMsg = null; toggle.pending(false);
    if (x && x.cc === att.cc) {
      if (att.fps.length) send({ type: 'verified', fps: att.fps, cc: att.cc, ok: true });
      S.tried[att.cc] = 0; S.failed[att.cc]?.clear();
      celebrate(att.cc);
    } else {
      S.tried[att.cc] = (S.tried[att.cc] || 0) + 1;
      for (const fp of att.fps) failedSet(att.cc).add(fp);      // sea cual sea el motivo, el siguiente lote es otro
      // salió por un tercer país: esos servidores no sirven para éste; si sigue en casa, aún no se conectó
      if (x && x.cc !== S.home && att.fps.length) send({ type: 'verified', fps: att.fps, cc: x.cc, ok: false });
      const next = nextRung({ triedBatches: S.tried[att.cc], censor: Boolean(S.eng?.censor), hasVpngate: Boolean(S.eng?.vpngate?.length), hasTor: Boolean(S.eng?.tor?.[att.cc]?.exits) });
      flowSheet.showMismatch({ exit: x, eff: att.cc, next, userCC: S.home, onNext: (r) => escalate(r, att.cc), onOtras: () => openOtras() });
      schedule();
    }
    return;
  }
  if (S.pendingOff) {
    S.pendingOff = false;
    if (!x || x.cc === S.home || x.cc !== S.onCC) { S.on = false; S.onCC = null; app.classList.remove('on'); toggle.disconnect(); notice.toast('Desconectado'); }
    else notice.toast('Sigue conectada: apágala en la app');
    schedule(); return;
  }
  if (S.on) {
    if (x && x.cc === S.home) { S.on = false; S.onCC = null; app.classList.remove('on'); toggle.disconnect(); notice.toast('La VPN se ha apagado'); }
    else if (x && x.cc !== S.onCC) { S.onCC = x.cc; }
  } else if (x && eff && x.cc === eff && x.cc !== S.home && !x.warp) {
    // ya estaba conectada al abrir Órbita
    S.on = true; S.onCC = x.cc; app.classList.add('on'); toggle.showOn();
  }
  schedule();
}

function setHome(cc, { manual = false } = {}) {
  if (!CENTROIDS[cc]) return;
  S.home = cc; S.homeKnown = true; store.set('orbita.home', cc);
  if (manual) { S.homeManual = true; store.set('orbita.homeManual', '1'); S.homeCandidate = null; store.set('orbita.homeCandidate', 'null'); }
  send({ type: 'exit', cc, loc: CENTROIDS[cc] });
  S.lastGlobeKey = '';
}

function celebrate(cc) {
  S.busy = true; S.onCC = cc;
  S.flowMsg = { parts: [{ t: 'Confirmado: sales por ' }, { t: `${flag(cc)} ${countryName(cc)}`, c: 'okc' }], sub: 'Entrando en órbita…' };
  schedule();
  toggle.connect({
    eclipse: () => app.classList.add('eclipse'),
    flare: () => globe?.flourish(),
    on: () => { app.classList.add('on'); app.classList.remove('eclipse'); S.on = true; S.flowMsg = null; schedule(); },
    done: () => { S.busy = false; schedule(); },
  });
  if (reduced()) { S.busy = false; }
}

async function escalate(rung, cc) {
  if (rung === 'batch') { await nextState(500); handoff(); }
  else if (rung === 'censor') { setCensor(true); await nextState(900); handoff(); }
  else if (rung === 'vpngate') openOtras('alt-gate');
  else if (rung === 'tor') openOtras('alt-tor');
  else { sheets.open('sheetPaises'); }
}

// ---------- ciclo de vida ----------
document.addEventListener('visibilitychange', () => {
  send({ type: 'visibility', hidden: document.hidden });
  if (!document.hidden) verify(false);
});
addEventListener('focus', () => { if (S.pending || S.pendingOff) verify(false); });

// el país real: primera detección (sin esperar a nadie)
verify(true).finally(() => { /* el globo ya puede centrarse en casa */ });
const idle = window.requestIdleCallback || ((f) => setTimeout(f, 200));
idle(() => {
  let poll;
  const ready = new Promise((r) => { poll = setInterval(() => { if (S.homeKnown) r(); }, 100); });
  Promise.race([new Promise((r) => setTimeout(r, 2500)), ready]).then(() => { clearInterval(poll); mountGlobeNow(); });
});
setTimeout(() => $('#hint').classList.add('gone'), 12000);

if (S.homeKnown) send({ type: 'exit', cc: S.home, loc: CENTROIDS[S.home] });
render();

// ---------- PWA ----------
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => {}); });
}
