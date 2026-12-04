import test from 'node:test';
import assert from 'node:assert/strict';
import { openMemory } from '../js/engine/memory.js';

// D2: opening IndexedDB never hangs, whatever the other tabs or the browser do
test('openMemory rejects when blocked by another tab, on timeout, and when IndexedDB throws', async () => {
  const blocked = { open: () => { const r = {}; queueMicrotask(() => r.onblocked?.()); return r; } };
  await assert.rejects(openMemory({ idb: blocked, timeoutMs: 1000 }), /bloqueada/);
  const silent = { open: () => ({}) };
  await assert.rejects(openMemory({ idb: silent, timeoutMs: 20 }), /no responde/);
  const broken = { open: () => { throw new Error('SecurityError'); } };
  await assert.rejects(openMemory({ idb: broken }), /SecurityError/);
});

test('openMemory closes its connection when another tab upgrades the schema, and later calls fail cleanly', async () => {
  let closed = false;
  const db = { close() { closed = true; }, transaction() { throw new Error('should not be used once closed'); } };
  const idb = { open: () => { const r = { result: db }; queueMicrotask(() => r.onsuccess()); return r; } };
  const mem = await openMemory({ idb });
  db.onversionchange();
  assert.equal(closed, true);
  await assert.rejects(mem.getPref('x'), /cerrada/);
  await assert.rejects(mem.addProbe('a', { t: 1, ms: 2 }), /cerrada/);
  await assert.rejects(mem.pruneServers(0), /cerrada/);
});
