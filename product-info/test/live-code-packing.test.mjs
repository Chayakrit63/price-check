import test from "node:test";
import assert from "node:assert/strict";
import { loadLivePacking } from "./live-code-harness.mjs";

function save(ctx, boxNo, lines, opts) {
  opts = opts || {};
  return ctx.saveBox(
    {
      boxNo: boxNo || "",
      shipTo: opts.shipTo || "WH",
      from: opts.from || "POS 3044",
      packedBy: opts.packedBy || "Ann",
      clientId: opts.clientId || "",
      createdTs: opts.createdTs || Date.now(),
      boxCount: 1,
      lines: lines,
    },
    {
      expectedRev: opts.expectedRev,
      deviceId: opts.deviceId || "dev1",
      saveId: opts.saveId,
    }
  );
}

function colIndex(sh, header) {
  var want = String(header).toUpperCase();
  for (var i = 0; i < sh.data[0].length; i++) {
    if (String(sh.data[0][i] || "").trim().toUpperCase() === want) return i;
  }
  return -1;
}

/** 1-based sheet rows whose BoxNo matches (blank BoxNo ignored). */
function lineHits(env, boxNo) {
  var sh = env.ss.getSheetByName("BoxLines");
  var ci = colIndex(sh, "BoxNo");
  assert.ok(ci >= 0, "BoxNo header");
  var key = String(boxNo).toUpperCase();
  var hits = [];
  for (var i = 1; i < sh.data.length; i++) {
    var no = String(sh.data[i][ci] || "").trim().toUpperCase();
    if (no === key) hits.push(i + 1);
  }
  return hits;
}

/** Insert a foreign BoxLines row between the first two hits of boxNo (makes hits non-contiguous). */
function scatterHits(env, boxNo) {
  var sh = env.ss.getSheetByName("BoxLines");
  var ci = colIndex(sh, "BoxNo");
  var key = String(boxNo).toUpperCase();
  var idx = [];
  for (var i = 1; i < sh.data.length; i++) {
    if (String(sh.data[i][ci] || "").trim().toUpperCase() === key) idx.push(i);
  }
  assert.ok(idx.length >= 2, "need ≥2 lines to scatter");
  var ncol = Math.max(sh.data[0].length, 10);
  var filler = [];
  for (var c = 0; c < ncol; c++) filler.push("");
  filler[ci] = "PK-FILLER-999";
  var li = colIndex(sh, "Line");
  var si = colIndex(sh, "SKU");
  var qi = colIndex(sh, "Qty");
  if (li >= 0) filler[li] = 99;
  if (si >= 0) filler[si] = "FILL";
  if (qi >= 0) filler[qi] = 1;
  sh.data.splice(idx[0] + 1, 0, filler);
}

test("live Code.gs: save new box, re-save fewer/more lines, two boxes survive", () => {
  var env = loadLivePacking();
  var ctx = env.ctx;

  var a1 = save(ctx, "", [
    { sku: "A", ean: "1", desc: "Item A", brand: "X", qty: 2, boxSeq: 1 },
    { sku: "B", ean: "2", desc: "Item B", brand: "Y", qty: 3, boxSeq: 1 },
  ]);
  assert.equal(a1.ok, true);
  assert.match(a1.box.boxNo, /^PK-/);
  assert.equal(a1.box.lines, 2);
  assert.equal(a1.box.totalQty, 5);
  assert.equal(a1.box.items.length, 2);

  var noA = a1.box.boxNo;
  var fewer = save(ctx, noA, [{ sku: "A", ean: "1", desc: "Item A", brand: "X", qty: 1, boxSeq: 1 }], {
    expectedRev: a1.rev,
  });
  assert.equal(fewer.ok, true);
  assert.equal(fewer.box.lines, 1);
  assert.equal(fewer.box.totalQty, 1);
  assert.equal(fewer.box.items.length, 1);
  assert.equal(fewer.box.items[0].sku, "A");

  var more = save(
    ctx,
    noA,
    [
      { sku: "A", ean: "1", desc: "Item A", brand: "X", qty: 1, boxSeq: 1 },
      { sku: "C", ean: "3", desc: "Item C", brand: "Z", qty: 4, boxSeq: 1 },
      { sku: "D", ean: "4", desc: "Item D", brand: "Z", qty: 5, boxSeq: 1 },
    ],
    { expectedRev: fewer.rev }
  );
  assert.equal(more.ok, true);
  assert.equal(more.box.lines, 3);
  assert.equal(more.box.totalQty, 10);

  var b1 = save(
    ctx,
    "",
    [{ sku: "Z", ean: "9", desc: "Other", brand: "Q", qty: 7, boxSeq: 1 }],
    { from: "POS 3044", clientId: "phone-b" }
  );
  assert.equal(b1.ok, true);
  assert.notEqual(b1.box.boxNo, noA);

  var gotA = ctx.getBox(noA);
  var gotB = ctx.getBox(b1.box.boxNo);
  assert.equal(gotA.ok, true);
  assert.equal(gotB.ok, true);
  assert.equal(gotA.box.items.length, 3);
  assert.equal(gotB.box.items.length, 1);
  assert.equal(gotB.box.items[0].qty, 7);
});

