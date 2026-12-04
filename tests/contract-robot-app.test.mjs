// Contrato robot -> app: lo que escribe el robot (robot/run.mjs, vía buildVpnGateDoc) lo tiene que leer el cargador de la app.
// Un fallo aquí es exactamente el bug C1: el robot publicaba {servers:[…]} y la app solo aceptaba una lista suelta.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseVpnGateCsv, buildVpnGateDoc } from '../robot/vpngate.mjs';
import { loadSources } from '../js/engine/sources.js';
import { createMemoryStore } from '../js/engine/memory.js';

const csv = readFileSync(new URL('./fixtures/vpngate.csv', import.meta.url), 'utf8');
const res = (body, init = {}) => ({ ok: (init.status ?? 200) < 400, status: init.status ?? 200, headers: new Map(), text: async () => body });

test('robot vpngate.json round-trips through the app loader', async () => {
  const now = 1_800_000_000_000;
  const rows = parseVpnGateCsv(csv);
  assert.ok(rows.length > 0);
  const { doc, ovpn } = buildVpnGateDoc(rows, rows.map(() => true), now);
  assert.equal(doc.schema, 1);
  assert.equal(doc.generatedAt, now);
  assert.equal(Object.keys(ovpn).length, doc.servers.length);
  const op = { schema: 1, generatedAt: now, servers: {} };
  const files = { 'https://o/opinion.json': JSON.stringify(op), 'https://o/vpngate.json': JSON.stringify(doc), 'https://o/status.json': '{}' };
  const fetchFn = async (u) => (u in files ? res(files[u]) : res('', { status: 404 }));
  const cfg = { sources: [{ id: 'opinion', kind: 'opinion', mirrors: ['https://o'], files: ['opinion.json', 'vpngate.json', 'status.json'] }] };
  const [r] = await loadSources(cfg, { fetchFn, memory: createMemoryStore(), now: () => now + 3600e3, wanted: { countries: [], mixed: false } });
  assert.equal(r.ok, true);
  assert.equal(r.data.vpngate.length, doc.servers.length);
  assert.deepEqual(r.data.vpngate.map((v) => v.id), doc.servers.map((v) => v.id));
  // 30 h después la lista ya no se usa
  const [late] = await loadSources(cfg, { fetchFn, memory: createMemoryStore(), now: () => now + 30 * 3600e3, wanted: { countries: [], mixed: false } });
  assert.equal(late.data.vpngate.length, 0);
});
