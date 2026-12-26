import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  VERSION as CORE_VERSION,
  PK_EXPORT_CSV_COLS,
  pkExportRowsToLines,
  buildPackingReviewRows,
  counterCheckGroupBars,
  sohMapFromRows,
} from "../lib/catalog-core.mjs";
import {
  VERSION as BACKEND_VERSION,
  normalizeExportPayload,
  packingPostToRpc,
} from "../lib/packing-backend.mjs";
import {
  VERSION as GRF_VERSION,
  aggregateLineKey,
  aggregateGrfLinesByGroup,
  boxesFromExportRows,
  buildGrfPackingListSheet,
  buildGrfProductGroupSheet,
} from "../lib/grf-export.mjs";
import {
  VERSION as AC_VERSION,
  extractPackingCounterCode,
  packingCounterMatches,
} from "../lib/packing-active-counter.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const HTML = readFileSync(join(ROOT, "index.html"), "utf8");
const MIGRATION_014 = readFileSync(
  join(ROOT, "supabase/migrations/20261226190000_packing_014_export_filter_cancelled.sql"),
  "utf8"
);

function extractFn(name, nextMarker) {
  const re = new RegExp(`function ${name}\\([\\s\\S]*?(?=${nextMarker})`);
  const m = HTML.match(re);
  assert.ok(m, `Expected function ${name} before ${nextMarker}`);
  return m[0];
}

test("packing-phase4-export-qc: VERSION lockstep 20261226g", () => {
  assert.equal(CORE_VERSION, "20261226g");
  assert.equal(BACKEND_VERSION, "20261226g");
  assert.equal(GRF_VERSION, "20261226g");
  assert.equal(AC_VERSION, "20261226g");
  assert.match(HTML, /var APP_VER="20261226g";/);
});

test("H10: packing_014 SQL migration structure, filters, grants, and delimiter balance", () => {
  assert.match(
    MIGRATION_014,
    /create or replace function public\.export_box_lines\(p_nos text\[\] default null\)/i
  );
  assert.match(MIGRATION_014, /returns jsonb/i);
  assert.match(MIGRATION_014, /language plpgsql/i);
  assert.match(MIGRATION_014, /set search_path to ''/i);
  assert.match(
    MIGRATION_014,
    /lower\(coalesce\(e\.status,\s*''\)\)\s+not in\s+\('deleted',\s*'cancelled',\s*'canceled'\)/i
  );
  assert.match(MIGRATION_014, /coalesce\(e\.qty,\s*0\)\s*>\s*0/i);
  assert.match(
    MIGRATION_014,
    /revoke all on function public\.export_box_lines\(text\[\]\) from public;/i
  );
  assert.match(
    MIGRATION_014,
    /grant execute on function public\.export_box_lines\(text\[\]\) to anon,\s*authenticated;/i
  );
  assert.equal((MIGRATION_014.match(/\$function\$/g) || []).length, 2);
  // Check balanced parentheses outside single-quoted strings and SQL line comments
  let depth = 0;
  let inQuote = false;
  for (let i = 0; i < MIGRATION_014.length; i++) {
    const ch = MIGRATION_014[i];
    if (!inQuote && ch === "-" && MIGRATION_014[i + 1] === "-") {
      while (i < MIGRATION_014.length && MIGRATION_014[i] !== "\n") i++;
      continue;
    }
    if (ch === "'") {
      if (inQuote && MIGRATION_014[i + 1] === "'") {
        i++;
        continue;
      }
      inQuote = !inQuote;
      continue;
    }
    if (inQuote) continue;
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    assert.ok(depth >= 0, "Unmatched closing parenthesis in migration SQL");
  }
  assert.equal(inQuote, false, "Unclosed single quote in migration SQL");
  assert.equal(depth, 0, "Unbalanced parentheses in migration SQL");
  assert.ok(MIGRATION_014.trim().endsWith(";"));
});

