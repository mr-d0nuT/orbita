// Plataforma del usuario. iPadOS se hace pasar por Mac: se distingue por el táctil.
export function detectPlatform({ ua = '', maxTouchPoints = 0, standalone = false } = {}) {
  const s = String(ua);
  let os = 'other';
  if (/iPhone|iPad|iPod/i.test(s)) os = 'ios';
  else if (/Android/i.test(s)) os = 'android';
  else if (/Macintosh|Mac OS X/i.test(s)) os = maxTouchPoints > 1 ? 'ios' : 'mac';
  return { os, standalone: Boolean(standalone) };
}
