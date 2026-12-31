import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  VERSION as CORE_VERSION,
  formatDisplayBoxNo,
  resolveShortPackBoxEnter,
  packingCounterCheck,
  enrichCounterCheck,
  counterCheckBuildRowPkMap,
  formatCounterCheckCopyReport,
  buildCounterCheckExcelData,
} from "../lib/catalog-core.mjs";
import {
  VERSION as GRF_VERSION,
  buildGrfPackingListSheet,
  buildGrfExcelData,
  boxesFromExportRows,
} from "../lib/grf-export.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PRODUCT_DIR = join(__dirname, "..");
const REPO_ROOT = join(PRODUCT_DIR, "..");
const HTML = readFileSync(join(PRODUCT_DIR, "index.html"), "utf8");
const ROOT_HTML = readFileSync(join(REPO_ROOT, "index.html"), "utf8");
const VERSION_JSON = JSON.parse(readFileSync(join(PRODUCT_DIR, "version.json"), "utf8"));

function extractBetween(src, startNeedle, endNeedle) {
  const s = src.indexOf(startNeedle);
  assert.notEqual(s, -1, "Missing start needle: " + startNeedle);
  const e = src.indexOf(endNeedle, s + startNeedle.length);
  assert.notEqual(e, -1, "Missing end needle: " + endNeedle);
  return src.slice(s, e);
}

test("version.json matches APP_VER, ?v=, CatalogCore.VERSION, and GrfExport.VERSION (20261231c)", () => {
  assert.equal(VERSION_JSON.ver, "20261231c");
  assert.equal(CORE_VERSION, VERSION_JSON.ver);
  assert.equal(GRF_VERSION, VERSION_JSON.ver);
  assert.match(HTML, new RegExp(`var APP_VER="${VERSION_JSON.ver}";`));
  assert.match(ROOT_HTML, new RegExp(`var APP_VER="${VERSION_JSON.ver}";`));
  const queryVers = [...HTML.matchAll(/lib\/[a-z0-9-]+\.mjs\?v=([0-9a-z]+)/g)].map((m) => m[1]);
  assert.ok(queryVers.length >= 15, "Expected >=15 versioned module scripts in product-info/index.html");
  for (const v of queryVers) {
    assert.equal(v, VERSION_JSON.ver);
  }
});

test("version update banner: non-intrusive visibilitychange fetch (no auto-reload)", () => {
  assert.match(HTML, /id="app-ver-banner"/);
  assert.match(HTML, /id="app-ver-reload"[^>]*>มีเวอร์ชันใหม่ — แตะเพื่อรีเฟรช</);
  assert.match(HTML, /id="app-ver-dismiss"/);
  const block = extractBetween(HTML, "(function pkInitVersionCheck(){", "</script>");
  assert.match(block, /5\*60\*1000/);
  assert.match(block, /fetch\("\.\/version\.json\?_="\+now,\s*\{cache:"no-store"\}\)/);
  assert.match(block, /visibilitychange/);
  assert.match(block, /banner\.classList\.remove\("hidden"\)/);
  assert.doesNotMatch(block, /location\.reload/);
  assert.doesNotMatch(block, /location\.replace/);
});

test("pkDisplayBoxNo fallback works cleanly when CatalogCore is absent/stale", () => {
  const fnSrc = extractBetween(HTML, "function pkDisplayBoxNo(no){", "\nfunction pkResolveTypedBoxEnter");
  const pkDisplayBoxNo = new Function(`var window = {}; ${fnSrc}; return pkDisplayBoxNo;`)();
  assert.equal(pkDisplayBoxNo("PK-CLPD-261229-001"), "PK-261229-001");
  assert.equal(pkDisplayBoxNo("pk-clom149-261229-012"), "PK-261229-012");
  assert.equal(pkDisplayBoxNo("PK-261228-004"), "PK-261228-004");
  assert.equal(pkDisplayBoxNo(""), "");
  assert.equal(pkDisplayBoxNo("  "), "");
  assert.equal(pkDisplayBoxNo("NOT-A-BOX"), "NOT-A-BOX");
});

