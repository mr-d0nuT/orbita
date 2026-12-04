// Entrega al cliente: copiar al portapapeles y abrir la otra app. Se llama dentro del gesto del usuario.
import { isNative, nativeOpenExternal, nativeDownload } from './native.js';

export async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* cae al método antiguo */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
    document.body.append(ta); ta.select(); ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy'); ta.remove();
    return ok;
  } catch { return false; }
}

// Enlaces de app (hiddify://, karing://, openvpn://…) en la misma pestaña; webs, en otra.
const ALLOWED = /^(https:|hiddify:|karing:|v2rayng:|openvpn:|intent:)/i;
export const safeUrl = (u) => (typeof u === 'string' && /^https:\/\//i.test(u) && u.length < 2048 ? u : null);
export function openLink(href) {
  if (!ALLOWED.test(String(href))) return;
  if (isNative() && nativeOpenExternal(String(href))) return;   // en la app, el sistema decide qué abre el enlace
  if (/^https?:/i.test(href)) { window.open(href, '_blank', 'noopener'); return; }
  location.href = href;
}

// ¿Salimos de la página (la otra app se abrió) en los próximos ms? Sirve para saber si hay que mostrar el plan B.
export function waitLeft(ms = 1800) {
  return new Promise((resolve) => {
    let done = false;
    const fin = (v) => { if (done) return; done = true; clearTimeout(t); document.removeEventListener('visibilitychange', onVis); removeEventListener('pagehide', onHide); removeEventListener('blur', onBlur); resolve(v); };
    const onVis = () => { if (document.hidden) fin(true); };
    const onHide = () => fin(true), onBlur = () => fin(true);
    document.addEventListener('visibilitychange', onVis); addEventListener('pagehide', onHide); addEventListener('blur', onBlur);
    const t = setTimeout(() => fin(document.hidden), ms);
  });
}

// Descarga un texto como archivo (Blob). Devuelve el Blob para poder comprobarlo.
export function downloadBlob(text, type, filename) {
  const blob = new Blob([text], { type });
  if (isNative() && nativeDownload({ name: filename, mime: type, text })) return blob;   // la app lo guarda con el selector de archivos
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.style.display = 'none';
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
  return blob;
}

// raw.githubusercontent.com sirve el .ovpn como text/plain y el navegador ignora `download` entre orígenes:
// se baja el texto (tiene CORS *) y se guarda como archivo propio. -> true si se guardó.
export async function downloadOvpn(url, { fetchFn = (...a) => fetch(...a), save = downloadBlob } = {}) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return false;
    const id = decodeURIComponent(u.pathname.split('/').pop() || '').replace(/\.ovpn$/i, '');
    if (!/^(?!\.+$)[A-Za-z0-9._-]{1,64}$/.test(id)) return false;
    const res = await fetchFn(u.href, { credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!res.ok) return false;
    const text = await res.text();
    if (typeof text !== 'string' || text.length > 256 * 1024 || !/^\s*remote\s/im.test(text)) return false;
    save(text, 'application/x-openvpn-profile', `${id}.ovpn`);
    return true;
  } catch { return false; }
}
