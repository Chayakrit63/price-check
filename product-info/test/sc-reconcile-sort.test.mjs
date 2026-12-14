import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  stockCountRecDescSortKey,
  stockCountRecCompare,
} from "../lib/catalog-core.mjs";

const HTML = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "..", "index.html"),
  "utf8"
);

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

test("stockCountRecDescSortKey: no mid-word strip (DIOR / ESTEE LAUDER)", () => {
  assert.equal(
    stockCountRecDescSortKey("DIORISSIMO EDT", "DIOR").afterBrand,
    "DIORISSIMO EDT"
  );
  assert.equal(
    stockCountRecDescSortKey("DIORAMA EDP", "DIOR").afterBrand,
    "DIORAMA EDP"
  );
  assert.equal(
    stockCountRecDescSortKey("Esteem Lauder Serum", "ESTEE LAUDER").afterBrand,
    "Esteem Lauder Serum"
  );
  assert.equal(stockCountRecDescSortKey("DIOR Sauvage", "DIOR").afterBrand, "Sauvage");
});

test("stockCountRecCompare: Diorissimo before Dior Sauvage (post-brand sort)", () => {
  var diorissimo = { sku: "D1", brand: "DIOR", desc: "DIORISSIMO EDT" };
  var sauvage = { sku: "D2", brand: "DIOR", desc: "DIOR Sauvage" };
  assert.ok(stockCountRecCompare(diorissimo, sauvage) < 0);
});

test("stockCountRecDescSortKey: slash and em dash separators after brand", () => {
  assert.equal(
    stockCountRecDescSortKey("VERSACE / Bright Crystal", "VERSACE").afterBrand,
    "Bright Crystal"
  );
  assert.equal(
    stockCountRecDescSortKey("VERSACE—Eros EDP", "VERSACE").afterBrand,
    "Eros EDP"
  );
  assert.equal(
    stockCountRecDescSortKey("CHANEL · No 5", "CHANEL").afterBrand,
    "No 5"
  );
});

test("reconcile sort order is stable before lineLimit paging slice", () => {
  var rows = [
    { sku: "Z", brand: "DIOR", desc: "DIOR Sauvage" },
    { sku: "A", brand: "DIOR", desc: "DIORISSIMO EDT" },
    { sku: "M", brand: "DIOR", desc: "DIOR Miss" },
  ];
  rows.sort(stockCountRecCompare);
  var page = rows.slice(0, 2);
  assert.deepEqual(
    page.map(function (r) {
      return r.sku;
    }),
    ["A", "M"]
  );
  assert.equal(rows[2].sku, "Z");
});

test("scRecRowCompare inline fallback matches CatalogCore comparator", () => {
  var start = HTML.indexOf("function scRecRowCompare(a,b){");
  var end = HTML.indexOf("\nfunction scReconcile(", start);
  assert.ok(start >= 0 && end > start, "scRecRowCompare block found");
  var fn = HTML.slice(start, end);
  var run = new Function(
    "window",
    "a",
    "b",
    fn + "; return scRecRowCompare(a,b);"
  );
  var pairs = [
    [
      { sku: "1", brand: "DIOR", desc: "DIORISSIMO EDT" },
      { sku: "2", brand: "DIOR", desc: "DIOR Sauvage" },
    ],
    [
      { sku: "A", brand: "ESTEE LAUDER", desc: "Esteem Serum" },
      { sku: "B", brand: "ESTEE LAUDER", desc: "Estee Lauder Advanced" },
    ],
  ];
  for (var i = 0; i < pairs.length; i++) {
    var p = pairs[i];
    assert.equal(
      run({}, p[0], p[1]),
      stockCountRecCompare(p[0], p[1]),
      "pair " + i
    );
  }
});