test("resolveShortPackBoxEnter: active counter vs other counter vs ambiguous vs full boxNo", () => {
  const boxes = [
    { boxNo: "PK-CLPD-261228-014", from: "CENTRAL CHIDLOM - PRADA", status: "Closed" },
    { boxNo: "PK-261228-014", from: "SIAM PARAGON - PRADA", status: "Closed" },
    { boxNo: "PK-261228-002", from: "SIAM PARAGON - PRADA", status: "Closed" },
    { boxNo: "PK-CLPD-261229-001", from: "CENTRAL CHIDLOM - PRADA", status: "Open" },
    { boxNo: "PK-HQPR-261229-001", from: "SIAM PARAGON - PRADA", status: "Open" },
    { boxNo: "PK-CLPD-261228-001", from: "CENTRAL CHIDLOM - PRADA", status: "Deleted" },
  ];

  // 1) Active counter = Chidlom, typed short PK-261228-014 -> opens Chidlom's full boxNo (not Paragon's legacy!)
  const rChidlom = resolveShortPackBoxEnter("PK-261228-014", {
    boxes,
    activeCounter: "CENTRAL CHIDLOM - PRADA",
  });
  assert.equal(rChidlom.action, "open");
  assert.equal(rChidlom.boxNo, "PK-CLPD-261228-014");
  assert.equal(rChidlom.reason, "active-counter");

  // 2) Active counter = Paragon, typed short PK-261228-014 -> opens Paragon's legacy PK-261228-014
  const rParagon = resolveShortPackBoxEnter("PK-261228-014", {
    boxes,
    activeCounter: "SIAM PARAGON - PRADA",
  });
  assert.equal(rParagon.action, "open");
  assert.equal(rParagon.boxNo, "PK-261228-014");
  assert.equal(rParagon.reason, "active-counter");

  // 3) Active counter = Chidlom, typed PK-261228-002 (only Paragon has it) -> list, never open wrong store
  const rOther = resolveShortPackBoxEnter("PK-261228-002", {
    boxes,
    activeCounter: "CENTRAL CHIDLOM - PRADA",
  });
  assert.equal(rOther.action, "list");
  assert.equal(rOther.reason, "other-counter");
  assert.equal(rOther.matches.length, 1);
  assert.equal(rOther.matches[0].boxNo, "PK-261228-002");

  // 4) HQ / __ALL__ (no specific counter) + short PK-261229-001 -> list (ambiguous across 2 stores)
  const rAll = resolveShortPackBoxEnter("PK-261229-001", {
    boxes,
    activeCounter: "__ALL__",
  });
  assert.equal(rAll.action, "list");
  assert.equal(rAll.reason, "ambiguous");
  assert.equal(rAll.matches.length, 2);

  // 5) No active counter + single matching box -> still list (never guess without counter)
  const rNoCtr = resolveShortPackBoxEnter("PK-261228-002", {
    boxes,
    activeCounter: "",
  });
  assert.equal(rNoCtr.action, "list");
  assert.equal(rNoCtr.reason, "no-counter");

  // 6) Deleted box is ignored
  const rDeleted = resolveShortPackBoxEnter("PK-261228-001", {
    boxes,
    activeCounter: "CENTRAL CHIDLOM - PRADA",
  });
  assert.equal(rDeleted.action, "list");
  assert.equal(rDeleted.reason, "not-found");

  // 7) Full tagged boxNo or multi-line QR payload opens directly regardless of counter
  const rFull = resolveShortPackBoxEnter("PK-HQPR-261229-001", {
    boxes,
    activeCounter: "CENTRAL CHIDLOM - PRADA",
  });
  assert.equal(rFull.action, "open");
  assert.equal(rFull.boxNo, "PK-HQPR-261229-001");
  assert.equal(rFull.reason, "full");

  const rQr = resolveShortPackBoxEnter("PK-261228-014 BOX 1/2\nTo: WHS", {
    boxes,
    activeCounter: "__ALL__",
  });
  assert.equal(rQr.action, "open");
  assert.equal(rQr.boxNo, "PK-261228-014");
  assert.equal(rQr.boxSeq, 1);
  assert.equal(rQr.reason, "full");

  // 8) Local draft matches inside active counter
  const rDraft = resolveShortPackBoxEnter("PK-261229-009", {
    boxes: [],
    drafts: {
      d1: { boxNo: "PK-CLPD-261229-009", from: "CENTRAL CHIDLOM - PRADA", status: "Open" },
    },
    activeCounter: "CENTRAL CHIDLOM - PRADA",
  });
  assert.equal(rDraft.action, "open");
  assert.equal(rDraft.boxNo, "PK-CLPD-261229-009");

  // 9) __ALL__ (or empty activeCounter) with stale currentBoxFrom from PK.cur MUST NOT auto-open
  const rAllWithStaleCur = resolveShortPackBoxEnter("PK-261229-001", {
    boxes,
    activeCounter: "__ALL__",
    currentBoxFrom: "CENTRAL CHIDLOM - PRADA",
  });
  assert.equal(rAllWithStaleCur.action, "list");
  assert.equal(rAllWithStaleCur.reason, "ambiguous");

  const rEmptyWithStaleCur = resolveShortPackBoxEnter("PK-261229-001", {
    boxes,
    activeCounter: "",
    currentBoxFrom: "CENTRAL CHIDLOM - PRADA",
  });
  assert.equal(rEmptyWithStaleCur.action, "list");
  assert.equal(rEmptyWithStaleCur.reason, "ambiguous");
});

