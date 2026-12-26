import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  VERSION as CORE_VERSION,
  PACKING_LS_LIST_KEY,
  packingLocalStorageEvictKeys,
  packingMergeOpsQueues,
  packingSeedDeltaPartials,
  packingFlushStartAction,
  packingShouldUseCounterPacked,
} from "../lib/catalog-core.mjs";
import {
  VERSION as BACKEND_VERSION,
  totalsEventMatchesCounter,
  createPackingRealtime,
} from "../lib/packing-backend.mjs";
import { scEnterLockHandleEnter } from "../lib/sc-scan-wedge.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const HTML = readFileSync(join(ROOT, "index.html"), "utf8");

function extractFn(name, nextMarker) {
  const re = new RegExp(`function ${name}\\([\\s\\S]*?(?=${nextMarker})`);
  const m = HTML.match(re);
  assert.ok(m, `Expected function ${name} before ${nextMarker}`);
  return m[0];
}

test("packing-phase3-resilience: VERSION lockstep 20261226g", () => {
  assert.equal(CORE_VERSION, "20261226g");
  assert.equal(BACKEND_VERSION, "20261226g");
  assert.match(HTML, /var APP_VER="20261226g";/);
});

test("H6: PACKING_LS_LIST_KEY eviction order & packingMergeOpsQueues 2-tab + ack safety", () => {
  assert.equal(PACKING_LS_LIST_KEY, "productInfo.pack.list");
  const evicted = packingLocalStorageEvictKeys(
    [
      "productInfo.pack.draft.OLD",
      "productInfo.pack.draft.KEEP",
      "productInfo.pack.list",
      "productInfo.pack.ops.v1",
      "productInfo.cat.v2",
      "productInfo.pack.v1",
    ],
    {
      keepKeys: ["productInfo.pack.v1", "productInfo.pack.ops.v1"],
      keepMirrorKey: "productInfo.pack.draft.KEEP",
    }
  );
  assert.deepEqual(evicted, [
    "productInfo.cat.v2",
    "productInfo.pack.list",
    "productInfo.pack.draft.OLD",
  ]);

  // 2-tab merge preserves Tab 2 op, dedups opId keeping _sent, strips ackedOpIds, drops empty buckets
  const merged = packingMergeOpsQueues(
    [
      {
        boxNo: "PK-1",
        ops: [
          { opId: "op1", deltaQty: 1, sku: "A" },
          { opId: "op-ack", deltaQty: 2, sku: "B" },
        ],
      },
      { boxNo: "PK-EMPTY", ops: [{ opId: "op-ack2", deltaQty: 1, sku: "C" }] },
    ],
    [
      {
        boxNo: "pk-1",
        ops: [
          { opId: "op1", deltaQty: 1, sku: "A", _sent: true },
          { opId: "op2", deltaQty: 3, sku: "D" },
          { opId: "op-ack", deltaQty: 2, sku: "B" },
        ],
      },
      { boxNo: "PK-2", ops: [{ opId: "op3", deltaQty: 1, sku: "E" }] },
    ],
    { "op-ack": 1, "op-ack2": 1 }
  );
  assert.equal(merged.length, 2);
  assert.equal(merged[0].boxNo, "PK-1");
  assert.deepEqual(
    merged[0].ops.map((o) => [o.opId, !!o._sent]),
    [
      ["op1", true],
      ["op2", false],
    ]
  );
  assert.equal(merged[1].boxNo, "PK-2");
  assert.deepEqual(
    merged[1].ops.map((o) => o.opId),
    ["op3"]
  );

  // index.html wiring
  assert.match(HTML, /storageDirty:false,\s*ackedOpIds:\{\}/);
  const loadFn = extractFn("pkLoadOpsQueue", "\\nfunction pkSaveOpsQueue");
  assert.match(loadFn, /if\(PK_DELTA\.storageDirty\)/);
  assert.match(loadFn, /CatalogCore\.packingMergeOpsQueues/);

  const saveFn = extractFn("pkSaveOpsQueue", "\\nfunction pkPendingOpsFor");
  assert.match(saveFn, /localStorage\.removeItem\(PK_OPS_KEY\)/);
  assert.match(saveFn, /PK_DELTA\.storageDirty=false;/);
  assert.match(saveFn, /PK_DELTA\.storageDirty=!ok;/);

  const dropFn = extractFn("pkDropOpsForBox", "\\nfunction pkEnqueueDelta");
  assert.match(dropFn, /pkMarkAckedOpIds\(droppedIds\)/);

  const flushFn = extractFn("pkFlushPackOps", "\\nfunction pkNormalizeServerBox");
  assert.match(flushFn, /pkMarkAckedOpIds\(sentIds\);[\s\S]*?pkLoadOpsQueue\(\);/);
  // Review micro-fix A: pkClearSentFlags clears _sent on live queue bucket ops
  assert.match(flushFn, /function pkClearSentFlags\(\)\{[\s\S]*?curBkt\.ops\.forEach\([\s\S]*?flushIds\[String\(o\.opId\)\][\s\S]*?delete o\._sent;/);
});

test("M2: lifecycle hooks in pkInit, beforeunload pkHasUnsavedWork, visibilitychange/pagehide, and draft restore", () => {
  const unsavedFn = extractFn("pkHasUnsavedWork", "\\nfunction pkEnsurePackConnectivityHooks");
  assert.match(unsavedFn, /if\(pkSaving\|\|PK_DELTA\.flushing\) return true;/);
  assert.match(unsavedFn, /q&&q\.ops&&q\.ops\.length>0/);
  assert.match(unsavedFn, /d&&d\.dirty/);

  const hooksFn = extractFn("pkEnsurePackConnectivityHooks", "\\nfunction pkDropOpsForBox");
  assert.match(hooksFn, /pkFlushAllPendingBuckets\(\)/);
  assert.match(hooksFn, /document\.visibilityState==="hidden"\) flushOnHide\(\)/);
  assert.match(hooksFn, /document\.visibilityState==="visible"\) wake\(\)/);
  assert.match(hooksFn, /window\.addEventListener\("pagehide",\s*flushOnHide\)/);

  const initFn = extractFn("pkInit", "\\nwindow\.__pk=");
  assert.match(initFn, /pkLoad\(\);\s*pkDot\(\);\s*\n\s*pkEnsurePackConnectivityHooks\(\);/);
  assert.match(initFn, /beforeunload[\s\S]*?if\(pkHasUnsavedWork\(\)\)/);

  const restoreFn = extractFn("pkOfferRestoreDraft", "\\nfunction pkHideSnackbarUi");
  assert.match(restoreFn, /restored\.reserving=false;\s*\n\s*delete restored\._reservePromise;/);
  assert.match(restoreFn, /if\(restored\.boxNo&&!pkPendingOpsCount\(restored\.boxNo\)\) restored\.deltaSeeded=false;/);
});

