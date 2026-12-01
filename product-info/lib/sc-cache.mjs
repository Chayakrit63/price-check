/**
 * Stock Count client cache: sessions list SWR (localStorage) + opened-session LRU (IndexedDB).
 * Pure helpers are Node-testable; browser wires window.ScCache.
 */
export var SC_LIST_STORE_KEY = "productInfo.sc.sessions.v1";
export var SC_SESSION_DB_NAME = "productInfo.sc.open.v1";
export var SC_SESSION_STORE = "sessions";
export var SC_SESSION_LRU_MAX = 5;
export var SC_LIST_DEFAULT_LIMIT = 80;

export function sessionsListCacheKey(q, limit) {
  return String(q == null ? "" : q).trim() + "\0" + String(limit == null ? SC_LIST_DEFAULT_LIMIT : limit);
}

export function sessionsListFingerprint(sessions) {
  return (sessions || [])
    .map(function (s) {
      s = s || {};
      return [
        s.sessionNo || "",
        s.updated || s.updatedAt || s.modifiedAt || "",
        s.totalCounted == null ? "" : s.totalCounted,
        s.sohRows == null ? "" : s.sohRows,
        s.counterName || "",
        s.countedBy || "",
        s.countDate || "",
      ].join(":");
    })
    .join("|");
}

export function sessionsListChanged(a, b) {
  return sessionsListFingerprint(a) !== sessionsListFingerprint(b);
}

export function filterSessionsLocal(sessions, q) {
  var list = Array.isArray(sessions) ? sessions : [];
  var needle = String(q || "")
    .trim()
    .toLowerCase();
  if (!needle) return list.slice();
  return list.filter(function (s) {
    s = s || {};
    var hay = [s.sessionNo, s.counterCode, s.counterName, s.countedBy, s.countDate]
      .join(" ")
      .toLowerCase();
    return hay.indexOf(needle) >= 0;
  });
}

export function readSessionsListCache(storage, q, limit) {
  storage = storage || (typeof localStorage !== "undefined" ? localStorage : null);
  if (!storage) return null;
  try {
    var raw = storage.getItem(SC_LIST_STORE_KEY);
    if (!raw) return null;
    var bag = JSON.parse(raw);
    if (!bag || typeof bag !== "object") return null;
    var key = sessionsListCacheKey(q, limit);
    var hit = bag[key];
    if (!hit || !Array.isArray(hit.sessions)) return null;
    return {
      sessions: hit.sessions,
      savedAt: hit.savedAt || 0,
      key: key,
    };
  } catch (e) {
    return null;
  }
}

export function writeSessionsListCache(storage, q, limit, sessions, savedAt) {
  storage = storage || (typeof localStorage !== "undefined" ? localStorage : null);
  if (!storage) return false;
  try {
    var bag = {};
    try {
      bag = JSON.parse(storage.getItem(SC_LIST_STORE_KEY) || "{}") || {};
    } catch (e0) {
      bag = {};
    }
    var key = sessionsListCacheKey(q, limit);
    bag[key] = {
      sessions: Array.isArray(sessions) ? sessions : [],
      savedAt: savedAt || Date.now(),
    };
    // Keep at most ~12 query variants
    var keys = Object.keys(bag);
    if (keys.length > 12) {
      keys
        .map(function (k) {
          return { k: k, t: (bag[k] && bag[k].savedAt) || 0 };
        })
        .sort(function (a, b) {
          return a.t - b.t;
        })
        .slice(0, keys.length - 12)
        .forEach(function (x) {
          delete bag[x.k];
        });
    }
    storage.setItem(SC_LIST_STORE_KEY, JSON.stringify(bag));
    return true;
  } catch (e) {
    return false;
  }
}

export function removeSessionFromListCache(storage, sessionNo) {
  storage = storage || (typeof localStorage !== "undefined" ? localStorage : null);
  if (!storage || !sessionNo) return false;
  try {
    var bag = JSON.parse(storage.getItem(SC_LIST_STORE_KEY) || "{}") || {};
    var changed = false;
    Object.keys(bag).forEach(function (k) {
      var hit = bag[k];
      if (!hit || !Array.isArray(hit.sessions)) return;
      var next = hit.sessions.filter(function (s) {
        return String((s && s.sessionNo) || "") !== String(sessionNo);
      });
      if (next.length !== hit.sessions.length) {
        hit.sessions = next;
        hit.savedAt = Date.now();
        changed = true;
      }
    });
    if (changed) storage.setItem(SC_LIST_STORE_KEY, JSON.stringify(bag));
    return changed;
  } catch (e) {
    return false;
  }
}