test("live Code.gs: saveId replay does not duplicate; STALE_VERSION still works", () => {
  var env = loadLivePacking();
  var ctx = env.ctx;
  var first = save(
    ctx,
    "",
    [{ sku: "A", qty: 2, ean: "1", desc: "A", brand: "X", boxSeq: 1 }],
    { saveId: "sv-test-1" }
  );
  assert.equal(first.ok, true);
  var replay = save(
    ctx,
    first.box.boxNo,
    [{ sku: "A", qty: 99, ean: "1", desc: "A", brand: "X", boxSeq: 1 }],
    { saveId: "sv-test-1", expectedRev: first.rev }
  );
  assert.equal(replay.ok, true);
  assert.equal(replay.replayed, true);
  assert.equal(replay.box.totalQty, 2);

  var got = ctx.getBox(first.box.boxNo);
  assert.equal(got.box.items[0].qty, 2);

  var stale = save(
    ctx,
    first.box.boxNo,
    [{ sku: "A", qty: 3, ean: "1", desc: "A", brand: "X", boxSeq: 1 }],
    { expectedRev: 0 }
  );
  // STALE path uses staleFound after lock release (not return-null-from-try) and still returns full box+items
  assert.equal(stale.ok, false);
  assert.equal(stale.error, "STALE_VERSION");
  assert.equal(stale.rev, first.rev);
  assert.equal(stale.expectedRev, 0);
  assert.ok(stale.box);
  assert.equal(stale.box.boxNo, first.box.boxNo);
  assert.ok(Array.isArray(stale.box.items));
  assert.equal(stale.box.items.length, 1);
  assert.equal(stale.box.items[0].qty, 2);
  assert.equal(stale.box.supportsDelta, true);
  assert.ok(Array.isArray(stale.box.peers));
});

test("live Code.gs: packtotals after edits; appendPackOps dedupes opId", () => {
  var env = loadLivePacking();
  var ctx = env.ctx;
  var a = save(
    ctx,
    "",
    [{ sku: "SKU1", qty: 5, ean: "1", desc: "One", brand: "X", boxSeq: 1 }],
    { from: "Counter A" }
  );
  var b = save(
    ctx,
    "",
    [{ sku: "SKU1", qty: 2, ean: "1", desc: "One", brand: "X", boxSeq: 1 }],
    { from: "Counter A" }
  );
  assert.equal(a.ok && b.ok, true);
  var tot = ctx.getPackTotals("Counter A", "");
  assert.equal(tot.ok, true);
  assert.equal(tot.skuQty.SKU1, 7);

  var op = ctx.appendPackOps({
    boxNo: a.box.boxNo,
    deviceId: "d1",
    ops: [
      {
        opId: "op-1",
        deviceId: "d1",
        clientTs: Date.now(),
        sku: "SKU1",
        lineKey: "S:SKU1",
        boxSeq: 1,
        deltaQty: 1,
      },
    ],
  });
  assert.equal(op.ok, true);
  assert.equal(JSON.stringify([].concat(op.applied)), JSON.stringify(["op-1"]));
  var again = ctx.appendPackOps({
    boxNo: a.box.boxNo,
    deviceId: "d1",
    ops: [
      {
        opId: "op-1",
        deviceId: "d1",
        clientTs: Date.now(),
        sku: "SKU1",
        lineKey: "S:SKU1",
        boxSeq: 1,
        deltaQty: 1,
      },
    ],
  });
  assert.equal(again.ok, true);
  assert.equal(JSON.stringify([].concat(again.skippedDup)), JSON.stringify(["op-1"]));
  assert.equal(again.applied.length, 0);

  var pr = ctx.packPresence({ boxNo: a.box.boxNo, deviceId: "d2", label: "Bob" });
  assert.equal(pr.ok, true);
  assert.ok(Array.isArray(pr.peers));
});

