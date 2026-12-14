import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { stockCountRecCompare } from "../lib/catalog-core.mjs";
import ScBatch from "../lib/sc-batch.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const HTML = readFileSync(join(ROOT, "index.html"), "utf8");

test("scExport calls downloadCsv(name, cols, rows) — not downloadCsv(name, rows)", () => {
  const m = HTML.match(/function scExport\(kind\)\{[\s\S]*?\n\}/);
  assert.ok(m, "scExport found");
  const body = m[0];
  assert.match(body, /downloadCsv\(\s*name\s*,\s*rows\[0\]\s*,\s*rows\.slice\(1\)\s*\)/);
  assert.doesNotMatch(body, /downloadCsv\(\s*name\s*,\s*rows\s*\)\s*;/);
  assert.match(body, /try\s*\{/);
  assert.match(body, /toast\("Export ไม่สำเร็จ · "/);
  assert.match(body, /แถว · rows exported/);
});

test("scExport Check1stStep summary ItemNo: batch helper, non-batch n.sku||k fallback", () => {
  const m = HTML.match(/function scExport\(kind\)\{[\s\S]*?\n\}/);
  assert.ok(m, "scExport found");
  assert.match(
    m[0],
    /useBSum&&window\.ScBatch&&ScBatch\.check1stStepItemNoFromNet\)\?ScBatch\.check1stStepItemNoFromNet\(n,k\):\(n\.sku\|\|k\)/
  );
});

test("downloadCsv keeps BOM and writes window.__lastCsv", () => {
  const csvCell = HTML.match(/function csvCell\([\s\S]*?\n\}/)?.[0];
  const downloadCsv = HTML.match(/function downloadCsv\(name,cols,rows\)\{[\s\S]*?\n\}/)?.[0];
  assert.ok(csvCell && downloadCsv);

  const clicks = [];
  const fakeDoc = {
    body: {
      appendChild() {},
    },
    createElement() {
      return {
        href: "",
        download: "",
        click() {
          clicks.push(this.download);
        },
        remove() {},
      };
    },
  };
  const win = {};
  const run = new Function(
    "document",
    "URL",
    "Blob",
    "window",
    "setTimeout",
    csvCell + ";" + downloadCsv + "; downloadCsv('t.csv',['A','B'],[['1','2'],['3','4']]); return window.__lastCsv;"
  );
  const last = run(
    fakeDoc,
    { createObjectURL() { return "blob:test"; }, revokeObjectURL() {} },
    function Blob(parts) { this.parts = parts; },
    win,
    function () {}
  );
  assert.equal(clicks[0], "t.csv");
  assert.ok(last && typeof last.csv === "string");
  assert.equal(last.name, "t.csv");
  assert.equal(last.csv.charCodeAt(0), 0xfeff);
  assert.match(last.csv, /^﻿?A,B\r\n1,2\r\n3,4$/);
});

test("scExport: sum/rec/log each produce header + data rows via __lastCsv", () => {
  const csvCell = HTML.match(/function csvCell\([\s\S]*?\n\}/)?.[0];
  const downloadCsv = HTML.match(/function downloadCsv\(name,cols,rows\)\{[\s\S]*?\n\}/)?.[0];
  const scRecRowCompareFn =
    "function scRecRowCompare(a,b){return stockCountRecCompare(a,b);}";
  const scExport = HTML.match(/function scExport\(kind\)\{[\s\S]*?\n\}/)?.[0];
  assert.ok(csvCell && downloadCsv && scExport);

  const state = { toasts: [] };
  const SC = {
    sess: {
      sessionNo: "SC-TEST-001",
      lines: [
        {
          sku: "SKU-A",
          barcode: "885000111",
          qty: 2,
          location: "Shelf",
          desc: "Item A",
          ts: "2026-12-11T01:00:00Z",
          mode: "scan",
          scanned: "SKU-A",
        },
        {
          sku: "SKU-B",
          barcode: "885000222",
          qty: 3,
          location: "Shelf",
          desc: "Item B",
          ts: "2026-12-11T01:01:00Z",
          mode: "scan",
          scanned: "SKU-B",
        },
      ],
      soh: [
        { sku: "SKU-A", barcode: "885000111", desc: "Item A", brand: "BrandA", qty: 5, group: "FG" },
        { sku: "SKU-B", barcode: "885000222", desc: "Item B", brand: "BrandB", qty: 1, group: "FG" },
      ],
    },
    cat: "ALL",
    sohIndex: null,
  };

  function scNet() {
    var map = {};
    (SC.sess.lines || []).forEach(function (l) {
      var k = String(l.sku || "").toUpperCase();
      if (!map[k]) map[k] = { sku: l.sku, barcode: l.barcode, desc: l.desc, qty: 0, location: l.location, ts: l.ts };
      map[k].qty += Number(l.qty) || 0;
    });
    return map;
  }
  function scFindSoh(sku) {
    var su = String(sku || "").toUpperCase();
    return (SC.sess.soh || []).find(function (r) {
      return String(r.sku).toUpperCase() === su;
    }) || null;
  }
  function scPassFilters() {
    return true;
  }
  function scRowBucket() {
    return "FG";
  }
  function scBrandOf(rec) {
    return (rec && rec.brand) || "";
  }
  function scReconcile() {
    var net = scNet();
    return (SC.sess.soh || []).map(function (r) {
      var n = net[String(r.sku).toUpperCase()] || { qty: 0 };
      var counted = n.qty || 0;
      var pos = Number(r.qty) || 0;
      return {
        sku: r.sku,
        barcode: r.barcode,
        brand: r.brand,
        desc: r.desc,
        pos: pos,
        counted: counted,
        diff: counted - pos,
        status: counted === pos ? "Match" : counted > pos ? "Over" : "Short",
      };
    });
  }
  var SC_C1H = [
    "No",
    "ItemNo FDA",
    "EAN CODE Packaging",
    "QTY",
    "Location",
    "EAN CODE",
    "SKU",
    "ItemDescription",
    "Group",
    "Check SKU",
    "Check BarCode",
    "TimeStamp",
  ];

  const fakeDoc = {
    body: { appendChild() {} },
    createElement() {
      return { href: "", download: "", click() {}, remove() {} };
    },
  };
  const win = {};
  function scUseBatch() {
    return false;
  }
  function scSohRowForNet(n) {
    return scFindSoh(n.sku, n.barcode) || null;
  }
  function scPosForNet(n, rec) {
    return rec ? Number(rec.qty) || 0 : 0;
  }
  const env = {
    SC,
    SC_C1H,
    scNet,
    scFindSoh,
    scPassFilters,
    scRowBucket,
    scBrandOf,
    scReconcile,
    scUseBatch,
    scSohRowForNet,
    scPosForNet,
    stockCountRecCompare,
    state,
    toast: function (msg, kind) {
      state.toasts.push({ msg: msg, kind: kind });
    },
    document: fakeDoc,
    URL: { createObjectURL() { return "blob:x"; }, revokeObjectURL() {} },
    Blob: function Blob(parts) { this.parts = parts; },
    window: win,
    setTimeout: function () {},
  };

  const run = new Function(
    "env",
    "with(env){" +
      csvCell +
      ";" +
      downloadCsv +
      ";" +
      scRecRowCompareFn +
      ";" +
      scExport +
      ";" +
      "return function(kind){ state.toasts.length=0; window.__lastCsv=null; scExport(kind); return {last:window.__lastCsv, toasts:state.toasts.slice()}; };" +
      "}"
  );
  const exportKind = run(env);

  for (const kind of ["sum", "rec", "log"]) {
    const out = exportKind(kind);
    assert.ok(out.last, kind + " wrote __lastCsv");
    assert.equal(out.last.csv.charCodeAt(0), 0xfeff, kind + " BOM");
    const lines = out.last.csv.replace(/^\ufeff/, "").split("\r\n").filter(Boolean);
    assert.ok(lines.length >= 2, kind + " header + ≥1 data row (got " + lines.length + ")");
    assert.match(out.last.name, /^SC-TEST-001_/);
    if (kind === "sum") {
      assert.match(out.last.name, /Check1stStep\.csv$/);
      assert.match(lines[0], /^No,/);
    } else if (kind === "rec") {
      assert.match(out.last.name, /reconcile\.csv$/);
      assert.match(lines[0], /^SKU,/);
    } else {
      assert.match(out.last.name, /Check1stStep_log\.csv$/);
      assert.match(lines[0], /Mode$/);
    }
    const okToast = out.toasts.find(function (t) {
      return t.kind === "ok" && /แถว · rows exported/.test(t.msg);
    });
    assert.ok(okToast, kind + " success toast");
    assert.equal(Number(okToast.msg.split(" ")[0]), lines.length - 1);
  }
});

test("scExport rec: data rows sorted by post-brand description", () => {
  const csvCell = HTML.match(/function csvCell\([\s\S]*?\n\}/)?.[0];
  const downloadCsv = HTML.match(/function downloadCsv\(name,cols,rows\)\{[\s\S]*?\n\}/)?.[0];
  const scRecRowCompareFn =
    "function scRecRowCompare(a,b){return stockCountRecCompare(a,b);}";
  const scExport = HTML.match(/function scExport\(kind\)\{[\s\S]*?\n\}/)?.[0];
  assert.ok(csvCell && downloadCsv && scExport);

  const state = { toasts: [] };
  const SC = {
    sess: {
      sessionNo: "SC-SORT-REC",
      lines: [],
      soh: [
        {
          sku: "D-SAU",
          barcode: "",
          desc: "DIOR Sauvage",
          brand: "DIOR",
          qty: 0,
          group: "FG",
        },
        {
          sku: "D-ISS",
          barcode: "",
          desc: "DIORISSIMO EDT",
          brand: "DIOR",
          qty: 0,
          group: "FG",
        },
      ],
    },
  };
  function scNet() {
    return {};
  }
  function scReconcile() {
    return (SC.sess.soh || []).map(function (r) {
      return {
        sku: r.sku,
        barcode: r.barcode,
        brand: r.brand,
        desc: r.desc,
        pos: Number(r.qty) || 0,
        counted: 0,
        diff: 0,
        status: "Not counted",
      };
    });
  }
  const fakeDoc = {
    body: { appendChild() {} },
    createElement() {
      return { href: "", download: "", click() {}, remove() {} };
    },
  };
  const win = {};
  function scUseBatch() {
    return false;
  }
  const env = {
    SC,
    scNet,
    scReconcile,
    scUseBatch,
    stockCountRecCompare,
    state,
    toast() {},
    document: fakeDoc,
    URL: { createObjectURL() { return "blob:x"; }, revokeObjectURL() {} },
    Blob: function Blob(parts) { this.parts = parts; },
    window: win,
    setTimeout: function () {},
  };
  const run = new Function(
    "env",
    "with(env){" +
      csvCell +
      ";" +
      downloadCsv +
      ";" +
      scRecRowCompareFn +
      ";" +
      scExport +
      "; scExport('rec'); }"
  );
  run(env);
  const csv = win.__lastCsv.csv.replace(/^\ufeff/, "");
  const rows = csv.split("\r\n").filter(Boolean);
  assert.equal(rows.length, 3);
  assert.equal(rows[0], "SKU,Barcode,Brand,Description,POS SOH,Counted,Diff,Status");
  assert.match(rows[1], /^D-ISS,/);
  assert.match(rows[2], /^D-SAU,/);
});

test("scExport failure surfaces err toast", () => {
  const scExport = HTML.match(/function scExport\(kind\)\{[\s\S]*?\n\}/)?.[0];
  assert.ok(scExport);
  const toasts = [];
  const scRecRowCompareStub = "function scRecRowCompare(a,b){return 0;}";
  const run = new Function(
    "SC",
    "toast",
    "downloadCsv",
    "scReconcile",
    "scNet",
    "scPassFilters",
    "scFindSoh",
    "scRowBucket",
    "SC_C1H",
    "scUseBatch",
    "window",
    scRecRowCompareStub + ";" + scExport + "; scExport('rec');"
  );
  run(
    { sess: { sessionNo: "X", lines: [], soh: [] } },
    function (msg, kind) {
      toasts.push({ msg, kind });
    },
    function () {
      throw new Error("boom");
    },
    function () {
      return [{ sku: "A", barcode: "", brand: "", desc: "", pos: 0, counted: 1, diff: 1, status: "Over" }];
    },
    function () {
      return {};
    },
    function () {
      return true;
    },
    function () {
      return null;
    },
    function () {
      return "FG";
    },
    [],
    function () {
      return false;
    },
    {}
  );
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].kind, "err");
  assert.match(toasts[0].msg, /Export ไม่สำเร็จ · boom/);
});

