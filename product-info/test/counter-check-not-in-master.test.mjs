import test from "node:test";
import assert from "node:assert/strict";
import {
  packingSkuQtyMap,
  packingCounterCheck,
  enrichCounterCheck,
  buildCounterCheckExcelData,
  counterCheckLineKey,
  counterCheckDisplaySku,
  packingLineIsNotInMaster,
  pkExportRowsToLines,
  sohMapFromRows,
  filterCounterCheckRows,
  counterCheckRowFlags,
} from "../lib/catalog-core.mjs";

test("packingLineIsNotInMaster detects empty, dash, and flag", () => {
  assert.equal(packingLineIsNotInMaster({ sku: "" }), true);
  assert.equal(packingLineIsNotInMaster({ sku: "-" }), true);
  assert.equal(packingLineIsNotInMaster({ sku: "A1" }), false);
  assert.equal(packingLineIsNotInMaster({ sku: "", flag: "NOT IN MASTER" }), true);
  assert.equal(packingLineIsNotInMaster({ sku: "NOT IN MASTER", ean: "1" }), true);
});

test("counterCheckLineKey keeps SKUs uppercase and NIM barcodes distinct", () => {
  assert.equal(counterCheckLineKey({ sku: "ab01" }), "AB01");
  assert.equal(
    counterCheckLineKey({ sku: "", barcode: "4006381333933", flag: "NOT IN MASTER" }),
    "__NIM__:4006381333933"
  );
  assert.equal(
    counterCheckLineKey({ sku: "-", barcode: "4006381333999" }),
    "__NIM__:4006381333999"
  );
  assert.notEqual(
    counterCheckLineKey({ sku: "-", barcode: "111" }),
    counterCheckLineKey({ sku: "-", barcode: "222" })
  );
});

test("counterCheckDisplaySku never leaks internal keys", () => {
  assert.equal(counterCheckDisplaySku({ sku: "X1" }), "X1");
  assert.equal(counterCheckDisplaySku({ sku: "", flag: "NOT IN MASTER" }), "-");
  assert.equal(
    counterCheckDisplaySku({ rowKey: "__NIM__:123", sku: "-", notInMaster: true }),
    "-"
  );
});

test("packingSkuQtyMap + packingCounterCheck aggregate NIM across PKs", () => {
  var nimA = { sku: "", ean: "8850111111111", barcode: "8850111111111", desc: "NIM A", qty: 2, flag: "NOT IN MASTER" };
  var nimB = { sku: "-", ean: "8850222222222", barcode: "8850222222222", desc: "NIM B", qty: 3, flag: "NOT IN MASTER" };
  var bundles = [
    { boxNo: "PK-1", lines: [nimA, { sku: "REAL1", qty: 1 }] },
    { boxNo: "PK-2", lines: [{ sku: "", ean: "8850111111111", barcode: "8850111111111", qty: 4, flag: "NOT IN MASTER" }] },
  ];
  var map = packingSkuQtyMap(bundles[0].lines.concat(bundles[1].lines));
  assert.equal(map[counterCheckLineKey(nimA)], 6);
  assert.equal(map[counterCheckLineKey(nimB)], undefined);
  assert.equal(map.REAL1, 1);

  var soh = sohMapFromRows([{ sku: "REAL1", qty: 5 }]);
  var check = packingCounterCheck(soh, bundles);
  assert.equal(check.totals.missingSku, 1);
  assert.equal(check.totals.missingPcs, 6);
  assert.equal(check.totals.packedPcs, 7);
  var nimRow = check.missing.find((r) => r.barcode === "8850111111111");
  assert.ok(nimRow);
  assert.equal(nimRow.sku, "-");
  assert.equal(nimRow.notInMaster, true);
  assert.equal(nimRow.packed, 6);
  assert.match(nimRow.rowKey, /^__NIM__:/);
  assert.ok(!String(nimRow.sku).includes("__NIM__"));
});

test("pkExportRowsToLines preserves NOT IN MASTER from CSV rows", () => {
  var cols = [
    "BoxNo",
    "SKU",
    "EAN scanned",
    "Description",
    "Brand",
    "Qty",
    "Flag",
    "Box",
  ];
  var rows = [
    ["PK-A", "-", "8850333333333", "Tagged", "Z", "2", "NOT IN MASTER", "1"],
    ["PK-A", "", "8850444444444", "Blank SKU", "Z", "1", "NOT IN MASTER", "1"],
    ["PK-B", "", "", "Flag only", "Z", "3", "NOT IN MASTER", "1"],
  ];
  var byBox = pkExportRowsToLines({ cols, rows });
  assert.equal(Object.keys(byBox).length, 2);
  assert.equal(byBox["PK-A"].lines.length, 2);
  assert.equal(byBox["PK-B"].lines.length, 1);
  var tagged = byBox["PK-A"].lines.find((l) => l.barcode === "8850333333333");
  assert.equal(tagged.sku, "");
  assert.equal(tagged.flag, "NOT IN MASTER");
  var check = packingCounterCheck(sohMapFromRows([]), Object.values(byBox));
  assert.equal(check.totals.missingSku, 3);
  assert.equal(check.totals.packedPcs, 6);
});

test("buildCounterCheckExcelData reconciles totals and SKU column", () => {
  var bundles = [
    {
      boxNo: "PK-NIM",
      lines: [
        { sku: "", barcode: "9900111122222", desc: "One", brand: "X", qty: 2, flag: "NOT IN MASTER", boxSeq: 1 },
        { sku: "-", barcode: "9900333344444", desc: "Two", brand: "Y", qty: 3, flag: "NOT IN MASTER", boxSeq: 1 },
      ],
    },
  ];
  var check = enrichCounterCheck(packingCounterCheck(sohMapFromRows([{ sku: "Z", qty: 1 }]), bundles));
  var data = buildCounterCheckExcelData({
    counter: "Test counter",
    check,
    bundles,
    stamp: "20261225-1200",
    includeStatusSheets: true,
  });
  assert.ok(data);
  var summary = Object.fromEntries(data.sheets[0].aoa.slice(1));
  assert.equal(summary["Packed pcs"], 5);
  assert.equal(summary["Not-in-POS SKU"], 2);
  assert.equal(summary["Not-in-POS pcs"], 5);

  var allBody = data.sheets[1].aoa.slice(1);
  var packedSum = allBody.reduce((n, r) => n + (Number(r[9]) || 0), 0);
  assert.equal(packedSum, 5);
  allBody
    .filter((r) => r[5] === "-")
    .forEach((r) => {
      assert.ok(!String(r[5]).includes("__NIM__"));
      assert.match(String(r[3]), /NOT IN MASTER/);
    });

  var byPk = data.sheets[2].aoa.slice(1);
  var byPkQty = byPk.reduce((n, r) => n + (Number(r[6]) || 0), 0);
  assert.equal(byPkQty, 5);
  assert.equal(data.byPkPacked, 5);
  assert.equal(data.allPacked, 5);
  byPk.forEach((r) => {
    assert.ok(!String(r[2]).includes("__NIM__"));
    assert.match(String(r[8]), /not in POS/);
  });
});

test("filterCounterCheckRows finds NIM by barcode", () => {
  var rows = [
    {
      rowKey: "__NIM__:9900555566666",
      sku: "-",
      barcode: "9900555566666",
      desc: "Find me",
      status: "missing",
      notInMaster: true,
      packed: 1,
      soh: 0,
    },
  ];
  var hit = filterCounterCheckRows(rows, { query: "9900555566666" });
  assert.equal(hit.length, 1);
  assert.deepEqual(counterCheckRowFlags(rows[0]), ["NOT IN MASTER"]);
});