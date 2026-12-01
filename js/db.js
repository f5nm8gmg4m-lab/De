/**
 * db.js — tiny promise wrapper around IndexedDB.
 *
 * Database "monthly-budget", version 1:
 *   wallets       keyPath id, index month
 *   transactions  keyPath id, index month, index date
 *   meta          keyPath key   (settings and other single values)
 *
 * The store talks to this through a small adapter interface
 * ({ getAll, put, delete, replaceAll, getMeta, setMeta }) so the same store
 * logic runs against an in-memory adapter in the unit tests.
 */

const DB_NAME = 'monthly-budget';
const DB_VERSION = 1;

function req2promise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
  });
}

export function openIndexedDB() {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('IndexedDB is not available in this browser.'));
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, DB_VERSION);
    open.onupgradeneeded = () => {
      const db = open.result;
      if (!db.objectStoreNames.contains('wallets')) {
        const s = db.createObjectStore('wallets', { keyPath: 'id' });
        s.createIndex('month', 'month');
      }
      if (!db.objectStoreNames.contains('transactions')) {
        const s = db.createObjectStore('transactions', { keyPath: 'id' });
        s.createIndex('month', 'month');
        s.createIndex('date', 'date');
      }
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
    };
    open.onsuccess = () => {
      const db = open.result;
      // Another tab upgraded the schema: close so it can proceed.
      db.onversionchange = () => db.close();
      resolve(idbAdapter(db));
    };
    open.onerror = () => reject(open.error);
    open.onblocked = () => reject(new Error('Close other tabs of this app and reload.'));
  });
}

function idbAdapter(db) {
  return {
    kind: 'indexeddb',
    async getAll(store) {
      const tx = db.transaction(store, 'readonly');
      return req2promise(tx.objectStore(store).getAll());
    },
    /** Put one or many records into one store atomically. */
    async put(store, records) {
      const list = Array.isArray(records) ? records : [records];
      const tx = db.transaction(store, 'readwrite');
      const os = tx.objectStore(store);
      for (const r of list) os.put(r);
      return txDone(tx);
    },
    /** Delete records by id from several stores in ONE atomic transaction: { wallets: [ids], transactions: [ids] }. */
    async delete(idsByStore) {
      const stores = Object.keys(idsByStore);
      const tx = db.transaction(stores, 'readwrite');
      for (const s of stores) for (const id of idsByStore[s]) tx.objectStore(s).delete(id);
      return txDone(tx);
    },
    /** Put records into wallets + transactions in ONE atomic transaction. */
    async putAll({ wallets = [], transactions = [] }) {
      const tx = db.transaction(['wallets', 'transactions'], 'readwrite');
      for (const w of wallets) tx.objectStore('wallets').put(w);
      for (const t of transactions) tx.objectStore('transactions').put(t);
      return txDone(tx);
    },
    /** Replace the full content of wallets + transactions (+ optional meta) atomically. */
    async replaceAll({ wallets, transactions, meta }) {
      const stores = ['wallets', 'transactions', 'meta'];
      const tx = db.transaction(stores, 'readwrite');
      tx.objectStore('wallets').clear();
      tx.objectStore('transactions').clear();
      for (const w of wallets) tx.objectStore('wallets').put(w);
      for (const t of transactions) tx.objectStore('transactions').put(t);
      if (meta) {
        tx.objectStore('meta').clear();
        for (const m of meta) tx.objectStore('meta').put(m);
      }
      return txDone(tx);
    },
    async getMeta(key) {
      const tx = db.transaction('meta', 'readonly');
      const r = await req2promise(tx.objectStore('meta').get(key));
      return r ? r.value : undefined;
    },
    async setMeta(key, value) {
      const tx = db.transaction('meta', 'readwrite');
      tx.objectStore('meta').put({ key, value });
      return txDone(tx);
    },
  };
}

/** In-memory adapter with the same interface (tests, or a browser without IndexedDB). */
export function memoryAdapter(initial = {}) {
  const data = {
    wallets: new Map((initial.wallets || []).map((r) => [r.id, structuredClone(r)])),
    transactions: new Map((initial.transactions || []).map((r) => [r.id, structuredClone(r)])),
    meta: new Map(Object.entries(initial.meta || {})),
  };
  return {
    kind: 'memory',
    data,
    async getAll(store) {
      return [...data[store].values()].map((r) => structuredClone(r));
    },
    async put(store, records) {
      for (const r of Array.isArray(records) ? records : [records]) data[store].set(r.id, structuredClone(r));
    },
    async delete(idsByStore) {
      for (const [s, ids] of Object.entries(idsByStore)) for (const id of ids) data[s].delete(id);
    },
    async putAll({ wallets = [], transactions = [] }) {
      for (const r of wallets) data.wallets.set(r.id, structuredClone(r));
      for (const r of transactions) data.transactions.set(r.id, structuredClone(r));
    },
    async replaceAll({ wallets, transactions, meta }) {
      data.wallets = new Map(wallets.map((r) => [r.id, structuredClone(r)]));
      data.transactions = new Map(transactions.map((r) => [r.id, structuredClone(r)]));
      if (meta) data.meta = new Map(meta.map((m) => [m.key, structuredClone(m.value)]));
    },
    async getMeta(key) {
      return structuredClone(data.meta.get(key));
    },
    async setMeta(key, value) {
      data.meta.set(key, structuredClone(value));
    },
  };
}
