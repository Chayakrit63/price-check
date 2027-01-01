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

// =============================================================================
// PR #2: Price Check (root index.html) STORE & IM_STORE -> IndexedDB
// =============================================================================
const ROOT_HTML = fs.readFileSync(path.join(WORKTREE, "index.html"), "utf8");
import { shouldUseFreshImCache } from "../lib/catalog-backend.mjs";

const SAMPLE_PC_CAT = {
  count: 2,
  updated: "2027-01-01T02:00:00Z",
  saved: 1798768800000,
  rows: [
    ["L3720002", "CACHAREL ANAIS ANAIS EDT 50ML", "ANAIS ANAIS EDT", "CACHAREL", "50 ML", 2500, 800, 0.68, "3360374507206", "3360374507206"],
    ["LE883300", "PRADA PARADOXE EDP 90ML", "PARADOXE EDP", "PRADA", "90 ML", 5900, 4720, 0.2, "3614273667562", "3614273667562"],
  ],
};

const SAMPLE_PC_IM = {
  source: "supabase",
  version: 42,
  count: 2,
  updated: "2027-01-01T03:00:00Z",
  savedAt: 1798772400000,
  rows: SAMPLE_LEGACY.rows,
};

function extractOptionalFn(src, name) {
  try {
    return extractFunction(src, name);
  } catch (_) {
    return "";
  }
}

test("CatalogIdb #10 (PR #2): normalizeCatalogCacheRecord preserves savedAt for Price Check IM without altering product-info payloads", async () => {
  const mod = await loadCatalogIdbModule();
  // product-info shape (no savedAt) stays identical
  const piRec = mod.normalizeCatalogCacheRecord({
    source: "supabase",
    version: 10,
    count: 2,
    updated: "2027-01-01T01:00:00Z",
    saved: 1798765200000,
    rows: SAMPLE_LEGACY.rows,
  });
  assert.equal("savedAt" in piRec, false, "product-info record must NOT gain unexpected savedAt field");
  assert.equal(piRec.saved, 1798765200000);

  // Price Check IM shape (has savedAt, no saved) preserves savedAt and sets saved=savedAt
  const imRec = mod.normalizeCatalogCacheRecord(SAMPLE_PC_IM);
  assert.equal(imRec.savedAt, SAMPLE_PC_IM.savedAt, "IM record must preserve savedAt for shouldUseFreshImCache");
  assert.equal(imRec.saved, SAMPLE_PC_IM.savedAt);
  assert.equal(shouldUseFreshImCache(imRec, "supabase", SAMPLE_PC_IM.savedAt + 1000), true);
  assert.equal(shouldUseFreshImCache(imRec, "supabase", SAMPLE_PC_IM.savedAt + 6 * 60 * 1000), false);
  assert.equal(shouldUseFreshImCache(imRec, "appscript", SAMPLE_PC_IM.savedAt + 1000), false);

  // isIdbCopyAtLeastAsFresh compares savedAt when saved is absent
  assert.equal(
    mod.isIdbCopyAtLeastAsFresh(
      { source: "appscript", version: 0, count: 2, updated: "", savedAt: 2000 },
      { source: "appscript", version: 0, count: 2, updated: "", savedAt: 1000 }
    ),
    true
  );
  assert.equal(
    mod.isIdbCopyAtLeastAsFresh(
      { source: "appscript", version: 0, count: 2, updated: "", savedAt: 1000 },
      { source: "appscript", version: 0, count: 2, updated: "", savedAt: 2000 }
    ),
    false
  );
});