test("scExport sum batch: NOT IN MASTER ItemNo is plain code not net key", () => {
  const csvCell = HTML.match(/function csvCell\([\s\S]*?\n\}/)?.[0];
  const downloadCsv = HTML.match(/function downloadCsv\(name,cols,rows\)\{[\s\S]*?\n\}/)?.[0];
  const scExport = HTML.match(/function scExport\(kind\)\{[\s\S]*?\n\}/)?.[0];
  assert.ok(csvCell && downloadCsv && scExport);

  const SC = {
    sess: {
      sessionNo: "SC-BATCH-1",
      lines: [
        {
          sku: "",
          scanned: "1160011",
          barcode: "",
          qty: 2,
          batch: null,
          location: "S1",
          desc: "unknown",
          ts: "2026-12-14T00:00:00Z",
        },
      ],
      soh: [],
    },
  };
  const SC_C1H = [
    "No",
    "ItemNo FDA",
    "EAN CODE Packaging",
    "QTY",
    "Location",
    "EAN CODE",
    "SKU",
    "ItemDescription",
    "Group",
    "Check SKU",
    "Check BarCode",
    "TimeStamp",
  ];
  const win = { ScBatch };
  const fakeDoc = {
    body: { appendChild() {} },
    createElement() {
      return { href: "", download: "", click() {}, remove() {} };
    },
  };
  const env = {
    SC,
    SC_C1H,
    ScBatch,
    window: win,
    toast: function () {},
    document: fakeDoc,
    URL: { createObjectURL() { return "blob:x"; }, revokeObjectURL() {} },
    Blob: function Blob(parts) { this.parts = parts; },
    setTimeout: function () {},
    scUseBatch: function () { return true; },
    scNet: function () { return ScBatch.stockCountNetFromLines(SC.sess.lines, true); },
    scPassFilters: function () { return true; },
    scSohRowForNet: function () { return {}; },
    scRowBucket: function () { return "FG"; },
  };
  const run2 = new Function(
    "env",
    "with(env){" + csvCell + ";" + downloadCsv + ";" + scExport + "; scExport('sum'); return window.__lastCsv; }"
  );
  const last = run2(env);
  assert.ok(last);
  const dataLine = last.csv.replace(/^\ufeff/, "").split("\r\n")[1];
  const cols = dataLine.split(",");
  assert.equal(cols[1], "1160011", "ItemNo FDA column");
  assert.doesNotMatch(cols[1], /\x1e/);
});
