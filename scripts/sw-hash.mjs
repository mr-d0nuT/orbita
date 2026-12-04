// Regenera el bloque «generado» de sw.js: lista del armazón (SHELL) y nombre de la caché con el hash de su contenido.
//   node scripts/sw-hash.mjs           reescribe sw.js
//   node scripts/sw-hash.mjs --check   sale con 1 si sw.js no coincide (lo usa tests/pwa.test.mjs)
// Cambia cualquier archivo del armazón -> cambia el hash -> cambia sw.js -> el navegador instala la versión nueva
// y borra la caché vieja. Ya no hay que subir CACHE a mano.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const FIXED = [
  'index.html', 'manifest.webmanifest',
  'vendor/d3-array/d3-array.js', 'vendor/d3-geo/d3-geo.js', 'vendor/topojson-client/topojson-client.js', 'vendor/world-atlas/countries-110m.json',
];
const DIRS = ['css', 'icons', 'js'];

function walk(root, dir) {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((d) => {
    if (d.name.startsWith('.')) return [];   // .DS_Store y similares: GitHub Pages no los sirve y addAll fallaría
    const rel = `${dir}/${d.name}`;
    return d.isDirectory() ? walk(root, rel) : [rel];
  });
}

// Archivos del armazón, ordenados, sin «./» (se añade al principio al escribir).
export function shellFiles(root = ROOT) {
  return [...new Set([...FIXED, ...DIRS.flatMap((d) => walk(root, d))])].sort();
}

// Hash de nombres + contenidos (12 hex).
export function shellHash(files, root = ROOT) {
  const h = crypto.createHash('sha256');
  for (const f of files) { h.update(`${f}\0`); h.update(fs.readFileSync(path.join(root, f))); h.update('\0'); }
  return h.digest('hex').slice(0, 12);
}

const START = '// >>> generado por scripts/sw-hash.mjs (no editar a mano)';
const END = '// <<< generado';

export function renderBlock(files, hash) {
  const list = ['./', ...files].map((f) => `  ${JSON.stringify(f)}`).join(',\n');
  return `${START}\nconst CACHE = 'orbita-${hash}';\nconst SHELL = [\n${list}\n];\n${END}`;
}

export function renderSw(src, files, hash) {
  const a = src.indexOf(START), b = src.indexOf(END);
  if (a < 0 || b < a) throw new Error('sw.js no tiene el bloque generado');
  return src.slice(0, a) + renderBlock(files, hash) + src.slice(b + END.length);
}

export function expectedSw(root = ROOT) {
  const src = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  const files = shellFiles(root);
  return renderSw(src, files, shellHash(files, root));
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const want = expectedSw();
  const have = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  if (process.argv.includes('--check')) {
    if (want !== have) { console.error('sw.js está desactualizado: ejecuta  node scripts/sw-hash.mjs'); process.exit(1); }
  } else if (want !== have) { fs.writeFileSync(path.join(ROOT, 'sw.js'), want); console.log('sw.js actualizado'); }
  else console.log('sw.js ya está al día');
}