export function upsertSessionInListCache(storage, sessionSummary, q, limit) {
  storage = storage || (typeof localStorage !== "undefined" ? localStorage : null);
  if (!storage || !sessionSummary || !sessionSummary.sessionNo) return false;
  try {
    var bag = JSON.parse(storage.getItem(SC_LIST_STORE_KEY) || "{}") || {};
    var key = sessionsListCacheKey(q == null ? "" : q, limit == null ? SC_LIST_DEFAULT_LIMIT : limit);
    var hit = bag[key] || { sessions: [], savedAt: 0 };
    var list = Array.isArray(hit.sessions) ? hit.sessions.slice() : [];
    var no = String(sessionSummary.sessionNo);
    var ix = -1;
    for (var i = 0; i < list.length; i++) {
      if (String((list[i] && list[i].sessionNo) || "") === no) {
        ix = i;
        break;
      }
    }
    if (ix >= 0) list[ix] = Object.assign({}, list[ix], sessionSummary);
    else list.unshift(sessionSummary);
    hit.sessions = list;
    hit.savedAt = Date.now();
    bag[key] = hit;
    storage.setItem(SC_LIST_STORE_KEY, JSON.stringify(bag));
    return true;
  } catch (e) {
    return false;
  }
}

export function sessionOpenFingerprint(session, soh, lines) {
  var s = session || {};
  return [
    s.sessionNo || "",
    s.updated || s.updatedAt || s.modifiedAt || s.sohAsOf || "",
    Array.isArray(soh) ? soh.length : s.sohRows == null ? "" : s.sohRows,
    Array.isArray(lines) ? lines.length : s.totalCounted == null ? "" : s.totalCounted,
    s.totalCounted == null ? "" : s.totalCounted,
    s.sohRows == null ? "" : s.sohRows,
    s.sohFile || "",
  ].join("|");
}

/**
 * Decide whether a background session fetch should replace the open view.
 * Never discards unsaved local counts — caller must merge queue after apply.
 */
export function shouldApplyServerSession(opts) {
  opts = opts || {};
  var sameNo = !!opts.sameSessionNo;
  var fpChanged = !!opts.fingerprintChanged;
  if (!sameNo) {
    return { apply: true, softUi: false, preserveLocalCounts: true };
  }
  if (!fpChanged) {
    return { apply: false, softUi: true, preserveLocalCounts: true };
  }
  // Server copy differs — refresh data but keep soft UI (no scroll/focus reset) + merge queue
  return {
    apply: true,
    softUi: true,
    preserveLocalCounts: true,
    hasUnsavedLocal: !!opts.hasUnsavedLocal,
  };
}

export function catalogStampsEqual(cached, fresh) {
  if (!cached || !fresh) return false;
  var cu = String(cached.updated || "");
  var fu = String(fresh.updated || "");
  if (!cu || !fu || cu !== fu) return false;
  var cc = Number(cached.count);
  var fc = Number(fresh.count);
  if (isFinite(cc) && isFinite(fc) && cc !== fc) return false;
  return true;
}

export function lruTouch(order, key, max) {
  max = max == null ? SC_SESSION_LRU_MAX : max;
  var next = (order || []).filter(function (k) {
    return k !== key;
  });
  next.unshift(key);
  var evicted = [];
  while (next.length > max) evicted.push(next.pop());
  return { order: next, evicted: evicted };
}

