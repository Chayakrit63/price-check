/**
 * TDD tests for product-info catalog cache migration to IndexedDB (PR #1, Option B1).
 *
 * Uses a self-contained in-memory IndexedDB stub (zero external devDependencies,
 * never bundled into the browser app). Includes fault-injection controls for:
 *   - failOpen / hangOpen
 *   - failGet / hangGet
 *   - failPut / abortPut
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

import { PACKING_LS_CATALOG_KEY_RE } from "../lib/catalog-core.mjs";
import { extractCachedSupabaseVersion } from "../lib/catalog-backend.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKTREE = path.resolve(__dirname, "../..");
const PI_HTML = fs.readFileSync(path.join(WORKTREE, "product-info/index.html"), "utf8");

async function loadCatalogIdbModule() {
  return import("../lib/catalog-idb.mjs");
}

function makeMemStorage(initial = {}) {
  const m = new Map(Object.entries(initial));
  const removed = [];
  const written = [];
  return {
    getItem(k) {
      return m.has(k) ? m.get(k) : null;
    },
    setItem(k, v) {
      written.push(k);
      m.set(k, String(v));
    },
    removeItem(k) {
      removed.push(k);
      m.delete(k);
    },
    has(k) {
      return m.has(k);
    },
    get removed() {
      return removed;
    },
    get written() {
      return written;
    },
    dump() {
      return Object.fromEntries(m.entries());
    },
  };
}

/**
 * Minimal IndexedDB stub implementing open/onupgradeneeded/objectStoreNames/
 * createObjectStore/transaction/objectStore/get/put/delete + tx.oncomplete/onerror/onabort.
 */
