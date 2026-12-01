// Órbita · service worker. Solo guarda el armazón de la app (HTML, CSS, JS, iconos, vendor/) para que abra al instante y sin red.
// Los datos (listas de servidores, segunda opinión del robot, fuentes.json) NUNCA pasan por aquí: los gestiona el motor
// con IndexedDB, y cualquier petición que no sea del armazón se deja ir directa a la red.
// Súbele el número a CACHE en cada versión: es lo que renueva los archivos (y súbele ?v=N al módulo de entrada).
const CACHE = 'orbita-v3';
const SHELL = [
  "./",
  "index.html",
  "manifest.webmanifest",
  "css/app.css",
  "css/tokens.css",
  "icons/apple-touch-icon.png",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon-maskable-512.png",
  "icons/icon.svg",
  "icons/logo-donut-mano.png",
  "js/app/deliver.js",
  "js/app/dns.js",
  "js/app/globe-data.js",
  "js/app/globe-math.js",
  "js/app/globe.js",
  "js/app/handoff.js",
  "js/app/home.js",
  "js/app/main.js",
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
  "vendor/d3-array/d3-array.js",
  "vendor/d3-geo/d3-geo.js",
  "vendor/topojson-client/topojson-client.js",
  "vendor/world-atlas/countries-110m.json"
];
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
const inShell = (url) => SHELL_URLS.has(url.origin + url.pathname) || url.pathname.startsWith(base.pathname + 'vendor/');

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== base.origin || !inShell(url)) return;        // datos y otros orígenes: directos a la red
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const hit = await c.match(req, { ignoreSearch: true });        // ?v=N sirve para el navegador; aquí manda CACHE
    if (hit) return hit;
    const res = await fetch(req);
    if (res.ok && url.pathname.startsWith(base.pathname + 'vendor/')) c.put(req, res.clone());
    return res;
  })());
});