test("live Code.gs: re-save fewer lines when hits are contiguous", () => {
  var env = loadLivePacking();
  var ctx = env.ctx;
  var a = save(ctx, "", [
    { sku: "A", ean: "1", desc: "A", brand: "X", qty: 1, boxSeq: 1 },
    { sku: "B", ean: "2", desc: "B", brand: "X", qty: 1, boxSeq: 1 },
    { sku: "C", ean: "3", desc: "C", brand: "X", qty: 1, boxSeq: 1 },
  ]);
  assert.equal(a.ok, true);
  var hits = lineHits(env, a.box.boxNo);
  assert.equal(hits.length, 3);
  assert.equal(hits[2] - hits[0] + 1, hits.length, "contiguous block");

  var fewer = save(ctx, a.box.boxNo, [{ sku: "A", ean: "1", desc: "A", brand: "X", qty: 2, boxSeq: 1 }], {
    expectedRev: a.rev,
  });
  assert.equal(fewer.ok, true);
  assert.equal(fewer.box.lines, 1);
  assert.equal(fewer.box.totalQty, 2);

  var got = ctx.getBox(a.box.boxNo);
  assert.equal(got.box.items.length, 1);
  assert.equal(got.box.items[0].sku, "A");
  assert.equal(got.box.items[0].qty, 2);

  // Leftover rows blanked — readers skip empty BoxNo; active hits = 1
  var after = lineHits(env, a.box.boxNo);
  assert.equal(after.length, 1);

  var tot = ctx.getPackTotals("POS 3044", "");
  assert.equal(tot.skuQty.A, 2);
  assert.equal(tot.skuQty.B == null || tot.skuQty.B === 0, true);
});

test("live Code.gs: re-save fewer lines when hits are non-contiguous", () => {
  var env = loadLivePacking();
  var ctx = env.ctx;
  var a = save(ctx, "", [
    { sku: "A", ean: "1", desc: "A", brand: "X", qty: 1, boxSeq: 1 },
    { sku: "B", ean: "2", desc: "B", brand: "X", qty: 1, boxSeq: 1 },
    { sku: "C", ean: "3", desc: "C", brand: "X", qty: 1, boxSeq: 1 },
  ]);
  assert.equal(a.ok, true);
  scatterHits(env, a.box.boxNo);
  var hits = lineHits(env, a.box.boxNo);
  assert.equal(hits.length, 3);
  assert.notEqual(hits[2] - hits[0] + 1, hits.length, "non-contiguous after scatter");

  var fewer = save(
    ctx,
    a.box.boxNo,
    [
      { sku: "A", ean: "1", desc: "A", brand: "X", qty: 5, boxSeq: 1 },
      { sku: "B", ean: "2", desc: "B", brand: "X", qty: 1, boxSeq: 1 },
    ],
    { expectedRev: a.rev }
  );
  assert.equal(fewer.ok, true);
  assert.equal(fewer.box.lines, 2);
  assert.equal(fewer.box.totalQty, 6);

  var got = ctx.getBox(a.box.boxNo);
  assert.equal(got.box.items.length, 2);
  assert.equal(got.box.items[0].qty, 5);
  assert.equal(got.box.items[1].sku, "B");

  // One old hit blanked; filler foreign row still present and ignored for this box
  var after = lineHits(env, a.box.boxNo);
  assert.equal(after.length, 2);
  var exp = ctx.exportLines(0, a.box.boxNo, "");
  assert.equal(exp.ok, true);
  assert.equal(exp.rows.length, 2);
});

test("live Code.gs: two newBox back-to-back get different BoxNos", () => {
  var env = loadLivePacking();
  var ctx = env.ctx;
  var a = ctx.newBox({ from: "POS 1", shipTo: "WH", packedBy: "A" });
  var b = ctx.newBox({ from: "POS 2", shipTo: "WH", packedBy: "B" });
  assert.equal(a.ok, true);
  assert.equal(b.ok, true);
  assert.match(a.box.boxNo, /^PK-/);
  assert.match(b.box.boxNo, /^PK-/);
  assert.notEqual(a.box.boxNo, b.box.boxNo);
});

