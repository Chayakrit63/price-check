import test from "node:test";
import assert from "node:assert/strict";
import {
  stockCountCollectEans,
  stockCountReconcileBarcodeDisplay,
  stockCountReconcileRowMatchesQuery,
} from "../lib/catalog-core.mjs";

test("stockCountCollectEans preserves order and dedupes", () => {
  assert.deepEqual(
    stockCountCollectEans({
      barcode: "111",
      ean1: "222",
      ean2: "111",
      eans: ["333"],
    }),
    ["111", "222", "333"]
  );
});

test("stockCountReconcileBarcodeDisplay prefers row barcode over catalog", () => {
  var view = stockCountReconcileBarcodeDisplay(
    { sku: "A", barcode: "8888000" },
    { sku: "A", ean1: "111", ean2: "222" }
  );
  assert.equal(view.primary, "8888000");
  assert.deepEqual(view.extras, ["111", "222"]);
});

test("stockCountReconcileBarcodeDisplay uses EAN1 when row empty", () => {
  var view = stockCountReconcileBarcodeDisplay(
    { sku: "A", barcode: "" },
    { ean1: "3360374507206", ean2: "999" }
  );
  assert.equal(view.primary, "3360374507206");
  assert.deepEqual(view.extras, ["999"]);
});

test("stockCountReconcileBarcodeDisplay empty shows no primary", () => {
  assert.deepEqual(
    stockCountReconcileBarcodeDisplay({ sku: "X" }, null),
    { primary: "", extras: [] }
  );
});

test("stockCountReconcileRowMatchesQuery matches catalog barcode", () => {
  var row = { sku: "L1", desc: "Foo", brand: "B", barcode: "", scanned: "L1" };
  var view = stockCountReconcileBarcodeDisplay(row, {
    ean1: "3360374507206",
  });
  assert.equal(
    stockCountReconcileRowMatchesQuery(row, "3360374507206", view),
    true
  );
  assert.equal(stockCountReconcileRowMatchesQuery(row, "nomatch", view), false);
});