import assert from "node:assert/strict";
import { test } from "node:test";
import {
  sessionsListCacheKey,
  sessionsListFingerprint,
  sessionsListChanged,
  filterSessionsLocal,
  readSessionsListCache,
  writeSessionsListCache,
  removeSessionFromListCache,
  upsertSessionInListCache,
  sessionOpenFingerprint,
  shouldApplyServerSession,
  catalogStampsEqual,
  lruTouch,
  createMemorySessionCache,
  sharedListFetch,
  clearListInflightForTests,
  SC_SESSION_LRU_MAX,
} from "../lib/sc-cache.mjs";

function memStorage() {
  var m = Object.create(null);
  return {
    getItem: function (k) {
      return Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null;
    },
    setItem: function (k, v) {
      m[k] = String(v);
    },
    removeItem: function (k) {
      delete m[k];
    },
  };
}

test("sessions list SWR: key + changed detection + local filter", () => {
  assert.equal(sessionsListCacheKey("", 80), "\0" + "80");
  assert.equal(sessionsListCacheKey("  abc ", 80), "abc\0" + "80");
  var a = [
    { sessionNo: "SC-1", totalCounted: 1, sohRows: 10, updated: "t1" },
    { sessionNo: "SC-2", totalCounted: 2, sohRows: 20, updated: "t2" },
  ];
  var b = [
    { sessionNo: "SC-1", totalCounted: 1, sohRows: 10, updated: "t1" },
    { sessionNo: "SC-2", totalCounted: 2, sohRows: 20, updated: "t2" },
  ];
  var c = [
    { sessionNo: "SC-1", totalCounted: 9, sohRows: 10, updated: "t1" },
    { sessionNo: "SC-2", totalCounted: 2, sohRows: 20, updated: "t2" },
  ];
  assert.equal(sessionsListChanged(a, b), false);
  assert.equal(sessionsListChanged(a, c), true);
  assert.ok(sessionsListFingerprint(a).length > 5);

  var filtered = filterSessionsLocal(
    [
      { sessionNo: "SC-260101-001", counterName: "SIAM", countedBy: "Ann" },
      { sessionNo: "SC-260101-002", counterName: "EMQUARTIER", countedBy: "Bee" },
    ],
    "siam"
  );
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].sessionNo, "SC-260101-001");
});

test("sessions list cache: write/read/merge/delete invalidation", () => {
  var ls = memStorage();
  var rows = [
    { sessionNo: "SC-A", totalCounted: 0, sohRows: 0, counterName: "A" },
    { sessionNo: "SC-B", totalCounted: 3, sohRows: 100, counterName: "B" },
  ];
  assert.equal(writeSessionsListCache(ls, "", 80, rows, 1000), true);
  var hit = readSessionsListCache(ls, "", 80);
  assert.ok(hit);
  assert.equal(hit.sessions.length, 2);
  assert.equal(hit.savedAt, 1000);

  upsertSessionInListCache(
    ls,
    { sessionNo: "SC-C", totalCounted: 0, sohRows: 0, counterName: "New" },
    "",
    80
  );
  hit = readSessionsListCache(ls, "", 80);
  assert.equal(hit.sessions[0].sessionNo, "SC-C");
  assert.equal(hit.sessions.length, 3);

  upsertSessionInListCache(ls, { sessionNo: "SC-A", totalCounted: 5, sohRows: 0 }, "", 80);
  hit = readSessionsListCache(ls, "", 80);
  var a = hit.sessions.filter((s) => s.sessionNo === "SC-A")[0];
  assert.equal(a.totalCounted, 5);

  assert.equal(removeSessionFromListCache(ls, "SC-B"), true);
  hit = readSessionsListCache(ls, "", 80);
  assert.equal(
    hit.sessions.some((s) => s.sessionNo === "SC-B"),
    false
  );
  assert.equal(
    hit.sessions.some((s) => s.sessionNo === "SC-A"),
    true
  );
});