test("CatalogIdb #11 (PR #2): Price Check STORE & IM_STORE migrate from localStorage to separate IDB keys and delete legacy keys only after tx.oncomplete", async () => {
  const mod = await loadCatalogIdbModule();
  const idb = makeFakeIndexedDb({ putDelayMs: 20 });
  const storage = makeMemStorage({
    "priceCheck.catalog.v1": JSON.stringify(SAMPLE_PC_CAT),
    "priceCheck.itemMaster.v1": JSON.stringify(SAMPLE_PC_IM),
    "priceCheck.scSoh.v1": JSON.stringify({ savedAt: 1798772400000, soh: [{ sku: "LE883300", qty: 3 }] }),
  });
  const client = mod.createCatalogIdbClient({ idb, timeoutMs: 500 });

  const rCat = await mod.readCatalogCache({ key: "priceCheck.catalog.v1", idbClient: client, storage, timeoutMs: 500 });
  assert.equal(rCat.source, "localStorage");
  assert.equal(rCat.data.count, 2);
  assert.ok(storage.has("priceCheck.catalog.v1"), "must not remove legacy PC catalog before tx.oncomplete");
  assert.equal(await rCat.migratePromise, true);
  assert.equal(storage.has("priceCheck.catalog.v1"), false);

  const rIm = await mod.readCatalogCache({ key: "priceCheck.itemMaster.v1", idbClient: client, storage, timeoutMs: 500 });
  assert.equal(rIm.source, "localStorage");
  assert.equal(rIm.data.savedAt, SAMPLE_PC_IM.savedAt);
  assert.ok(storage.has("priceCheck.itemMaster.v1"), "must not remove legacy IM before tx.oncomplete");
  assert.equal(await rIm.migratePromise, true);
  assert.equal(storage.has("priceCheck.itemMaster.v1"), false);

  // SOH_STORE stays untouched in localStorage
  assert.ok(storage.has("priceCheck.scSoh.v1"));

  // Next open reads both from IDB under distinct keys
  const rCat2 = await mod.readCatalogCache({ key: "priceCheck.catalog.v1", idbClient: client, storage, timeoutMs: 500 });
  const rIm2 = await mod.readCatalogCache({ key: "priceCheck.itemMaster.v1", idbClient: client, storage, timeoutMs: 500 });
  assert.equal(rCat2.source, "idb");
  assert.equal(rIm2.source, "idb");
  assert.equal(rCat2.data.rows[0][0], "L3720002");
  assert.equal(rIm2.data.version, 42);
  assert.equal(rIm2.data.savedAt, SAMPLE_PC_IM.savedAt);
});

test("CatalogIdb #12 (PR #2): root waitForCatalogIdb bounds wait and readStoreAsync/readImStoreAsync fall back to localStorage without deleting keys", async () => {
  const waitSrc = extractOptionalFn(ROOT_HTML, "waitForCatalogIdb");
  const readSrc = extractFunction(ROOT_HTML, "readStore");
  const readAsyncSrc = extractOptionalFn(ROOT_HTML, "readStoreAsync");
  const readImSrc = extractFunction(ROOT_HTML, "readImStore");
  const readImAsyncSrc = extractOptionalFn(ROOT_HTML, "readImStoreAsync");
  assert.ok(waitSrc && readAsyncSrc && readImAsyncSrc, "root index.html must define waitForCatalogIdb, readStoreAsync, readImStoreAsync");

  const storage = makeMemStorage({
    "priceCheck.catalog.v1": JSON.stringify(SAMPLE_PC_CAT),
    "priceCheck.itemMaster.v1": JSON.stringify(SAMPLE_PC_IM),
  });
  const sb = {
    window: {},
    STORE: "priceCheck.catalog.v1",
    IM_STORE: "priceCheck.itemMaster.v1",
    localStorage: storage,
    setTimeout,
    clearTimeout,
    Date,
  };
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(`${waitSrc}\n${readSrc}\n${readAsyncSrc}\n${readImSrc}\n${readImAsyncSrc}`, sb);

  const t0 = Date.now();
  assert.equal(await sb.waitForCatalogIdb(50), null);
  assert.ok(Date.now() - t0 < 300);

  const rCat = await sb.readStoreAsync(50);
  const rIm = await sb.readImStoreAsync(50);
  assert.equal(rCat.idbFailed, true);
  assert.equal(rCat.source, "localStorage");
  assert.equal(rCat.data.count, 2);
  assert.equal(rIm.idbFailed, true);
  assert.equal(rIm.source, "localStorage");
  assert.equal(rIm.data.version, 42);
  assert.ok(storage.has("priceCheck.catalog.v1"));
  assert.ok(storage.has("priceCheck.itemMaster.v1"));
});

