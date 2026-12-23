/**
 * Stock Count client cache: sessions list SWR (localStorage) + opened-session LRU (IndexedDB).
 * Pure helpers are Node-testable; browser wires window.ScCache.
 */
export var SC_LIST_STORE_KEY = "productInfo.sc.sessions.v1";
export var SC_SESSION_DB_NAME = "productInfo.sc.open.v1";
export var SC_SESSION_STORE = "sessions";
export var SC_SESSION_LRU_MAX = 5;
export var SC_LIST_DEFAULT_LIMIT = 80;

/** Active store names — switched by Count backend so appscript/supabase caches never mix. */
var activeListStoreKey = SC_LIST_STORE_KEY;
var activeSessionDbName = SC_SESSION_DB_NAME;
var activeTombstoneKey = "productInfo.sc.tombstones.v1";
var _sessionCache = null;

/**
 * Point list/open/tombstone caches at backend-specific keys.
 * Resets the open-session IDB singleton so the next get uses the new DB name.
 */
export function setScCacheStoreNames(opts) {
  opts = opts || {};
  if (opts.listStoreKey) activeListStoreKey = String(opts.listStoreKey);
  if (opts.sessionDbName) activeSessionDbName = String(opts.sessionDbName);
  if (opts.tombstoneKey) activeTombstoneKey = String(opts.tombstoneKey);
  _sessionCache = null;
  return {
    listStoreKey: activeListStoreKey,
    sessionDbName: activeSessionDbName,
    tombstoneKey: activeTombstoneKey,
  };
}

export function getScCacheStoreNames() {
  return {
    listStoreKey: activeListStoreKey,
    sessionDbName: activeSessionDbName,
    tombstoneKey: activeTombstoneKey,
  };
}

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
    var raw = storage.getItem(activeListStoreKey);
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
      bag = JSON.parse(storage.getItem(activeListStoreKey) || "{}") || {};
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
    storage.setItem(activeListStoreKey, JSON.stringify(bag));
    return true;
  } catch (e) {
    return false;
  }
}

export function removeSessionFromListCache(storage, sessionNo) {
  storage = storage || (typeof localStorage !== "undefined" ? localStorage : null);
  if (!storage || !sessionNo) return false;
  try {
    var bag = JSON.parse(storage.getItem(activeListStoreKey) || "{}") || {};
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
    if (changed) storage.setItem(activeListStoreKey, JSON.stringify(bag));
    return changed;
  } catch (e) {
    return false;
  }
}

