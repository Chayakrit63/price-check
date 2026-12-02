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
  isSessionNotFoundError,
  mergeLinesByEventId,
  lineEventIdSet,
  ackedEventIdsSince,
  filterAliveQueue,
  resolveOpenRefresh,
  readTombstones,
  addTombstone,
  filterTombstonedSessions,
  mergeRecentCreatedSessions,
  raceWithTimeout,
  catalogStampsEqual,
  lruTouch,
  pickNewestSessionCacheRow,
  createMemorySessionCache,
  sharedListFetch,
  clearListInflightForTests,
  SC_SESSION_LRU_MAX,
  SC_TOMBSTONE_TTL_MS,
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
  touched = lruTouch(["a", "b", "c"], "d", 3);
  assert.deepEqual(touched.order, ["d", "a", "b"]);
  assert.deepEqual(touched.evicted, ["c"]);
});

test("pickNewestSessionCacheRow: newest savedAt wins (not key order)", () => {
  assert.equal(pickNewestSessionCacheRow(null), null);
  assert.equal(pickNewestSessionCacheRow([]), null);
  assert.equal(pickNewestSessionCacheRow([{ sessionNo: "x" }]), null);
  var rows = [
    {
      sessionNo: "SC-ZZZ",
      savedAt: 100,
      payload: { session: { sessionNo: "SC-ZZZ" }, soh: [{ sku: "A", qty: 1 }], lines: [] },
    },
    {
      sessionNo: "SC-AAA",
      savedAt: 500,
      payload: { session: { sessionNo: "SC-AAA" }, soh: [{ sku: "B", qty: 2 }], lines: [] },
    },
    {
      sessionNo: "SC-MMM",
      savedAt: 200,
      payload: { session: { sessionNo: "SC-MMM" }, soh: [{ sku: "C", qty: 3 }], lines: [] },
    },
  ];
  var best = pickNewestSessionCacheRow(rows);
  assert.equal(best.sessionNo, "SC-AAA");
  assert.equal(best.payload.soh[0].sku, "B");
});

test("memory session cache list + pickNewest by savedAt", async () => {
  var cache = createMemorySessionCache(5);
  await cache.put("SC-OLD", {
    session: { sessionNo: "SC-OLD" },
    soh: [{ sku: "O", qty: 1 }],
    lines: [],
  });
  await new Promise(function (r) {
    setTimeout(r, 5);
  });
  await cache.put("SC-NEW", {
    session: { sessionNo: "SC-NEW" },
    soh: [{ sku: "N", qty: 9 }],
    lines: [],
  });
  var listed = await cache.list();
  assert.equal(listed.length, 2);
  var newest = pickNewestSessionCacheRow(listed);
  assert.equal(newest.sessionNo, "SC-NEW");
  assert.ok(newest.savedAt >= listed.filter((x) => x.sessionNo === "SC-OLD")[0].savedAt);
});

test("1: stale refresh keeps local lines + local SOH when pending/mutated", () => {
  var serverLines = [{ eventId: "e0", sku: "A", qty: 1 }];
  var localLines = [
    { eventId: "e0", sku: "A", qty: 1 },
    { eventId: "e1", sku: "B", qty: 1 },
    { eventId: "e2", sku: "C", qty: 1 },
    { eventId: "e3", sku: "D", qty: 1 },
    { eventId: "e4", sku: "E", qty: 1 },
    { eventId: "e5", sku: "F", qty: 1 },
  ];
  // e1–e5 scanned after fetch start (not in snap) → keep
  var snap = lineEventIdSet([{ eventId: "e0" }]);
  var merged = mergeLinesByEventId(serverLines, localLines, {
    localEventIdsAtFetch: snap,
    queuedEventIds: {},
  });
  assert.equal(merged.length, 6);

  var localSoh = Array.from({ length: 50 }, (_, i) => ({ sku: "S" + i, qty: 1 }));
  var serverSoh = Array.from({ length: 556 }, (_, i) => ({ sku: "X" + i, qty: 1 }));
  var keep = resolveOpenRefresh({
    openGen: 1,
    currentOpenGen: 1,
    requestedNo: "SC-A",
    currentNo: "SC-A",
    serverSession: { sessionNo: "SC-A", updated: "new" },
    serverLines: serverLines,
    localLines: localLines,
    serverSoh: serverSoh,
    localSoh: localSoh,
    pendingSoh: true,
    localMutAtFetch: 0,
    localMutNow: 5,
    sohMutAtFetch: 0,
    sohMutNow: 1,
    localEventIdsAtFetch: snap,
    queuedEventIds: {},
  });
  assert.equal(keep.apply, true);
  assert.equal(keep.lines.length, 6);
  assert.equal(keep.soh.length, 50);
  assert.equal(keep.keepLocalSoh, true);
});

test("timeout/busy ok:false is not not-found; not found still is", () => {
  assert.equal(isSessionNotFoundError("not found"), true);
  assert.equal(isSessionNotFoundError("Not Found"), true);
  assert.equal(isSessionNotFoundError("Exception: Service timed out: Spreadsheets"), false);
  assert.equal(isSessionNotFoundError("Too many simultaneous invocations"), false);
  assert.equal(isSessionNotFoundError(""), false);
});