test("opened-session LRU max 5 with eviction", async () => {
  assert.equal(SC_SESSION_LRU_MAX, 5);
  var cache = createMemorySessionCache(5);
  for (var i = 1; i <= 5; i++) {
    await cache.put("SC-" + i, {
      session: { sessionNo: "SC-" + i, updated: "u" + i },
      soh: [{ sku: "X", qty: i }],
      lines: [],
    });
  }
  var keys = await cache.keys();
  assert.deepEqual(keys, ["SC-5", "SC-4", "SC-3", "SC-2", "SC-1"]);
  await cache.put("SC-6", {
    session: { sessionNo: "SC-6", updated: "u6" },
    soh: [],
    lines: [],
  });
  keys = await cache.keys();
  assert.equal(keys.length, 5);
  assert.equal(keys[0], "SC-6");
  assert.equal(await cache.get("SC-1"), null);
  assert.ok(await cache.get("SC-5"));

  var touched = lruTouch(["a", "b", "c"], "b", 3);
  assert.deepEqual(touched.order, ["b", "a", "c"]);
  assert.deepEqual(touched.evicted, []);
  touched = lruTouch(["a", "b", "c"], "d", 3);
  assert.deepEqual(touched.order, ["d", "a", "b"]);
  assert.deepEqual(touched.evicted, ["c"]);
});

test("stale server session does not drop unsaved local counts (decision helper)", () => {
  var sess = { sessionNo: "SC-1", updated: "t1", totalCounted: 1 };
  var soh = [{ sku: "A", qty: 2 }];
  var lines = [{ eventId: "e1", sku: "A", qty: 1 }];
  var fp1 = sessionOpenFingerprint(sess, soh, lines);
  var fp2 = sessionOpenFingerprint(
    { sessionNo: "SC-1", updated: "t2", totalCounted: 1 },
    soh,
    lines
  );
  assert.notEqual(fp1, fp2);
  var dec = shouldApplyServerSession({
    sameSessionNo: true,
    fingerprintChanged: true,
    hasUnsavedLocal: true,
  });
  assert.equal(dec.apply, true);
  assert.equal(dec.softUi, true);
  assert.equal(dec.preserveLocalCounts, true);

  var same = shouldApplyServerSession({
    sameSessionNo: true,
    fingerprintChanged: false,
    hasUnsavedLocal: true,
  });
  assert.equal(same.apply, false);
  assert.equal(same.preserveLocalCounts, true);
});

test("delete/create invalidation helpers keep list coherent", () => {
  var ls = memStorage();
  writeSessionsListCache(
    ls,
    "",
    80,
    [
      { sessionNo: "SC-OLD", totalCounted: 1 },
      { sessionNo: "SC-KEEP", totalCounted: 2 },
    ],
    Date.now()
  );
  removeSessionFromListCache(ls, "SC-OLD");
  upsertSessionInListCache(ls, { sessionNo: "SC-NEW", totalCounted: 0, sohRows: 0 }, "", 80);
  var hit = readSessionsListCache(ls, "", 80);
  assert.deepEqual(
    hit.sessions.map((s) => s.sessionNo),
    ["SC-NEW", "SC-KEEP"]
  );
});

test("catalog skip when updated stamp matches", () => {
  assert.equal(
    catalogStampsEqual({ updated: "2026-11-27T10:00:00Z", count: 18069 }, { updated: "2026-11-27T10:00:00Z", count: 18069 }),
    true
  );
  assert.equal(
    catalogStampsEqual({ updated: "2026-11-27T10:00:00Z", count: 18069 }, { updated: "2026-11-27T11:00:00Z", count: 18069 }),
    false
  );
  assert.equal(
    catalogStampsEqual({ updated: "2026-11-27T10:00:00Z", count: 18069 }, { updated: "2026-11-27T10:00:00Z", count: 18070 }),
    false
  );
  assert.equal(catalogStampsEqual(null, { updated: "x" }), false);
  assert.equal(catalogStampsEqual({ updated: "" }, { updated: "" }), false);
});

test("sharedListFetch dedupes in-flight promises", async () => {
  clearListInflightForTests();
  var n = 0;
  function start() {
    n++;
    return new Promise(function (resolve) {
      setTimeout(function () {
        resolve({ ok: true, n: n });
      }, 20);
    });
  }
  var key = "\0" + "80";
  var p1 = sharedListFetch(key, start);
  var p2 = sharedListFetch(key, start);
  assert.equal(p1, p2);
  var r = await p1;
  assert.equal(r.ok, true);
  assert.equal(n, 1);
  var p3 = sharedListFetch(key, start);
  await p3;
  assert.equal(n, 2);
});
