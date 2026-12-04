// Órbita · service worker. Solo guarda el armazón de la app (HTML, CSS, JS, iconos, vendor/) para que abra al instante y sin red.
// Los datos (listas de servidores, segunda opinión del robot, fuentes.json) NUNCA pasan por aquí: los gestiona el motor
// con IndexedDB, y cualquier petición que no sea del armazón se deja ir directa a la red.
// El nombre de la caché lleva el hash del armazón (node scripts/sw-hash.mjs lo regenera; tests/pwa.test.mjs falla si se olvida):
// así cada cambio de archivos instala una versión nueva sin subir ningún número a mano.
// Páginas y código (HTML, JS, CSS): primero la red (revalidando), la caché solo si no hay red. Iconos y vendor: caché primero.
// >>> generado por scripts/sw-hash.mjs (no editar a mano)
const CACHE = 'orbita-62990766de05';
const SHELL = [
  "./",
  "css/app.css",
  "css/tokens.css",
  "icons/apple-touch-icon.png",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon-maskable-512.png",
  "icons/icon.svg",
  "icons/logo-donut-mano.png",
  "index.html",
  "js/app/deliver.js",
  "js/app/dns.js",
  "js/app/globe-data.js",
  "js/app/globe-math.js",
  "js/app/globe.js",
  "js/app/handoff.js",
  "js/app/home.js",
  "js/app/main.js",
  "js/app/native.js",
  "js/app/platform.js",
  "js/app/status.js",
  "js/app/ui/alternatives.js",
  "js/app/ui/brain.js",
  "js/app/ui/circuit.js",
  "js/app/ui/dns-sheet.js",
  "js/app/ui/dom.js",
  "js/app/ui/flow-sheet.js",
  "js/app/ui/format.js",
  "js/app/ui/menu.js",
  "js/app/ui/notice.js",
  "js/app/ui/onboarding.js",
  "js/app/ui/picker.js",
  "js/app/ui/plan-view.js",
  "js/app/ui/sheets.js",
  "js/app/ui/status.js",
  "js/app/ui/toggle.js",
  "js/engine/memory.js",
  "js/engine/probe.js",
  "js/engine/sources.js",
  "js/engine/worker.js",
  "js/shared/censor.js",
  "js/shared/geo.js",
  "js/shared/latency.js",
  "js/shared/links.js",
  "js/shared/score.js",
  "manifest.webmanifest",
  "vendor/d3-array/d3-array.js",
  "vendor/d3-geo/d3-geo.js",
  "vendor/topojson-client/topojson-client.js",
  "vendor/world-atlas/countries-110m.json"
];
// <<< generado
const base = new URL(self.registration.scope);
const abs = (p) => new URL(p, base).href;
const SHELL_URLS = new Set(SHELL.map(abs));

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    // cache: 'reload' salta la caché HTTP: el armazón guardado es siempre el de este despliegue
    await Promise.all(SHELL.map((p) => c.add(new Request(abs(p), { cache: 'reload' }))));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

// vendor/ incluye countries-50m.json (se baja al acercar mucho el globo): se guarda la primera vez que se pide.
const inVendor = (url) => url.pathname.startsWith(base.pathname + 'vendor/');
const inShell = (url) => SHELL_URLS.has(url.origin + url.pathname) || inVendor(url);
const isCode = (req, url) => req.mode === 'navigate' || /\.(?:html|js|css|webmanifest)$/.test(url.pathname) || url.pathname === base.pathname;
const NET_TIMEOUT_MS = 3500;
const key = (url) => new Request(url.origin + url.pathname);   // sin ?v=N: una sola entrada por archivo

async function networkFirst(req, url, c) {
  try {
    const res = await Promise.race([
      fetch(req, { cache: 'no-cache' }),                         // revalida con el servidor aunque la caché HTTP crea tener lo último
      new Promise((_, rej) => setTimeout(() => rej(new Error('lento')), NET_TIMEOUT_MS)),
    ]);
    if (res.ok && inShell(url)) c.put(key(url), res.clone());
    if (res.ok || !(await c.match(key(url)))) return res;
  } catch { /* sin red o muy lenta: se usa lo guardado */ }
  const hit = await c.match(key(url)) || (req.mode === 'navigate' ? await c.match(abs('./')) || await c.match(abs('index.html')) : null);
  return hit || Response.error();
}

async function cacheFirst(req, url, c) {
  const hit = await c.match(key(url));
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok && inVendor(url)) c.put(key(url), res.clone());
  return res;
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== base.origin || !(inShell(url) || (req.mode === 'navigate' && url.pathname.startsWith(base.pathname)))) return;   // datos y otros orígenes: directos a la red
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    return isCode(req, url) ? networkFirst(req, url, c) : cacheFirst(req, url, c);
  })());
});
