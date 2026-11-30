// Memoria local («consenso propio»): lo medido y lo que funcionó de verdad en este dispositivo.
// openMemory() usa IndexedDB `orbita`; createMemoryStore() es el equivalente en RAM (tests).
// Memory = { getRecords(fps), addProbe(fp, {t, ms}), addVerified(fps, {t, cc, ok}),
//            getList(key), putList(key, {text, etag, t}), getPref(k), setPref(k, v) }

const KEEP = 10;
const empty = () => ({ probes: [], verified: [] });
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

export async function openMemory() {
  const db = await new Promise((resolve, reject) => {
    const open = indexedDB.open('orbita', 1);
    open.onupgradeneeded = () => { for (const s of STORES) open.result.createObjectStore(s); };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  const store = (name, mode = 'readonly') => db.transaction(name, mode).objectStore(name);
  const modify = (fps, fn) => new Promise((resolve, reject) => {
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
    async getList(key) { return (await req(store('lists').get(key))) ?? null; },
    async putList(key, l) { await req(store('lists', 'readwrite').put({ text: l.text, etag: l.etag ?? null, t: l.t }, key)); },
    async getPref(k) { return req(store('prefs').get(k)); },
    async setPref(k, v) { await req(store('prefs', 'readwrite').put(v, k)); },
  };
}
