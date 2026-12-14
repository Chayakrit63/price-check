import test from "node:test";
import assert from "node:assert/strict";
import {
  VERSION,
  normalizeBatch,
  detectBatchColumnIndex,
  importMapHasBatchColumn,
  sessionHasBatchData,
  sohDistinctBatchesForSku,
  batchPickerDecision,
  aggregateSohImportRows,
  stockCountNetKey,
  stockCountLineKeyWithBatch,
  buildStockCountReconcileRows,
  reconcileCsvColumns,
  reconcileRowToCsv,
  STOCK_COUNT_NO_BATCH_KEY,
  check1stStepLogHeader,
  check1stStepInsertBatchInRow,
  batchPickerShouldIgnoreKeyTarget,
  batchPickerDigitPick,
} from "../lib/sc-batch.mjs";

test("VERSION lockstep 20261214d", () => {
  assert.equal(VERSION, "20261214d");
});

test("normalizeBatch uppercase trim and null blank", () => {
  assert.equal(normalizeBatch(" 25328m "), "25328M");
  assert.equal(normalizeBatch(""), null);
  assert.equal(normalizeBatch(null), null);
});

test("detectBatchColumnIndex exact aliases only", () => {
  assert.equal(detectBatchColumnIndex(["SKU", "Batch No", "Qty"]), 1);
  assert.equal(detectBatchColumnIndex(["SKU", "Lot", "Qty"]), 1);
  assert.equal(detectBatchColumnIndex(["SKU", " batch/lot ", "Qty"]), 1);
  assert.equal(detectBatchColumnIndex(["SKU", "Qty"]), -1);
  assert.equal(detectBatchColumnIndex(["SKU", "Allocated", "Qty"]), -1);
  assert.equal(detectBatchColumnIndex(["SKU", "Embossed Batch No", "Qty"]), -1);
});

test("check1stStep header and row batch column aligned", () => {
  var base = [
    "No",
    "ItemNo FDA",
    "EAN CODE Packaging",
    "QTY",
    "Location",
    "EAN CODE",
    "SKU",
    "ItemDescription",
    "Group",
    "Check SKU",
    "Check BarCode",
    "TimeStamp",
  ];
  var hdr = check1stStepLogHeader(base, true);
  assert.equal(hdr[1], "ItemNo FDA");
  assert.equal(hdr[2], "Batch");
  assert.equal(hdr[3], "EAN CODE Packaging");
  var row = check1stStepInsertBatchInRow(
    [1, "ITEM1", "8850", 2, "A1", "8850", "ITEM1", "desc", "G", "", "", "12/14/2026 10:00:00"],
    base,
    true,
    "LOT9"
  );
  assert.equal(row[1], "ITEM1");
  assert.equal(row[2], "LOT9");
  assert.equal(row[3], "8850");
});

test("batchPicker key helpers", () => {
  assert.equal(batchPickerDigitPick(["A", "B"], "2"), "B");
  assert.equal(batchPickerDigitPick(["A"], "9"), null);
  assert.equal(
    batchPickerShouldIgnoreKeyTarget({ tagName: "INPUT", isContentEditable: false }),
    true
  );
  assert.equal(
    batchPickerShouldIgnoreKeyTarget({ tagName: "DIV", isContentEditable: false }),
    false
  );
});

test("importMapHasBatchColumn", () => {
  assert.equal(importMapHasBatchColumn({ sku: 0, batch: 3 }), true);
  assert.equal(importMapHasBatchColumn({ sku: 0 }), false);
});

test("sessionHasBatchData", () => {
  assert.equal(sessionHasBatchData([{ sku: "A", batch: "B1" }], []), true);
  assert.equal(sessionHasBatchData([{ sku: "A" }], [{ sku: "A", qty: 1 }]), false);
  assert.equal(sessionHasBatchData([], [{ sku: "A", batch: "X" }]), true);
});