export function upsertSessionInListCache(storage, sessionSummary, q, limit) {
  storage = storage || (typeof localStorage !== "undefined" ? localStorage : null);
  if (!storage || !sessionSummary || !sessionSummary.sessionNo) return false;
  try {
    var bag = JSON.parse(storage.getItem(activeListStoreKey) || "{}") || {};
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
    storage.setItem(activeListStoreKey, JSON.stringify(bag));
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
 * Different session → cache-only (never switch the UI).
 */
export function shouldApplyServerSession(opts) {
  opts = opts || {};
  var sameNo = !!opts.sameSessionNo;
  var fpChanged = !!opts.fingerprintChanged;
  if (!sameNo) {
    return { apply: false, cacheOnly: true, softUi: true, preserveLocalCounts: true };
  }
  if (!fpChanged) {
    return { apply: false, cacheOnly: false, softUi: true, preserveLocalCounts: true };
  }
  return {
    apply: true,
    cacheOnly: false,
    softUi: true,
    preserveLocalCounts: true,
  };
}

/** True only for getSession's explicit missing-session error (not Apps Script timeouts). */
export function isSessionNotFoundError(err) {
  return String(err == null ? "" : err)
    .trim()
    .toLowerCase() === "not found";
}

/**
 * Union server + local lines by eventId.
 * opts.keepAllLocal — legacy/cache-only: keep every local-only line.
 * Drop a local-only line ONLY when it was already in localEventIdsAtFetch,
 * was NOT queued at fetch start, is not queued now, and was not acked
 * (appendsclines) after the fetch started. Otherwise keep it.
 */
export function mergeLinesByEventId(serverLines, localLines, opts) {
  opts = opts || {};
  var out = [];
  var seen = Object.create(null);
  var queuedNow = opts.queuedEventIds || null;
  var queuedAtFetch = opts.queuedEventIdsAtFetch || null;
  var acked = opts.ackedEventIds || null;
  var snap = opts.localEventIdsAtFetch;
  var keepAllLocal = !!opts.keepAllLocal || snap == null;
  (serverLines || []).forEach(function (l) {
    if (!l) return;
    out.push(l);
    if (l.eventId) seen[String(l.eventId)] = 1;
  });
  (localLines || []).forEach(function (l) {
    if (!l) return;
    if (l.eventId) {
      var id = String(l.eventId);
      if (seen[id]) return;
      if (!keepAllLocal) {
        var inSnap = !!(snap && snap[id]);
        var stillQueued = !!(queuedNow && queuedNow[id]);
        var wasQueuedAtFetch = !!(queuedAtFetch && queuedAtFetch[id]);
        var ackedAfter = !!(acked && acked[id]);
        var addedAfterFetch = !inSnap;
        // Drop only: was present at fetch, never queued then, not queued now, not acked since
        if (inSnap && !stillQueued && !wasQueuedAtFetch && !ackedAfter && !addedAfterFetch) {
          return;
        }
      }
      seen[id] = 1;
      out.push(l);
      return;
    }
    if (keepAllLocal) out.push(l);
  });
  return out;
}

/** eventIds whose ack timestamp is at/after fetchStartedAt. */
export function ackedEventIdsSince(ackedAt, fetchStartedAt) {
  var out = Object.create(null);
  ackedAt = ackedAt || {};
  var t = Number(fetchStartedAt) || 0;
  Object.keys(ackedAt).forEach(function (id) {
    if ((Number(ackedAt[id]) || 0) >= t) out[id] = 1;
  });
  return out;
}

export function lineEventIdSet(lines) {
  var o = Object.create(null);
  (lines || []).forEach(function (l) {
    if (l && l.eventId) o[String(l.eventId)] = 1;
  });
  return o;
}

/** Drop queue buckets for tombstoned/abandoned sessions so flush won't retry them. */
export function filterAliveQueue(queue, deadSessions) {
  deadSessions = deadSessions || {};
  return (queue || []).filter(function (q) {
    if (!q || !q.lines || !q.lines.length) return false;
    return !deadSessions[String(q.sessionNo || "")];
  });
}

/**
 * Resolve a late open/pull refresh against the live UI session.
 * openGen mismatch → ignore; other session → cacheOnly; same session → merge lines + optional keep local SOH.
 */
export function resolveOpenRefresh(opts) {
  opts = opts || {};
  if (opts.openGen != null && opts.currentOpenGen != null && opts.openGen !== opts.currentOpenGen) {
    return { apply: false, cacheOnly: false, ignore: true };
  }
  var req = String(opts.requestedNo || "");
  var cur = String(opts.currentNo || "");
  if (!cur || req !== cur) {
    return { apply: false, cacheOnly: true, softUi: true, ignore: false };
  }
  var mergedLines = mergeLinesByEventId(opts.serverLines, opts.localLines, {
    queuedEventIds: opts.queuedEventIds || null,
    queuedEventIdsAtFetch: opts.queuedEventIdsAtFetch || null,
    ackedEventIds: opts.ackedEventIds || null,
    localEventIdsAtFetch: opts.localEventIdsAtFetch || null,
    keepAllLocal: !!opts.keepAllLocal,
  });
  var mutAfter =
    (opts.localMutNow | 0) > (opts.localMutAtFetch | 0) ||
    (opts.sohMutNow | 0) > (opts.sohMutAtFetch | 0);
  var keepLocalSoh = !!(opts.pendingSoh || (opts.sohMutNow | 0) > (opts.sohMutAtFetch | 0));
  var soh = keepLocalSoh ? opts.localSoh || [] : opts.serverSoh || [];
  return {
    apply: true,
    cacheOnly: false,
    softUi: true,
    ignore: false,
    lines: mergedLines,
    soh: soh,
    keepLocalSoh: keepLocalSoh,
    writeCache: true,
    mutatedAfterFetch: mutAfter,
    cachePayload: {
      session: opts.serverSession || null,
      soh: soh,
      lines: mergedLines,
    },
  };
}

export var SC_TOMBSTONE_KEY = "productInfo.sc.tombstones.v1";
export var SC_TOMBSTONE_TTL_MS = 10 * 60 * 1000;
// activeTombstoneKey declared above with setScCacheStoreNames
export var SC_CREATED_MERGE_MS = 5 * 60 * 1000;

export function readTombstones(storage, now) {
  storage = storage || (typeof localStorage !== "undefined" ? localStorage : null);
  now = now == null ? Date.now() : now;
  if (!storage) return {};
  try {
    var bag = JSON.parse(storage.getItem(activeTombstoneKey) || "{}") || {};
    var out = {};
    var changed = false;
    Object.keys(bag).forEach(function (k) {
      var t = Number(bag[k]) || 0;
      if (!t || now - t > SC_TOMBSTONE_TTL_MS) {
        changed = true;
        return;
      }
      out[k] = t;
    });
    if (changed) {
      try {
        storage.setItem(activeTombstoneKey, JSON.stringify(out));
      } catch (e0) {}
    }
    return out;
  } catch (e) {
    return {};
  }
}

export function addTombstone(storage, sessionNo, now) {
  storage = storage || (typeof localStorage !== "undefined" ? localStorage : null);
  now = now == null ? Date.now() : now;
  var no = String(sessionNo || "");
  if (!storage || !no) return false;
  try {
    var bag = readTombstones(storage, now);
    bag[no] = now;
    storage.setItem(activeTombstoneKey, JSON.stringify(bag));
    return true;
  } catch (e) {
    return false;
  }
}

export function filterTombstonedSessions(sessions, tombstones, now) {
  now = now == null ? Date.now() : now;
  tombstones = tombstones || {};
  return (sessions || []).filter(function (s) {
    var no = String((s && s.sessionNo) || "");
    if (!no) return true;
    var t = tombstones[no];
    if (!t) return true;
    return now - t > SC_TOMBSTONE_TTL_MS;
  });
}

/** Keep locally created sessions (last few minutes) when an older list response omits them. */
export function mergeRecentCreatedSessions(serverList, createdList, now, windowMs) {
  now = now == null ? Date.now() : now;
  windowMs = windowMs == null ? SC_CREATED_MERGE_MS : windowMs;
  var out = Array.isArray(serverList) ? serverList.slice() : [];
  var have = Object.create(null);
  out.forEach(function (s) {
    if (s && s.sessionNo) have[String(s.sessionNo)] = 1;
  });
  (createdList || []).forEach(function (c) {
    if (!c || !c.session || !c.session.sessionNo) return;
    if (now - (c.createdAt || 0) > windowMs) return;
    var no = String(c.session.sessionNo);
    if (have[no]) return;
    have[no] = 1;
    out.unshift(c.session);
  });
  return out;
}

/** Resolve promise or fallback after ms (IDB hang → network). */
export function raceWithTimeout(promise, ms, fallbackValue) {
  ms = ms == null ? 800 : ms;
  return new Promise(function (resolve) {
    var done = false;
    var timer = setTimeout(function () {
      if (done) return;
      done = true;
      resolve(fallbackValue);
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
        resolve(fallbackValue);
      }
    );
  });
}

export function catalogStampsEqual(cached, fresh) {
  if (!cached || !fresh) return false;
  if (fresh.notModified === true && Array.isArray(cached.rows) && cached.rows.length > 0) {
    return true;
  }
  if (
    cached.source === "supabase" &&
    fresh.source === "supabase" &&
    Number(cached.version) > 0 &&
    Number(fresh.version) > 0
  ) {
    if (Number(cached.version) !== Number(fresh.version)) return false;
    var cvc = Number(cached.count);
    var fvc = Number(fresh.count);
    if (isFinite(cvc) && isFinite(fvc) && cvc !== fvc) return false;
    return true;
  }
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

/**
 * Pick the session-cache row with the newest savedAt (most recently written/opened).
 * Does not trust key order (IDB key cursors are lexical; LRU order may be missing).
 */
export function pickNewestSessionCacheRow(rows) {
  var best = null;
  var bestT = -1;
  (rows || []).forEach(function (row) {
    if (!row || !row.payload) return;
    var t = Number(row.savedAt);
    if (!isFinite(t)) t = 0;
    if (!best || t > bestT) {
      best = row;
      bestT = t;
    }
  });
  return best;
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
    /** All cached rows without touching LRU order. */
    list: function () {
      return Promise.resolve(
        Object.keys(map).map(function (k) {
          return map[k];
        })
      );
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
    var req = indexedDB.open(activeSessionDbName, 1);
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
    /** All cached rows without touching LRU order (getAll — not key order). */
    list: function () {
      return withStore("readonly", function (store) {
        return idbReq(store.getAll());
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

/** Shared in-flight map for sessions list fetches (key → Promise). force:true starts a fresh request. */
var _listInflight = Object.create(null);
export function sharedListFetch(key, startFetch, opts) {
  key = String(key || "");
  opts = opts || {};
  if (opts.force) delete _listInflight[key];
  else if (_listInflight[key]) return _listInflight[key];
  var p = Promise.resolve()
    .then(startFetch)
    .then(
      function (v) {
        if (_listInflight[key] === p) delete _listInflight[key];
        return v;
      },
      function (err) {
        if (_listInflight[key] === p) delete _listInflight[key];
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
  SC_TOMBSTONE_KEY: SC_TOMBSTONE_KEY,
  SC_TOMBSTONE_TTL_MS: SC_TOMBSTONE_TTL_MS,
  SC_SESSION_LRU_MAX: SC_SESSION_LRU_MAX,
  SC_LIST_DEFAULT_LIMIT: SC_LIST_DEFAULT_LIMIT,
  setScCacheStoreNames: setScCacheStoreNames,
  getScCacheStoreNames: getScCacheStoreNames,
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
  isSessionNotFoundError: isSessionNotFoundError,
  mergeLinesByEventId: mergeLinesByEventId,
  lineEventIdSet: lineEventIdSet,
  ackedEventIdsSince: ackedEventIdsSince,
  filterAliveQueue: filterAliveQueue,
  resolveOpenRefresh: resolveOpenRefresh,
  readTombstones: readTombstones,
  addTombstone: addTombstone,
  filterTombstonedSessions: filterTombstonedSessions,
  mergeRecentCreatedSessions: mergeRecentCreatedSessions,
  raceWithTimeout: raceWithTimeout,
  catalogStampsEqual: catalogStampsEqual,
  lruTouch: lruTouch,
  pickNewestSessionCacheRow: pickNewestSessionCacheRow,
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