test("live Code.gs: findBoxByNo_ matchEntireCell is prefix-safe; blank BoxNo skipped", () => {
  var env = loadLivePacking();
  var ctx = env.ctx;
  var a = save(ctx, "", [{ sku: "A", ean: "1", desc: "A", brand: "X", qty: 1, boxSeq: 1 }]);
  assert.equal(a.ok, true);
  var shortNo = a.box.boxNo;
  // Manually add a longer BoxNo that has shortNo as prefix
  var boxes = env.ss.getSheetByName("Boxes");
  var bi = colIndex(boxes, "BoxNo");
  var si = colIndex(boxes, "Status");
  var ri = colIndex(boxes, "Rev");
  var longNo = shortNo + "0";
  var ncol = boxes.data[0].length;
  var row = [];
  for (var i = 0; i < ncol; i++) row.push("");
  row[bi] = longNo;
  if (si >= 0) row[si] = "Open";
  if (ri >= 0) row[ri] = 0;
  boxes.data.push(row);

  var found = ctx.findBoxByNo_(shortNo);
  assert.ok(found);
  assert.equal(found.boxNo, shortNo);

  // Blank a BoxLines row and confirm readers skip it
  var lines = env.ss.getSheetByName("BoxLines");
  var lci = colIndex(lines, "BoxNo");
  var blanked = false;
  for (var r = 1; r < lines.data.length; r++) {
    if (String(lines.data[r][lci]).toUpperCase() === shortNo.toUpperCase()) {
      lines.data[r][lci] = "";
      blanked = true;
      break;
    }
  }
  assert.equal(blanked, true);
  var items = ctx.boxItems_(shortNo);
  assert.equal(items.length, 0);
  var tot = ctx.getPackTotals("POS 3044", "");
  assert.equal(tot.skuQty.A == null || tot.skuQty.A === 0, true);
});

test("live Code.gs: boxes list cache hit/miss; invalidate after save so second device sees new count", () => {
  var env = loadLivePacking();
  var ctx = env.ctx;

  var first = save(ctx, "", [
    { sku: "SKU1", ean: "1", desc: "One", brand: "X", qty: 3, boxSeq: 1 },
  ], { from: "Counter Cache" });
  assert.equal(first.ok, true);

  var list1 = ctx.listBoxes("", 50);
  assert.equal(list1.ok, true);
  assert.ok(list1.boxes.some(function (b) { return b.boxNo === first.box.boxNo; }));

  // Cache should be populated
  var cached = ctx.packBoxesCacheGet_();
  assert.ok(Array.isArray(cached));
  assert.ok(cached.length >= 1);

  // Second read hits cache — same shape
  var list2 = ctx.listBoxes("", 50);
  assert.equal(list2.ok, true);
  assert.equal(list2.total, list1.total);
  var shape = list2.boxes[0];
  assert.equal(typeof shape.boxNo, "string");
  assert.equal(typeof shape.created, "string");
  assert.ok(/^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/.test(shape.created) || shape.created === "");
  assert.equal(typeof shape.createdTs, "number");
  assert.equal(typeof shape.from, "string");
  assert.equal(typeof shape.rev, "number");

  var tot1 = ctx.getPackTotals("Counter Cache", "");
  assert.equal(tot1.skuQty.SKU1, 3);

  // Another "device" saves more — invalidation must make totals/list update immediately
  var second = save(ctx, "", [
    { sku: "SKU1", ean: "1", desc: "One", brand: "X", qty: 5, boxSeq: 1 },
  ], { from: "Counter Cache", clientId: "phone-2" });
  assert.equal(second.ok, true);
  assert.notEqual(second.box.boxNo, first.box.boxNo);

  var list3 = ctx.listBoxes("", 50);
  assert.equal(list3.boxes.filter(function (b) { return b.from === "Counter Cache"; }).length, 2);

  var tot2 = ctx.getPackTotals("Counter Cache", "");
  assert.equal(tot2.skuQty.SKU1, 8);

  // newBox also invalidates
  var nb = ctx.newBox({ from: "Counter Cache", shipTo: "WH" });
  assert.equal(nb.ok, true);
  var list4 = ctx.listBoxes("", 50);
  assert.ok(list4.boxes.some(function (b) { return b.boxNo === nb.box.boxNo; }));
});

test("live Code.gs: per-box lines cache; counters cache", () => {
  var env = loadLivePacking();
  var ctx = env.ctx;
  var a = save(ctx, "", [
    { sku: "A", ean: "1", desc: "A", brand: "X", qty: 2, boxSeq: 1 },
    { sku: "B", ean: "2", desc: "B", brand: "Y", qty: 1, boxSeq: 1 },
  ]);
  var g1 = ctx.getBox(a.box.boxNo);
  assert.equal(g1.ok, true);
  assert.equal(g1.box.items.length, 2);
  // Second getBox uses lines cache
  var g2 = ctx.getBox(a.box.boxNo);
  assert.equal(g2.box.items.length, 2);
  assert.equal(g2.box.items[0].sku, "A");

  // Seed counters tab and cache
  env.ss.ensure("Counters", ["Code", "Name"]);
  var ctr = env.ss.getSheetByName("Counters");
  if (ctr.data.length < 2) ctr.data.push(["C1", "Counter One"]);
  var c1 = ctx.listCounters();
  assert.equal(c1.ok, true);
  assert.ok(c1.count >= 1);
  var c2 = ctx.listCounters();
  assert.equal(c2.count, c1.count);
});

