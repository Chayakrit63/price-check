/**
 * Unit & regression tests for the upgraded Counter Check Data Reconciliation Workspace
 * (KPI summary, sorting, brand breakdown, per-PK drill-down, targeted LINE copy reports,
 * enhanced multi-mode Excel exports, and index.html UI wiring).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import {
  VERSION,
  PK_EXPORT_CSV_COLS,
  COUNTER_CHECK_ISSUE_DEFS,
  COUNTER_CHECK_SORT_DEFS,
  sohMapFromRows,
  packingCounterCheck,
  enrichCounterCheck,
  filterCounterCheckRows,
  counterCheckIssueCounts,
  counterCheckRowDiff,
  counterCheckRowPct,
  sortCounterCheckRows,
  counterCheckKpiSummary,
  counterCheckBrandBreakdown,
  counterCheckBuildRowPkMap,
  counterCheckBuildPkOverview,
  formatCounterCheckCopyReport,
  buildCounterCheckExcelData,
  pkExportRowsToLines,
} from "../lib/catalog-core.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const HTML_PATH = join(__dirname, "..", "index.html");
const HTML = readFileSync(HTML_PATH, "utf8");

function buildSampleScenario() {
  const sohMap = sohMapFromRows([
    { sku: "SKU-DONE", barcode: "8850000000001", desc: "DIPTYQUE DOSON EDP 75ML", brand: "DIPTYQUE", type: "STOCK", qty: 4 },
    { sku: "SKU-PART", barcode: "8850000000002", desc: "DIPTYQUE PHILOSYKOS EDP 75ML", brand: "DIPTYQUE", type: "STOCK", qty: 10 },
    { sku: "SKU-ZERO", barcode: "8850000000003", desc: "BYREDO BLANCHE TESTER 100ML", brand: "BYREDO", type: "TESTER", qty: 6 },
    { sku: "SKU-OVER", barcode: "8850000000004", desc: "LE LABO SANTAL 33 EDP 50ML", brand: "LE LABO", type: "STOCK", qty: 2 },
    { sku: "SKU-SWAP-SHORT", barcode: "8850000000005", desc: "DR VRANJES ROSSO NOBILE DIFFUSER 250ML", brand: "DR VRANJES", type: "STOCK", qty: 3 },
  ]);

  const bundles = [
    {
      boxNo: "PK-261225-001",
      lines: [
        { sku: "SKU-DONE", barcode: "8850000000001", desc: "DIPTYQUE DOSON EDP 75ML", brand: "DIPTYQUE", qty: 2, boxSeq: 1 },
        { sku: "SKU-PART", barcode: "8850000000002", desc: "DIPTYQUE PHILOSYKOS EDP 75ML", brand: "DIPTYQUE", qty: 4, boxSeq: 1 },
        { sku: "SKU-OVER", barcode: "8850000000004", desc: "LE LABO SANTAL 33 EDP 50ML", brand: "LE LABO", qty: 5, boxSeq: 1 },
      ],
    },
    {
      boxNo: "PK-261225-002",
      lines: [
        { sku: "SKU-DONE", barcode: "8850000000001", desc: "DIPTYQUE DOSON EDP 75ML", brand: "DIPTYQUE", qty: 2, boxSeq: 1 },
        { sku: "SKU-SWAP-OVER", barcode: "8850000000005", desc: "DR VRANJES ROSSO NOBILE DIFFUSER 250ML ALT", brand: "DR VRANJES", qty: 2, boxSeq: 1 },
        { sku: "-", barcode: "9990001112223", desc: "MYSTERY GIFT POUCH", brand: "", qty: 3, boxSeq: 2, flag: "NOT IN MASTER" },
      ],
    },
  ];

  const master = {
    "SKU-DONE": { SKU: "SKU-DONE", Brand: "DIPTYQUE", Category: "EDP" },
    "SKU-PART": { SKU: "SKU-PART", Brand: "DIPTYQUE", Category: "EDP" },
    "SKU-ZERO": { SKU: "SKU-ZERO", Brand: "BYREDO", Category: "TESTER" },
    "SKU-OVER": { SKU: "SKU-OVER", Brand: "LE LABO", Category: "EDP" },
    "SKU-SWAP-SHORT": { SKU: "SKU-SWAP-SHORT", Brand: "DR VRANJES", Category: "DIFFUSER" },
    "SKU-SWAP-OVER": { SKU: "SKU-SWAP-OVER", Brand: "DR VRANJES", Category: "DIFFUSER" },
  };
  const base = packingCounterCheck(sohMap, bundles);
  const check = enrichCounterCheck(base, { lookupMaster: (k) => master[String(k || "").toUpperCase()] || null });
  check.rows.forEach((r) => {
    const m = master[String(r.sku || "").toUpperCase()];
    if (!r.brand && !r.notInMaster && m) r.brand = m.Brand;
  });
  check.totals.pkCount = 2;
  return { sohMap, bundles, check };
}

test("counter-check-workspace: VERSION lockstep 20261226a", () => {
  assert.equal(VERSION, "20261226a");
});

test("issues and notInMaster issue filters + PK box number search in filterCounterCheckRows", () => {
  const { check } = buildSampleScenario();
  const keys = COUNTER_CHECK_ISSUE_DEFS.map((d) => d.key);
  assert.ok(keys.includes("issues"), "COUNTER_CHECK_ISSUE_DEFS includes issues");
  assert.ok(keys.includes("notInMaster"), "COUNTER_CHECK_ISSUE_DEFS includes notInMaster");

  const counts = counterCheckIssueCounts(check.rows);
  // Done = 1 (SKU-DONE), Issues = 5 (SKU-PART, SKU-ZERO, SKU-OVER, SKU-SWAP-SHORT, SKU-SWAP-OVER, NIM => wait: 6 total rows - 1 done = 6?)
  assert.equal(counts.ALL.sku, 7);
  assert.equal(counts.done.sku, 1);
  assert.equal(counts.issues.sku, 6);
  assert.equal(counts.notInMaster.sku, 1);

  const issueRows = filterCounterCheckRows(check.rows, { issueCat: "issues" });
  assert.equal(issueRows.length, 6);
  assert.ok(issueRows.every((r) => r.status !== "done"));

  const nimRows = filterCounterCheckRows(check.rows, { issueCat: "notInMaster" });
  assert.equal(nimRows.length, 1);
  assert.equal(nimRows[0].notInMaster, true);
  assert.equal(nimRows[0].barcode, "9990001112223");

  // Search by PK box number matches rows packed in that box
  const box2Rows = filterCounterCheckRows(check.rows, { issueCat: "ALL", query: "PK-261225-002" });
  assert.equal(box2Rows.length, 3);
  assert.ok(box2Rows.some((r) => r.sku === "SKU-DONE"));
  assert.ok(box2Rows.some((r) => r.sku === "SKU-SWAP-OVER"));
  assert.ok(box2Rows.some((r) => r.notInMaster));
});

test("counterCheckRowDiff, counterCheckRowPct, and all 8 sortCounterCheckRows modes", () => {
  const { check } = buildSampleScenario();
  const origOrder = check.rows.map((r) => r.rowKey || r.sku);

  const doneRow = check.rows.find((r) => r.sku === "SKU-DONE");
  const partRow = check.rows.find((r) => r.sku === "SKU-PART");
  const overRow = check.rows.find((r) => r.sku === "SKU-OVER");
  const nimRow = check.rows.find((r) => r.notInMaster);

  assert.equal(counterCheckRowDiff(doneRow), 0);
  assert.equal(counterCheckRowDiff(partRow), -6);
  assert.equal(counterCheckRowDiff(overRow), 3);
  assert.equal(counterCheckRowDiff(nimRow), 3);

  assert.equal(counterCheckRowPct(doneRow), 100);
  assert.equal(counterCheckRowPct(partRow), 40);
  assert.equal(counterCheckRowPct(overRow), 100);
  assert.equal(counterCheckRowPct(nimRow), null);

  assert.equal(COUNTER_CHECK_SORT_DEFS.length, 8);

  // shortDesc: SKU-PART (left 6, soh 10) then SKU-ZERO (left 6, soh 6) then SKU-SWAP-SHORT (left 3)
  const byShort = sortCounterCheckRows(check.rows, "shortDesc");
  assert.equal(byShort[0].sku, "SKU-PART");
  assert.equal(byShort[1].sku, "SKU-ZERO");
  assert.equal(byShort[2].sku, "SKU-SWAP-SHORT");

  // overDesc: SKU-OVER (+3, packed 5) & NIM (+3, packed 3) & SKU-SWAP-OVER (+2)
  const byOver = sortCounterCheckRows(check.rows, "overDesc");
  assert.equal(byOver[0].sku, "SKU-OVER");
  assert.equal(byOver[1].notInMaster, true);
  assert.equal(byOver[2].sku, "SKU-SWAP-OVER");

  // absDiffDesc: |diff|=6 first
  const byAbs = sortCounterCheckRows(check.rows, "absDiffDesc");
  assert.equal(Math.abs(counterCheckRowDiff(byAbs[0])), 6);
  assert.equal(Math.abs(counterCheckRowDiff(byAbs[1])), 6);

  // pctAsc: 0% rows first (SKU-ZERO left 6, SKU-SWAP-SHORT left 3), then 40% (SKU-PART), ..., No POS last
  const byPct = sortCounterCheckRows(check.rows, "pctAsc");
  assert.equal(byPct[0].sku, "SKU-ZERO");
  assert.equal(byPct[1].sku, "SKU-SWAP-SHORT");
  assert.equal(byPct[2].sku, "SKU-PART");
  assert.equal(counterCheckRowPct(byPct[byPct.length - 1]), null);

  // sohDesc: SKU-PART (10), SKU-ZERO (6), SKU-DONE (4)
  const bySoh = sortCounterCheckRows(check.rows, "sohDesc");
  assert.equal(bySoh[0].sku, "SKU-PART");
  assert.equal(bySoh[1].sku, "SKU-ZERO");
  assert.equal(bySoh[2].sku, "SKU-DONE");

  // skuAsc & brandAsc
  const bySku = sortCounterCheckRows(check.rows, "skuAsc");
  assert.equal(bySku[0].barcode, "9990001112223"); // "999..." < "SKU-..."
  const byBrand = sortCounterCheckRows(check.rows, "brandAsc");
  assert.equal(byBrand[0].brand, "BYREDO");
  assert.equal(byBrand[byBrand.length - 1].brand, ""); // blank brand sorts last

  // Non-mutating guarantee
  assert.deepEqual(check.rows.map((r) => r.rowKey || r.sku), origOrder);
});

test("counterCheckKpiSummary and counterCheckBrandBreakdown metrics", () => {
  const { check } = buildSampleScenario();
  const kpi = counterCheckKpiSummary(check, check.rows);

  // POS total = 4 + 10 + 6 + 2 + 3 = 25; Packed total = 4 + 4 + 0 + 5 + 0 + 2 + 3 = 18
  // Credited packed = min(4,4) + min(10,4) + 0 + min(2,5) + 0 = 10 -> 40%
  assert.equal(kpi.sohPcs, 25);
  assert.equal(kpi.packedPcs, 18);
  assert.equal(kpi.creditedPcs, 10);
  assert.equal(kpi.pct, 40);
  assert.equal(kpi.tone, "bad");
  assert.equal(kpi.netVariance, -7);
  assert.equal(kpi.doneSku, 1);
  assert.equal(kpi.leftoverSku, 3);
  assert.equal(kpi.leftoverPcs, 15);
  assert.equal(kpi.notStartedSku, 2);
  assert.equal(kpi.partialSku, 1);
  assert.equal(kpi.overSku, 1);
  assert.equal(kpi.overPcs, 3);
  assert.equal(kpi.missingSku, 2);
  assert.equal(kpi.missingPcs, 5);
  assert.equal(kpi.extraPcs, 8);
  assert.equal(kpi.issueSku, 6);
  assert.equal(kpi.swapPairCount, 1);
  assert.equal(kpi.notInMasterSku, 1);
  assert.equal(kpi.notInMasterPcs, 3);

  const brands = counterCheckBrandBreakdown(check.rows);
  assert.ok(brands.length >= 4);
  // Sorted by discrepancyPcs desc: DIPTYQUE (6), BYREDO (6), DR VRANJES (5), LE LABO (3), "—" (3)
  assert.equal(brands[0].discrepancyPcs, 6);
  assert.equal(brands[1].discrepancyPcs, 6);
  const drv = brands.find((b) => b.brand === "DR VRANJES");
  assert.equal(drv.leftPcs, 3);
  assert.equal(drv.missingPcs, 2);
  assert.equal(drv.discrepancyPcs, 5);

  const limited = counterCheckBrandBreakdown(check.rows, { limit: 2 });
  assert.equal(limited.length, 2);
});

test("counterCheckBuildRowPkMap and counterCheckBuildPkOverview per-box audit", () => {
  const { sohMap, bundles, check } = buildSampleScenario();
  const pkMap = counterCheckBuildRowPkMap(bundles, sohMap);

  assert.deepEqual(
    pkMap["SKU-DONE"].map((p) => ({ boxNo: p.boxNo, qty: p.qty })),
    [
      { boxNo: "PK-261225-001", qty: 2 },
      { boxNo: "PK-261225-002", qty: 2 },
    ]
  );
  assert.equal(pkMap["SKU-OVER"][0].qty, 5);

  const overview = counterCheckBuildPkOverview(bundles, check, sohMap);
  assert.equal(overview.length, 2);
  // PK-261225-002 has 2 alerts (SKU-SWAP-OVER missing+swapped + NIM missing+nim) vs PK-261225-001 has 1 alert (SKU-OVER)
  assert.equal(overview[0].boxNo, "PK-261225-002");
  assert.equal(overview[0].issueCount, 2);
  assert.equal(overview[0].missingCount, 2);
  assert.equal(overview[0].nimCount, 1);
  assert.equal(overview[0].swappedCount, 1);
  assert.equal(overview[0].totalPcs, 7);

  assert.equal(overview[1].boxNo, "PK-261225-001");
  assert.equal(overview[1].issueCount, 1);
  assert.equal(overview[1].overCount, 1);
  assert.equal(overview[1].totalPcs, 11);
});

test("formatCounterCheckCopyReport produces structured Thai reports for all 4 modes", () => {
  const { sohMap, bundles, check } = buildSampleScenario();
  const rowPkMap = counterCheckBuildRowPkMap(bundles, sohMap);
  const opts = {
    counter: "GAYSORN - DR. VRANJES",
    asOf: "25/12/2026",
    check,
    rows: check.rows,
    rowPkMap,
    includedOpen: false,
  };

  const exec = formatCounterCheckCopyReport("executive", opts);
  assert.match(exec, /Counter check · GAYSORN - DR\. VRANJES/);
  assert.match(exec, /ครบ 40%/);
  assert.match(exec, /แยกตามกลุ่ม \(By Group\)/);
  assert.match(exec, /Top \d+ ส่วนต่างมากสุด/);

  const short = formatCounterCheckCopyReport("shortage", opts);
  assert.match(short, /รายการที่ยังขาด \(3 SKU \/ ขาด 15 ชิ้น\)/);
  assert.match(short, /SKU-PART \| ขาด 6/);
  assert.match(short, /SKU-ZERO \| ขาด 6/);

  const extra = formatCounterCheckCopyReport("overMissing", opts);
  assert.match(extra, /เกิน \+ No POS \(3 SKU \/ \+8 ชิ้น\)/);
  assert.match(extra, /PK-261225-001 ×5/);
  assert.match(extra, /\[NIM\]/);

  const swap = formatCounterCheckCopyReport("swapped", opts);
  assert.match(swap, /คู่ที่คาดว่าสแกนสลับ \(1 คู่\)/);
  assert.match(swap, /ฝั่งเกิน\/No POS: SKU-SWAP-OVER/);
  assert.match(swap, /ฝั่งขาด: SKU-SWAP-SHORT/);
});

test("buildCounterCheckExcelData: legacy default unchanged + enhanced full/issues/filtered modes with formulas", () => {
  const { sohMap, bundles, check } = buildSampleScenario();

  // 1. Legacy default (no enhanced flag) keeps exact 14-column layout & sheet structure
  const legacy = buildCounterCheckExcelData({
    counter: "GAYSORN - DR. VRANJES",
    asOf: "25/12/2026",
    check,
    bundles,
    sohMap,
    includeStatusSheets: true,
    now: new Date("2026-12-25T10:00:00Z"),
  });
  assert.equal(legacy.sheets[0].name, "Summary");
  assert.equal(legacy.sheets[1].name, "All SKUs");
  assert.equal(legacy.sheets[1].aoa[0].length, 14);
  assert.equal(legacy.sheets[2].name, "By PK");
  assert.equal(legacy.sheets.length, 12); // Summary + All SKUs + By PK + 9 status sheets

  // 2. Enhanced Full mode
  const full = buildCounterCheckExcelData({
    counter: "GAYSORN - DR. VRANJES",
    asOf: "25/12/2026",
    check,
    bundles,
    sohMap,
    includeStatusSheets: true,
    includeActionSheet: true,
    enhanced: true,
    exportMode: "full",
    now: new Date("2026-12-25T10:00:00Z"),
  });
  assert.equal(full.sheets[0].name, "Summary");
  assert.equal(full.sheets[0].sheetMeta.kind, "summary");
  assert.ok(full.sheets[0].sheetMeta.groupHeaderRow >= 0);
  assert.ok(full.sheets[0].sheetMeta.brandHeaderRow > full.sheets[0].sheetMeta.groupEndRow);
  // Summary side table has "By Group" header in col D (index 3)
  assert.equal(full.sheets[0].aoa[full.sheets[0].sheetMeta.groupHeaderRow][3], "By Group");
  assert.equal(full.sheets[0].aoa[full.sheets[0].sheetMeta.brandHeaderRow][3], "By Brand");

  assert.equal(full.sheets[1].name, "Action Needed");
  assert.equal(full.sheets[1].aoa[0].length, 16); // 14 + Diff + % Done
  assert.equal(full.sheets[1].aoa[0][14], "Diff (Packed-POS)");
  assert.equal(full.sheets[1].aoa[0][15], "% Done");
  // Action Needed has 6 issue rows + 1 header + 1 TOTAL = 8 rows
  assert.equal(full.sheets[1].aoa.length, 8);
  assert.equal(full.sheets[1].aoa[7][0], "รวม · TOTAL");
  assert.ok(full.sheets[1].formulas.length >= 4);
  assert.ok(full.sheets[1].formulas.every((fc) => !String(fc.f).startsWith("=") && typeof fc.v === "number"));

  // All SKUs includes per-PK qty formatting in PK nos column (index 13)
  const allSheet = full.sheets.find((s) => s.name === "All SKUs");
  const doneRowAoa = allSheet.aoa.find((r) => r[5] === "SKU-DONE");
  assert.match(doneRowAoa[13], /PK-261225-001 \(2\)/);
  assert.match(doneRowAoa[13], /PK-261225-002 \(2\)/);
  assert.equal(allSheet.aoa[allSheet.aoa.length - 1][0], "รวม · TOTAL");

  // By PK sheet has Status + Diff + TOTAL formula with cached value 18
  const byPk = full.sheets.find((s) => s.name === "By PK");
  assert.equal(byPk.aoa[0][9], "Status");
  assert.equal(byPk.aoa[0][10], "Diff (Packed-POS)");
  assert.equal(byPk.aoa[byPk.aoa.length - 1][0], "รวม · TOTAL");
  assert.equal(byPk.formulas[0].v, 18);

  // 3. Issues-only mode
  const issuesOnly = buildCounterCheckExcelData({
    counter: "GAYSORN - DR. VRANJES",
    asOf: "25/12/2026",
    check,
    bundles,
    sohMap,
    enhanced: true,
    exportMode: "issues",
    now: new Date("2026-12-25T10:00:00Z"),
  });
  assert.match(issuesOnly.fileName, /_Issues_/);
  assert.deepEqual(
    issuesOnly.sheets.map((s) => s.name),
    ["Summary", "Action Needed", "By PK (Issues)"]
  );
  assert.ok(issuesOnly.sheets[1].aoa.some((r) => r[5] === "SKU-SWAP-OVER" && /สลับ/.test(String(r[3]))));

  // 4. Filtered-only mode
  const filteredOnly = buildCounterCheckExcelData({
    counter: "GAYSORN - DR. VRANJES",
    asOf: "25/12/2026",
    check,
    bundles,
    sohMap,
    enhanced: true,
    exportMode: "filtered",
    filter: { issueCat: "leftover", typeCat: "STOCK", brand: "DIPTYQUE", query: "" },
    viewRows: check.rows.filter((r) => r.sku === "SKU-PART"),
    now: new Date("2026-12-25T10:00:00Z"),
  });
  assert.match(filteredOnly.fileName, /_Filtered_/);
  assert.deepEqual(
    filteredOnly.sheets.map((s) => s.name),
    ["Summary", "Filtered"]
  );
  assert.equal(filteredOnly.sheets[1].aoa.length, 3); // header + 1 row + TOTAL
});

test("index.html wires Counter Check Data Reconciliation Workspace UI, CSS, and interactive controls", () => {
  assert.match(HTML, /class="sheet-x hidden" id="sh-x"/);
  assert.match(HTML, /sheet--ctr-check/);
  assert.match(HTML, /id="ctr-check-kpi"/);
  assert.match(HTML, /id="ctr-check-views"/);
  assert.match(HTML, /id="ctr-check-sort"/);
  assert.match(HTML, /id="ctr-check-reset"/);
  assert.match(HTML, /id="ctr-check-copy-menu"/);
  assert.match(HTML, /id="ctr-check-xlsx-menu"/);
  assert.match(HTML, /data-exp-m="grf"/);
  assert.match(HTML, /function ctrCheckDashRadarHtml\(/);
  assert.match(HTML, /ctr-tbl-head/);
  assert.match(HTML, /ctr-row-pks-drawer/);
  assert.match(HTML, /ctr-pk-card/);
  assert.match(HTML, /ctr-swap-grid/);
  // Dark mode accent borders preserved
  assert.match(HTML, /html\[data-theme="dark"\] \.ctr-check-item\.st-done\{border-left-color:#3fb978\}/);
  assert.match(HTML, /html\[data-theme="dark"\] \.ctr-kpi--short\{border-top-color:#f59e0b\}/);
  // Unique #ctr-check-list contract stays intact
  assert.equal((HTML.match(/id="ctr-check-list"/g) || []).length, 1);
  // pkApplySheetExtras applies '@' text format at the end
  assert.match(HTML, /ws\[a\]\.z="@"/);
  assert.match(HTML, /cellObj\.v=fc\.v/);
});
