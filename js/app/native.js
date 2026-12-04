// Órbita · puente con la app de Android (WebView). Módulo sin efectos al importarlo: sin puente, todo es no-op
// y la web se comporta exactamente igual que siempre.
//
// JS -> nativo (JSON por NativeBridge.postMessage; el nativo lo valida de nuevo):
//   {t:'connect', cc, name, links:[raw…]} | {t:'disconnect'} | {t:'status'}
//   {t:'explore', cc?, links:[raw…]}  (gancho del Explorador, sin efecto aún)
//   {t:'openExternal', url} | {t:'download', name, mime, text}
// nativo -> JS (NativeBridge.onmessage):
//   {t:'state', phase:'idle'|'connecting'|'connected'|'error', cc, activeTag, delays:{tag:ms}, tags:{tag:'host:port'}, up, down, error}
//   {t:'back', id} (botón Atrás de Android; la página contesta {t:'backResult', id, handled})
//   {t:'explore', results:[{fp?, raw, ok, ms, exitCc, t}]} | {t:'exit', ip, cc}
export const NATIVE_MAX_LINKS = 30;     // el nativo admite hasta 60; la interfaz manda los mejores 30
export const NATIVE_RAW_MAX = 4096;
export const NATIVE_DOWNLOAD_MAX = 512 * 1024;
const PHASES = new Set(['idle', 'connecting', 'connected', 'error']);
const str = (v, max) => (typeof v === 'string' && v.length <= max ? v : null);
const num = (v) => (Number.isFinite(v) && v >= 0 ? v : 0);

// Los enlaces crudos de los mejores servidores, sin repetidos ni absurdos.
export function pickLinks(best, max = NATIVE_MAX_LINKS) {
  const out = [];
  for (const v of Array.isArray(best) ? best : []) {
    const raw = typeof v === 'string' ? v : v?.raw;
    if (typeof raw !== 'string' || !raw || raw.length > NATIVE_RAW_MAX || out.includes(raw)) continue;
    out.push(raw);
    if (out.length >= max) break;
  }
  return out;
}

// Un mensaje del nativo -> forma conocida, o null. Nada de lo que llega se da por bueno.
export function normalizeIncoming(data) {
  let m = data;
  if (typeof m === 'string') { try { m = JSON.parse(m); } catch { return null; } }
  if (!m || typeof m !== 'object') return null;
  if (m.t === 'state') {
    const delays = {}, tags = {};
    let n = 0;
    for (const [k, v] of Object.entries(m.delays && typeof m.delays === 'object' ? m.delays : {})) {
      if (n++ >= 200) break;
      if (k.length <= 32 && Number.isFinite(v) && v > 0) delays[k] = v;
    }
    n = 0;
    for (const [k, v] of Object.entries(m.tags && typeof m.tags === 'object' ? m.tags : {})) {
      if (n++ >= 200) break;
      if (k.length <= 32 && typeof v === 'string' && v.length <= 300) tags[k] = v;
    }
    return {
      t: 'state', phase: PHASES.has(m.phase) ? m.phase : 'idle',
      cc: typeof m.cc === 'string' && /^[A-Z]{2}$/.test(m.cc) ? m.cc : null,
      activeTag: str(m.activeTag, 32), delays, tags, up: num(m.up), down: num(m.down), error: str(m.error, 400) || null,
    };
  }
  if (m.t === 'back') return { t: 'back', id: Number.isFinite(m.id) ? m.id : 0 };
  if (m.t === 'exit') return typeof m.ip === 'string' && typeof m.cc === 'string' && /^[A-Z]{2}$/.test(m.cc) ? { t: 'exit', ip: m.ip.slice(0, 64), cc: m.cc } : null;
  if (m.t === 'explore') return { t: 'explore', results: (Array.isArray(m.results) ? m.results : []).slice(0, 200).filter((r) => r && typeof r.raw === 'string') };
  return null;
}

// getBridge: dónde está el objeto del puente (en pruebas, uno falso).
export function createNative(getBridge = () => globalThis.NativeBridge) {
  const handlers = new Set();
  let attachedTo = null;
  const bridge = () => { const b = getBridge(); return b && typeof b.postMessage === 'function' ? b : null; };
  const post = (msg) => { const b = bridge(); if (!b) return false; try { b.postMessage(JSON.stringify(msg)); return true; } catch { return false; } };

  function dispatch(ev) {
    const m = normalizeIncoming(ev && typeof ev === 'object' && 'data' in ev ? ev.data : ev);
    if (!m) return;
    for (const h of [...handlers]) { try { h(m); } catch { /* un oyente roto no tumba a los demás */ } }
  }
  function attach() {
    const b = bridge();
    if (!b || attachedTo === b) return;
    attachedTo = b;
    if (typeof b.addEventListener === 'function') b.addEventListener('message', dispatch);
    else b.onmessage = dispatch;
  }

  const api = {
    isNative: () => bridge() !== null,
    onNative(handler) { handlers.add(handler); attach(); return () => handlers.delete(handler); },
    nativeConnect({ cc, best, links, name } = {}) {
      const list = pickLinks(links || best);
      if (!list.length || !/^[A-Z]{2}$/.test(String(cc))) return false;
      return post({ t: 'connect', cc, name: String(name || '').slice(0, 64), links: list });
    },
    nativeDisconnect: () => post({ t: 'disconnect' }),
    nativeBackResult: (handled, id = 0) => post({ t: 'backResult', id, handled: handled === true }),
    nativeStatus: () => { attach(); return post({ t: 'status' }); },
    // Pide el estado actual y espera la primera respuesta (null si el nativo no contesta a tiempo).
    nativeReady(timeoutMs = 1500) {
      if (!bridge()) return Promise.resolve(null);
      return new Promise((resolve) => {
        let off = () => {}; let timer = null;
        const done = (v) => { clearTimeout(timer); off(); resolve(v); };
        off = api.onNative((m) => { if (m.t === 'state') done(m); });
        timer = setTimeout(() => done(null), timeoutMs);
        api.nativeStatus();
      });
    },
    // Gancho del Explorador (4b): lotes de enlaces para probar. De momento el nativo lo acepta y no hace nada.
    nativeExplore({ cc, links } = {}) {
      const list = pickLinks(links, 60);
      if (!list.length) return false;
      return post({ t: 'explore', ...(/^[A-Z]{2}$/.test(String(cc)) ? { cc } : {}), links: list });
    },
    nativeOpenExternal(url) {
      return typeof url === 'string' && url.length < 4096 ? post({ t: 'openExternal', url }) : false;
    },
    nativeDownload({ name, mime, text } = {}) {
      if (typeof text !== 'string' || text.length > NATIVE_DOWNLOAD_MAX || typeof name !== 'string') return false;
      return post({ t: 'download', name: name.slice(0, 80), mime: String(mime || 'text/plain').slice(0, 100), text });
    },
  };
  return api;
}

const def = createNative();
export const { isNative, onNative, nativeConnect, nativeDisconnect, nativeStatus, nativeBackResult, nativeReady, nativeExplore, nativeOpenExternal, nativeDownload } = def;
