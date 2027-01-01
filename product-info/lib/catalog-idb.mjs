/**
 * Shared IndexedDB cache for catalog payloads (Option B1).
 * Separate database from sc-cache.mjs so Stock Count backend switches never clear catalogs.
 * Stores structured-clone JS objects (no JSON.stringify/JSON.parse on main thread).
 * Bump VERSION with APP_VER in index.html.
 */
export var VERSION = "20270101c";
export var CATALOG_IDB_NAME = "priceCheck.catalog.idb.v1";
export var CATALOG_IDB_STORE = "catalogs";
export var CATALOG_IDB_TIMEOUT_MS = 1500;
export var CATALOG_IDB_MODULE_WAIT_MS = 600;

/**
 * Normalize a catalog payload into the cache record shape.
 * Returns null if rows are missing or empty.
 */
export function normalizeCatalogCacheRecord(data) {
  if (!data || !Array.isArray(data.rows) || !data.rows.length) return null;
  var ver = Number(data.version);
  var cnt = Number(data.count);
  var savedRaw = Number(data.saved);
  var savedAtRaw = Number(data.savedAt);
  var hasSavedAt = isFinite(savedAtRaw) && savedAtRaw > 0;
  var ts =
    isFinite(savedRaw) && savedRaw > 0
      ? savedRaw
      : hasSavedAt
        ? savedAtRaw
        : Date.now();
  var out = {
    source: String(data.source || ""),
    version: isFinite(ver) && ver > 0 ? Math.floor(ver) : 0,
    count: isFinite(cnt) && cnt > 0 ? Math.floor(cnt) : data.rows.length,
    rows: data.rows,
    updated: String(data.updated || ""),
    saved: ts,
  };
  if (hasSavedAt) out.savedAt = savedAtRaw;
  return out;
}

function recSavedTs(rec) {
  return (Number(rec && rec.saved) || Number(rec && rec.savedAt) || 0);
}

/**
 * Parse an ISO/date string to ms, or NaN if not parseable.
 */
function parseUpdatedMs(updated) {
  var s = String(updated || "").trim();
  if (!s) return NaN;
  var t = Date.parse(s);
  return isFinite(t) ? t : NaN;
}

/**
 * Returns true when the IDB record is at least as fresh as the legacy localStorage record.
 * Safe to delete the legacy localStorage key only when this returns true OR after
 * writing the newer localStorage copy to IDB completes with tx.oncomplete.
 */
export function isIdbCopyAtLeastAsFresh(idbRec, lsRec) {
  if (!idbRec) return false;
  if (!lsRec) return true;
  var idbSrc = String(idbRec.source || "");
  var lsSrc = String(lsRec.source || "");
  // Same source with positive versions -> compare version directly
  if (idbSrc === lsSrc && idbRec.version > 0 && lsRec.version > 0) {
    if (idbRec.version !== lsRec.version) return idbRec.version > lsRec.version;
    if (idbRec.updated && lsRec.updated && idbRec.updated !== lsRec.updated) {
      var u1 = parseUpdatedMs(idbRec.updated);
      var u2 = parseUpdatedMs(lsRec.updated);
      if (isFinite(u1) && isFinite(u2)) return u1 >= u2;
      return idbRec.updated >= lsRec.updated;
    }
    return recSavedTs(idbRec) >= recSavedTs(lsRec);
  }
  // Compare updated timestamp / string when both present
  if (idbRec.updated && lsRec.updated && idbRec.updated !== lsRec.updated) {
    var tIdb = parseUpdatedMs(idbRec.updated);
    var tLs = parseUpdatedMs(lsRec.updated);
    if (isFinite(tIdb) && isFinite(tLs) && tIdb !== tLs) return tIdb > tLs;
    return idbRec.updated > lsRec.updated;
  }
  if (idbRec.updated === lsRec.updated && idbRec.updated) {
    if (idbRec.count !== lsRec.count) {
      return recSavedTs(idbRec) >= recSavedTs(lsRec);
    }
  }
  return recSavedTs(idbRec) >= recSavedTs(lsRec);
}