test("H10: client CSV export filters exclude Deleted/Cancelled/Canceled and qty <= 0", () => {
  // pkExportRowsToLines defensive filter
  const byBox = pkExportRowsToLines({
    cols: PK_EXPORT_CSV_COLS,
    rows: [
      ["PK-OK", "", "", "WH", "C1", "", "Ann", "Closed", "1/1", 1, 1, "SKU1", "111", "Item 1", "B1", 2, ""],
      ["PK-ZERO", "", "", "WH", "C1", "", "Ann", "Closed", "1/1", 1, 1, "SKU2", "222", "Zero", "B1", 0, ""],
      ["PK-CANCEL", "", "", "WH", "C1", "", "Ann", "cancelled", "1/1", 1, 1, "SKU3", "333", "Cxl", "B1", 5, ""],
      ["PK-CANCELED", "", "", "WH", "C1", "", "Ann", "Canceled", "1/1", 1, 1, "SKU4", "444", "Cxl2", "B1", 3, ""],
      ["PK-DEL", "", "", "WH", "C1", "", "Ann", "DELETED", "1/1", 1, 1, "SKU5", "555", "Del", "B1", 1, ""],
    ],
  });
  assert.deepEqual(Object.keys(byBox), ["PK-OK"]);

  // Sandbox extracted client CSV functions
  const code = [
    extractFn("pkIsExportableBoxStatus", "\\nfunction pkFilterExportRows"),
    extractFn("pkFilterExportRows", "\\nfunction allCsv"),
    extractFn("allCsv", "\\nvar SEL_CSV_COLS"),
    extractFn("rowsFromExport", "\\nfunction rowsFromBoxes"),
    extractFn("rowsFromBoxes", "\\nfunction writeSelectedCsv"),
  ].join("\n");
  const downloads = [];
  const toasts = [];
  const api = new Function(
    "deps",
    `
    var CSV_COLS = deps.CSV_COLS;
    var boxSeqOf = function(l){ return (l && l.boxSeq) || 1; };
    var $ = function(){ return { disabled: false, textContent: "Export" }; };
    var pad = function(n){ return String(n).padStart(2, "0"); };
    var downloadCsv = function(name, cols, rows){ deps.downloads.push({ name: name, cols: cols, rows: rows }); };
    var toast = function(msg, kind){ deps.toasts.push({ msg: msg, kind: kind }); };
    var apiGet = deps.apiGet;
    ${code}
    return { pkIsExportableBoxStatus: pkIsExportableBoxStatus, pkFilterExportRows: pkFilterExportRows, allCsv: allCsv, rowsFromExport: rowsFromExport, rowsFromBoxes: rowsFromBoxes };
    `
  )({
    CSV_COLS: PK_EXPORT_CSV_COLS,
    downloads,
    toasts,
    apiGet: async () => ({
      ok: true,
      cols: PK_EXPORT_CSV_COLS,
      rows: [
        ["PK-1", "", "", "WH", "C1", "", "Ann", "Closed", "1/1", 1, 1, "S1", "111", "Ok", "B", 4, ""],
        ["PK-1", "", "", "WH", "C1", "", "Ann", "Closed", "1/1", 1, 2, "S2", "222", "Zero", "B", 0, ""],
        ["PK-2", "", "", "WH", "C1", "", "Ann", "Cancelled", "1/1", 1, 1, "S3", "333", "Cxl", "B", 2, ""],
        ["PK-3", "", "", "WH", "C1", "", "Ann", "canceled", "1/1", 1, 1, "S4", "444", "Cxl2", "B", 1, ""],
        ["PK-4", "", "", "WH", "C1", "", "Ann", "deleted", "1/1", 1, 1, "S5", "555", "Del", "B", 9, ""],
        ["PK-5", "", "", "WH", "C1", "", "Ann", "Open", "1/1", 1, 1, "S6", "666", "Neg", "B", -1, ""],
      ],
    }),
  });

  assert.equal(api.pkIsExportableBoxStatus("Closed"), true);
  assert.equal(api.pkIsExportableBoxStatus("Cancelled"), false);
  assert.equal(api.pkIsExportableBoxStatus("canceled"), false);
  assert.equal(api.pkIsExportableBoxStatus(" deleted "), false);

  const fromExp = api.rowsFromExport({
    cols: PK_EXPORT_CSV_COLS,
    rows: [
      ["PK-1", "", "", "WH", "C1", "", "Ann", "Open", "1/1", 1, 1, "S1", "111", "Ok", "B", "3", ""],
      ["PK-2", "", "", "WH", "C1", "", "Ann", "CANCELLED", "1/1", 1, 1, "S2", "222", "Cxl", "B", "2", ""],
      ["PK-3", "", "", "WH", "C1", "", "Ann", "Closed", "1/1", 1, 1, "S3", "333", "Zero", "B", "0", ""],
    ],
  });
  assert.equal(fromExp.length, 1);
  assert.equal(fromExp[0][0], "PK-1");

  const fromBoxes = api.rowsFromBoxes([
    { boxNo: "PK-1", status: "Closed", items: [{ sku: "S1", qty: 2 }, { sku: "S2", qty: 0 }, { sku: "S3", qty: -2 }] },
    { boxNo: "PK-2", status: "cancelled", items: [{ sku: "S4", qty: 5 }] },
    { boxNo: "PK-3", status: "Canceled", items: [{ sku: "S5", qty: 1 }] },
    { boxNo: "PK-4", status: "Deleted", items: [{ sku: "S6", qty: 1 }] },
  ]);
  assert.equal(fromBoxes.length, 1);
  assert.equal(fromBoxes[0][0], "PK-1");
  assert.equal(fromBoxes[0][8], "S1");

  api.allCsv();
  return new Promise((r) => setTimeout(r, 20)).then(() => {
    assert.equal(downloads.length, 1);
    assert.equal(downloads[0].rows.length, 1);
    assert.equal(downloads[0].rows[0][0], "PK-1");
  });
});