test("CatalogIdb #13 (PR #2): late IDB read never overwrites network onCat or applyImCache", async () => {
  const onCatSrc = extractFunction(ROOT_HTML, "onCat");
  const loadCatSrc = extractFunction(ROOT_HTML, "loadCatalog");
  const applyImSrc = extractFunction(ROOT_HTML, "applyImCache");
  const fetchImSrc = extractFunction(ROOT_HTML, "fetchItemMaster");

  const netCat = { ...SAMPLE_PC_CAT, updated: "2027-01-01T05:00:00Z", rows: [["NET-SKU", "NET", "NET", "B", "50ML", 1000, 900, 0.1, "1111111111111", "1111111111111"]], count: 1 };
  const staleCat = { ...SAMPLE_PC_CAT, updated: "2027-01-01T01:00:00Z", rows: [["OLD-SKU", "OLD", "OLD", "B", "50ML", 1000, 900, 0.1, "2222222222222", "2222222222222"]], count: 1 };
  const netIm = { ...SAMPLE_PC_IM, version: 55, updated: "2027-01-01T05:00:00Z", savedAt: Date.now() };
  const staleIm = { ...SAMPLE_PC_IM, version: 40, updated: "2027-01-01T01:00:00Z", savedAt: Date.now() - 10 * 60 * 1000 };

  let resolveIdbCat, resolveIdbIm;
  const builtCats = [];
  const builtIms = [];
  const catWrites = [];
  const imWrites = [];

  const sb = {
    window: { CatalogCore: { buildItemMasterIndex: (rows) => { builtIms.push(rows); return { byKey: {} }; } }, CatalogBackend: { shouldUseFreshImCache } },
    SAMPLE: SAMPLE_PC_CAT,
    META: { count: 0, updated: "", loadedAt: null },
    IM: { loaded: false, loading: false, index: null, inflight: null, pendingCodes: [] },
    IM_TTL_MS: 6 * 60 * 60 * 1000,
    IM_SB_REVALIDATE_MS: 5 * 60 * 1000,
    CATALOG_BACKEND: "supabase",
    PENDING_CODE: null,
    catLoaded: false,
    reloading: false,
    lastLoadedAt: 0,
    catApplyGen: 0,
    catAppliedFromNet: false,
    lastCatalogCache: null,
    imApplyGen: 0,
    imAppliedFromNet: false,
    lastImCache: null,
    location: { search: "" },
    $: () => ({ disabled: false, textContent: "", innerHTML: "" }),
    buildIndex: (d) => builtCats.push(d.updated),
    setReloading: () => {},
    setFooter: () => {},
    warmItemMaster: () => {},
    resolveAndShow: () => {},
    startCam: () => {},
    readStoreAsync: () => new Promise((r) => { resolveIdbCat = r; }),
    writeStore: (d) => { catWrites.push(d.updated); return Promise.resolve({ ok: true }); },
    fetchCatalog: () => new Promise(() => {}),
    readImStoreAsync: () => new Promise((r) => { resolveIdbIm = r; }),
    writeImStore: (d) => { imWrites.push(d.version); return Promise.resolve({ ok: true }); },
    fetchItemMasterSupabase: () => Promise.resolve(netIm),
    fetchItemMasterAppsScript: () => Promise.reject(new Error("no fallback")),
    onCatFail: (e) => { throw e; },
    Date,
  };
  sb.CatalogCore = sb.window.CatalogCore;
  sb.CatalogBackend = sb.window.CatalogBackend;
  vm.createContext(sb);
  vm.runInContext(`${onCatSrc}\n${loadCatSrc}\n${applyImSrc}\n${fetchImSrc}`, sb);

  // Catalog race: network finishes BEFORE slow IDB
  sb.loadCatalog();
  sb.onCat(netCat);
  resolveIdbCat({ data: staleCat, source: "idb", idbFailed: false });
  await new Promise((r) => setTimeout(r, 25));
  assert.deepEqual(builtCats, [netCat.updated], "late IDB catalog must NOT overwrite netCat or double-buildIndex");
  assert.equal(sb.lastCatalogCache.updated, netCat.updated);

  // IM race: network/direct apply finishes BEFORE slow IDB
  const pIm = sb.fetchItemMaster(false);
  sb.applyImCache(netIm);
  assert.equal(sb.imAppliedFromNet, true);
  assert.equal(builtIms.length, 1);
  resolveIdbIm({ data: staleIm, source: "idb", idbFailed: false });
  await pIm;
  assert.equal(builtIms.length, 1, "late IDB IM must NOT overwrite netIm");
  assert.equal(sb.lastImCache.version, 55);
});

