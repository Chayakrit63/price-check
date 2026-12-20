import test from "node:test";
import assert from "node:assert/strict";
import {
  stockCountReconcileSummary,
  stockCountActiveFilterChips,
  stockCountOverviewBrandGroups,
} from "../lib/catalog-core.mjs";

test("stockCountReconcileSummary includes Not counted in shortTotal (SC-261220-001 shape)", () => {
  var rows = [
    { pos: 1000, counted: 0, diff: -1000, status: "Not counted" },
    { pos: 2741, counted: 0, diff: -2741, status: "Not counted" },
  ];
  assert.deepEqual(stockCountReconcileSummary(rows), {
    rowCount: 2,
    pos: 3741,
    counted: 0,
    shortTotal: -3741,
    shortCounted: 0,
    notCounted: -3741,
    overTotal: 0,
    overCounted: 0,
    notInPos: 0,
  });
});

test("stockCountReconcileSummary sums Short+Not counted and Over+Not in POS (SC-261217-002 shape)", () => {
  var rows = [
    { pos: 10, counted: 7, diff: -3, status: "Short" },
    { pos: 5, counted: 0, diff: -5, status: "Not counted" },
    { pos: 4, counted: 6, diff: 2, status: "Over" },
    { pos: 0, counted: 3, diff: 3, status: "Not in POS" },
    { pos: 9, counted: 9, diff: 0, status: "Match" },
  ];
  assert.deepEqual(stockCountReconcileSummary(rows), {
    rowCount: 5,
    pos: 28,
    counted: 25,
    shortTotal: -8,
    shortCounted: -3,
    notCounted: -5,
    overTotal: 5,
    overCounted: 2,
    notInPos: 3,
  });
});

test("stockCountReconcileSummary handles filtered subsets, negative POS, and empty input", () => {
  assert.deepEqual(stockCountReconcileSummary([]), {
    rowCount: 0,
    pos: 0,
    counted: 0,
    shortTotal: 0,
    shortCounted: 0,
    notCounted: 0,
    overTotal: 0,
    overCounted: 0,
    notInPos: 0,
  });
  var negPos = [{ pos: -2, counted: 0, diff: 2, status: "Over" }];
  assert.equal(stockCountReconcileSummary(negPos).overTotal, 2);
  assert.equal(stockCountReconcileSummary(negPos).shortTotal, 0);
  var notInPosOnly = [{ pos: 0, counted: 1, status: "Not in POS" }];
  var sum = stockCountReconcileSummary(notInPosOnly);
  assert.equal(sum.overTotal, 1);
  assert.equal(sum.notInPos, 1);
});

test("stockCountActiveFilterChips returns empty for defaults and ordered chips when active", () => {
  assert.deepEqual(stockCountActiveFilterChips("ALL", [], true), []);
  assert.deepEqual(stockCountActiveFilterChips("", undefined, undefined), []);
  assert.deepEqual(
    stockCountActiveFilterChips("TESTER", ["MFK", "BYREDO"], false),
    [
      { kind: "cat", value: "TESTER", label: "Tester" },
      { kind: "brand", value: "MFK", label: "MFK" },
      { kind: "brand", value: "BYREDO", label: "BYREDO" },
      { kind: "zero", value: "0", label: "รวม POS = 0" },
    ]
  );
});

test("stockCountOverviewBrandGroups keeps known order, dedupes, and adds unbranded bucket only when needed", () => {
  assert.deepEqual(
    stockCountOverviewBrandGroups(
      [{ brand: "MFK" }, { brand: "CREED" }],
      ["CREED", "MFK", "CREED"]
    ),
    [
      { key: "CREED", label: "CREED", isUnbranded: false },
      { key: "MFK", label: "MFK", isUnbranded: false },
    ]
  );
  assert.deepEqual(
    stockCountOverviewBrandGroups(
      [{ brand: "MFK" }, { brand: "" }, { brand: "BYREDO" }],
      ["MFK"]
    ),
    [
      { key: "MFK", label: "MFK", isUnbranded: false },
      { key: "BYREDO", label: "BYREDO", isUnbranded: false },
      { key: "__UNBRANDED__", label: "ไม่ระบุแบรนด์", isUnbranded: true },
    ]
  );
});