/**
 * Resolve `promise` or return `fallbackVal` after `ms`. Always clears its timer.
 */
export function raceWithTimeout(promise, ms, fallbackVal) {
  ms = Number(ms) > 0 ? Number(ms) : CATALOG_IDB_TIMEOUT_MS;
  return new Promise(function (resolve) {
    var done = false;
    var timer = setTimeout(function () {
      if (done) return;
      done = true;
      resolve(fallbackVal);
    }, ms);
    Promise.resolve(promise).then(
      function (v) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(v);
      },
      function () {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(fallbackVal);
      }
    );
  });
}

function readLegacyFromStorage(storage, key) {
  if (!storage || typeof storage.getItem !== "function" || !key) return null;
  try {
    var raw = storage.getItem(key);
    if (!raw) return null;
    var parsed = JSON.parse(raw);
    return normalizeCatalogCacheRecord(parsed);
  } catch (e) {
    return null;
  }
}

function removeLegacyFromStorage(storage, key) {
  if (!storage || typeof storage.removeItem !== "function" || !key) return false;
  try {
    storage.removeItem(key);
    return true;
  } catch (e) {
    return false;
  }
}

/**
 * Create an IndexedDB client bound to a specific DB/store (injectable for tests).
 */
export function createCatalogIdbClient(opts) {
  opts = opts || {};
  var idb =
    opts.idb !== undefined
      ? opts.idb
      : typeof indexedDB !== "undefined"
        ? indexedDB
        : null;
  var dbName = String(opts.dbName || CATALOG_IDB_NAME);
  var storeName = String(opts.storeName || CATALOG_IDB_STORE);
  var defaultTimeoutMs =
    Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : CATALOG_IDB_TIMEOUT_MS;
  var dbPromise = null;

  function resetDb() {
    dbPromise = null;
  }

  function open(timeoutMs) {
    if (!idb || typeof idb.open !== "function") {
      return Promise.resolve({ ok: false, db: null, reason: "no-idb" });
    }
    if (!dbPromise) {
      dbPromise = new Promise(function (resolve) {
        var req;
        try {
          req = idb.open(dbName, 1);
        } catch (e) {
          resetDb();
          resolve({ ok: false, db: null, reason: (e && e.name) || "open-throw" });
          return;
        }
        req.onupgradeneeded = function () {
          try {
            var udb = req.result;
            if (udb && udb.objectStoreNames && !udb.objectStoreNames.contains(storeName)) {
              udb.createObjectStore(storeName);
            }
          } catch (e) {}
        };
        req.onsuccess = function () {
          var db = req.result;
          if (!db) {
            resetDb();
            resolve({ ok: false, db: null, reason: "no-db" });
            return;
          }
          try {
            db.onversionchange = function () {
              try {
                db.close();
              } catch (e) {}
              resetDb();
            };
            db.onclose = function () {
              resetDb();
            };
          } catch (e) {}
          resolve({ ok: true, db: db });
        };
        req.onerror = function () {
          var err = req.error;
          resetDb();
          resolve({ ok: false, db: null, reason: (err && err.name) || "open-error" });
        };
        req.onblocked = function () {
          resetDb();
          resolve({ ok: false, db: null, reason: "open-blocked" });
        };
      });
    }
    return raceWithTimeout(dbPromise, timeoutMs || defaultTimeoutMs, {
      ok: false,
      db: null,
      reason: "open-timeout",
    }).then(function (res) {
      if (!res || !res.ok || !res.db) resetDb();
      return res || { ok: false, db: null, reason: "open-failed" };
    });
  }

  function get(key, timeoutMs) {
    var k = String(key || "");
    if (!k) return Promise.resolve({ ok: true, value: null });
    var ms = Number(timeoutMs) > 0 ? Number(timeoutMs) : defaultTimeoutMs;
    var op = open(ms).then(function (openRes) {
      if (!openRes || !openRes.ok || !openRes.db) {
        return { ok: false, value: null, reason: (openRes && openRes.reason) || "open-failed" };
      }
      return new Promise(function (resolve) {
        var settled = false;
        function finish(out) {
          if (settled) return;
          settled = true;
          resolve(out);
        }
        try {
          var tx = openRes.db.transaction([storeName], "readonly");
          var store = tx.objectStore(storeName);
          var req = store.get(k);
          var resultVal = null;
          req.onsuccess = function () {
            resultVal = req.result != null ? req.result : null;
          };
          req.onerror = function () {
            finish({ ok: false, value: null, reason: (req.error && req.error.name) || "get-error" });
          };
          tx.oncomplete = function () {
            finish({ ok: true, value: resultVal });
          };
          tx.onerror = function () {
            finish({ ok: false, value: null, reason: (tx.error && tx.error.name) || "tx-error" });
          };
          tx.onabort = function () {
            finish({ ok: false, value: null, reason: (tx.error && tx.error.name) || "tx-abort" });
          };
        } catch (e) {
          resetDb();
          finish({ ok: false, value: null, reason: (e && e.name) || "tx-throw" });
        }
      });
    });
    return raceWithTimeout(op, ms, { ok: false, value: null, reason: "get-timeout" });
  }

  /**
   * Put record into IDB and resolve true ONLY after tx.oncomplete fires.
   */
  function put(key, record, timeoutMs) {
    var k = String(key || "");
    var rec = normalizeCatalogCacheRecord(record);
    if (!k || !rec) return Promise.resolve(false);
    var ms = Number(timeoutMs) > 0 ? Number(timeoutMs) : defaultTimeoutMs;
    var op = open(ms).then(function (openRes) {
      if (!openRes || !openRes.ok || !openRes.db) return false;
      return new Promise(function (resolve) {
        var settled = false;
        function finish(ok) {
          if (settled) return;
          settled = true;
          resolve(!!ok);
        }
        try {
          var tx = openRes.db.transaction([storeName], "readwrite");
          var store = tx.objectStore(storeName);
          var req = store.put(rec, k);
          req.onerror = function () {
            finish(false);
          };
          tx.oncomplete = function () {
            finish(true);
          };
          tx.onerror = function () {
            finish(false);
          };
          tx.onabort = function () {
            finish(false);
          };
        } catch (e) {
          resetDb();
          finish(false);
        }
      });
    });
    return raceWithTimeout(op, ms, false);
  }

  return {
    dbName: dbName,
    storeName: storeName,
    open: open,
    get: get,
    put: put,
  };
}