test("pkResolveTypedBoxEnter fallback shim: __ALL__ or empty activeCounter with stale PK.cur returns list", () => {
  const dispSrc = extractBetween(HTML, "function pkDisplayBoxNo(no){", "\nfunction pkResolveTypedBoxEnter");
  const resolveSrc = extractBetween(HTML, "function pkResolveTypedBoxEnter(text){", "\nfunction pkLoad");
  const parseSrc = extractBetween(HTML, "function parsePackScan(text){", "\nfunction boxNoOf");
  const makeHarness = ({ activeCounter, mode, pkView, curFrom }) =>
    new Function(
      "deps",
      `
      var window = {};
      var MODE = deps.mode;
      var PKVIEW = deps.pkView;
      var PK = { drafts: { d1: { boxNo: "PK-CLPD-261229-001", from: deps.curFrom, status: "Open" } } };
      var pkBoxes = [
        { boxNo: "PK-CLPD-261229-001", from: "CENTRAL CHIDLOM - PRADA", status: "Open" },
        { boxNo: "PK-HQPR-261229-001", from: "SIAM PARAGON - PRADA", status: "Open" },
      ];
      var pkSavedActiveCounter = function(){ return deps.activeCounter; };
      var curBox = function(){ return { boxNo: "PK-CLPD-261229-001", from: deps.curFrom }; };
      ${parseSrc}
      ${dispSrc}
      ${resolveSrc}
      return pkResolveTypedBoxEnter;
      `
    )({ activeCounter, mode, pkView, curFrom });

  const fnAllHome = makeHarness({
    activeCounter: "__ALL__",
    mode: "pack",
    pkView: "home",
    curFrom: "CENTRAL CHIDLOM - PRADA",
  });
  assert.equal(fnAllHome("PK-261229-001").action, "list");

  const fnAllBox = makeHarness({
    activeCounter: "__ALL__",
    mode: "pack",
    pkView: "box",
    curFrom: "CENTRAL CHIDLOM - PRADA",
  });
  assert.equal(fnAllBox("PK-261229-001").action, "list");

  const fnEmpty = makeHarness({
    activeCounter: "",
    mode: "pack",
    pkView: "home",
    curFrom: "CENTRAL CHIDLOM - PRADA",
  });
  assert.equal(fnEmpty("PK-261229-001").action, "list");

  const fnScoped = makeHarness({
    activeCounter: "CENTRAL CHIDLOM - PRADA",
    mode: "pack",
    pkView: "home",
    curFrom: "SIAM PARAGON - PRADA",
  });
  const resScoped = fnScoped("PK-261229-001");
  assert.equal(resScoped.action, "open");
  assert.equal(resScoped.boxNo, "PK-CLPD-261229-001");
});