test("H11: strict normalizeExportPayload, fetchBoxesCsv rejects partial export, list_boxes cap warnings", async () => {
  for (const bad of [
    null,
    undefined,
    "oops",
    {},
    { ok: false, rows: [["PK-1"]], error: "boom" },
    { ok: true },
    { ok: true, rows: "not-an-array" },
  ]) {
    const out = normalizeExportPayload(bad);
    assert.equal(out.ok, false, `Expected ok:false for ${JSON.stringify(bad)}`);
    assert.deepEqual(out.rows, []);
    assert.ok(out.error && out.error.length > 0);
  }
  const good = normalizeExportPayload({ ok: true, rows: [["PK-1"]] });
  assert.equal(good.ok, true);
  assert.deepEqual(good.rows, [["PK-1"]]);

  // fetchBoxesCsv must reject with failed box numbers and skip writeSelectedCsv
  const written = [];
  const fnCode = [
    extractFn("pkIsExportableBoxStatus", "\\nfunction pkFilterExportRows"),
    extractFn("rowsFromBoxes", "\\nfunction writeSelectedCsv"),
    extractFn("fetchBoxesCsv", "\\nfunction selectedCsv"),
  ].join("\n");
  const makeFetcher = (responses) =>
    new Function(
      "deps",
      `
      var boxSeqOf = function(l){ return (l && l.boxSeq) || 1; };
      var apiGet = deps.apiGet;
      var writeSelectedCsv = function(rows){ deps.written.push(rows); };
      ${fnCode}
      return fetchBoxesCsv;
      `
    )({
      written,
      apiGet: async (params) => {
        const v = responses[params.no];
        if (v instanceof Error) throw v;
        return v;
      },
    });

  const failFetch = makeFetcher({
    "PK-1": { ok: true, box: { boxNo: "PK-1", status: "Closed", items: [{ sku: "S1", qty: 1 }] } },
    "PK-2": { ok: false, error: "not found" },
    "PK-3": new Error("network"),
  });
  await assert.rejects(() => failFetch(["PK-1", "PK-2", "PK-3"]), /PK-2.*PK-3/);
  assert.equal(written.length, 0, "must NOT write partial CSV when any box fails");

  const okFetch = makeFetcher({
    "PK-1": { ok: true, box: { boxNo: "PK-1", status: "Closed", items: [{ sku: "S1", qty: 2 }, { sku: "S2", qty: 0 }] } },
    "PK-2": { ok: true, box: { boxNo: "PK-2", status: "Cancelled", items: [{ sku: "S3", qty: 5 }] } },
  });
  await okFetch(["PK-1", "PK-2"]);
  assert.equal(written.length, 1);
  assert.equal(written[0].length, 1);
  assert.equal(written[0][0][0], "PK-1");

  // Cap warnings & strict batch export checks
  assert.match(extractFn("pkBatchExportNos", "\\nfunction pkMergeOpenDraftIntoBundles"), /res&&res\.ok&&Array\.isArray\(res\.rows\)/);
  assert.match(extractFn("pkBatchExportNos", "\\nfunction pkMergeOpenDraftIntoBundles"), /res2&&res2\.ok&&Array\.isArray\(res2\.rows\)/);
  const refreshFn = extractFn("pkRefreshList", "\\nfunction rememberBox");
  assert.match(refreshFn, /var hitLimit=rawBoxes\.length>=lim;/);
  assert.match(refreshFn, /ถึงเพดาน /);
  const ccFn = extractFn("pkOpenCounterCheck", "\\nfunction pkRenderSohUi");
  assert.match(ccFn, /var ctrLimit=500;/);
  assert.match(ccFn, /if\(rawBoxes\.length>=ctrLimit\)/);
});