test("M3: packingSeedDeltaPartials overlays pendingOps to avoid double-seeding", () => {
  const local = [
    { k: "S:A", sku: "A", qty: 5, boxSeq: 1 },
    { k: "S:B", sku: "B", qty: 2, boxSeq: 1 },
  ];
  const server = [{ sku: "A", qty: 2, boxSeq: 1 }];
  const pending = [{ opId: "o1", lineKey: "S:A", sku: "A", deltaQty: 3, boxSeq: 1 }];

  // With pendingOps overlaid, A is already 2+3=5 so only unqueued B (+2) is seeded
  const withPending = packingSeedDeltaPartials(local, server, pending);
  assert.deepEqual(
    withPending.map((p) => [p.lineKey, p.deltaQty]),
    [["S:B", 2]]
  );

  // Backwards-compatible 2-arg call still diffs against raw serverLines
  const raw = packingSeedDeltaPartials(local, server);
  assert.deepEqual(
    raw.map((p) => [p.lineKey, p.deltaQty]),
    [
      ["S:A", 3],
      ["S:B", 2],
    ]
  );

  const seedFn = extractFn("pkSeedLocalDeltas", "\\nfunction pkFlushPackOps");
  assert.match(seedFn, /packingSeedDeltaPartials\(b\.lines\|\|\[\],\s*serverLines,\s*pkPendingOpsFor\(b\.boxNo\)\)/);
});