test("GRF Packing list sheet strips 4-char tag without merging multi-counter boxes that share display number", () => {
  const boxes = [
    {
      boxNo: "PK-CLPD-261229-001",
      from: "CENTRAL CHIDLOM - PRADA",
      shipTo: "WHS",
      status: "Closed",
      items: [
        { sku: "S1", qty: 4, desc: "Item A", brand: "PRADA", ean: "111", group: "STOCK" },
        { sku: "S2", qty: 6, desc: "Item B", brand: "PRADA", ean: "222", group: "STOCK" },
      ],
    },
    {
      boxNo: "PK-HQPR-261229-001",
      from: "SIAM PARAGON - PRADA",
      shipTo: "WHS",
      status: "Closed",
      items: [
        { sku: "S1", qty: 5, desc: "Item A", brand: "PRADA", ean: "111", group: "STOCK" },
      ],
    },
  ];

  // Single-counter export keeps classic SUMIF formula and strips tag
  const singleSheet = buildGrfPackingListSheet([boxes[0]]);
  assert.equal(singleSheet.aoa[1][0], "PK-261229-001");
  assert.equal(singleSheet.aoa[2][0], "PK-261229-001");
  assert.equal(singleSheet.aoa[1][14], "PK-261229-001");
  assert.equal(singleSheet.aoa[1][15].v, 10);
  assert.match(singleSheet.aoa[1][15].f, /^=SUMIF\(/);
  assert.equal(singleSheet.aoa[2][14], "Grand Total");
  assert.equal(singleSheet.aoa[2][15].v, 10);

  // Multi-counter export with colliding display number PK-261229-001:
  // Col A shows PK-261229-001, Col D preserves From counter,
  // right-side summary keeps 2 separate rows (NOT merged!) and uses SUMIFS so Excel does not double-count.
  const multiSheet = buildGrfPackingListSheet(boxes);
  assert.equal(multiSheet.aoa[1][0], "PK-261229-001");
  assert.equal(multiSheet.aoa[1][3], "CENTRAL CHIDLOM - PRADA");
  assert.equal(multiSheet.aoa[3][0], "PK-261229-001");
  assert.equal(multiSheet.aoa[3][3], "SIAM PARAGON - PRADA");
  // Summary rows: 2 distinct entries, both display PK-261229-001, exact separate totals 10 and 5
  assert.equal(multiSheet.aoa[1][14], "PK-261229-001");
  assert.equal(multiSheet.aoa[1][15].v, 10);
  assert.match(multiSheet.aoa[1][15].f, /^=SUMIFS\(.*CENTRAL CHIDLOM - PRADA/);
  assert.equal(multiSheet.aoa[2][14], "PK-261229-001");
  assert.equal(multiSheet.aoa[2][15].v, 5);
  assert.match(multiSheet.aoa[2][15].f, /^=SUMIFS\(.*SIAM PARAGON - PRADA/);
  assert.equal(multiSheet.aoa[3][14], "Grand Total");
  assert.equal(multiSheet.aoa[3][15].v, 15);

  // Full workbook never leaks raw tag in Packing list sheet
  const wb = buildGrfExcelData({ boxes, pullBackFrom: "PRADA", docDate: "29-DEC-2026" });
  const pl = wb.sheets.find((s) => s.name === "Packing list");
  assert.ok(pl);
  const serialized = JSON.stringify(pl.aoa);
  assert.doesNotMatch(serialized, /PK-CLPD-|PK-HQPR-/);

  // boxesFromExportRows keeps full boxNo internally so two counters never merge before buildGrfPackingListSheet
  const parsedBoxes = boxesFromExportRows(
    [
      ["PK-CLPD-261229-001", "", "", "WHS", "CENTRAL CHIDLOM - PRADA", "", "Ann", "Closed", "1/1", 1, 1, "S1", "111", "Item A", "PRADA", 4, ""],
      ["PK-HQPR-261229-001", "", "", "WHS", "SIAM PARAGON - PRADA", "", "Bob", "Closed", "1/1", 1, 1, "S1", "111", "Item A", "PRADA", 5, ""],
    ],
    ["BoxNo", "Created", "Closed", "ShipTo", "From", "RefNo", "PackedBy", "Status", "BoxOf", "Box", "Line", "SKU", "EAN scanned", "Description", "Brand", "Qty", "Flag"]
  );
  assert.equal(parsedBoxes.length, 2);
});

test("Counter Check Excel export and Copy Report strip 4-char tag everywhere", () => {
  const sohMap = {
    S1: { sku: "S1", desc: "Prada Paradoxe 50ml", barcode: "3614273760157", brand: "PRADA", soh: 5, type: "STOCK" },
    S2: { sku: "S2", desc: "Prada Luna Rossa 50ml", barcode: "8435137783212", brand: "PRADA", soh: 2, type: "STOCK" },
  };
  const bundles = [
    {
      boxNo: "PK-CLPD-261229-001",
      lines: [
        { sku: "S1", qty: 3, desc: "Prada Paradoxe 50ml", barcode: "3614273760157", brand: "PRADA", boxSeq: 1 },
        { sku: "S2", qty: 4, desc: "Prada Luna Rossa 50ml", barcode: "8435137783212", brand: "PRADA", boxSeq: 1 },
      ],
    },
    {
      boxNo: "PK-CLPD-261229-002",
      lines: [
        { sku: "EXTRA1", qty: 1, desc: "Extra item", barcode: "9990001112223", brand: "PRADA", boxSeq: 1 },
      ],
    },
  ];
  const baseCheck = packingCounterCheck(sohMap, bundles);
  const check = enrichCounterCheck(baseCheck, { draftPacked: {} });
  const rowPkMap = counterCheckBuildRowPkMap(bundles, sohMap);

  // Copy reports in all modes must strip PK-CLPD-
  for (const mode of ["executive", "shortage", "overMissing", "swapped"]) {
    const txt = formatCounterCheckCopyReport(mode, {
      counter: "CENTRAL CHIDLOM - PRADA",
      asOf: "2026-12-29",
      check,
      rows: check.rows,
      rowPkMap,
      includedOpen: false,
    });
    assert.doesNotMatch(txt, /PK-CLPD-/);
  }
  const overTxt = formatCounterCheckCopyReport("overMissing", {
    counter: "CENTRAL CHIDLOM - PRADA",
    asOf: "2026-12-29",
    check,
    rows: check.rows,
    rowPkMap,
    includedOpen: false,
  });
  assert.match(overTxt, /PK-261229-001/);
  assert.match(overTxt, /PK-261229-002/);

  // Excel workbook strips PK-CLPD- in Summary, All SKUs, Action Needed, By PK, etc.
  const excel = buildCounterCheckExcelData({
    counter: "CENTRAL CHIDLOM - PRADA",
    asOf: "2026-12-29",
    check,
    bundles,
    sohMap,
    enhanced: true,
    includeActionSheet: true,
    includeStatusSheets: true,
  });
  const allSheetsJson = JSON.stringify(excel.sheets.map((s) => s.aoa));
  assert.doesNotMatch(allSheetsJson, /PK-CLPD-/);
  const summarySheet = excel.sheets.find((s) => s.name === "Summary");
  const pkNumsRow = summarySheet.aoa.find((r) => r[0] === "PK numbers");
  assert.equal(pkNumsRow[1], "PK-261229-001, PK-261229-002");
  const byPkSheet = excel.sheets.find((s) => s.name === "By PK");
  assert.equal(byPkSheet.aoa[1][0], "PK-261229-001");
  assert.equal(byPkSheet.aoa[3][0], "PK-261229-002");
});

test("Client CSV exports (boxCsv, allCsv, rowsFromExport, rowsFromBoxes) and fetchBoxesCsv error strip 4-char tag", async () => {
  const code = [
    extractBetween(HTML, "function boxCsv(b){", "\nfunction pkIsExportableBoxStatus"),
    extractBetween(HTML, "function pkIsExportableBoxStatus(status){", "\nfunction pkFilterExportRows"),
    extractBetween(HTML, "function pkFilterExportRows(res){", "\nfunction allCsv"),
    extractBetween(HTML, "function allCsv(){", "\nvar SEL_CSV_COLS"),
    extractBetween(HTML, "var SEL_CSV_COLS=", "\nfunction writeSelectedCsv"),
    extractBetween(HTML, "function writeSelectedCsv(rows){", "\nfunction selectedCsv"),
  ].join("\n");

  const downloads = [];
  const CSV_COLS = ["BoxNo", "Created", "Closed", "ShipTo", "From", "RefNo", "PackedBy", "Status", "BoxOf", "Box", "Line", "SKU", "EAN scanned", "Description", "Brand", "Qty", "Flag"];
  const rawExportRows = [
    ["PK-CLPD-261229-001", "", "", "WHS", "CENTRAL CHIDLOM - PRADA", "", "Ann", "Closed", "1/1", 1, 1, "S1", "111", "Item", "PRADA", 3, ""],
    ["PK-HQPR-261229-001", "", "", "WHS", "SIAM PARAGON - PRADA", "", "Bob", "Closed", "1/1", 1, 1, "S2", "222", "Item 2", "PRADA", 2, ""],
  ];
  const api = new Function(
    "deps",
    `
    var CSV_COLS = deps.CSV_COLS;
    var boxCountOf = function(){ return 1; };
    var boxSeqOf = function(l){ return (l && l.boxSeq) || 1; };
    var pkDisplayBoxNo = deps.formatDisplayBoxNo;
    var $ = function(){ return { disabled: false, textContent: "Export" }; };
    var pad = function(n){ return String(n).padStart(2, "0"); };
    var downloadCsv = function(name, cols, rows){ deps.downloads.push({ name: name, cols: cols, rows: rows }); };
    var toast = function(){};
    var apiGet = deps.apiGet;
    ${code}
    return { boxCsv: boxCsv, allCsv: allCsv, rowsFromExport: rowsFromExport, rowsFromBoxes: rowsFromBoxes, fetchBoxesCsv: fetchBoxesCsv };
    `
  )({
    CSV_COLS,
    formatDisplayBoxNo,
    downloads,
    apiGet: async (params) => {
      if (params.api === "export") return { ok: true, cols: CSV_COLS, rows: rawExportRows };
      return { ok: false, error: "not found" };
    },
  });

  // 1) boxCsv strips tag in both filename and BoxNo cell
  api.boxCsv({
    boxNo: "PK-CLPD-261229-001",
    from: "CENTRAL CHIDLOM - PRADA",
    shipTo: "WHS",
    status: "Closed",
    items: [{ sku: "S1", qty: 3 }],
  });
  assert.equal(downloads[0].name, "PK-261229-001.csv");
  assert.equal(downloads[0].rows[0][0], "PK-261229-001");

  // 2) allCsv strips tag without mutating rawExportRows and preserves From column
  api.allCsv();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(downloads[1].rows.length, 2);
  assert.equal(downloads[1].rows[0][0], "PK-261229-001");
  assert.equal(downloads[1].rows[0][4], "CENTRAL CHIDLOM - PRADA");
  assert.equal(downloads[1].rows[1][0], "PK-261229-001");
  assert.equal(downloads[1].rows[1][4], "SIAM PARAGON - PRADA");
  assert.equal(rawExportRows[0][0], "PK-CLPD-261229-001"); // raw rows untouched

  // 3) rowsFromExport & rowsFromBoxes strip tag
  const fromExp = api.rowsFromExport({ cols: CSV_COLS, rows: rawExportRows });
  assert.equal(fromExp[0][0], "PK-261229-001");
  assert.equal(fromExp[1][0], "PK-261229-001");
  const fromBoxes = api.rowsFromBoxes([
    { boxNo: "PK-CLPD-261229-001", from: "CENTRAL CHIDLOM - PRADA", status: "Closed", items: [{ sku: "S1", qty: 3 }] },
    { boxNo: "PK-HQPR-261229-001", from: "SIAM PARAGON - PRADA", status: "Closed", items: [{ sku: "S2", qty: 2 }] },
  ]);
  assert.equal(fromBoxes.length, 2);
  assert.equal(fromBoxes[0][0], "PK-261229-001");
  assert.equal(fromBoxes[1][0], "PK-261229-001");

  // 4) fetchBoxesCsv error message uses display boxNo
  await assert.rejects(
    () => api.fetchBoxesCsv(["PK-CLPD-261229-001"]),
    (err) => {
      assert.match(err.message, /PK-261229-001/);
      assert.doesNotMatch(err.message, /PK-CLPD-/);
      return true;
    }
  );
});

test("SQL migrations 016, 017, 018, 019 exist in git and 019 preserves security & grants", () => {
  const migDir = join(PRODUCT_DIR, "supabase", "migrations");
  const expected = [
    "20261228042212_packing_016_restore_short_box_no.sql",
    "20261228051051_packing_017_enable_per_counter_seq_with_today_seeds.sql",
    "20261228051846_packing_018_skip_same_counter_legacy_seq.sql",
    "20261228060000_packing_019_list_boxes_display_search.sql",
  ];
  for (const f of expected) {
    assert.ok(existsSync(join(migDir, f)), "Missing migration: " + f);
  }
  const sql19 = readFileSync(join(migDir, expected[3]), "utf8");
  assert.match(sql19, /create or replace function public\.list_boxes/i);
  assert.match(sql19, /set search_path to ''/i);
  assert.match(sql19, /regexp_replace\(b\.box_no,/i);
  assert.match(sql19, /revoke all on function public\.list_boxes\(text, integer\) from public;/i);
  assert.match(sql19, /grant execute on function public\.list_boxes\(text, integer\) to anon, authenticated;/i);
});
