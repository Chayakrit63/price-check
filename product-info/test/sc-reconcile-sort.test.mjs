import test from "node:test";
import assert from "node:assert/strict";
import {
  stockCountRecDescSortKey,
  stockCountRecCompare,
} from "../lib/catalog-core.mjs";

test("stockCountRecDescSortKey strips full brand prefix", () => {
  var k = stockCountRecDescSortKey("VERSACE BRIGHT CRYSTAL EDT 50ML", "VERSACE");
  assert.equal(k.brandNorm, "VERSACE");
  assert.equal(k.afterBrand, "BRIGHT CRYSTAL EDT 50ML");
});

test("stockCountRecDescSortKey strips multi-word brand or first word only", () => {
  assert.equal(
    stockCountRecDescSortKey("Michael Kors Gorgeous!", "MICHAEL KORS").afterBrand,
    "Gorgeous!"
  );
  assert.equal(
    stockCountRecDescSortKey("Michael Gorgeous", "MICHAEL KORS").afterBrand,
    "Gorgeous"
  );
});

test("stockCountRecCompare: Versace Dylan Purple before Versace Eros", () => {
  var dylan = { sku: "V1", brand: "VERSACE", desc: "Versace Dylan Purple" };
  var eros = { sku: "V2", brand: "VERSACE", desc: "Versace Eros EDP" };
  assert.ok(stockCountRecCompare(dylan, eros) < 0);
  assert.ok(stockCountRecCompare(eros, dylan) > 0);
});

test("stockCountRecCompare: 50ML before 100ML (numeric)", () => {
  var small = { sku: "A", brand: "VERSACE", desc: "Versace Bright Crystal EDT 50ML" };
  var big = { sku: "B", brand: "VERSACE", desc: "Versace Bright Crystal EDT 100ML" };
  assert.ok(stockCountRecCompare(small, big) < 0);
});

test("stockCountRecCompare: case-insensitive post-brand text", () => {
  var k1 = stockCountRecDescSortKey("Versace eros edp", "VERSACE");
  var k2 = stockCountRecDescSortKey("VERSACE EROS EDP", "versace");
  assert.equal(
    k1.afterBrand.localeCompare(k2.afterBrand, "en", { numeric: true, sensitivity: "base" }),
    0
  );
});

test("stockCountRecCompare: brands grouped; empty brand last", () => {
  var versace = { sku: "V", brand: "VERSACE", desc: "Versace X" };
  var chanel = { sku: "C", brand: "CHANEL", desc: "Chanel No 5" };
  var nobrand = { sku: "N", brand: "", desc: "Orphan scan" };
  assert.ok(stockCountRecCompare(chanel, versace) < 0);
  assert.ok(stockCountRecCompare(versace, nobrand) < 0);
  assert.ok(stockCountRecCompare(chanel, nobrand) < 0);
});

test("stockCountRecCompare: tie-break by SKU", () => {
  var a = { sku: "SKU-A", brand: "X", desc: "X Same Name" };
  var b = { sku: "SKU-B", brand: "X", desc: "X Same Name" };
  assert.ok(stockCountRecCompare(a, b) < 0);
});