/** In-memory session payload cache (tests + IDB fallback). */
export function createMemorySessionCache(max) {
  max = max == null ? SC_SESSION_LRU_MAX : max;
  var map = Object.create(null);
  var order = [];
  return {
    kind: "memory",
    get: function (sessionNo) {
      var k = String(sessionNo || "");
      if (!k || !map[k]) return Promise.resolve(null);
      var touched = lruTouch(order, k, max);
      order = touched.order;
      return Promise.resolve(map[k]);
    },
    put: function (sessionNo, payload) {
      var k = String(sessionNo || "");
      if (!k || !payload) return Promise.resolve(false);
      map[k] = {
        sessionNo: k,
        savedAt: Date.now(),
        fingerprint: sessionOpenFingerprint(payload.session, payload.soh, payload.lines),
        payload: {
          session: payload.session || null,
          soh: payload.soh || [],
          lines: payload.lines || [],
        },
      };
      var touched = lruTouch(order, k, max);
      order = touched.order;
      touched.evicted.forEach(function (ek) {
        delete map[ek];
      });
      return Promise.resolve(true);
    },
    remove: function (sessionNo) {
      var k = String(sessionNo || "");
      if (!k) return Promise.resolve(false);
      var had = !!map[k];
      delete map[k];
      order = order.filter(function (x) {
        return x !== k;
      });
      return Promise.resolve(had);
    },
    keys: function () {
      return Promise.resolve(order.slice());
    },
    clear: function () {
      map = Object.create(null);
      order = [];
      return Promise.resolve(true);
    },
  };
}

function idbReq(req) {
  return new Promise(function (resolve, reject) {
    req.onsuccess = function () {
      resolve(req.result);
    };
    req.onerror = function () {
      reject(req.error || new Error("idb"));
    };
  });
}

function openSessionIdb() {
  if (typeof indexedDB === "undefined") return Promise.reject(new Error("no idb"));
  return new Promise(function (resolve, reject) {
    var req = indexedDB.open(SC_SESSION_DB_NAME, 1);
    req.onupgradeneeded = function () {
      var db = req.result;
      if (!db.objectStoreNames.contains(SC_SESSION_STORE)) {
        db.createObjectStore(SC_SESSION_STORE, { keyPath: "sessionNo" });
      }
      if (!db.objectStoreNames.contains("meta")) {
        db.createObjectStore("meta", { keyPath: "id" });
      }
    };
    req.onsuccess = function () {
      resolve(req.result);
    };
    req.onerror = function () {
      reject(req.error || new Error("idb open"));
    };
  });
}

export function createIdbSessionCache(max) {
  max = max == null ? SC_SESSION_LRU_MAX : max;
  var dbP = openSessionIdb();
  function withStore(mode, fn) {
    return dbP.then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction([SC_SESSION_STORE, "meta"], mode);
        var store = tx.objectStore(SC_SESSION_STORE);
        var meta = tx.objectStore("meta");
        Promise.resolve(fn(store, meta))
          .then(function (v) {
            tx.oncomplete = function () {
              resolve(v);
            };
            tx.onerror = function () {
              reject(tx.error || new Error("idb tx"));
            };
          })
          .catch(reject);
      });
    });
  }
  function readOrder(meta) {
    return idbReq(meta.get("lru")).then(function (row) {
      return (row && Array.isArray(row.order) ? row.order : []).slice();
    });
  }
  function writeOrder(meta, order) {
    return idbReq(meta.put({ id: "lru", order: order || [] }));
  }
  return {
    kind: "idb",
    get: function (sessionNo) {
      var k = String(sessionNo || "");
      if (!k) return Promise.resolve(null);
      return withStore("readwrite", function (store, meta) {
        return idbReq(store.get(k)).then(function (row) {
          if (!row) return null;
          return readOrder(meta).then(function (order) {
            var touched = lruTouch(order, k, max);
            return writeOrder(meta, touched.order).then(function () {
              return row;
            });
          });
        });
      }).catch(function () {
        return null;
      });
    },
    put: function (sessionNo, payload) {
      var k = String(sessionNo || "");
      if (!k || !payload) return Promise.resolve(false);
      var row = {
        sessionNo: k,
        savedAt: Date.now(),
        fingerprint: sessionOpenFingerprint(payload.session, payload.soh, payload.lines),
        payload: {
          session: payload.session || null,
          soh: payload.soh || [],
          lines: payload.lines || [],
        },
      };
      return withStore("readwrite", function (store, meta) {
        return idbReq(store.put(row)).then(function () {
          return readOrder(meta).then(function (order) {
            var touched = lruTouch(order, k, max);
            var chain = Promise.resolve();
            touched.evicted.forEach(function (ek) {
              chain = chain.then(function () {
                return idbReq(store.delete(ek));
              });
            });
            return chain.then(function () {
              return writeOrder(meta, touched.order);
            });
          });
        });
      })
        .then(function () {
          return true;
        })
        .catch(function () {
          return false;
        });
    },
    remove: function (sessionNo) {
      var k = String(sessionNo || "");
      if (!k) return Promise.resolve(false);
      return withStore("readwrite", function (store, meta) {
        return idbReq(store.delete(k)).then(function () {
          return readOrder(meta).then(function (order) {
            return writeOrder(
              meta,
              order.filter(function (x) {
                return x !== k;
              })
            );
          });
        });
      })
        .then(function () {
          return true;
        })
        .catch(function () {
          return false;
        });
    },
    keys: function () {
      return withStore("readonly", function (store, meta) {
        return readOrder(meta);
      }).catch(function () {
        return [];
      });
    },
    clear: function () {
      return withStore("readwrite", function (store, meta) {
        return idbReq(store.clear()).then(function () {
          return writeOrder(meta, []);
        });
      })
        .then(function () {
          return true;
        })
        .catch(function () {
          return false;
        });
    },
  };
}

