import test from "node:test";
import assert from "node:assert/strict";
import {
  packingSkuQtyMap,
  counterCheckDraftQtyMap,
  packingSohSummary,
  packingSohMismatches,
  buildPackingReviewRows,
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
  counterCheckRowMatchesIssue,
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

test("packing SOH / review stay SKU-only when NIM lines are mixed in", () => {
  var lines = [
    { sku: "REAL1", qty: 2 },
    { sku: "", barcode: "8850111111111", qty: 3, flag: "NOT IN MASTER" },
    { sku: "-", barcode: "8850222222222", qty: 1, flag: "NOT IN MASTER" },
  ];
  var map = packingSkuQtyMap(lines);
  assert.deepEqual(map, { REAL1: 2 });
  assert.ok(!Object.keys(map).some((k) => k.includes("__NIM__")));

  var soh = sohMapFromRows([{ sku: "REAL1", qty: 5 }]);
  var summary = packingSohSummary(lines, soh);
  assert.equal(summary.missingSku, 0);
  assert.equal(summary.packedPcs, 2);

  var mm = packingSohMismatches(lines, soh);
  assert.ok(!mm.some((m) => String(m.sku).includes("__NIM__")));

  var review = buildPackingReviewRows(lines, soh);
  assert.ok(!review.some((r) => String(r.sku).includes("__NIM__")));
  assert.equal(review.find((r) => r.sku === "REAL1").packed, 2);

  var draftMap = counterCheckDraftQtyMap(lines);
  assert.equal(draftMap.REAL1, 2);
  assert.equal(draftMap["__NIM__:8850111111111"], 3);

  var nimKey = "__NIM__:8850999999999";
  var check = enrichCounterCheck(
    packingCounterCheck(sohMapFromRows([]), [
      {
        boxNo: "PK-OPEN",
        lines: [{ sku: "", barcode: "8850999999999", qty: 1, flag: "NOT IN MASTER" }],
      },
    ]),
    { draftPacked: { [nimKey]: 4 } }
  );
  var nimRow = check.rows.find((r) => r.rowKey === nimKey);
  assert.ok(nimRow);
  assert.equal(nimRow.draftPacked, 4);
  assert.ok(counterCheckRowMatchesIssue(nimRow, "unsaved"));
});

test("packingCounterCheck aggregates NIM across PKs (not via packingSkuQtyMap)", () => {
  var nimA = { sku: "", ean: "8850111111111", barcode: "8850111111111", desc: "NIM A", qty: 2, flag: "NOT IN MASTER" };
  var bundles = [
    { boxNo: "PK-1", lines: [nimA, { sku: "REAL1", qty: 1 }] },
    { boxNo: "PK-2", lines: [{ sku: "", ean: "8850111111111", barcode: "8850111111111", qty: 4, flag: "NOT IN MASTER" }] },
  ];
  assert.deepEqual(packingSkuQtyMap(bundles[0].lines.concat(bundles[1].lines)), { REAL1: 1 });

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

test("pkExportRowsToLines Box → By PK box column with fallback", () => {
  var cols = ["BoxNo", "SKU", "EAN scanned", "Description", "Brand", "Qty", "Flag", "Box"];
  var rows = [
    ["PK-M", "SKU1", "", "A", "B", "1", "", "2"],
    ["PK-M", "-", "8850888888888", "NIM line", "B", "1", "NOT IN MASTER", "3"],
    ["PK-M", "sku2", "", "C", "B", "1", "", ""],
  ];
  var byBox = pkExportRowsToLines({ cols, rows });
  var lines = byBox["PK-M"].lines;
  assert.equal(lines.find((l) => l.sku === "SKU1").boxSeq, 2);
  assert.equal(lines.find((l) => l.barcode === "8850888888888").boxSeq, 3);
  assert.equal(lines.find((l) => l.sku === "sku2").boxSeq, undefined);

  var check = packingCounterCheck(
    sohMapFromRows([
      { sku: "SKU1", qty: 1 },
      { sku: "SKU2", qty: 1 },
    ]),
    [byBox["PK-M"]]
  );
  var data = buildCounterCheckExcelData({
    counter: "Multi-box",
    check,
    bundles: [byBox["PK-M"]],
    stamp: "20261225-box",
  });
  var byPk = data.sheets[2].aoa.slice(1);
  assert.equal(byPk.find((r) => r[2] === "SKU1")[1], 2);
  assert.equal(byPk.find((r) => r[3] === "8850888888888")[1], 3);
  assert.equal(byPk.find((r) => r[2] === "SKU2")[1], 1);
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