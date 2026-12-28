import test from "node:test";
import assert from "node:assert/strict";
import { formatDisplayBoxNo, filterCounterCheckRows } from "../lib/catalog-core.mjs";

test("formatDisplayBoxNo: strips per-counter tag", () => {
  assert.equal(formatDisplayBoxNo("PK-CLPD-261228-001"), "PK-261228-001");
  assert.equal(formatDisplayBoxNo("PK-HQPR-261228-005"), "PK-261228-005");
  assert.equal(formatDisplayBoxNo("PK-CLOM149-261228-012"), "PK-261228-012");
});

test("formatDisplayBoxNo: legacy and edge inputs", () => {
  assert.equal(formatDisplayBoxNo("PK-261228-004"), "PK-261228-004");
  assert.equal(formatDisplayBoxNo("pk-clpd-261228-001"), "PK-261228-001");
  assert.equal(formatDisplayBoxNo(""), "");
  assert.equal(formatDisplayBoxNo("  "), "");
  assert.equal(formatDisplayBoxNo("NOT-A-BOX"), "NOT-A-BOX");
});

test("filterPackingRecentBoxes matches display and full box no", async () => {
  const { filterPackingRecentBoxes } = await import("../lib/catalog-core.mjs");
  const now = Date.parse("2026-12-28T10:00:00+07:00");
  const boxes = [
    {
      boxNo: "PK-HQPR-261228-005",
      status: "Open",
      from: "PRESTIGE PRODUCTS : 001",
      shipTo: "Pullback",
      packedBy: "Ann",
      createdTs: now,
    },
  ];
  assert.equal(filterPackingRecentBoxes(boxes, { q: "PK-261228-005" }).length, 1);
  assert.equal(filterPackingRecentBoxes(boxes, { q: "005" }).length, 1);
  assert.equal(filterPackingRecentBoxes(boxes, { q: "HQPR" }).length, 1);
});

test("filterCounterCheckRows matches display box no in boxNos", () => {
  var rows = [{ sku: "SKU1", boxNos: ["PK-HQPR-261228-005"], packed: 1, soh: 1 }];
  assert.equal(filterCounterCheckRows(rows, { q: "PK-261228-005" }).length, 1);
  assert.equal(filterCounterCheckRows(rows, { q: "NOTFOUND" }).length, 0);
});