test("server-removed line drops when not queued / not added after fetch", () => {
  var server = [{ eventId: "keep", sku: "A", qty: 1 }];
  var local = [
    { eventId: "keep", sku: "A", qty: 1 },
    { eventId: "gone", sku: "B", qty: 1 }, // was on device at fetch start, never queued, server dropped
    { eventId: "new", sku: "C", qty: 1 }, // added after fetch
    { eventId: "queued", sku: "D", qty: 1 }, // still in queue
  ];
  var snap = { keep: 1, gone: 1 };
  var queued = { queued: 1 };
  var merged = mergeLinesByEventId(server, local, {
    localEventIdsAtFetch: snap,
    queuedEventIds: queued,
    queuedEventIdsAtFetch: {},
    ackedEventIds: {},
  });
  var ids = merged.map((l) => l.eventId).sort();
  assert.deepEqual(ids, ["keep", "new", "queued"]);
});

test("stale pull: lines queued at fetch start survive after sync empties the queue", () => {
  // Repro: count 3, hide app (sync + scPull). Sync finishes; stale pull has 0 server lines.
  var server = []; // stale/empty reply
  var local = [
    { eventId: "a", sku: "A", qty: 1 },
    { eventId: "b", sku: "B", qty: 1 },
    { eventId: "c", sku: "C", qty: 1 },
  ];
  var snap = lineEventIdSet(local); // snap after mergeQueue — all 3 in local
  var queuedAtFetch = { a: 1, b: 1, c: 1 };
  var queuedNow = {}; // flush already cleared the queue
  var acked = ackedEventIdsSince({ a: 100, b: 100, c: 100 }, 50);
  var merged = mergeLinesByEventId(server, local, {
    localEventIdsAtFetch: snap,
    queuedEventIdsAtFetch: queuedAtFetch,
    queuedEventIds: queuedNow,
    ackedEventIds: acked,
  });
  assert.equal(merged.length, 3);

  // Same without relying on ack — queuedAtFetch alone must keep them
  var merged2 = mergeLinesByEventId(server, local, {
    localEventIdsAtFetch: snap,
    queuedEventIdsAtFetch: queuedAtFetch,
    queuedEventIds: {},
    ackedEventIds: {},
  });
  assert.equal(merged2.length, 3);
});

test("cached reopen: queued-then-synced lines survive stale open refresh", () => {
  // Repro: 4 queued offline, cached reopen (flush + fetch). Flush wins; server reply still empty.
  var server = [];
  var local = [
    { eventId: "q1", sku: "A", qty: 1 },
    { eventId: "q2", sku: "B", qty: 1 },
    { eventId: "q3", sku: "C", qty: 1 },
    { eventId: "q4", sku: "D", qty: 1 },
  ];
  var snap = lineEventIdSet(local);
  var queuedAtFetch = { q1: 1, q2: 1, q3: 1, q4: 1 };
  var keep = resolveOpenRefresh({
    openGen: 1,
    currentOpenGen: 1,
    requestedNo: "SC-1",
    currentNo: "SC-1",
    serverSession: { sessionNo: "SC-1" },
    serverLines: server,
    localLines: local,
    serverSoh: [],
    localSoh: [],
    pendingSoh: false,
    localMutAtFetch: 0,
    localMutNow: 0,
    sohMutAtFetch: 0,
    sohMutNow: 0,
    localEventIdsAtFetch: snap,
    queuedEventIdsAtFetch: queuedAtFetch,
    queuedEventIds: {},
    ackedEventIds: { q1: 1, q2: 1, q3: 1, q4: 1 },
  });
  assert.equal(keep.apply, true);
  assert.equal(keep.lines.length, 4);
});

test("create openGen bump leaves in-flight open as cache-only", () => {
  // Simulate: open A gen=1 in flight; create bumps to gen=2; resolve sees mismatch
  var ignored = resolveOpenRefresh({
    openGen: 1,
    currentOpenGen: 2,
    requestedNo: "SC-A",
    currentNo: "SC-C",
    serverLines: [{ eventId: "a" }],
    localLines: [],
  });
  assert.equal(ignored.ignore, true);
  assert.equal(ignored.apply, false);
});

test("dead/abandoned queue sessions stop retry", () => {
  var queue = [
    { sessionNo: "SC-DEAD", lines: [{ eventId: "q1", sku: "X", qty: 1 }] },
    { sessionNo: "SC-LIVE", lines: [{ eventId: "q2", sku: "Y", qty: 2 }] },
  ];
  var alive = filterAliveQueue(queue, { "SC-DEAD": 1 });
  assert.equal(alive.length, 1);
  assert.equal(alive[0].sessionNo, "SC-LIVE");
  assert.equal(filterAliveQueue(queue, {}).length, 2);
  assert.equal(filterAliveQueue([{ sessionNo: "SC-DEAD", lines: [] }], {}).length, 0);
});

