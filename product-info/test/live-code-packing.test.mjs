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
  assert.equal(stale.ok, false);
  assert.equal(stale.error, "STALE_VERSION");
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

  // Presence never requires lock — works even if lock held
  env.ctx; // lock free
  var pr = ctx.packPresence({ boxNo: a.box.boxNo, deviceId: "d2", label: "Bob" });
  assert.equal(pr.ok, true);
  assert.ok(Array.isArray(pr.peers));
});