test("CatalogIdb #14 (PR #2): PENDING_CODE scanned while async loadCatalog is pending auto-resolves once catalog loads", async () => {
  const resolveSrc = extractFunction(ROOT_HTML, "resolveAndShow");
  const onCatSrc = extractFunction(ROOT_HTML, "onCat");
  const loadCatSrc = extractFunction(ROOT_HTML, "loadCatalog");

  let resolveIdb;
  const shownResults = [];
  const missStates = [];
  const sb = {
    window: {},
    SAMPLE: SAMPLE_PC_CAT,
    META: { count: 0, updated: "", loadedAt: null },
    PENDING_CODE: null,
    IM: { loaded: false, pendingCodes: [] },
    catLoaded: false,
    reloading: false,
    lastLoadedAt: 0,
    catApplyGen: 0,
    catAppliedFromNet: false,
    lastCatalogCache: null,
    location: { search: "" },
    $: () => ({ disabled: false, textContent: "", innerHTML: "" }),
    buildIndex: () => {},
    setReloading: () => {},
    setFooter: () => {},
    warmItemMaster: () => {},
    startCam: () => {},
    lookup: (code) => (sb.catLoaded && code === "3614273667562" ? { sku: "LE883300" } : null),
    showResult: (row, code) => shownResults.push({ row, code }),
    showMissState: (st) => missStates.push(st),
    logScan: () => {},
    readStoreAsync: () => new Promise((r) => { resolveIdb = r; }),
    writeStore: () => Promise.resolve({ ok: true }),
    fetchCatalog: () => new Promise(() => {}), // keep pending
    onCatFail: (e) => { throw e; },
    Date,
  };
  vm.createContext(sb);
  vm.runInContext(`${resolveSrc}\n${onCatSrc}\n${loadCatSrc}`, sb);

  sb.loadCatalog();
  sb.resolveAndShow("3614273667562");
  assert.equal(sb.PENDING_CODE, "3614273667562");
  assert.equal(missStates.length, 1);
  assert.equal(shownResults.length, 0);

  // Async IDB finishes -> onCat auto-runs resolveAndShow(PENDING_CODE)
  resolveIdb({ data: SAMPLE_PC_CAT, source: "idb", idbFailed: false });
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(sb.catLoaded, true);
  assert.equal(sb.PENDING_CODE, null);
  assert.equal(shownResults.length, 1);
  assert.equal(shownResults[0].row.sku, "LE883300");
});

test("CatalogIdb #15 (PR #2): reloadCatalog always applies/writes fresh catalog, keeps catLoaded=true, and IM notModified persists savedAt without rebuilding index", async () => {
  const onCatSrc = extractFunction(ROOT_HTML, "onCat");
  const reloadSrc = extractFunction(ROOT_HTML, "reloadCatalog");
  const applyImSrc = extractFunction(ROOT_HTML, "applyImCache");
  const fetchImSrc = extractFunction(ROOT_HTML, "fetchItemMaster");

  const catWrites = [];
  const imWrites = [];
  const builtCats = [];
  let builtIms = 0;
  let nextCat = SAMPLE_PC_CAT;
  let nextIm = () => Promise.resolve({ ok: true, notModified: true, version: 42, count: 2, updated: SAMPLE_PC_IM.updated, rows: SAMPLE_PC_IM.rows });

  const sb = {
    window: { CatalogCore: { buildItemMasterIndex: () => { builtIms++; return { byKey: {} }; } }, CatalogBackend: { shouldUseFreshImCache } },
    SAMPLE: SAMPLE_PC_CAT,
    META: { count: 2, updated: SAMPLE_PC_CAT.updated, loadedAt: new Date() },
    IM: { loaded: true, loading: false, index: { byKey: {} }, inflight: null, pendingCodes: [] },
    IM_TTL_MS: 6 * 60 * 60 * 1000,
    IM_SB_REVALIDATE_MS: 5 * 60 * 1000,
    CATALOG_BACKEND: "supabase",
    PENDING_CODE: null,
    catLoaded: true,
    reloading: false,
    lastLoadedAt: 0,
    catApplyGen: 1,
    catAppliedFromNet: true,
    lastCatalogCache: SAMPLE_PC_CAT,
    imApplyGen: 1,
    imAppliedFromNet: true,
    lastImCache: SAMPLE_PC_IM,
    location: { search: "" },
    $: () => ({ disabled: false, textContent: "", innerHTML: "" }),
    buildIndex: (d) => builtCats.push(d.updated),
    setReloading: (v) => { sb.reloading = v; },
    setFooter: () => {},
    warmItemMaster: () => {},
    resolveAndShow: () => {},
    startCam: () => {},
    fetchRootSoh: () => {},
    fetchCatalog: () => Promise.resolve(nextCat),
    writeStore: (d) => { catWrites.push(d.updated); return Promise.resolve({ ok: true }); },
    readImStoreAsync: () => Promise.resolve({ data: SAMPLE_PC_IM, source: "idb" }),
    writeImStore: (d) => { imWrites.push({ version: d.version, savedAt: d.savedAt }); return Promise.resolve({ ok: true }); },
    fetchItemMasterSupabase: () => nextIm(),
    fetchItemMasterAppsScript: () => Promise.reject(new Error("no fallback")),
    onCatFail: (e) => { throw e; },
    Date,
  };
  sb.CatalogCore = sb.window.CatalogCore;
  sb.CatalogBackend = sb.window.CatalogBackend;
  vm.createContext(sb);
  vm.runInContext(`${onCatSrc}\n${reloadSrc}\n${applyImSrc}\n${fetchImSrc}`, sb);

  // Same updated+count catalog -> STILL applies & writes to IDB (same-day price changes must never be skipped);
  // IM notModified -> ZERO index rebuild, persists bumped savedAt to IDB, catLoaded stays true
  sb.reloadCatalog();
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(sb.catLoaded, true);
  assert.deepEqual(catWrites, [SAMPLE_PC_CAT.updated], "network catalog must always persist to IDB");
  assert.deepEqual(builtCats, [SAMPLE_PC_CAT.updated], "network catalog must always rebuild index");
  assert.equal(builtIms, 0, "notModified IM must NOT rebuild IM.index when already loaded");
  assert.equal(imWrites.length, 1, "notModified IM must persist bumped savedAt to IDB");
  assert.equal(imWrites[0].version, 42);
  assert.ok(imWrites[0].savedAt > SAMPLE_PC_IM.savedAt);

  // Changed catalog + changed IM -> writes new versions and rebuilds IM.index
  nextCat = { ...SAMPLE_PC_CAT, updated: "2027-01-01T06:00:00Z" };
  nextIm = () => Promise.resolve({ ...SAMPLE_PC_IM, notModified: false, version: 43, updated: "2027-01-01T06:00:00Z" });
  sb.reloadCatalog();
  await new Promise((r) => setTimeout(r, 25));
  assert.deepEqual(catWrites, [SAMPLE_PC_CAT.updated, "2027-01-01T06:00:00Z"]);
  assert.equal(builtIms, 1);
  assert.equal(imWrites.length, 2);
  assert.equal(imWrites[1].version, 43);
  assert.equal(sb.catLoaded, true);
});