var _defaultClient = null;
function defaultClient() {
  if (!_defaultClient) _defaultClient = createCatalogIdbClient();
  return _defaultClient;
}

/**
 * Read catalog cache from IDB with safe fallback to legacy localStorage.
 * - If IDB fails/unavailable/times out: return legacy localStorage data and NEVER delete it.
 * - If IDB is empty and legacy exists: return legacy immediately, migrate in background,
 *   and remove legacy localStorage key ONLY after tx.oncomplete succeeds.
 * - If both exist: keep legacy until IDB copy is verified equal/newer (or newer legacy write completes).
 */
export function readCatalogCache(opts) {
  opts = opts || {};
  var key = String(opts.key || "");
  var client = opts.idbClient || defaultClient();
  var storage =
    opts.storage !== undefined
      ? opts.storage
      : typeof localStorage !== "undefined"
        ? localStorage
        : null;
  var timeoutMs =
    Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : CATALOG_IDB_TIMEOUT_MS;
  var legacy = readLegacyFromStorage(storage, key);

  return client.get(key, timeoutMs).then(function (idbRes) {
    if (!idbRes || !idbRes.ok) {
      return {
        data: legacy,
        source: legacy ? "localStorage" : "none",
        idbFailed: true,
        removedLegacy: false,
        reason: (idbRes && idbRes.reason) || "idb-failed",
        migratePromise: Promise.resolve(false),
      };
    }
    var idbRec = normalizeCatalogCacheRecord(idbRes.value);
    if (idbRec) {
      if (!legacy) {
        return {
          data: idbRec,
          source: "idb",
          idbFailed: false,
          removedLegacy: false,
          migratePromise: Promise.resolve(false),
        };
      }
      if (isIdbCopyAtLeastAsFresh(idbRec, legacy)) {
        var removed = removeLegacyFromStorage(storage, key);
        return {
          data: idbRec,
          source: "idb",
          idbFailed: false,
          removedLegacy: removed,
          migratePromise: Promise.resolve(removed),
        };
      }
      // Legacy localStorage copy is newer than IDB -> write legacy to IDB first, delete only on tx.oncomplete
      var migNewer = client.put(key, legacy, timeoutMs).then(function (ok) {
        if (ok) removeLegacyFromStorage(storage, key);
        return !!ok;
      });
      return {
        data: legacy,
        source: "localStorage",
        idbFailed: false,
        removedLegacy: false,
        migratePromise: migNewer,
      };
    }
    if (legacy) {
      var migEmpty = client.put(key, legacy, timeoutMs).then(function (ok) {
        if (ok) removeLegacyFromStorage(storage, key);
        return !!ok;
      });
      return {
        data: legacy,
        source: "localStorage",
        idbFailed: false,
        removedLegacy: false,
        migratePromise: migEmpty,
      };
    }
    return {
      data: null,
      source: "none",
      idbFailed: false,
      removedLegacy: false,
      migratePromise: Promise.resolve(false),
    };
  });
}