test("M5: pkMergeOpenDraftIntoBundles merges all active counter drafts & runQuickGrfExport warns", () => {
  const fnCode = extractFn("pkMergeOpenDraftIntoBundles", "\\nfunction pkCounterCheckShareText");
  const mergeFn = new Function(
    "deps",
    `
    var PK = deps.PK;
    var curBox = function(){ return deps.cur; };
    var packItemList = function(b){ return (b && b.lines) || []; };
    var boxSeqOf = function(l){ return (l && l.boxSeq) || 1; };
    ${fnCode}
    return pkMergeOpenDraftIntoBundles;
    `
  )({
    cur: { id: "other", boxNo: "PK-OTHER", from: "CTR-B", dirty: true, lines: [{ sku: "X", qty: 9 }] },
    PK: {
      drafts: {
        d1: { id: "d1", boxNo: "pk-1", from: "CTR-A", status: "Open", dirty: true, lines: [{ sku: "A", qty: 5 }] },
        d2: { id: "d2", boxNo: "", from: "ctr-a", status: "Open", dirty: false, lines: [{ sku: "B", qty: 2 }] },
        d3: { id: "d3", boxNo: "PK-CXL", from: "CTR-A", status: "Cancelled", dirty: true, lines: [{ sku: "C", qty: 9 }] },
        d4: { id: "d4", boxNo: "PK-DEL", from: "CTR-A", status: "deleted", dirty: true, lines: [{ sku: "D", qty: 9 }] },
        d5: { id: "d5", boxNo: "PK-SAVED", from: "CTR-A", status: "Open", dirty: false, lines: [{ sku: "E", qty: 1 }] },
        other: { id: "other", boxNo: "PK-OTHER", from: "CTR-B", dirty: true, lines: [{ sku: "X", qty: 9 }] },
      },
    },
  });

  const merged = mergeFn("CTR-A", {
    "PK-1": { boxNo: "PK-1", lines: [{ sku: "A", qty: 1 }] },
    "PK-SAVED": { boxNo: "PK-SAVED", lines: [{ sku: "E", qty: 1 }] },
  });
  assert.equal(merged.includedOpen, true);
  assert.equal(merged.hasUnsavedOpen, true);
  assert.equal(merged.unsavedDrafts.length, 2);
  // PK-1 (replaced lowercase pk-1, no duplicate!), PK-SAVED, and (เปิดอยู่)
  assert.equal(merged.bundles.length, 3);
  const pk1Matches = merged.bundles.filter((b) => String(b.boxNo).toUpperCase() === "PK-1");
  assert.equal(pk1Matches.length, 1);
  assert.equal(pk1Matches[0].lines[0].qty, 5);
  assert.ok(!merged.bundles.some((b) => /PK-CXL|PK-DEL|PK-OTHER/i.test(b.boxNo)));

  const quickGrfFn = extractFn("runQuickGrfExport", "\\n  function paintShell");
  assert.match(quickGrfFn, /pkShowGrfModal\(boxes,\s*\{includedOpen:!!state\.includedOpen\}\);/);
  assert.match(quickGrfFn, /if\(state\.includedOpen\)\{[\s\S]*?toast\(/);

  const grfModalFn = extractFn("pkShowGrfModal", "\\nfunction pullBackFromBoxesFallback");
  assert.match(grfModalFn, /opts&&opts\.includedOpen/);
});

test("M6 + L3: review NIM isolation, GRF fallback/trim/group, counter code regex, group bars No-POS, savebox qty filter", () => {
  // 1) buildPackingReviewRows NIM handling
  const soh = sohMapFromRows([{ sku: "REAL1", qty: 5, desc: "Real SKU" }]);
  const review = buildPackingReviewRows(
    [
      { sku: "REAL1", qty: 2, desc: "Real SKU" },
      { sku: "", barcode: "8850001", qty: 3, desc: "NIM A", flag: "NOT IN MASTER" },
      { sku: "-", ean: "8850002", qty: 1, desc: "NIM B", flag: "NOT IN MASTER" },
      { sku: "-", ean: "8850002", qty: 2, desc: "NIM B", flag: "NOT IN MASTER" },
    ],
    soh
  );
  assert.ok(!review.some((r) => String(r.sku).includes("__NIM__")));
  assert.equal(review.find((r) => r.sku === "REAL1").packed, 2);
  const nimRows = review.filter((r) => r.notInMaster);
  assert.equal(nimRows.length, 2);
  assert.equal(nimRows.find((r) => r.barcode === "8850001").packed, 3);
  assert.equal(nimRows.find((r) => r.barcode === "8850002").packed, 3);
  assert.ok(nimRows.every((r) => r.sku === "-"));

  // 2) grf-export: empty NIM fallback key, Column A trim, enrichLineFields forwards group, boxesFromExportRows flag-only
  assert.equal(aggregateLineKey({ sku: "-", ean: "", desc: "", flag: "NOT IN MASTER" }), "");
  assert.equal(aggregateLineKey({ sku: "NOT IN MASTER", ean: "", desc: "" }), "");

  const seenGroups = [];
  const grouped = aggregateGrfLinesByGroup(
    [
      {
        boxNo: " PK-1 ",
        status: "Closed",
        items: [
          { sku: "-", ean: "", desc: "", qty: 2, flag: "NOT IN MASTER" },
          { sku: "-", ean: "", desc: "", qty: 3, flag: "NOT IN MASTER" },
          { sku: "T-MASTER", ean: "", desc: "No raw group", qty: 1 },
        ],
      },
    ],
    {
      lookupMaster: (code) =>
        code === "T-MASTER"
          ? [{ sku: "T-MASTER", brand: "BR", desc: "Master Tester", group: "TESTER", ean1: "999" }]
          : null,
      bucketFn: (row) => {
        seenGroups.push([row.sku, row.group]);
        return row.group || "OTH";
      },
    }
  );
  assert.equal(grouped.OTH.length, 2, "two empty-key NIM lines must be preserved distinctly");
  assert.equal(
    grouped.OTH.reduce((s, r) => s + r.qty, 0),
    5
  );
  assert.ok(seenGroups.some(([sku, grp]) => sku === "T-MASTER" && grp === "TESTER"));
  assert.equal(grouped.TESTER[0].qty, 1);

  const parsedFlagOnly = boxesFromExportRows(
    [["PK-1", "", "", "WH", "C1", "", "U", "Closed", "1/1", 1, 1, "-", "", "", "", 2, "NOT IN MASTER"]],
    PK_EXPORT_CSV_COLS
  );
  assert.equal(parsedFlagOnly.length, 1);
  assert.equal(parsedFlagOnly[0].items.length, 1);
  assert.equal(parsedFlagOnly[0].items[0].qty, 2);

  const plSheet = buildGrfPackingListSheet([
    { boxNo: "  PK-TRIM  ", status: "Closed", items: [{ sku: "S1", qty: 4 }] },
  ]);
  assert.equal(plSheet.aoa[1][0], "PK-TRIM");
  assert.equal(plSheet.aoa[1][14], "PK-TRIM");

  const grpSheet = buildGrfProductGroupSheet(
    { grfNo: "  GRF-123  ", productGroup: "STOCK" },
    [{ sku: "S1", qty: 1 }]
  );
  assert.equal(grpSheet.aoa[8][0], "GRF-123");

  // 3) extractPackingCounterCode requires digit after ':'
  assert.equal(extractPackingCounterCode("Pop-up: Main"), "");
  assert.equal(extractPackingCounterCode("Event: Main"), "");
  assert.equal(packingCounterMatches("Pop-up: Main", "Event: Main"), false);
  assert.equal(extractPackingCounterCode("PRESTIGE PRODUCTS : 001"), "001");
  assert.equal(extractPackingCounterCode("Store : POS-01"), "pos-01");
  assert.equal(extractPackingCounterCode("Event: Main : 054"), "054");

  // 4) counterCheckGroupBars aligns No-POS-only group with comp.pos when rows passed
  const noPosBars = counterCheckGroupBars(
    { STOCK: { sku: 1, packed: 5, remaining: 0 } },
    [{ sku: "NOPOS", type: "STOCK", soh: 0, packed: 5, left: 0, over: 0, status: "missing" }]
  );
  assert.equal(noPosBars[0].pos, 0);
  assert.equal(noPosBars[0].pct, 0);
  const legacyBars = counterCheckGroupBars({ STOCK: { sku: 1, packed: 5, remaining: 5 } });
  assert.equal(legacyBars[0].pos, 10);
  assert.equal(legacyBars[0].pct, 50);

  // 5) packingPostToRpc strips qty <= 0 on savebox only (keeps negative deltaQty on appendpackops)
  const saveMapped = packingPostToRpc({
    action: "savebox",
    box: {
      boxNo: "PK-1",
      lines: [
        { sku: "A", qty: 2 },
        { sku: "B", qty: 0 },
        { sku: "C", qty: -1 },
        { sku: "D", qty: "bad" },
        null,
      ],
    },
  });
  assert.deepEqual(
    saveMapped.args.p_box.lines.map((l) => [l.sku, l.qty]),
    [["A", 2]]
  );
  const opsMapped = packingPostToRpc({
    action: "appendpackops",
    boxNo: "PK-1",
    ops: [{ opId: "o1", deltaQty: -1, sku: "A" }],
  });
  assert.equal(opsMapped.args.p_ops[0].deltaQty, -1);

  // index.html wiring for pkPostSaveBoxOnce & case-insensitive Counter Check status
  const saveOnceFn = extractFn("pkPostSaveBoxOnce", "\\nfunction pkSaveBusyLabel");
  assert.match(saveOnceFn, /\.filter\(function\(l\)\{return !!\(l&&Number\(l\.qty\)>0\);\}\)/);
  const ccFn = extractFn("pkOpenCounterCheck", "\\nfunction pkRenderSohUi");
  assert.match(ccFn, /st==="cancelled"\|\|st==="canceled"\|\|st==="deleted"/);
});