test("H7: rapid USB burst (<120ms) queues scans in Packing on Tab and Enter", () => {
  const first = scEnterLockHandleEnter(1000, 0, "8850001");
  assert.equal(first.proceed, true);
  assert.equal(first.nextLockUntil, 1120);

  const second = scEnterLockHandleEnter(1050, first.nextLockUntil, "8850002");
  assert.equal(second.proceed, false);
  assert.equal(second.enqueue, "8850002");
  assert.equal(second.nextLockUntil, 1120);

  assert.match(HTML, /var pkEnterLockQueue=\[\];/);
  const drainFn = extractFn("pkDrainEnterLockQueue", "\\nfunction scOnDocKeydownWedge");
  assert.match(drainFn, /if\(now<pkEnterLockUntil\)/);
  assert.match(drainFn, /pkScan\(code,\s*true\)/);

  assert.match(HTML, /var pkTabLock=Wt&&Wt\.scEnterLockHandleEnter[\s\S]*?pkEnterLockQueue\.push\(pkTabLock\.enqueue\)/);
  assert.match(HTML, /var pkLock=W&&W\.scEnterLockHandleEnter[\s\S]*?pkEnterLockQueue\.push\(pkLock\.enqueue\)/);
  assert.match(extractFn("openSheet", "\\nfunction closeSheet"), /pkEnterLockQueue=\[\];/);
  assert.match(extractFn("pkShow", "\\n/\\* ---------- home"), /if\(v!=="box"\)\{\s*pkEnterLockQueue=\[\];/);
  assert.match(extractFn("setTab", "\\nfunction camWanted"), /if\(MODE!=="pack"\)\{pkEnterLockQueue=\[\];/);
});

test("H8: reserve/save race guard, cross-box flush wait, and per-box error isolation", () => {
  assert.equal(
    packingFlushStartAction({
      boxNo: "PK-2",
      pendingCount: 1,
      flushing: true,
      flushingBoxNo: "PK-1",
    }),
    "wait"
  );
  assert.equal(
    packingFlushStartAction({
      boxNo: "PK-1",
      pendingCount: 1,
      flushing: true,
      flushingBoxNo: "PK-1",
    }),
    "reuse"
  );
  assert.equal(
    packingFlushStartAction({
      boxNo: "PK-2",
      pendingCount: 1,
      flushing: true,
    }),
    "reuse"
  );

  const reserveFn = extractFn("pkReserve", "\\n/\\* ---------- open box");
  assert.match(reserveFn, /if\(b\.reserving&&b\._reservePromise&&typeof b\._reservePromise\.then==="function"\) return b\._reservePromise;/);
  assert.match(reserveFn, /b\._reservePromise=p;/);
  assert.match(reserveFn, /if\(b\._reservePromise===p\) delete b\._reservePromise;/);
  assert.match(reserveFn, /if\(pkSaving\)\{\s*pkRenderHead\(\);\s*return b\.boxNo;\s*\}/);

  const doSaveFn = extractFn("pkDoSaveBox", "\\nfunction pkSaveBox");
  assert.match(doSaveFn, /var reserveP=\(b\._reservePromise&&typeof b\._reservePromise\.then==="function"&&!b\.boxNo\)\?b\._reservePromise\.catch/);
  const rIdx = doSaveFn.indexOf("reserveP.then(");
  const fIdx = doSaveFn.indexOf("pkFlushPackOpsWithRetry(b.boxNo)");
  assert.ok(rIdx > 0 && fIdx > rIdx, "pkDoSaveBox must wait for reserveP before flushing");

  const flushFn = extractFn("pkFlushPackOps", "\\nfunction pkNormalizeServerBox");
  assert.match(flushFn, /flushingBoxNo:\s*PK_DELTA\.flushingBoxNo\|\|""/);
  assert.match(flushFn, /if\(action==="wait"\)\{/);
  assert.match(flushFn, /pkSetFlushErr\(boxNo,/);
  assert.match(flushFn, /pkScheduleOtherPendingBoxFlush\(boxNo\);/);

  const retryFn = extractFn("pkFlushPackOpsWithRetry", "\\nfunction pkRecoverSaveAfterTimeout");
  assert.match(retryFn, /var err=pkGetFlushErr\(boxNo\);/);
  assert.match(retryFn, /var err=pkGetFlushErr\(boxNo\)\|\|new Error\("network flush"\);/);
});

test("H9: packingShouldUseCounterPacked prevents 2x double-count & pkFetchCounterPacked guards seq", () => {
  assert.equal(
    packingShouldUseCounterPacked(
      { from: "POS 3044", boxNo: "PK-1" },
      { backendOk: true, counter: "pos 3044", exclude: "pk-1" }
    ),
    true
  );
  // Stale exclude="" must NOT merge counter totals with PK-1's local items (would double-count)
  assert.equal(
    packingShouldUseCounterPacked(
      { from: "POS 3044", boxNo: "PK-1" },
      { backendOk: true, counter: "POS 3044", exclude: "" }
    ),
    false
  );
  // Different excluded boxNo must NOT merge
  assert.equal(
    packingShouldUseCounterPacked(
      { from: "POS 3044", boxNo: "PK-2" },
      { backendOk: true, counter: "POS 3044", exclude: "PK-1" }
    ),
    false
  );
  // Unreserved new box (empty boxNo) matches empty exclude
  assert.equal(
    packingShouldUseCounterPacked(
      { from: "POS 3044", boxNo: "" },
      { backendOk: true, counter: "POS 3044", exclude: "" }
    ),
    true
  );

  const mapsFn = extractFn("pkPackedMapsForBox", "\\nfunction pkSohLineHtml");
  assert.match(mapsFn, /CatalogCore\.packingShouldUseCounterPacked\(b,\s*PK_CTR_PACK\)/);

  const fetchFn = extractFn("pkFetchCounterPacked", "\\nfunction pkRefreshCounterPackedUi");
  assert.match(fetchFn, /var reqKey=counter\.toLowerCase\(\)\+"\|"\+excl;/);
  assert.match(fetchFn, /PK_CTR_PACK\.loadingKey===reqKey/);
  assert.match(fetchFn, /var mySeq=\+\+PK_CTR_PACK\.reqSeq;/);
  assert.match(fetchFn, /if\(mySeq!==PK_CTR_PACK\.reqSeq\) return null;/);

  const reserveFn = extractFn("pkReserve", "\\n/\\* ---------- open box");
  assert.match(reserveFn, /pkFetchCounterPacked\(b\.from,\s*b\.boxNo,\s*true\)/);
});

test("L1: totalsEventMatchesCounter checks new, old, and record rows", () => {
  // DELETE where Supabase sets payload.new = {} and populates payload.old
  assert.equal(
    totalsEventMatchesCounter(
      { new: {}, old: { from_counter: "POS 3044" } },
      "pos 3044"
    ),
    true
  );
  // Counter reassignment matches BOTH old counter and new counter
  const movePayload = {
    new: { from_counter: "POS B" },
    old: { from_counter: "POS A" },
  };
  assert.equal(totalsEventMatchesCounter(movePayload, "POS A"), true);
  assert.equal(totalsEventMatchesCounter(movePayload, "POS B"), true);
  assert.equal(totalsEventMatchesCounter(movePayload, "POS C"), false);
  // Fallback payload.record
  assert.equal(
    totalsEventMatchesCounter(
      { new: {}, old: {}, record: { fromCounter: " POS 9999 " } },
      "pos 9999"
    ),
    true
  );
});

test("M4: createPackingRealtime guards post-stop callbacks and recovers dead channels", () => {
  const created = [];
  const removed = [];
  const errors = [];
  const peersSeen = [];
  const boxHits = [];
  const totalsHits = [];

  const client = {
    channel(name) {
      const ch = {
        name,
        handlers: [],
        subCb: null,
        on(type, filter, cb) {
          ch.handlers.push({ type, filter, cb });
          return ch;
        },
        subscribe(cb) {
          ch.subCb = cb;
          return ch;
        },
        presenceState() {
          return { d1: [{ deviceId: "d1", label: "Ann" }] };
        },
        track() {},
        unsubscribe() {},
      };
      created.push(ch);
      return ch;
    },
    removeChannel(ch) {
      removed.push(ch);
    },
  };

  const rt = createPackingRealtime(client, {
    totalsDebounceMs: 0,
    onBoxChange: (p) => boxHits.push(p),
    onTotalsChange: (p) => totalsHits.push(p),
    onPeers: (p) => peersSeen.push(p),
    onChannelError: (kind, status) => errors.push([kind, status]),
  });

  // Presence callbacks firing AFTER stopPresence() must NOT throw null-deref
  const p1 = rt.startPresence("PK-1", { deviceId: "me", label: "Me" });
  rt.stopPresence();
  assert.doesNotThrow(() => p1.handlers[0].cb());
  assert.doesNotThrow(() => p1.subCb("SUBSCRIBED"));
  assert.doesNotThrow(() => p1.subCb("CHANNEL_ERROR"));
  assert.equal(peersSeen.length, 0);
  assert.equal(errors.length, 0);

  // Dead channel status removes channel, clears ref so next start* reconnects, and fires onChannelError
  const b1 = rt.startBox("PK-1");
  b1.subCb("CHANNEL_ERROR");
  assert.deepEqual(errors[0], ["box", "CHANNEL_ERROR"]);
  assert.ok(removed.includes(b1));
  b1.handlers[0].cb({ event: "UPDATE" });
  assert.equal(boxHits.length, 0);
  const b2 = rt.startBox("PK-1");
  assert.notEqual(b2, b1, "startBox must reconnect after CHANNEL_ERROR");

  const t1 = rt.startTotals("POS 3044");
  t1.subCb("TIMED_OUT");
  assert.deepEqual(errors[1], ["totals", "TIMED_OUT"]);
  assert.ok(removed.includes(t1));
  t1.handlers[0].cb({ new: { from_counter: "POS 3044" } });
  assert.equal(totalsHits.length, 0);
  const t2 = rt.startTotals("POS 3044");
  assert.notEqual(t2, t1, "startTotals must reconnect after TIMED_OUT");

  const p2 = rt.startPresence("PK-1", { deviceId: "me", label: "Me" });
  p2.subCb("CLOSED");
  assert.deepEqual(errors[2], ["presence", "CLOSED"]);
  assert.ok(removed.includes(p2));
  const p3 = rt.startPresence("PK-1", { deviceId: "me", label: "Me" });
  assert.notEqual(p3, p2, "startPresence must reconnect after CLOSED");

  rt.stopAll();

  // index.html M4 wiring
  assert.match(extractFn("pkEnsureSupabase", "\\nfunction pkClearSbPeers"), /onChannelError:function\(\)/);
  assert.match(extractFn("pkStartPackPoll", "\\nfunction pkStopPackPoll"), /pkEnsurePackConnectivityHooks\(\);/);
  assert.match(extractFn("setTab", "\\nfunction camWanted"), /pkStopPackPoll\(\)/);
  assert.match(extractFn("pkStopPackPoll", "\\nfunction pkSaveStatusText"), /PK_DELTA\.pollSeq=\(PK_DELTA\.pollSeq\|\|0\)\+1;/);
  assert.match(extractFn("pkPullBoxSync", "\\nfunction pkSchedulePackPoll"), /var myPollSeq=\+\+PK_DELTA\.pollSeq;/);
});

test("L2 + Phase 2 review cleanups: !hasLines rev cap, seed-before-reopened, closeSheet, pkPick trim", () => {
  const applyFn = extractFn("pkApplyServerBox", "\\nfunction pkUpdatePeerBanner");
  const seedIdx = applyFn.indexOf("if(hasLines&&!b.reopened&&b.boxNo&&!b.deltaSeeded) pkSeedLocalDeltas(b, serverBox);");
  const reopenIdx = applyFn.indexOf("if(transitionedToClosed) b.reopened=true;");
  assert.ok(seedIdx > 0 && reopenIdx > seedIdx, "pkSeedLocalDeltas must run before b.reopened=true");
  assert.match(applyFn, /srvRev>locRev\+1[\s\S]*?b\.rev=locRev\+1;/);
  assert.match(applyFn, /if\(!hasLines\)\{[\s\S]*?pkSbSyncDirty=true;\s*\n\s*pkPersist\(\);\s*\n\s*return true;/);

  const closeSheetFn = extractFn("closeSheet", "\\nfunction pkPick");
  assert.match(closeSheetFn, /if\(resume\) pkAfter\(\);\s*\n\s*if\(MODE==="pack"\) pkFlushSupabaseSyncDirty\(\);/);

  const pkPickFn = extractFn("pkPick", "\\nfunction pkUnknown");
  assert.match(pkPickFn, /inSet\[String\(a\.sku\|\|""\)\.trim\(\)\.toUpperCase\(\)\]/);
  assert.match(pkPickFn, /findLine\(b,"S:"\+String\(row\.sku\|\|""\)\.trim\(\)\.toUpperCase\(\)\)/);
});
