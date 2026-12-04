// Memoria local («consenso propio»): lo medido y lo que funcionó de verdad en este dispositivo.
// openMemory() usa IndexedDB `orbita`; createMemoryStore() es el equivalente en RAM (tests).
// Memory = { getRecords(fps), addProbe(fp, {t, ms}), addVerified(fps, {t, cc, ok}), pruneServers(cutoffT),
//            getList(key), putList(key, {text, etag, t}), getPref(k), setPref(k, v) }

const KEEP = 10;
const empty = () => ({ probes: [], verified: [] });
// Instante del dato más reciente de un registro (0 si no tiene ninguno).
const newestT = (r) => Math.max(0, ...[...(r?.probes ?? []), ...(r?.verified ?? [])].map((x) => Number(x?.t) || 0));
const push = (arr, v) => { arr.push(v); if (arr.length > KEEP) arr.splice(0, arr.length - KEEP); };

export function createMemoryStore() {
  const servers = new Map();
  const lists = new Map();
  const prefs = new Map();
  const rec = (fp) => { let r = servers.get(fp); if (!r) { r = empty(); servers.set(fp, r); } return r; };
  return {
    async getRecords(fps) {
      const out = new Map();
      for (const fp of fps) {
        const r = servers.get(fp);
        if (r) out.set(fp, { probes: r.probes.map((x) => ({ ...x })), verified: r.verified.map((x) => ({ ...x })) });
      }
      return out;
    },
    async addProbe(fp, p) { push(rec(fp).probes, { t: p.t, ms: p.ms }); },
    async addVerified(fps, v) { for (const fp of fps) push(rec(fp).verified, { t: v.t, cc: v.cc, ok: Boolean(v.ok) }); },
    // Borra los registros cuyo dato más reciente es anterior a cutoffT. -> cuántos.
    async pruneServers(cutoffT) {
      let n = 0;
      for (const [fp, r] of [...servers]) if (newestT(r) < cutoffT) { servers.delete(fp); n++; }
      return n;
    },
    async getList(key) { const l = lists.get(key); return l ? { ...l } : null; },
    async putList(key, l) { lists.set(key, { text: l.text, etag: l.etag ?? null, t: l.t }); },
    async getPref(k) { return prefs.get(k); },
    async setPref(k, v) { prefs.set(k, v); },
  };
}

const STORES = ['servers', 'lists', 'prefs'];

function req(r) {
  return new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
}

export async function openMemory({ idb = globalThis.indexedDB, timeoutMs = 5000 } = {}) {
  // Nunca se queda colgado: otra pestaña con una versión vieja (onblocked), un navegador que no contesta (timeout)
  // o el modo privado sin IndexedDB terminan en error, y el motor sigue con la memoria en RAM.
  const db = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('IndexedDB no responde')), timeoutMs);
    let settled = false;
    const done = (fn, v) => { if (settled) return; settled = true; clearTimeout(timer); fn(v); };
    let open;
    try { open = idb.open('orbita', 1); } catch (e) { done(reject, e); return; }
    open.onupgradeneeded = () => { for (const s of STORES) open.result.createObjectStore(s); };
    open.onsuccess = () => { if (settled) open.result.close(); else done(resolve, open.result); };   // llegó tarde: no se usa
    open.onerror = () => done(reject, open.error);
    open.onblocked = () => done(reject, new Error('IndexedDB bloqueada por otra pestaña'));
  });
  let closed = false;
  // Otra pestaña quiere actualizar el esquema: se cierra para no bloquearla (lo siguiente falla y el motor lo tolera).
  db.onversionchange = () => { closed = true; db.close(); };
  const store = (name, mode = 'readonly') => { if (closed) throw new Error('IndexedDB cerrada'); return db.transaction(name, mode).objectStore(name); };
  const modify = (fps, fn) => new Promise((resolve, reject) => {
    if (closed) { reject(new Error('IndexedDB cerrada')); return; }
    const tx = db.transaction('servers', 'readwrite');
    const os = tx.objectStore('servers');
    for (const fp of fps) {
      const get = os.get(fp);
      get.onsuccess = () => { const r = get.result ?? empty(); fn(r); os.put(r, fp); };
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
  return {
    async getRecords(fps) {
      const out = new Map();
      const os = store('servers');
      await Promise.all([...fps].map(async (fp) => {
        const r = await req(os.get(fp));
        if (r) out.set(fp, { probes: r.probes ?? [], verified: r.verified ?? [] });
      }));
      return out;
    },
    addProbe: (fp, p) => modify([fp], (r) => push(r.probes, { t: p.t, ms: p.ms })),
    addVerified: (fps, v) => modify(fps, (r) => push(r.verified, { t: v.t, cc: v.cc, ok: Boolean(v.ok) })),
    pruneServers: (cutoffT) => new Promise((resolve, reject) => {
      if (closed) { reject(new Error('IndexedDB cerrada')); return; }
      let n = 0;
      const tx = db.transaction('servers', 'readwrite');
      const cur = tx.objectStore('servers').openCursor();
      cur.onsuccess = () => {
        const c = cur.result;
        if (!c) return;
        if (newestT(c.value) < cutoffT) { c.delete(); n++; }
        c.continue();
      };
      tx.oncomplete = () => resolve(n);
      tx.onerror = tx.onabort = () => reject(tx.error);
    }),
    async getList(key) { return (await req(store('lists').get(key))) ?? null; },
    async putList(key, l) { await req(store('lists', 'readwrite').put({ text: l.text, etag: l.etag ?? null, t: l.t }, key)); },
    async getPref(k) { return req(store('prefs').get(k)); },
    async setPref(k, v) { await req(store('prefs', 'readwrite').put(v, k)); },
  };
}