test("sohDistinctBatchesForSku", () => {
  var soh = [
    { sku: "S1", batch: "B2", qty: 1 },
    { sku: "S1", batch: "B1", qty: 2 },
    { sku: "S1", batch: "B2", qty: 3 },
    { sku: "S2", batch: "X", qty: 1 },
  ];
  assert.deepEqual(sohDistinctBatchesForSku(soh, "S1"), ["B1", "B2"]);
  assert.deepEqual(sohDistinctBatchesForSku(soh, "S2"), ["X"]);
});

test("batchPickerDecision 0/1/2+", () => {
  assert.deepEqual(batchPickerDecision([]), { action: "none", batch: null });
  assert.deepEqual(batchPickerDecision(["A"]), { action: "auto", batch: "A" });
  assert.deepEqual(batchPickerDecision(["A", "B"]), { action: "pick", batches: ["A", "B"] });
});

test("aggregateSohRowsBySkuBatch sums qty per sku+batch", () => {
  var rows = [
    { sku: "A", batch: "B1", qty: 2, desc: "x" },
    { sku: "A", batch: "B1", qty: 3, desc: "x" },
    { sku: "A", batch: "B2", qty: 1, desc: "x" },
  ];
  var agg = aggregateSohImportRows(rows, true);
  assert.equal(agg.length, 2);
  assert.equal(agg.find((r) => r.batch === "B1").qty, 5);
  assert.equal(agg.find((r) => r.batch === "B2").qty, 1);
});

test("aggregate without batch column unchanged shape", () => {
  var rows = [{ sku: "A", qty: 4 }];
  var out = aggregateSohImportRows(rows, false);
  assert.equal(out[0].sku, "A");
  assert.equal("batch" in out[0], false);
});

test("stockCountNetKey with and without batch", () => {
  assert.equal(stockCountNetKey("a1", null, false), "A1");
  assert.equal(stockCountNetKey("a1", "B1", true), "A1\x1eB1");
  assert.equal(stockCountNetKey("a1", null, true), "A1\x1e" + STOCK_COUNT_NO_BATCH_KEY);
});

test("buildStockCountReconcileRows keys by sku+batch", () => {
  var soh = [
    { sku: "A", batch: "B1", qty: 10, desc: "d", brand: "br" },
    { sku: "A", batch: "B2", qty: 5, desc: "d", brand: "br" },
  ];
  var k1 = stockCountNetKey("A", "B1", true);
  var net = {};
  net[k1] = { sku: "A", batch: "B1", qty: 8 };
  var rows = buildStockCountReconcileRows(soh, net, { useBatch: true });
  assert.equal(rows.length, 2);
  var r1 = rows.find((r) => r.batch === "B1");
  assert.equal(r1.counted, 8);
  assert.equal(r1.pos, 10);
});

test("reconcile counted null batch -> no batch row", () => {
  var soh = [{ sku: "A", batch: "B1", qty: 10, desc: "d" }];
  var kNo = stockCountNetKey("A", null, true);
  var net = {};
  net[kNo] = { sku: "A", batch: null, qty: 2 };
  var rows = buildStockCountReconcileRows(soh, net, { useBatch: true });
  var noBatch = rows.find((r) => r.batch === null && r.counted === 2);
  assert.ok(noBatch);
});

test("reconcileCsvColumns with/without batch", () => {
  assert.deepEqual(reconcileCsvColumns(false)[0], "SKU");
  assert.equal(reconcileCsvColumns(true)[1], "Batch");
});

test("reconcileRowToCsv adds batch column only when useBatch", () => {
  var row = {
    sku: "A",
    barcode: "1",
    brand: "",
    desc: "d",
    pos: 1,
    counted: 2,
    diff: 1,
    status: "Over",
    batch: "B1",
  };
  assert.equal(reconcileRowToCsv(row, false).length, 8);
  assert.equal(reconcileRowToCsv(row, true)[1], "B1");
});