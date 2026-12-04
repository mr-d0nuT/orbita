import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const sw = readFileSync(join(root, 'sw.js'), 'utf8');
const SHELL = JSON.parse(/const SHELL = (\[[\s\S]*?\]);/.exec(sw)[1]);

function walk(dir) {
  return readdirSync(join(root, dir)).flatMap((n) => {
    const p = join(dir, n);
    return statSync(join(root, p)).isDirectory() ? walk(p) : [p];
  });
}

test('service worker cache name and shell completeness', () => {
  assert.match(sw, /const CACHE = 'orbita-v\d+';/);
  for (const f of SHELL) if (f !== './') assert.ok(existsSync(join(root, f)), `missing shell file ${f}`);
  const need = [...walk('js'), ...walk('css'), ...walk('icons'), 'index.html', 'manifest.webmanifest',
    'vendor/d3-geo/d3-geo.js', 'vendor/d3-array/d3-array.js', 'vendor/topojson-client/topojson-client.js', 'vendor/world-atlas/countries-110m.json']
    .map((f) => relative(root, join(root, f)));
  for (const f of need) assert.ok(SHELL.includes(f), `${f} is not precached`);
});

test('service worker never caches data or sources', () => {
  assert.ok(!SHELL.some((f) => /fuentes\.json|out\/|opinion|vpngate|robot/.test(f)));
  assert.ok(sw.includes('NUNCA'), 'the data rule is documented in sw.js');
});

test('manifest', () => {
  const m = JSON.parse(readFileSync(join(root, 'manifest.webmanifest'), 'utf8'));
  assert.equal(m.name, 'Órbita');
  assert.equal(m.display, 'standalone');
  assert.ok(m.icons.some((i) => i.purpose === 'maskable'));
  for (const i of m.icons) assert.ok(existsSync(join(root, i.src)), i.src);
});

test('the entry page wires the PWA bits and the exact risk copy', () => {
  const html = readFileSync(join(root, 'index.html'), 'utf8');
  assert.ok(html.includes('rel="manifest"') && html.includes('apple-mobile-web-app-capable') && html.includes('apple-touch-icon'));
  assert.ok(html.includes('Los servidores son de desconocidos: pueden ver qué webs visitas, no el contenido de las webs con candado (https). No los uses para el banco ni para nada sensible.'));
  assert.ok(html.includes('<meta name="referrer" content="no-referrer">'));
  assert.ok(/<img id="logo-donut" alt="Órbita"/.test(html));
  // solo el logo lleva «donut» en alt, src o class
  const imgs = [...html.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]).filter((t) => /donut/i.test(t.replace(/id="logo-donut"/, '')));
  assert.equal(imgs.length, 1);
});

test('no data path uses innerHTML in the UI', () => {
  for (const f of [...walk('js/app')].filter((p) => p.endsWith('.js'))) {
    const src = readFileSync(join(root, f), 'utf8').replace(/\/\/.*$/gm, '');
    assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(src), `${f} uses HTML injection`);
  }
});