function makeFakeIndexedDb(opts = {}) {
  const dbs = new Map();
  const state = {
    failOpen: !!opts.failOpen,
    hangOpen: !!opts.hangOpen,
    failGet: !!opts.failGet,
    hangGet: !!opts.hangGet,
    failPut: !!opts.failPut,
    abortPut: !!opts.abortPut,
    putDelayMs: opts.putDelayMs || 0,
    getDelayMs: opts.getDelayMs || 0,
    putCalls: 0,
    getCalls: 0,
    openCalls: 0,
    lastTxCompleted: false,
  };

  function cloneVal(v) {
    return structuredClone(v);
  }

  function makeDbHandle(name, storeMap) {
    const handle = {
      name,
      version: 1,
      objectStoreNames: {
        contains(storeName) {
          return storeMap.has(storeName);
        },
      },
      createObjectStore(storeName) {
        if (!storeMap.has(storeName)) storeMap.set(storeName, new Map());
        return {};
      },
      close() {},
      onversionchange: null,
      onclose: null,
      transaction(_stores, _mode) {
        const tx = {
          error: null,
          oncomplete: null,
          onerror: null,
          onabort: null,
          _pending: 0,
          _aborted: false,
          _failed: false,
          _maybeFinish() {
            if (tx._aborted || tx._failed) return;
            if (tx._pending === 0) {
              state.lastTxCompleted = true;
              queueMicrotask(() => {
                if (typeof tx.oncomplete === "function") tx.oncomplete();
              });
            }
          },
          objectStore(storeName) {
            const data = storeMap.get(storeName);
            if (!data) throw new Error(`Missing objectStore: ${storeName}`);
            return {
              get(key) {
                state.getCalls++;
                tx._pending++;
                const req = { result: undefined, error: null, onsuccess: null, onerror: null };
                if (state.hangGet) {
                  // Intentionally never settles
                  return req;
                }
                const finish = () => {
                  if (state.failGet) {
                    req.error = new Error("IDB get failed");
                    tx.error = req.error;
                    tx._failed = true;
                    if (typeof req.onerror === "function") req.onerror();
                    if (typeof tx.onerror === "function") tx.onerror();
                    return;
                  }
                  req.result = data.has(key) ? cloneVal(data.get(key)) : undefined;
                  if (typeof req.onsuccess === "function") req.onsuccess();
                  tx._pending--;
                  tx._maybeFinish();
                };
                if (state.getDelayMs > 0) setTimeout(finish, state.getDelayMs);
                else queueMicrotask(finish);
                return req;
              },
              put(value, key) {
                state.putCalls++;
                tx._pending++;
                const req = { result: undefined, error: null, onsuccess: null, onerror: null };
                const finish = () => {
                  if (state.failPut) {
                    req.error = new Error("IDB put QuotaExceededError");
                    req.error.name = "QuotaExceededError";
                    tx.error = req.error;
                    tx._failed = true;
                    if (typeof req.onerror === "function") req.onerror();
                    if (typeof tx.onerror === "function") tx.onerror();
                    return;
                  }
                  if (state.abortPut) {
                    tx._aborted = true;
                    tx.error = new Error("IDB transaction aborted");
                    if (typeof req.onsuccess === "function") req.onsuccess();
                    if (typeof tx.onabort === "function") tx.onabort();
                    return;
                  }
                  data.set(key, cloneVal(value));
                  req.result = key;
                  if (typeof req.onsuccess === "function") req.onsuccess();
                  tx._pending--;
                  tx._maybeFinish();
                };
                if (state.putDelayMs > 0) setTimeout(finish, state.putDelayMs);
                else queueMicrotask(finish);
                return req;
              },
              delete(key) {
                tx._pending++;
                const req = { result: undefined, error: null, onsuccess: null, onerror: null };
                queueMicrotask(() => {
                  data.delete(key);
                  if (typeof req.onsuccess === "function") req.onsuccess();
                  tx._pending--;
                  tx._maybeFinish();
                });
                return req;
              },
            };
          },
        };
        return tx;
      },
    };
    return handle;
  }

  return {
    state,
    open(name, _version) {
      state.openCalls++;
      const req = { result: null, error: null, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
      if (state.hangOpen) {
        return req;
      }
      queueMicrotask(() => {
        if (state.failOpen) {
          const err = new Error("SecurityError: IDB blocked in private mode");
          err.name = "SecurityError";
          req.error = err;
          if (typeof req.onerror === "function") req.onerror();
          return;
        }
        let storeMap = dbs.get(name);
        const isNew = !storeMap;
        if (!storeMap) {
          storeMap = new Map();
          dbs.set(name, storeMap);
        }
        const db = makeDbHandle(name, storeMap);
        req.result = db;
        if (isNew && typeof req.onupgradeneeded === "function") {
          req.onupgradeneeded();
        }
        if (typeof req.onsuccess === "function") req.onsuccess();
      });
      return req;
    },
    seed(dbName, storeName, key, val) {
      let storeMap = dbs.get(dbName);
      if (!storeMap) {
        storeMap = new Map();
        dbs.set(dbName, storeMap);
      }
      let data = storeMap.get(storeName);
      if (!data) {
        data = new Map();
        storeMap.set(storeName, data);
      }
      data.set(key, cloneVal(val));
    },
    peek(dbName, storeName, key) {
      const storeMap = dbs.get(dbName);
      const data = storeMap && storeMap.get(storeName);
      return data && data.has(key) ? cloneVal(data.get(key)) : undefined;
    },
  };
}

function extractFunction(src, name) {
  const sig = "function " + name + "(";
  const start = src.indexOf(sig);
  assert.ok(start >= 0, `expected ${sig} in source`);
  const bodyStart = src.indexOf("{", start);
  let depth = 0;
  let inStr = null;
  let esc = false;
  for (let i = bodyStart; i < src.length; i++) {
    const ch = src[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      inStr = ch;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`Unclosed function ${name}`);
}

const SAMPLE_LEGACY = {
  source: "supabase",
  version: 10,
  count: 2,
  updated: "2027-01-01T01:00:00Z",
  saved: 1798765200000,
  rows: [
    ["L3720002", "CACHAREL", "ANAIS ANAIS", "EDT 50ML", "STOCK", "EDT", "Active", "3360374507206"],
    ["T3720002", "CACHAREL", "ANAIS ANAIS", "EDT 50ML TESTER", "TESTER", "EDT", "Active", "3360374507206"],
  ],
};

test("CatalogIdb #1: legacy localStorage migrates to IDB, waits for tx.oncomplete, removes legacy key, and next load reads from IDB", async () => {
  const mod = await loadCatalogIdbModule();
  const idb = makeFakeIndexedDb({ putDelayMs: 25 });
  const storage = makeMemStorage({
    "productInfo.catalog.v1": JSON.stringify(SAMPLE_LEGACY),
  });
  const client = mod.createCatalogIdbClient({ idb, timeoutMs: 500 });

  const r1 = await mod.readCatalogCache({
    key: "productInfo.catalog.v1",
    idbClient: client,
    storage,
    timeoutMs: 500,
  });
  assert.equal(r1.source, "localStorage");
  assert.equal(r1.data.version, 10);
  assert.equal(r1.data.rows.length, 2);
  // Before tx.oncomplete resolves, legacy key must STILL exist
  assert.ok(storage.has("productInfo.catalog.v1"), "must not delete legacy localStorage before tx.oncomplete");

  const migrated = await r1.migratePromise;
  assert.equal(migrated, true);
  assert.equal(idb.state.lastTxCompleted, true);
  assert.equal(storage.has("productInfo.catalog.v1"), false, "legacy key must be removed AFTER tx.oncomplete");

  // Second load reads purely from IDB
  const r2 = await mod.readCatalogCache({
    key: "productInfo.catalog.v1",
    idbClient: client,
    storage,
    timeoutMs: 500,
  });
  assert.equal(r2.source, "idb");
  assert.equal(r2.idbFailed, false);
  assert.equal(r2.data.version, 10);
  assert.deepEqual(r2.data.rows, SAMPLE_LEGACY.rows);
});

test("CatalogIdb #2: IDB put failure or tx abort keeps legacy localStorage key intact and never dumps 4MB back into localStorage", async () => {
  const mod = await loadCatalogIdbModule();

  // Case A: failPut during migration
  {
    const idb = makeFakeIndexedDb({ failPut: true });
    const storage = makeMemStorage({ "productInfo.catalog.v1": JSON.stringify(SAMPLE_LEGACY) });
    const client = mod.createCatalogIdbClient({ idb, timeoutMs: 500 });
    const r = await mod.readCatalogCache({ key: "productInfo.catalog.v1", idbClient: client, storage, timeoutMs: 500 });
    const ok = await r.migratePromise;
    assert.equal(ok, false);
    assert.equal(r.data.version, 10, "app must still load legacy data");
    assert.ok(storage.has("productInfo.catalog.v1"), "must keep legacy key when IDB put fails");
  }

  // Case B: abortPut during writeCatalogCache
  {
    const idb = makeFakeIndexedDb({ abortPut: true });
    const storage = makeMemStorage({ "productInfo.catalog.v1": JSON.stringify(SAMPLE_LEGACY) });
    const client = mod.createCatalogIdbClient({ idb, timeoutMs: 500 });
    const w = await mod.writeCatalogCache({
      key: "productInfo.catalog.v1",
      data: { ...SAMPLE_LEGACY, version: 11 },
      idbClient: client,
      storage,
      timeoutMs: 500,
    });
    assert.equal(w.ok, false);
    assert.equal(w.removedLegacy, false);
    assert.ok(storage.has("productInfo.catalog.v1"), "must keep legacy key when IDB tx aborts");
    assert.equal(storage.written.length, 0, "must NOT write 4MB back to localStorage on IDB failure");
  }
});

test("CatalogIdb #3: IDB unavailable / open error / get timeout falls back cleanly to localStorage without deleting it", async () => {
  const mod = await loadCatalogIdbModule();
  assert.equal(mod.CATALOG_IDB_TIMEOUT_MS, 1500);

  // Case A: indexedDB undefined
  {
    const storage = makeMemStorage({ "productInfo.catalog.v1": JSON.stringify(SAMPLE_LEGACY) });
    const client = mod.createCatalogIdbClient({ idb: null, timeoutMs: 50 });
    const r = await mod.readCatalogCache({ key: "productInfo.catalog.v1", idbClient: client, storage, timeoutMs: 50 });
    assert.equal(r.idbFailed, true);
    assert.equal(r.source, "localStorage");
    assert.equal(r.data.version, 10);
    assert.ok(storage.has("productInfo.catalog.v1"));
  }

  // Case B: open SecurityError (Safari private / old iOS)
  {
    const idb = makeFakeIndexedDb({ failOpen: true });
    const storage = makeMemStorage({ "productInfo.catalog.v1": JSON.stringify(SAMPLE_LEGACY) });
    const client = mod.createCatalogIdbClient({ idb, timeoutMs: 50 });
    const r = await mod.readCatalogCache({ key: "productInfo.catalog.v1", idbClient: client, storage, timeoutMs: 50 });
    assert.equal(r.idbFailed, true);
    assert.equal(r.source, "localStorage");
    assert.equal(r.data.version, 10);
    assert.ok(storage.has("productInfo.catalog.v1"));
  }

  // Case C: hangGet exceeds timeout
  {
    const idb = makeFakeIndexedDb({ hangGet: true });
    const storage = makeMemStorage({ "productInfo.catalog.v1": JSON.stringify(SAMPLE_LEGACY) });
    const client = mod.createCatalogIdbClient({ idb, timeoutMs: 40 });
    const t0 = Date.now();
    const r = await mod.readCatalogCache({ key: "productInfo.catalog.v1", idbClient: client, storage, timeoutMs: 40 });
    assert.ok(Date.now() - t0 < 500, "timeout fallback must resolve promptly");
    assert.equal(r.idbFailed, true);
    assert.equal(r.source, "localStorage");
    assert.equal(r.data.version, 10);
    assert.ok(storage.has("productInfo.catalog.v1"));
  }
});

test("CatalogIdb #4: freshness check prevents deleting newer localStorage copy until written to IDB", async () => {
  const mod = await loadCatalogIdbModule();
  const newerLs = { ...SAMPLE_LEGACY, version: 15, updated: "2027-01-01T04:00:00Z", saved: 1798776000000 };
  const olderIdb = { ...SAMPLE_LEGACY, version: 10, updated: "2027-01-01T01:00:00Z", saved: 1798765200000 };

  // Case A: IDB older than localStorage -> return localStorage, keep key until put succeeds
  {
    const idb = makeFakeIndexedDb({ failPut: true });
    idb.seed(mod.CATALOG_IDB_NAME, mod.CATALOG_IDB_STORE, "productInfo.catalog.v1", olderIdb);
    const storage = makeMemStorage({ "productInfo.catalog.v1": JSON.stringify(newerLs) });
    const client = mod.createCatalogIdbClient({ idb, timeoutMs: 500 });
    const r = await mod.readCatalogCache({ key: "productInfo.catalog.v1", idbClient: client, storage, timeoutMs: 500 });
    assert.equal(r.source, "localStorage");
    assert.equal(r.data.version, 15);
    const ok = await r.migratePromise;
    assert.equal(ok, false);
    assert.ok(storage.has("productInfo.catalog.v1"), "newer localStorage copy must NOT be deleted when IDB write fails");
  }

  // Case B: IDB older than localStorage, put succeeds -> migrates newer copy and removes legacy key
  {
    const idb = makeFakeIndexedDb();
    idb.seed(mod.CATALOG_IDB_NAME, mod.CATALOG_IDB_STORE, "productInfo.catalog.v1", olderIdb);
    const storage = makeMemStorage({ "productInfo.catalog.v1": JSON.stringify(newerLs) });
    const client = mod.createCatalogIdbClient({ idb, timeoutMs: 500 });
    const r = await mod.readCatalogCache({ key: "productInfo.catalog.v1", idbClient: client, storage, timeoutMs: 500 });
    assert.equal(r.data.version, 15);
    assert.equal(await r.migratePromise, true);
    assert.equal(storage.has("productInfo.catalog.v1"), false);
    assert.equal(idb.peek(mod.CATALOG_IDB_NAME, mod.CATALOG_IDB_STORE, "productInfo.catalog.v1").version, 15);
  }

  // Case C: IDB equal or newer -> removes legacy localStorage key immediately
  {
    const idb = makeFakeIndexedDb();
    idb.seed(mod.CATALOG_IDB_NAME, mod.CATALOG_IDB_STORE, "productInfo.catalog.v1", newerLs);
    const storage = makeMemStorage({ "productInfo.catalog.v1": JSON.stringify(olderIdb) });
    const client = mod.createCatalogIdbClient({ idb, timeoutMs: 500 });
    const r = await mod.readCatalogCache({ key: "productInfo.catalog.v1", idbClient: client, storage, timeoutMs: 500 });
    assert.equal(r.source, "idb");
    assert.equal(r.data.version, 15);
    assert.equal(r.removedLegacy, true);
    assert.equal(storage.has("productInfo.catalog.v1"), false);
  }
});

test("CatalogIdb #5: waitForCatalogIdb bounds wait when module never loads and readStoreAsync falls back to localStorage", async () => {
  await loadCatalogIdbModule();
  const waitSrc = extractFunction(PI_HTML, "waitForCatalogIdb");
  const readSyncSrc = extractFunction(PI_HTML, "readStore");
  const readAsyncSrc = extractFunction(PI_HTML, "readStoreAsync");

  const storage = makeMemStorage({ "productInfo.catalog.v1": JSON.stringify(SAMPLE_LEGACY) });
  const sb = {
    window: {},
    STORE: "productInfo.catalog.v1",
    localStorage: storage,
    setTimeout,
    clearTimeout,
    Date,
  };
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(`${waitSrc}\n${readSyncSrc}\n${readAsyncSrc}`, sb);

  const t0 = Date.now();
  const mod = await sb.waitForCatalogIdb(50);
  assert.equal(mod, null);
  assert.ok(Date.now() - t0 < 300, "waitForCatalogIdb must stop after bounded wait");

  const res = await sb.readStoreAsync(50);
  assert.equal(res.source, "localStorage");
  assert.equal(res.idbFailed, true);
  assert.equal(res.data.version, 10);
});

test("CatalogIdb #6: late IDB read never overwrites newer catalog applied from network onCat()", async () => {
  const mod = await loadCatalogIdbModule();
  const onCatSrc = extractFunction(PI_HTML, "onCat");
  const loadCatSrc = extractFunction(PI_HTML, "loadCatalog");

  const netData = { ...SAMPLE_LEGACY, version: 50, updated: "2027-01-01T05:00:00Z", rows: [["NET-SKU", "B", "L", "NET", "STOCK", "EDP", "Active", "1111111111111"]] };
  const staleIdbData = { ...SAMPLE_LEGACY, version: 40, updated: "2027-01-01T01:00:00Z", rows: [["STALE-SKU", "B", "L", "STALE", "STOCK", "EDP", "Active", "2222222222222"]] };

  let resolveIdb;
  const builtVersions = [];
  const written = [];
  const sb = {
    window: { CatalogIdb: mod },
    SAMPLE: SAMPLE_LEGACY,
    META: { count: 0, updated: "", loadedAt: null },
    SC: { smartIndex: null },
    MODE: "info",
    PKVIEW: "home",
    camUserOn: false,
    pkCountersFromSupabase: true,
    catLoaded: false,
    reloading: false,
    lastLoadedAt: 0,
    catApplyGen: 0,
    catAppliedFromNet: false,
    lastCatalogCache: null,
    location: { search: "" },
    $: () => ({ disabled: false, textContent: "" }),
    buildIndex: (d) => builtVersions.push(d.version),
    setReloading: () => {},
    setFooter: () => {},
    showCamOffUi: () => {},
    startCam: () => {},
    pkLaptopCamHidden: () => false,
    scScheduleSessionsPrefetch: () => {},
    readStoreAsync: () => new Promise((r) => { resolveIdb = r; }),
    writeStore: (d) => { written.push(d.version); return Promise.resolve({ ok: true }); },
    fetchCatalog: () => Promise.resolve(netData),
    onCatFail: (e) => { throw e; },
    Date,
  };
  sb.window.ScCache = null;
  vm.createContext(sb);
  vm.runInContext(`${onCatSrc}\n${loadCatSrc}`, sb);

  sb.loadCatalog();
  // Simulate network finishing BEFORE slow IDB resolves
  sb.onCat(netData);
  assert.equal(sb.catLoaded, true);
  assert.equal(sb.catAppliedFromNet, true);
  assert.deepEqual(builtVersions, [50]);

  // Now slow IDB finishes with stale version 40
  resolveIdb({ data: staleIdbData, source: "idb", idbFailed: false });
  await new Promise((r) => setTimeout(r, 20));

  assert.deepEqual(builtVersions, [50], "late IDB read must NOT overwrite netData via buildIndex");
  assert.equal(sb.lastCatalogCache.version, 50);
});

test("CatalogIdb #7: reloadCatalog writes fresh catalog to IDB and never flips catLoaded to false", async () => {
  await loadCatalogIdbModule();
  const onCatSrc = extractFunction(PI_HTML, "onCat");
  const reloadSrc = extractFunction(PI_HTML, "reloadCatalog");

  const initialData = { ...SAMPLE_LEGACY, version: 20, updated: "2027-01-01T02:00:00Z" };
  const freshData = { ...SAMPLE_LEGACY, version: 21, updated: "2027-01-01T03:00:00Z" };
  const written = [];
  let fetchCalledWith = null;
  let nextFetch = () => Promise.resolve(freshData);
  const catLoadedTrace = [];

  const sb = {
    window: {},
    SAMPLE: SAMPLE_LEGACY,
    META: { count: 2, updated: initialData.updated, loadedAt: new Date() },
    SC: { smartIndex: null },
    MODE: "info",
    PKVIEW: "home",
    camUserOn: false,
    pkCountersFromSupabase: true,
    catLoaded: true,
    reloading: false,
    lastLoadedAt: 0,
    catApplyGen: 1,
    catAppliedFromNet: true,
    lastCatalogCache: initialData,
    location: { search: "" },
    $: () => ({ disabled: false, textContent: "" }),
    buildIndex: () => { catLoadedTrace.push(sb.catLoaded); },
    setReloading: (v) => { sb.reloading = v; catLoadedTrace.push(sb.catLoaded); },
    setFooter: () => {},
    showCamOffUi: () => {},
    startCam: () => {},
    pkLaptopCamHidden: () => false,
    readStoreAsync: () => Promise.resolve({ data: initialData, source: "idb" }),
    writeStore: (d) => { written.push(d.version); return Promise.resolve({ ok: true }); },
    fetchCatalog: (c) => { fetchCalledWith = c; return nextFetch(); },
    onCatFail: (e) => { throw e; },
    Date,
  };
  vm.createContext(sb);
  vm.runInContext(`${onCatSrc}\n${reloadSrc}`, sb);

  // 1) Updated payload
  sb.reloadCatalog();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(fetchCalledWith.version, 20);
  assert.deepEqual(written, [21]);
  assert.equal(sb.catLoaded, true);
  assert.ok(catLoadedTrace.every((v) => v === true), "catLoaded must never flip false during reloadCatalog");

  // 2) notModified response keeps catLoaded=true and skips unnecessary write
  nextFetch = () => Promise.resolve({ ok: true, notModified: true, version: 21, count: 2, updated: freshData.updated, rows: freshData.rows });
  sb.reloadCatalog();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(sb.catLoaded, true);
  assert.deepEqual(written, [21], "notModified must not rewrite IDB");
});

test("CatalogIdb #8: rollback ?catalog=appscript / ?backend=appscript works cleanly with IDB source field", async () => {
  const mod = await loadCatalogIdbModule();
  const idb = makeFakeIndexedDb();
  const storage = makeMemStorage();
  const client = mod.createCatalogIdbClient({ idb, timeoutMs: 500 });

  // Store Supabase catalog v42
  await mod.writeCatalogCache({
    key: "productInfo.catalog.v1",
    data: { ...SAMPLE_LEGACY, source: "supabase", version: 42 },
    idbClient: client,
    storage,
  });
  const rSb = await mod.readCatalogCache({ key: "productInfo.catalog.v1", idbClient: client, storage });
  assert.equal(rSb.data.source, "supabase");
  assert.equal(extractCachedSupabaseVersion(rSb.data), 42);

  // Rollback to appscript writes source="appscript", version=0 -> extractCachedSupabaseVersion returns null
  await mod.writeCatalogCache({
    key: "productInfo.catalog.v1",
    data: { ...SAMPLE_LEGACY, source: "appscript", version: 0 },
    idbClient: client,
    storage,
  });
  const rGas = await mod.readCatalogCache({ key: "productInfo.catalog.v1", idbClient: client, storage });
  assert.equal(rGas.source, "idb");
  assert.equal(rGas.data.source, "appscript");
  assert.equal(extractCachedSupabaseVersion(rGas.data), null, "appscript cache must never send Supabase p_if_version");
});

test("CatalogIdb #9: PACKING_LS_CATALOG_KEY_RE covers priceCheck.itemMaster.v1 and priceCheck.scSoh.v1", () => {
  assert.ok(PACKING_LS_CATALOG_KEY_RE.test("productInfo.catalog.v1"));
  assert.ok(PACKING_LS_CATALOG_KEY_RE.test("priceCheck.catalog.v1"));
  assert.ok(PACKING_LS_CATALOG_KEY_RE.test("priceCheck.itemMaster.v1"));
  assert.ok(PACKING_LS_CATALOG_KEY_RE.test("priceCheck.scSoh.v1"));
});