test("live Code.gs: stale boxes put skipped when ver bumps mid-read", () => {
  var env = loadLivePacking();
  var ctx = env.ctx;
  save(ctx, "", [{ sku: "A", ean: "1", desc: "A", brand: "X", qty: 1, boxSeq: 1 }], {
    from: "Race Counter",
  });
  ctx.listBoxes("", 10);
  assert.ok(ctx.packBoxesCacheGet_());

  var verBefore = ctx.packBoxesVer_();
  var freshList = ctx.readBoxesFresh_().list;
  assert.ok(freshList.length >= 1);

  // Writer bumps version while reader held the old list
  ctx.invalidatePackingCaches_({ from: "Race Counter" });
  assert.notEqual(ctx.packBoxesVer_(), verBefore);

  // Stale put must be skipped — must not store under the NEW ver
  assert.equal(ctx.packBoxesCachePut_(freshList, verBefore), false);
  assert.equal(ctx.packBoxesCacheGet_(), null);

  // After a proper capture+put, cache works again
  var ver2 = ctx.packBoxesVer_();
  var list2 = ctx.readBoxesFresh_().list;
  assert.equal(ctx.packBoxesCachePut_(list2, ver2), true);
  assert.ok(ctx.packBoxesCacheGet_());

  // Same race pattern for lines + packtotals
  var boxNo = list2[0].boxNo;
  var vLines = ctx.packBoxesVer_();
  ctx.invalidatePackingCaches_({ boxNo: boxNo });
  assert.equal(ctx.packLinesCachePut_(boxNo, [{ sku: "X", qty: 1 }], vLines), false);
  assert.equal(ctx.packLinesCacheGet_(boxNo), null);
});

test("live Code.gs: cache hit listBoxes/getBox = zero spreadsheet reads", () => {
  var env = loadLivePacking();
  var ctx = env.ctx;
  var a = save(
    ctx,
    "",
    [
      { sku: "A", ean: "1", desc: "A", brand: "X", qty: 2, boxSeq: 1 },
      { sku: "B", ean: "2", desc: "B", brand: "Y", qty: 1, boxSeq: 1 },
    ],
    { from: "Zero Touch" }
  );
  assert.equal(a.ok, true);

  // Warm boxes list + lines caches
  ctx.listBoxes("", 20);
  ctx.getBox(a.box.boxNo);
  ctx.getPackTotals("Zero Touch", "");

  env.resetStats();
  assert.equal(env.sheetTouchCount(), 0);

  var list = ctx.listBoxes("", 20);
  assert.equal(list.ok, true);
  assert.ok(list.boxes.some(function (b) { return b.boxNo === a.box.boxNo; }));
  assert.equal(env.sheetTouchCount(), 0, "listBoxes cache hit must not touch spreadsheet");

  env.resetStats();
  var got = ctx.getBox(a.box.boxNo);
  assert.equal(got.ok, true);
  assert.equal(got.box.items.length, 2);
  assert.equal(got.box.items[0].sku, "A");
  assert.equal(env.sheetTouchCount(), 0, "getBox with boxes+lines cache must not touch spreadsheet");

  env.resetStats();
  var tot = ctx.getPackTotals("Zero Touch", "");
  assert.equal(tot.ok, true);
  assert.equal(tot.skuQty.A, 2);
  assert.equal(env.sheetTouchCount(), 0, "packtotals cache hit must not touch spreadsheet");
});

test("live Code.gs: BoxLines write invalidates that box lines cache", () => {
  var env = loadLivePacking();
  var ctx = env.ctx;
  var a = save(ctx, "", [{ sku: "A", ean: "1", desc: "A", brand: "X", qty: 1, boxSeq: 1 }]);
  ctx.listBoxes("", 10);
  ctx.getBox(a.box.boxNo);
  assert.ok(ctx.packLinesCacheGet_(a.box.boxNo));

  var again = save(
    ctx,
    a.box.boxNo,
    [
      { sku: "A", ean: "1", desc: "A", brand: "X", qty: 1, boxSeq: 1 },
      { sku: "C", ean: "3", desc: "C", brand: "Z", qty: 4, boxSeq: 1 },
    ],
    { expectedRev: a.rev }
  );
  assert.equal(again.ok, true);
  // invalidatePackingCaches_ removes the lines key
  assert.equal(ctx.packLinesCacheGet_(a.box.boxNo), null);
  var got = ctx.getBox(a.box.boxNo);
  assert.equal(got.box.items.length, 2);
});