test("CatalogIdb #16 (PR #2): Price Check rollback ?catalog=appscript switches IM source in IDB cleanly", async () => {
  const mod = await loadCatalogIdbModule();
  const idb = makeFakeIndexedDb();
  const storage = makeMemStorage();
  const client = mod.createCatalogIdbClient({ idb, timeoutMs: 500 });
  const now = Date.now();

  await mod.writeCatalogCache({
    key: "priceCheck.itemMaster.v1",
    data: { ...SAMPLE_PC_IM, source: "supabase", version: 42, savedAt: now },
    idbClient: client,
    storage,
  });
  const rSb = await mod.readCatalogCache({ key: "priceCheck.itemMaster.v1", idbClient: client, storage });
  assert.equal(shouldUseFreshImCache(rSb.data, "appscript", now + 1000), false, "rollback to appscript must bypass supabase cache");

  await mod.writeCatalogCache({
    key: "priceCheck.itemMaster.v1",
    data: { ...SAMPLE_PC_IM, source: "appscript", version: 0, savedAt: now + 2000 },
    idbClient: client,
    storage,
  });
  const rGas = await mod.readCatalogCache({ key: "priceCheck.itemMaster.v1", idbClient: client, storage });
  assert.equal(rGas.data.source, "appscript");
  assert.equal(extractCachedSupabaseVersion(rGas.data), null);
  assert.equal(shouldUseFreshImCache(rGas.data, "appscript", now + 3000), true);
  assert.equal(shouldUseFreshImCache(rGas.data, "supabase", now + 3000), false);
});