test("2: other session / stale openGen never switches UI", () => {
  var cross = shouldApplyServerSession({
    sameSessionNo: false,
    fingerprintChanged: true,
  });
  assert.equal(cross.apply, false);
  assert.equal(cross.cacheOnly, true);

  var ignored = resolveOpenRefresh({
    openGen: 1,
    currentOpenGen: 2,
    requestedNo: "SC-A",
    currentNo: "SC-B",
    serverLines: [],
    localLines: [{ eventId: "x" }],
  });
  assert.equal(ignored.ignore, true);
  assert.equal(ignored.apply, false);

  var cacheOnly = resolveOpenRefresh({
    openGen: 2,
    currentOpenGen: 2,
    requestedNo: "SC-A",
    currentNo: "SC-B",
    serverSession: { sessionNo: "SC-A" },
    serverLines: [{ eventId: "s1" }],
    localLines: [],
    serverSoh: [],
    localSoh: [],
    localMutAtFetch: 0,
    localMutNow: 0,
    sohMutAtFetch: 0,
    sohMutNow: 0,
  });
  assert.equal(cacheOnly.apply, false);
  assert.equal(cacheOnly.cacheOnly, true);
});

test("3: tombstone survives in-flight list repaint", () => {
  var ls = memStorage();
  var now = 1_000_000;
  addTombstone(ls, "SC-DEL", now);
  var tombs = readTombstones(ls, now);
  assert.ok(tombs["SC-DEL"]);
  var list = [
    { sessionNo: "SC-DEL", totalCounted: 1 },
    { sessionNo: "SC-KEEP", totalCounted: 2 },
  ];
  var filtered = filterTombstonedSessions(list, tombs, now);
  assert.deepEqual(
    filtered.map((s) => s.sessionNo),
    ["SC-KEEP"]
  );
  // Expired tombstone allowed back
  var later = now + SC_TOMBSTONE_TTL_MS + 1;
  assert.equal(filterTombstonedSessions(list, readTombstones(ls, later), later).length, 2);
});

test("4: not-found path helpers — tombstone + list eviction", () => {
  var ls = memStorage();
  writeSessionsListCache(
    ls,
    "",
    80,
    [
      { sessionNo: "SC-GONE", totalCounted: 1 },
      { sessionNo: "SC-OK", totalCounted: 2 },
    ],
    Date.now()
  );
  addTombstone(ls, "SC-GONE");
  removeSessionFromListCache(ls, "SC-GONE");
  var hit = readSessionsListCache(ls, "", 80);
  var painted = filterTombstonedSessions(hit.sessions, readTombstones(ls), Date.now());
  assert.equal(
    painted.some((s) => s.sessionNo === "SC-GONE"),
    false
  );
  assert.ok(painted.some((s) => s.sessionNo === "SC-OK"));
});

test("5: IDB hang falls back via raceWithTimeout", async () => {
  var hang = new Promise(function () {}); // never resolves
  var t0 = Date.now();
  var v = await raceWithTimeout(hang, 50, null);
  assert.equal(v, null);
  assert.ok(Date.now() - t0 < 400);
  var fast = await raceWithTimeout(Promise.resolve({ ok: 1 }), 800, null);
  assert.deepEqual(fast, { ok: 1 });
});

test("7: force:true starts a fresh sharedListFetch", async () => {
  clearListInflightForTests();
  var n = 0;
  function start() {
    var id = ++n;
    return new Promise(function (resolve) {
      setTimeout(function () {
        resolve({ n: id });
      }, 30);
    });
  }
  var key = "force-key";
  var p1 = sharedListFetch(key, start);
  var pForce = sharedListFetch(key, start, { force: true });
  assert.notEqual(p1, pForce);
  var r1 = await p1;
  var r2 = await pForce;
  assert.equal(r1.n, 1);
  assert.equal(r2.n, 2);
  assert.equal(n, 2);
});

test("created sessions merge into older in-flight list", () => {
  var server = [{ sessionNo: "SC-OLD", totalCounted: 1 }];
  var created = [
    {
      session: { sessionNo: "SC-NEW", totalCounted: 0 },
      createdAt: Date.now(),
    },
  ];
  var merged = mergeRecentCreatedSessions(server, created, Date.now(), 5 * 60 * 1000);
  assert.equal(merged[0].sessionNo, "SC-NEW");
  assert.equal(merged.length, 2);
});

test("same-session soft refresh decision + fingerprint helper", () => {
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
  });
  assert.equal(dec.apply, true);
  assert.equal(dec.softUi, true);
  assert.equal(dec.cacheOnly, false);
});

test("catalog skip when updated stamp matches", () => {
  assert.equal(
    catalogStampsEqual(
      { updated: "2026-11-27T10:00:00Z", count: 18069 },
      { updated: "2026-11-27T10:00:00Z", count: 18069 }
    ),
    true
  );
  assert.equal(
    catalogStampsEqual(
      { updated: "2026-11-27T10:00:00Z", count: 18069 },
      { updated: "2026-11-27T11:00:00Z", count: 18069 }
    ),
    false
  );
  assert.equal(catalogStampsEqual(null, { updated: "x" }), false);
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