var _sessionCache = null;
export function getSessionPayloadCache() {
  if (_sessionCache) return _sessionCache;
  try {
    if (typeof indexedDB !== "undefined") {
      _sessionCache = createIdbSessionCache(SC_SESSION_LRU_MAX);
      // Probe open once; fall back to memory if IDB fails later
      return _sessionCache;
    }
  } catch (e) {}
  _sessionCache = createMemorySessionCache(SC_SESSION_LRU_MAX);
  return _sessionCache;
}

export function setSessionPayloadCacheForTests(cache) {
  _sessionCache = cache || null;
}

/** Shared in-flight map for sessions list fetches (key → Promise). */
var _listInflight = Object.create(null);
export function sharedListFetch(key, startFetch) {
  key = String(key || "");
  if (_listInflight[key]) return _listInflight[key];
  var p = Promise.resolve()
    .then(startFetch)
    .then(
      function (v) {
        delete _listInflight[key];
        return v;
      },
      function (err) {
        delete _listInflight[key];
        throw err;
      }
    );
  _listInflight[key] = p;
  return p;
}

export function clearListInflightForTests() {
  _listInflight = Object.create(null);
}

export function formatListStatus(opts) {
  opts = opts || {};
  if (opts.error) return { text: opts.error, kind: "err" };
  if (opts.updating) return { text: "กำลังอัปเดต…", kind: "upd" };
  if (opts.savedAt) {
    try {
      var d = new Date(opts.savedAt);
      if (!isNaN(d.getTime())) {
        var hh = String(d.getHours()).padStart(2, "0");
        var mm = String(d.getMinutes()).padStart(2, "0");
        return { text: "อัปเดตล่าสุด " + hh + ":" + mm, kind: "ok" };
      }
    } catch (e) {}
  }
  return { text: "", kind: "" };
}

var api = {
  SC_LIST_STORE_KEY: SC_LIST_STORE_KEY,
  SC_SESSION_LRU_MAX: SC_SESSION_LRU_MAX,
  SC_LIST_DEFAULT_LIMIT: SC_LIST_DEFAULT_LIMIT,
  sessionsListCacheKey: sessionsListCacheKey,
  sessionsListFingerprint: sessionsListFingerprint,
  sessionsListChanged: sessionsListChanged,
  filterSessionsLocal: filterSessionsLocal,
  readSessionsListCache: readSessionsListCache,
  writeSessionsListCache: writeSessionsListCache,
  removeSessionFromListCache: removeSessionFromListCache,
  upsertSessionInListCache: upsertSessionInListCache,
  sessionOpenFingerprint: sessionOpenFingerprint,
  shouldApplyServerSession: shouldApplyServerSession,
  catalogStampsEqual: catalogStampsEqual,
  lruTouch: lruTouch,
  createMemorySessionCache: createMemorySessionCache,
  createIdbSessionCache: createIdbSessionCache,
  getSessionPayloadCache: getSessionPayloadCache,
  setSessionPayloadCacheForTests: setSessionPayloadCacheForTests,
  sharedListFetch: sharedListFetch,
  clearListInflightForTests: clearListInflightForTests,
  formatListStatus: formatListStatus,
};

if (typeof window !== "undefined") {
  window.ScCache = api;
}

export default api;