test("CatalogIdb #17 (PR #2): root index.html wires catalog-idb.mjs and keeps SOH_STORE in localStorage", () => {
  assert.match(ROOT_HTML, /<script type="module" src="product-info\/lib\/catalog-idb\.mjs\?v=20270101c"><\/script>/);
  assert.match(ROOT_HTML, /function readStoreAsync\([\s\S]{0,400}?mod\.readCatalogCache/);
  assert.match(ROOT_HTML, /function writeStore\(data\)\{[\s\S]{0,450}?mod\.writeCatalogCache/);
  assert.match(ROOT_HTML, /function readImStoreAsync\([\s\S]{0,400}?mod\.readCatalogCache/);
  assert.match(ROOT_HTML, /function writeImStore\(payload\)\{[\s\S]{0,450}?mod\.writeCatalogCache/);
  assert.match(ROOT_HTML, /function readSohStore\(\)\{\s*try\{\s*var s=localStorage\.getItem\(SOH_STORE\)/);
  assert.match(ROOT_HTML, /function writeSohStore\(payload\)\{\s*try\{localStorage\.setItem\(SOH_STORE/);
});

test("CatalogIdb #18a (PR #2 review): same-day catalog price change updates index & IDB on loadCatalog and reloadCatalog", async () => {
  const mod = await loadCatalogIdbModule();
  const idb = makeFakeIndexedDb();
  const storage = makeMemStorage();
  const client = mod.createCatalogIdbClient({ idb, timeoutMs: 500 });

  const cachedSameDay = {
    count: 2,
    updated: "01/01/2027",
    saved: Date.now() - 60000,
    rows: [
      ["L3720002", "CACHAREL ANAIS ANAIS EDT 50ML", "ANAIS ANAIS EDT", "CACHAREL", "50 ML", 2500, 800, 0.68, "3360374507206", "3360374507206"],
      ["LE883300", "PRADA PARADOXE EDP 90ML", "PARADOXE EDP", "PRADA", "90 ML", 5900, 4720, 0.2, "3614273667562", "3614273667562"],
    ],
  };
  await mod.writeCatalogCache({ key: "priceCheck.catalog.v1", data: cachedSameDay, idbClient: client, storage });

  let netData = {
    count: 2,
    updated: "01/01/2027",
    rows: [
      ["L3720002", "CACHAREL ANAIS ANAIS EDT 50ML", "ANAIS ANAIS EDT", "CACHAREL", "50 ML", 2500, 1999, 0.2004, "3360374507206", "3360374507206"],
      ["LE883300", "PRADA PARADOXE EDP 90ML", "PARADOXE EDP", "PRADA", "90 ML", 5900, 4720, 0.2, "3614273667562", "3614273667562"],
    ],
  };

  const fns = [
    extractOptionalFn(ROOT_HTML, "pcCatalogStampsEqual"),
    extractFunction(ROOT_HTML, "waitForCatalogIdb"),
    extractFunction(ROOT_HTML, "readStore"),
    extractFunction(ROOT_HTML, "readStoreAsync"),
    extractFunction(ROOT_HTML, "writeStore"),
    extractFunction(ROOT_HTML, "unpack"),
    extractFunction(ROOT_HTML, "norm"),
    extractFunction(ROOT_HTML, "addKey"),
    extractFunction(ROOT_HTML, "addBarcodeKeys"),
    extractFunction(ROOT_HTML, "buildIndex"),
    extractFunction(ROOT_HTML, "variants"),
    extractFunction(ROOT_HTML, "findExact"),
    extractFunction(ROOT_HTML, "skuToken"),
    extractFunction(ROOT_HTML, "candidates"),
    extractFunction(ROOT_HTML, "lookup"),
    extractFunction(ROOT_HTML, "onCat"),
    extractFunction(ROOT_HTML, "loadCatalog"),
    extractFunction(ROOT_HTML, "reloadCatalog"),
  ].filter(Boolean).join("\n");

  const catalogIdbBinding = {
    readCatalogCache: (opts) => mod.readCatalogCache({ ...opts, idbClient: client }),
    writeCatalogCache: (opts) => mod.writeCatalogCache({ ...opts, idbClient: client }),
  };

  const sb = {
    window: { CatalogIdb: catalogIdbBinding },
    localStorage: storage,
    STORE: "priceCheck.catalog.v1",
    SAMPLE: cachedSameDay,
    META: { count: 0, updated: "", loadedAt: null },
    INDEX: {},
    CATALOG: [],
    PENDING_CODE: null,
    catLoaded: false,
    reloading: false,
    lastLoadedAt: 0,
    catApplyGen: 0,
    catAppliedFromNet: false,
    lastCatalogCache: null,
    location: { search: "" },
    $: () => ({ disabled: false, textContent: "", innerHTML: "" }),
    setReloading: (v) => { sb.reloading = v; },
    setFooter: () => {},
    warmItemMaster: () => {},
    resolveAndShow: () => {},
    startCam: () => {},
    fetchRootSoh: () => {},
    fetchItemMaster: () => Promise.resolve(null),
    fetchCatalog: () => Promise.resolve(netData),
    onCatFail: (e) => { throw e; },
    Date,
    setTimeout,
    clearTimeout,
    URL,
  };
  vm.createContext(sb);
  vm.runInContext(fns, sb);

  // 1) loadCatalog with same updated date & same count, disc 800 -> 1999
  sb.loadCatalog();
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(sb.catLoaded, true);
  assert.equal(sb.lookup("L3720002").disc, 1999, "loadCatalog must update live index on same-day price change");
  const afterLoad = await mod.readCatalogCache({ key: "priceCheck.catalog.v1", idbClient: client, storage });
  assert.equal(afterLoad.data.rows[0][6], 1999, "loadCatalog must persist same-day price change to IDB");

  // 2) reloadCatalog with same updated date & same count, disc 1999 -> 2499
  netData = {
    count: 2,
    updated: "01/01/2027",
    rows: [
      ["L3720002", "CACHAREL ANAIS ANAIS EDT 50ML", "ANAIS ANAIS EDT", "CACHAREL", "50 ML", 2500, 2499, 0.0004, "3360374507206", "3360374507206"],
      ["LE883300", "PRADA PARADOXE EDP 90ML", "PARADOXE EDP", "PRADA", "90 ML", 5900, 4720, 0.2, "3614273667562", "3614273667562"],
    ],
  };
  sb.reloadCatalog();
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(sb.catLoaded, true, "reloadCatalog must keep catLoaded=true");
  assert.equal(sb.lookup("L3720002").disc, 2499, "reloadCatalog must update live index on same-day price change");
  const afterReload = await mod.readCatalogCache({ key: "priceCheck.catalog.v1", idbClient: client, storage });
  assert.equal(afterReload.data.rows[0][6], 2499, "reloadCatalog must persist same-day price change to IDB");
});

test("CatalogIdb #18b (PR #2 review): IM notModified persists bumped savedAt to IDB without rebuilding IM.index", async () => {
  const mod = await loadCatalogIdbModule();
  const idb = makeFakeIndexedDb();
  const storage = makeMemStorage();
  const client = mod.createCatalogIdbClient({ idb, timeoutMs: 500 });

  const oldTs = Date.now() - 10 * 60 * 1000;
  const seededIm = { ...SAMPLE_PC_IM, source: "supabase", version: 42, savedAt: oldTs };
  await mod.writeCatalogCache({ key: "priceCheck.itemMaster.v1", data: seededIm, idbClient: client, storage });

  let buildCalls = 0;
  const catalogIdbBinding = {
    readCatalogCache: (opts) => mod.readCatalogCache({ ...opts, idbClient: client }),
    writeCatalogCache: (opts) => mod.writeCatalogCache({ ...opts, idbClient: client }),
  };

  const fns = [
    extractOptionalFn(ROOT_HTML, "pcCatalogStampsEqual"),
    extractFunction(ROOT_HTML, "waitForCatalogIdb"),
    extractFunction(ROOT_HTML, "readImStore"),
    extractFunction(ROOT_HTML, "readImStoreAsync"),
    extractFunction(ROOT_HTML, "writeImStore"),
    extractFunction(ROOT_HTML, "applyImCache"),
    extractFunction(ROOT_HTML, "fetchItemMaster"),
  ].filter(Boolean).join("\n");

  const sb = {
    window: {
      CatalogIdb: catalogIdbBinding,
      CatalogCore: { buildItemMasterIndex: () => { buildCalls++; return { byKey: {} }; } },
      CatalogBackend: { shouldUseFreshImCache },
    },
    localStorage: storage,
    IM_STORE: "priceCheck.itemMaster.v1",
    IM: { loaded: true, loading: false, index: { byKey: {} }, inflight: null, pendingCodes: [] },
    IM_TTL_MS: 6 * 60 * 60 * 1000,
    IM_SB_REVALIDATE_MS: 5 * 60 * 1000,
    CATALOG_BACKEND: "supabase",
    imApplyGen: 1,
    imAppliedFromNet: true,
    lastImCache: seededIm,
    fetchItemMasterSupabase: () => Promise.resolve({
      ok: true,
      notModified: true,
      version: 42,
      count: seededIm.count,
      updated: seededIm.updated,
    }),
    fetchItemMasterAppsScript: () => Promise.reject(new Error("no fallback")),
    resolveAndShow: () => {},
    Date,
    setTimeout,
    clearTimeout,
  };
  sb.CatalogCore = sb.window.CatalogCore;
  sb.CatalogBackend = sb.window.CatalogBackend;
  vm.createContext(sb);
  vm.runInContext(fns, sb);

  await sb.fetchItemMaster(true);
  await new Promise((r) => setTimeout(r, 40));

  assert.equal(buildCalls, 0, "notModified IM must NOT rebuild IM.index when already loaded");
  const afterIdb = await mod.readCatalogCache({ key: "priceCheck.itemMaster.v1", idbClient: client, storage });
  assert.ok(afterIdb.data.savedAt > oldTs, `notModified must persist bumped savedAt to IDB (${afterIdb.data.savedAt} > ${oldTs})`);
  assert.equal(shouldUseFreshImCache(afterIdb.data, "supabase", Date.now()), true, "re-reading IDB after notModified must be fresh");
});

test("CatalogIdb #18c (PR #2 review): appscript IM same-day update (version 0, same updated+count) applies & writes to IDB", async () => {
  const mod = await loadCatalogIdbModule();
  const idb = makeFakeIndexedDb();
  const storage = makeMemStorage();
  const client = mod.createCatalogIdbClient({ idb, timeoutMs: 500 });

  const oldRows = [
    ["SKU1", "OLD NAME", "OLD NAME", "BRAND", "50ML", 1000, 800, 0.2, "1111111111111", "1111111111111"],
    ["SKU2", "ITEM TWO", "ITEM TWO", "BRAND", "50ML", 2000, 1600, 0.2, "2222222222222", "2222222222222"],
  ];
  const newRows = [
    ["SKU1", "NEW NAME", "NEW NAME", "BRAND", "50ML", 1000, 950, 0.05, "1111111111111", "1111111111111"],
    ["SKU2", "ITEM TWO", "ITEM TWO", "BRAND", "50ML", 2000, 1600, 0.2, "2222222222222", "2222222222222"],
  ];
  const seededIm = {
    source: "appscript",
    version: 0,
    count: 2,
    updated: "01/01/2027 10:00",
    savedAt: Date.now() - 60000,
    rows: oldRows,
  };
  await mod.writeCatalogCache({ key: "priceCheck.itemMaster.v1", data: seededIm, idbClient: client, storage });

  let builtWithRows = null;
  const catalogIdbBinding = {
    readCatalogCache: (opts) => mod.readCatalogCache({ ...opts, idbClient: client }),
    writeCatalogCache: (opts) => mod.writeCatalogCache({ ...opts, idbClient: client }),
  };

  const fns = [
    extractOptionalFn(ROOT_HTML, "pcCatalogStampsEqual"),
    extractFunction(ROOT_HTML, "waitForCatalogIdb"),
    extractFunction(ROOT_HTML, "readImStore"),
    extractFunction(ROOT_HTML, "readImStoreAsync"),
    extractFunction(ROOT_HTML, "writeImStore"),
    extractFunction(ROOT_HTML, "applyImCache"),
    extractFunction(ROOT_HTML, "fetchItemMaster"),
  ].filter(Boolean).join("\n");

  const sb = {
    window: {
      CatalogIdb: catalogIdbBinding,
      CatalogCore: { buildItemMasterIndex: (rows) => { builtWithRows = rows; return { byKey: {} }; } },
      CatalogBackend: { shouldUseFreshImCache },
    },
    localStorage: storage,
    IM_STORE: "priceCheck.itemMaster.v1",
    IM: { loaded: true, loading: false, index: { byKey: {} }, inflight: null, pendingCodes: [] },
    IM_TTL_MS: 6 * 60 * 60 * 1000,
    IM_SB_REVALIDATE_MS: 5 * 60 * 1000,
    CATALOG_BACKEND: "appscript",
    imApplyGen: 1,
    imAppliedFromNet: true,
    lastImCache: seededIm,
    fetchItemMasterSupabase: () => Promise.reject(new Error("no supabase in appscript mode")),
    fetchItemMasterAppsScript: () => Promise.resolve({
      count: 2,
      updated: "01/01/2027 10:00",
      rows: newRows,
    }),
    resolveAndShow: () => {},
    Date,
    setTimeout,
    clearTimeout,
  };
  sb.CatalogCore = sb.window.CatalogCore;
  sb.CatalogBackend = sb.window.CatalogBackend;
  vm.createContext(sb);
  vm.runInContext(fns, sb);

  await sb.fetchItemMaster(true);
  await new Promise((r) => setTimeout(r, 40));

  assert.ok(builtWithRows, "appscript IM update must rebuild IM.index even when updated+count match");
  assert.equal(builtWithRows[0][1], "NEW NAME");
  const afterIdb = await mod.readCatalogCache({ key: "priceCheck.itemMaster.v1", idbClient: client, storage });
  assert.equal(afterIdb.data.rows[0][1], "NEW NAME", "appscript IM update must persist changed rows to IDB");
});