/**
 * Write catalog cache to IDB.
 * Removes legacy localStorage key ONLY when tx.oncomplete confirms write success.
 * On failure, NEVER overwrites localStorage with multi-MB catalog data (protects Packing/SC drafts).
 */
export function writeCatalogCache(opts) {
  opts = opts || {};
  var key = String(opts.key || "");
  var rec = normalizeCatalogCacheRecord(opts.data);
  if (!key || !rec) {
    return Promise.resolve({ ok: false, target: "none", removedLegacy: false });
  }
  var client = opts.idbClient || defaultClient();
  var storage =
    opts.storage !== undefined
      ? opts.storage
      : typeof localStorage !== "undefined"
        ? localStorage
        : null;
  var timeoutMs =
    Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : CATALOG_IDB_TIMEOUT_MS;

  return client.put(key, rec, timeoutMs).then(function (ok) {
    if (!ok) {
      return { ok: false, target: "none", removedLegacy: false };
    }
    var removed = removeLegacyFromStorage(storage, key);
    return { ok: true, target: "idb", removedLegacy: removed };
  });
}

export var CatalogIdb = {
  VERSION: VERSION,
  CATALOG_IDB_NAME: CATALOG_IDB_NAME,
  CATALOG_IDB_STORE: CATALOG_IDB_STORE,
  CATALOG_IDB_TIMEOUT_MS: CATALOG_IDB_TIMEOUT_MS,
  CATALOG_IDB_MODULE_WAIT_MS: CATALOG_IDB_MODULE_WAIT_MS,
  normalizeCatalogCacheRecord: normalizeCatalogCacheRecord,
  isIdbCopyAtLeastAsFresh: isIdbCopyAtLeastAsFresh,
  raceWithTimeout: raceWithTimeout,
  createCatalogIdbClient: createCatalogIdbClient,
  readCatalogCache: readCatalogCache,
  writeCatalogCache: writeCatalogCache,
};

if (typeof window !== "undefined") {
  window.CatalogIdb = CatalogIdb;
}
