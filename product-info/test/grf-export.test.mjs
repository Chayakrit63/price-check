import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  VERSION,
  isActiveGrfBox,
  formatGrfDocDateBangkok,
  pullBackFromBoxes,
  aggregateGrfLinesByGroup,
  aggregateLineKey,
  orderGrfProductGroups,
  buildGrfProductGroupSheet,
  buildGrfPackingListSheet,
  buildGrfExcelData,
  grfExportFileName,
  sanitizeGrfSheetName,
  dedupeGrfWorksheetNames,
  grfOoxmlFormula,
  boxesFromExportRows,
  applyGrfSheetStyles,
  applyGrfPayloadToWorksheet,
  findOverlappingMergeRefs,
  parseMergeRef,
  mergeRefsFromXlsxSheetXml,
  writeGrfWorkbookBuffer,
} from "../lib/grf-export.mjs";

const require = createRequire(import.meta.url);
function loadXlsx() {
  var candidates = [
    "/tmp/xlsx-pkg/node_modules/xlsx/xlsx.js",
    join(process.cwd(), "node_modules/xlsx/xlsx.js"),
  ];
  for (var i = 0; i < candidates.length; i++) {
    try {
      return require(candidates[i]);
    } catch (e) {
      /* try next */
    }
  }
  return null;
}

function worksheetXmlsFromXlsxBuffer(buf) {
  var dir = mkdtempSync(join(tmpdir(), "grf-xlsx-"));
  try {
    var path = join(dir, "wb.xlsx");
    writeFileSync(path, buf);
    var listing = execSync("unzip -Z1 " + JSON.stringify(path), { encoding: "utf8" });
    var sheets = listing
      .split("\n")
      .filter(function (l) {
        return /^xl\/worksheets\/sheet\d+\.xml$/.test(l.trim());
      });
    return sheets.map(function (rel) {
      return execSync("unzip -p " + JSON.stringify(path) + " " + JSON.stringify(rel.trim()), {
        encoding: "utf8",
      });
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function buildStyledGrfWorksheet(sheet) {
  var flat = (sheet.aoa || []).map(function (row) {
    return (row || []).map(function (cell) {
      if (cell && typeof cell === "object" && cell.f) return "";
      return cell;
    });
  });
  var ws = {};
  flat.forEach(function (row, r0) {
    (row || []).forEach(function (cell, c0) {
      if (cell === "" || cell === null || cell === undefined) return;
      var addr = encodeCell(r0, c0);
      if (typeof cell === "number") ws[addr] = { t: "n", v: cell };
      else ws[addr] = { t: "s", v: String(cell) };
    });
  });
  applyGrfPayloadToWorksheet(ws, sheet, function (rc) {
    return encodeCell(rc.r, rc.c);
  });
  applyGrfSheetStyles(ws, sheet);
  return ws;
}

function assertWorksheetFormulasOoxmlSafe(ws, label) {
  Object.keys(ws || {}).forEach(function (addr) {
    if (addr.charAt(0) === "!") return;
    var cell = ws[addr];
    if (!cell || cell.f == null) return;
    assert.equal(cell.t, "n", label + " " + addr + " formula type");
    assert.match(String(cell.f), /^[^=]/, label + " " + addr + " must not lead with =");
  });
}

function encodeCell(r0, c0) {
  var n = c0 + 1;
  var s = "";
  while (n > 0) {
    var m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s + (r0 + 1);
}

function aoaToWorksheet(sheet) {
  var ws = {};
  (sheet.aoa || []).forEach(function (row, r0) {
    (row || []).forEach(function (cell, c0) {
      if (cell === "" || cell === null || cell === undefined) return;
      if (cell && typeof cell === "object" && cell.f) {
        ws[encodeCell(r0, c0)] = { t: "n", f: cell.f };
        return;
      }
      var addr = encodeCell(r0, c0);
      if (typeof cell === "number") ws[addr] = { t: "n", v: cell };
      else ws[addr] = { t: "s", v: String(cell) };
    });
  });
  return ws;
}

function fillRgb(cell) {
  return cell && cell.s && cell.s.fill && cell.s.fill.fgColor && cell.s.fill.fgColor.rgb;
}

test("VERSION lockstep 20261226d", () => {
  assert.equal(VERSION, "20261226d");
});

test("formatGrfDocDateBangkok DD-MMM-YYYY uppercase", () => {
  assert.equal(
    formatGrfDocDateBangkok(new Date("2026-12-11T10:00:00+07:00")),
    "11-DEC-2026"
  );
});

test("multi-box SKU aggregation and product group split", () => {
  var boxes = [
    {
      boxNo: "PK-A",
      from: "Counter A",
      status: "Closed",
      items: [
        { sku: "S1", qty: 2, desc: "Stock item", brand: "DIOR", ean: "3360374507206", group: "STOCK" },
        { sku: "T1", qty: 1, desc: "Tester item", brand: "DIOR", ean: "3360374507207", group: "TESTER" },
      ],
    },
    {
      boxNo: "PK-B",
      from: "Counter A",
      status: "Closed",
      items: [
        { sku: "S1", qty: 3, desc: "Stock item", brand: "DIOR", ean: "3360374507206", group: "STOCK" },
        { sku: "G1", qty: 4, desc: "GWP bag", brand: "GIFT", group: "GWPS" },
      ],
    },
  ];
  var grouped = aggregateGrfLinesByGroup(boxes, {});
  assert.equal(grouped.STOCK.length, 1);
  assert.equal(grouped.STOCK[0].sku, "S1");
  assert.equal(grouped.STOCK[0].qty, 5);
  assert.equal(grouped.TESTER[0].qty, 1);
  assert.equal(grouped.GWPS[0].qty, 4);

  var data = buildGrfExcelData({
    boxes: boxes,
    pullBackFrom: "Counter A",
    docDate: "11-DEC-2026",
    grfNo: "",
    remarks: "",
  });
  var names = data.sheets.map((s) => s.name);
  assert.deepEqual(names.slice(0, 3), ["STOCK", "TESTER", "GWPS"]);
  assert.equal(names[names.length - 1], "Packing list");
});

test("GRF sheet rows 1-8, merges, and formulas", () => {
  var sheet = buildGrfProductGroupSheet(
    {
      grfNo: "GRF-99",
      pullBackFrom: "FM x GD",
      pullBackBy: "Logistics",
      docDate: "11-DEC-2026",
      remarks: "PULL BACK EMPTY TESTER",
      productGroup: "TESTER",
    },
    [
      {
        sku: "00LEAD",
        brand: "X",
        barcode: "0012345678901",
        desc: "Lead SKU",
        group: "TESTER",
        qty: 10,
      },
    ]
  );
  assert.equal(sheet.aoa[0][0], "GRF Report");
  assert.deepEqual(sheet.aoa[1], []);
  assert.equal(sheet.aoa[2][0], "Doc Date : ");
  assert.equal(sheet.aoa[2][2], "11-DEC-2026");
  assert.equal(sheet.aoa[3][0], "Pull Back FROM :  ");
  assert.equal(sheet.aoa[3][2], "FM x GD");
  assert.equal(sheet.aoa[5][7], "Receipt Gin Advice");
  assert.equal(sheet.aoa[5][15], "ACC.");
  assert.equal(sheet.aoa[6][8], "STOCK");
  assert.equal(sheet.aoa[6][10], "TESTER");
  assert.equal(sheet.aoa[7][0], "GRF No.");
  assert.equal(sheet.aoa[7][6], "QTY");
  assert.equal(sheet.aoa[8][2], "00LEAD");
  assert.equal(sheet.aoa[8][6], 10);

  assert.deepEqual(sheet.merges, [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 6 } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: 1 } },
    { s: { r: 2, c: 2 }, e: { r: 2, c: 4 } },
    { s: { r: 3, c: 0 }, e: { r: 3, c: 1 } },
    { s: { r: 3, c: 2 }, e: { r: 3, c: 4 } },
    { s: { r: 4, c: 0 }, e: { r: 4, c: 1 } },
    { s: { r: 4, c: 2 }, e: { r: 4, c: 4 } },
    { s: { r: 5, c: 0 }, e: { r: 5, c: 1 } },
    { s: { r: 5, c: 2 }, e: { r: 5, c: 4 } },
    { s: { r: 5, c: 7 }, e: { r: 5, c: 14 } },
    { s: { r: 5, c: 15 }, e: { r: 5, c: 22 } },
  ]);
  assert.deepEqual(
    findOverlappingMergeRefs([
      "A1:G1",
      "A3:B3",
      "C3:E3",
      "A4:B4",
      "C4:E4",
      "A5:B5",
      "C5:E5",
      "A6:B6",
      "C6:E6",
      "H6:O6",
      "P6:W6",
    ]),
    []
  );
  assert.deepEqual(
    sheet.hiddenCols,
    [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22]
  );

  var sumG7 = sheet.formulas.find((f) => f.r === 6 && f.c === 6);
  assert.ok(sumG7);
  assert.equal(sumG7.f, "=SUM(G9:G9)");

  var row9 = sheet.formulas.filter((f) => f.r === 8);
  assert.equal(row9.find((f) => f.c === 13).f, "=SUM(H9:M9)");
  assert.equal(row9.find((f) => f.c === 14).f, "=N9-G9");
  assert.equal(row9.find((f) => f.c === 21).f, "=SUM(P9:U9)");
  assert.equal(row9.find((f) => f.c === 22).f, "=V9-G9");

  var textSku = sheet.textCells.find((t) => t.c === 2);
  assert.equal(textSku.v, "00LEAD");
  assert.equal(sheet.textCells.find((t) => t.c === 3).v, "0012345678901");
});

test("GRF Product Group sheet xlsx-js-style .s template", () => {
  var sheet = buildGrfProductGroupSheet(
    {
      grfNo: "GRF-99",
      pullBackFrom: "FM x GD",
      pullBackBy: "Logistics",
      docDate: "11-DEC-2026",
      remarks: "PULL BACK EMPTY TESTER",
      productGroup: "TESTER",
    },
    [
      {
        sku: "00LEAD",
        brand: "X",
        barcode: "0012345678901",
        desc: "Lead SKU",
        group: "TESTER",
        qty: 10,
      },
    ]
  );
  var ws = aoaToWorksheet(sheet);
  applyGrfSheetStyles(ws, sheet);

  assert.equal(fillRgb(ws.A1), "D8D8D8");
  assert.equal(fillRgb(ws.B1), "D8D8D8");
  assert.equal(ws.A1.s.font.color.rgb, "0000CC");
  assert.equal(fillRgb(ws.H6), "FFFF00");
  assert.equal(ws.H6.s.alignment.wrapText, true);
  assert.equal(fillRgb(ws.P6), "74A67B");
  assert.equal(fillRgb(ws.H8), "CCFFFF");
  assert.equal(fillRgb(ws.O8), "C57FBE");
  assert.equal(fillRgb(ws.H7), "CCFFFF");
  assert.equal(ws.H7.s.font.color.rgb, "FF0000");

  assert.ok(ws.H9, "blank input H9 must exist as a styled cell");
  assert.equal(ws.H9.s.border.top.style, "thin");
  assert.equal(ws.H9.v, "");
  assert.ok(ws.M9 && ws.M9.s.border.right.style === "thin");
  assert.ok(ws.P9 && ws.P9.s.border.left.style === "thin");
  assert.ok(ws.U9 && ws.U9.s.border.right.style === "thin");
  assert.equal(ws.X9.s.font.color.rgb, "FF0000");
  assert.equal(ws.G9.z, "#,##0");

  assert.equal(ws["!rows"][0].hpt, 24);
  assert.equal(ws["!rows"][3].hpt, 22);
  assert.equal(ws["!rows"][6].hpt, 20);
  assert.equal(ws["!rows"][7].hpt, 32);
  assert.equal(ws["!rows"][8].hpt, 18);
  assert.equal(ws["!cols"][4].wch, 54);
  for (var c = 0; c <= 6; c++) {
    assert.equal(ws["!cols"][c].hidden, undefined, "col " + c + " (A:G) must stay visible");
  }
  for (var hc = 7; hc <= 22; hc++) {
    assert.equal(ws["!cols"][hc].hidden, true, "col " + hc + " (H:W) must be hidden");
  }
  assert.equal(ws["!cols"][23].hidden, undefined, "col 23 (X) must stay visible");
});

test("Packing list sheet styles peach Qty + summary grand total", () => {
  var sheet = buildGrfPackingListSheet([
    {
      boxNo: "PK-1",
      created: "11/12/2026",
      shipTo: "WH",
      from: "CTR",
      packedBy: "U1",
      status: "Closed",
      items: [{ sku: "S1", ean: "888", desc: "D2", brand: "B", qty: 5, line: 1 }],
    },
  ]);
  var ws = aoaToWorksheet(sheet);
  applyGrfSheetStyles(ws, sheet);

  assert.equal(fillRgb(ws.A1), "D8D8D8");
  assert.equal(fillRgb(ws.O1), "D8D8D8");
  assert.equal(fillRgb(ws.L2), "FAE2D5");
  assert.equal(ws.L2.z, "#,##0");
  assert.equal(ws.L2.s.alignment.horizontal, "center");
  var sumR = sheet.packingMeta.firstSummaryRow0;
  assert.equal(ws[encodeCell(sumR, 14)].s.alignment.horizontal, "left");
  assert.equal(ws[encodeCell(sumR, 15)].s.alignment.horizontal, "right");

  var gtAddr = encodeCell(sheet.packingMeta.grandTotalRow0, 14);
  var gt = ws[gtAddr];
  assert.ok(gt);
  assert.equal(gt.v, "Grand Total");
  assert.equal(gt.s.font.bold, true);
  assert.equal(fillRgb(gt), "D8D8D8");
  assert.equal(fillRgb(ws[encodeCell(sheet.packingMeta.grandTotalRow0, 15)]), "D8D8D8");
});

test("blank GRF No. and Remarks", () => {
  var sheet = buildGrfProductGroupSheet(
    {
      grfNo: "",
      pullBackFrom: "C1",
      pullBackBy: "Logistics",
      docDate: "01-JAN-2026",
      remarks: "",
      productGroup: "STOCK",
    },
    [{ sku: "A", brand: "", barcode: "", desc: "", group: "STOCK", qty: 1 }]
  );
  assert.equal(sheet.aoa[8][0], "");
  assert.equal(sheet.aoa[8][23], "");
});

test("Packing list A-L + O:P summary + Grand Total", () => {
  var sheet = buildGrfPackingListSheet([
    {
      boxNo: "PK-2",
      created: "11/12/2026",
      shipTo: "WH",
      from: "CTR",
      packedBy: "U1",
      status: "Closed",
      items: [{ sku: "S2", ean: "999", desc: "D", brand: "B", qty: 2, line: 1 }],
    },
    {
      boxNo: "PK-1",
      created: "11/12/2026",
      shipTo: "WH",
      from: "CTR",
      packedBy: "U1",
      status: "Closed",
      items: [{ sku: "S1", ean: "888", desc: "D2", brand: "B", qty: 5, line: 1 }],
    },
  ]);
  assert.deepEqual(sheet.aoa[0].slice(0, 12), [
    "BoxNo",
    "Created",
    "ShipTo",
    "From",
    "PackedBy",
    "Status",
    "Line",
    "SKU",
    "EAN scanned",
    "Description",
    "Brand",
    "Qty",
  ]);
  assert.equal(sheet.aoa[0][14], "Row Labels");
  assert.equal(sheet.aoa[0][15], "Sum of Qty");
  assert.equal(sheet.aoa[1][14], "PK-1");
  assert.equal(sheet.aoa[2][14], "PK-2");
  assert.equal(sheet.aoa[3][14], "Grand Total");
  assert.equal(sheet.aoa[1][0], "PK-2");
  assert.equal(sheet.aoa[2][0], "PK-1");
  assert.match(String(sheet.aoa[1][15].f), /^=SUMIF\(\$A\$2:\$A\$/);
  assert.equal(sheet.aoa[3][15].f, "=SUM(P2:P3)");
  assert.equal(sheet.textCells.length >= 2, true);

  var ws = buildStyledGrfWorksheet(sheet);
  assert.ok(!ws.O5 || !ws.O5.s, "no O:P styling below Grand Total");
});

test("pullBackFromBoxes joins unique From", () => {
  assert.equal(
    pullBackFromBoxes([
      { from: "B", status: "Closed" },
      { from: "A", status: "Closed" },
      { from: "B", status: "Closed" },
    ]),
    "A, B"
  );
});

test("orderGrfProductGroups and sanitizeGrfSheetName", () => {
  assert.deepEqual(orderGrfProductGroups(["OTH", "GWPS", "CUSTOM", "STOCK", "TESTER"]), [
    "STOCK",
    "TESTER",
    "GWPS",
    "OTH",
    "CUSTOM",
  ]);
  assert.equal(sanitizeGrfSheetName('bad[]:name/with?stuff'), "bad___name_with_stuff");
  assert.equal(sanitizeGrfSheetName("X".repeat(40)).length, 31);
  assert.equal(sanitizeGrfSheetName("'AB'"), "AB");
  assert.equal(sanitizeGrfSheetName("  'trimmed'  "), "trimmed");
});

test("grfExportFileName + boxesFromExportRows", () => {
  var fn = grfExportFileName({
    pullBackFrom: "FM x GD POPUP",
    ymd: "20261211",
    grfNo: "",
  });
  assert.match(fn, /^GRF_FM_x_GD_POPUP_20261211\.xlsx$/);
  var boxes = boxesFromExportRows(
    [
      ["PK-1", "d", "", "s", "F", "", "", "Closed", "", "", 1, "SKU1", "111", "desc", "BR", 2],
    ],
    [
      "BoxNo",
      "Created",
      "Closed",
      "ShipTo",
      "From",
      "RefNo",
      "PackedBy",
      "Status",
      "BoxOf",
      "Box",
      "Line",
      "SKU",
      "EAN scanned",
      "Description",
      "Brand",
      "Qty",
    ]
  );
  assert.equal(boxes.length, 1);
  assert.equal(boxes[0].items[0].sku, "SKU1");
  assert.equal(boxes[0].items[0].qty, 2);
});

test("grfOoxmlFormula strips leading equals", () => {
  assert.equal(grfOoxmlFormula("=SUM(A1:A2)"), "SUM(A1:A2)");
  assert.equal(grfOoxmlFormula("==SUM(A1)"), "SUM(A1)");
});

test("aggregateGrfLinesByGroup keeps distinct EAN-only NOT IN MASTER lines", () => {
  var boxes = [
    {
      boxNo: "PK-1",
      from: "Counter A",
      status: "Closed",
      items: [
        { sku: "", ean: "4006381333931", desc: "Unknown A", brand: "X", qty: 2, group: "STOCK" },
        { sku: "", ean: "4006381333932", desc: "Unknown B", brand: "Y", qty: 3, group: "STOCK" },
        { sku: "NOT IN MASTER", ean: "4006381333933", desc: "Tagged NIM", brand: "Z", qty: 4, group: "STOCK" },
        { sku: "NOT IN MASTER", ean: "4006381333999", desc: "Other NIM", brand: "Z", qty: 6, group: "STOCK" },
      ],
    },
    {
      boxNo: "PK-2",
      from: "Counter A",
      status: "Closed",
      items: [
        { sku: "", ean: "4006381333931", desc: "Unknown A", brand: "X", qty: 1, group: "STOCK" },
      ],
    },
  ];
  assert.equal(aggregateLineKey({ sku: "", ean: "4006381333931" }), "ean:4006381333931");
  assert.equal(
    aggregateLineKey({ sku: "NOT IN MASTER", ean: "4006381333933" }),
    "ean:4006381333933"
  );
  var grouped = aggregateGrfLinesByGroup(boxes, {});
  assert.equal(grouped.STOCK.length, 4);
  var byEan = Object.fromEntries(
    grouped.STOCK.map(function (r) {
      return [r.barcode || r.sku, r];
    })
  );
  assert.equal(byEan["4006381333931"].qty, 3);
  assert.equal(byEan["4006381333932"].qty, 3);
  assert.equal(byEan["4006381333933"].qty, 4);
  assert.equal(byEan["4006381333999"].qty, 6);
});

test("dedupeGrfWorksheetNames truncates invalid chars and case-insensitive suffix", () => {
  var long = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcde";
  var out = dedupeGrfWorksheetNames([
    { name: "stock" },
    { name: "STOCK" },
    { name: 'bad\\sheet?name*' },
    { name: long },
    { name: long + "x" },
  ]);
  assert.equal(out[0].name, "stock");
  assert.equal(out[1].name, "STOCK (2)");
  assert.equal(out[2].name, "bad_sheet_name_");
  assert.ok(out[3].name.length <= 31);
  assert.ok(out[4].name.length <= 31);
  assert.notEqual(out[3].name.toLowerCase(), out[4].name.toLowerCase());
});

test("buildGrfExcelData merge ranges do not overlap", () => {
  var data = buildGrfExcelData({
    boxes: [
      {
        boxNo: "PK-A",
        from: "C1",
        status: "Closed",
        items: [{ sku: "S1", qty: 1, group: "STOCK" }],
      },
    ],
    docDate: "11-DEC-2026",
  });
  data.sheets.forEach(function (sheet) {
    var refs = (sheet.merges || []).map(function (m) {
      function colL(c) {
        var n = c + 1;
        var s = "";
        while (n > 0) {
          var mm = (n - 1) % 26;
          s = String.fromCharCode(65 + mm) + s;
          n = Math.floor((n - 1) / 26);
        }
        return s;
      }
      var a = colL(m.s.c) + (m.s.r + 1);
      var b = colL(m.e.c) + (m.e.r + 1);
      return a + ":" + b;
    });
    assert.deepEqual(findOverlappingMergeRefs(refs), []);
  });
});

test("applyGrfPayloadToWorksheet OOXML-safe formulas on every buildGrfExcelData sheet", () => {
  var data = buildGrfExcelData({
    boxes: [
      {
        boxNo: "PK-A",
        from: "C1",
        status: "Closed",
        items: [
          { sku: "S1", ean: "111", qty: 1, group: "STOCK" },
          { sku: "NOT IN MASTER", ean: "222", qty: 2, group: "TESTER" },
        ],
      },
      {
        boxNo: "PK-B",
        from: "C1",
        status: "Closed",
        items: [{ sku: "S1", qty: 3, group: "STOCK" }],
      },
    ],
    docDate: "11-DEC-2026",
    pullBackFrom: "C1",
  });
  data.sheets.forEach(function (sheet) {
    var ws = buildStyledGrfWorksheet(sheet);
    assertWorksheetFormulasOoxmlSafe(ws, sheet.name || "sheet");
  });
});

test("Packing list empty boxes: no O:P header cells or summary styling", () => {
  var sheet = buildGrfPackingListSheet([]);
  assert.equal(sheet.packingMeta.firstSummaryRow0, -1);
  assert.ok(sheet.aoa[0][14] == null || sheet.aoa[0][14] === "");
  var ws = buildStyledGrfWorksheet(sheet);
  assert.equal(ws.O1, undefined);
  assert.equal(ws.P1, undefined);
});

test("parseMergeRef rejects row 0 and findOverlappingMergeRefs keeps refs aligned", () => {
  assert.equal(parseMergeRef("A0"), null);
  var refs = ["H6:O6", "P6:W6", "BAD"];
  assert.deepEqual(findOverlappingMergeRefs(refs), []);
});

test("written .xlsx worksheet XML has no <f>= formula tags", (t) => {
  var XLSX = loadXlsx();
  if (!XLSX) {
    t.skip("xlsx package not installed");
    return;
  }
  var data = buildGrfExcelData({
    boxes: [
      {
        boxNo: "PK-Z",
        from: "CTR",
        status: "Closed",
        items: [
          { sku: "SKU1", ean: "111", qty: 4, desc: "D", brand: "B", group: "STOCK" },
          { sku: "", ean: "222", qty: 2, desc: "EAN only", brand: "B", group: "STOCK" },
        ],
      },
    ],
    docDate: "11-DEC-2026",
    pullBackFrom: "CTR",
  });
  var buf = writeGrfWorkbookBuffer(data, XLSX);
  var xmls = worksheetXmlsFromXlsxBuffer(buf);
  assert.ok(xmls.length > 0);
  xmls.forEach(function (xml) {
    assert.doesNotMatch(xml, /<f>=/);
    var refs = mergeRefsFromXlsxSheetXml(xml);
    assert.deepEqual(findOverlappingMergeRefs(refs), []);
  });
});

test("boxesFromExportRows accepts EAN-only lines", () => {
  var boxes = boxesFromExportRows(
    [["PK-9", "d", "", "s", "F", "Closed", 1, "", "333999", "nim", "BR", 7]],
    [
      "BoxNo",
      "Created",
      "ShipTo",
      "From",
      "PackedBy",
      "Status",
      "Line",
      "SKU",
      "EAN scanned",
      "Description",
      "Brand",
      "Qty",
    ]
  );
  assert.equal(boxes[0].items.length, 1);
  assert.equal(boxes[0].items[0].ean, "333999");
  assert.equal(boxes[0].items[0].qty, 7);
});

test("index.html pkGrfAll scopes export to pkSavedActiveCounter and excludes Cancelled boxes", async () => {
  var { readFileSync } = await import("node:fs");
  var { dirname, join } = await import("node:path");
  var { fileURLToPath } = await import("node:url");
  var root = join(dirname(fileURLToPath(import.meta.url)), "..");
  var html = readFileSync(join(root, "index.html"), "utf8");
  assert.match(html, /function pkFilterBoxesForGrfExport\(/);
  assert.match(html, /function pkIsActiveGrfBox\(/);
  assert.match(html, /function pkShowGrfModal\([\s\S]*?filter\(pkIsActiveGrfBox\)/);
  assert.match(html, /function pkGrfAll\([\s\S]*?pkIsActiveGrfBox[\s\S]*?pkFilterBoxesForGrfExport/);
  assert.match(html, /pkSavedActiveCounter\(\)[\s\S]*?filterBoxesByActiveCounter/);
});

test("applyGrfProductGroupSheetStyles resets numFmt per cell so rows 10+ keep text @ on SKU/BARCODE and no #,##0 leak", () => {
  var sheet = buildGrfProductGroupSheet(
    {
      grfNo: "17769",
      pullBackFrom: "GAYSORN - DR. VRANJES",
      pullBackBy: "Logistics",
      docDate: "25-DEC-2026",
      remarks: "PULL BACK",
      productGroup: "STOCK",
    },
    [
      { sku: "00123", brand: "DR VRANJES", barcode: "0012345678901", desc: "Row 1", group: "STOCK", qty: 2 },
      { sku: "00456", brand: "DR VRANJES", barcode: "0099999999999", desc: "Row 2", group: "STOCK", qty: 3 },
      { sku: "CND12NO00", brand: "DR VRANJES", barcode: "8052080938331", desc: "Row 3", group: "STOCK", qty: 4 },
    ]
  );
  var ws = buildStyledGrfWorksheet(sheet);
  [9, 10, 11].forEach(function (rowNum) {
    assert.equal(ws["C" + rowNum].z, "@", "SKU C" + rowNum + " must remain text @");
    assert.equal(ws["D" + rowNum].z, "@", "BARCODE D" + rowNum + " must remain text @");
    assert.equal(ws["A" + rowNum].z, undefined, "GRF No. A" + rowNum + " must not inherit #,##0");
    assert.equal(ws["B" + rowNum].z, undefined, "BRAND B" + rowNum + " must not inherit #,##0");
    assert.equal(ws["E" + rowNum].z, undefined, "DESC E" + rowNum + " must not inherit #,##0");
    assert.equal(ws["F" + rowNum].z, undefined, "GROUP F" + rowNum + " must not inherit #,##0");
    assert.equal(ws["X" + rowNum].z, undefined, "REMARK X" + rowNum + " must not inherit #,##0");
    assert.equal(ws["G" + rowNum].z, "#,##0", "QTY G" + rowNum + " must use #,##0");
    assert.equal(ws["N" + rowNum].z, "#,##0", "TOTAL GIN N" + rowNum + " must use #,##0");
    assert.equal(ws["O" + rowNum].z, "#,##0", "DIFF O" + rowNum + " must use #,##0");
    assert.equal(ws["V" + rowNum].z, "#,##0", "TOTAL CN V" + rowNum + " must use #,##0");
    assert.equal(ws["W" + rowNum].z, "#,##0", "DIFF AC-GIN W" + rowNum + " must use #,##0");
  });
});

test("GRF formulas include accurate cached numeric values on product-group and Packing list sheets", () => {
  var data = buildGrfExcelData({
    boxes: [
      {
        boxNo: "PK-002",
        from: "CTR",
        status: "Closed",
        items: [
          { sku: "S1", ean: "111", desc: "Item 1", brand: "B", qty: 5, group: "STOCK" },
          { sku: "S2", ean: "222", desc: "Item 2", brand: "B", qty: 3, group: "STOCK" },
          { sku: "ZERO", ean: "000", desc: "Zero", brand: "B", qty: 0, group: "STOCK" },
        ],
      },
      {
        boxNo: "PK-001",
        from: "CTR",
        status: "Edited",
        items: [{ sku: "S1", ean: "111", desc: "Item 1", brand: "B", qty: 2, group: "STOCK" }],
      },
    ],
    docDate: "25-DEC-2026",
    pullBackFrom: "CTR",
  });
  var stockSheet = data.sheets.find(function (s) { return s.name === "STOCK"; });
  var wsStock = buildStyledGrfWorksheet(stockSheet);
  assert.equal(wsStock.G7.f, "SUM(G9:G10)");
  assert.equal(wsStock.G7.v, 10);
  assert.equal(wsStock.N9.v, 0);
  assert.equal(wsStock.O9.v, -7);
  assert.equal(wsStock.V9.v, 0);
  assert.equal(wsStock.W9.v, -7);
  assert.equal(wsStock.N10.v, 0);
  assert.equal(wsStock.O10.v, -3);
  assert.equal(wsStock.V10.v, 0);
  assert.equal(wsStock.W10.v, -3);

  var plSheet = data.sheets.find(function (s) { return s.name === "Packing list"; });
  var wsPl = buildStyledGrfWorksheet(plSheet);
  // Zero-qty line must be excluded from Packing list so totals reconcile with GRF sheets
  assert.equal(plSheet.packingMeta.lastDataRow0, 3);
  assert.equal(wsPl.O2.v, "PK-001");
  assert.equal(wsPl.P2.v, 2);
  assert.equal(wsPl.O3.v, "PK-002");
  assert.equal(wsPl.P3.v, 8);
  assert.equal(wsPl.O4.v, "Grand Total");
  assert.equal(wsPl.P4.f, "SUM(P2:P3)");
  assert.equal(wsPl.P4.v, 10);
});

test("GRF export excludes Cancelled and Deleted boxes everywhere", () => {
  assert.equal(isActiveGrfBox({ status: "Closed" }), true);
  assert.equal(isActiveGrfBox({ status: "Edited" }), true);
  assert.equal(isActiveGrfBox({ status: "Open" }), true);
  assert.equal(isActiveGrfBox({ status: "Deleted" }), false);
  assert.equal(isActiveGrfBox({ status: "Cancelled" }), false);
  assert.equal(isActiveGrfBox({ status: "cancelled" }), false);
  assert.equal(isActiveGrfBox({ status: "Canceled" }), false);

  var boxes = [
    {
      boxNo: "PK-ACTIVE",
      from: "CTR-A",
      status: "Closed",
      items: [{ sku: "S1", ean: "111", desc: "Active", brand: "B", qty: 4, group: "STOCK" }],
    },
    {
      boxNo: "PK-CANCEL",
      from: "CTR-CANCELLED",
      status: "Cancelled",
      items: [{ sku: "S1", ean: "111", desc: "Cancelled", brand: "B", qty: 109, group: "STOCK" }],
    },
    {
      boxNo: "PK-DEL",
      from: "CTR-DELETED",
      status: "Deleted",
      items: [{ sku: "S1", ean: "111", desc: "Deleted", brand: "B", qty: 50, group: "STOCK" }],
    },
  ];
  assert.equal(pullBackFromBoxes(boxes), "CTR-A");
  var grouped = aggregateGrfLinesByGroup(boxes, {});
  assert.equal(grouped.STOCK.length, 1);
  assert.equal(grouped.STOCK[0].qty, 4);

  var data = buildGrfExcelData({ boxes: boxes, docDate: "25-DEC-2026" });
  assert.equal(data.boxCount, 1);
  assert.equal(data.lineCount, 1);
  assert.equal(data.meta.pullBackFrom, "CTR-A");
  var pl = data.sheets.find(function (s) { return s.name === "Packing list"; });
  assert.equal(pl.packingMeta.lastDataRow0, 1);
  assert.equal(pl.aoa[1][0], "PK-ACTIVE");
  assert.equal(pl.aoa[2][15].v, 4);
});

test("NOT IN MASTER: merges case-insensitive EANs, backfills master SKU/EAN1, and preserves desc-only lines", () => {
  var masterMap = {
    FRV00491LBIEU: {
      sku: "FRV00491LBIEU",
      brand: "DR VRANJES",
      desc: "DR VRANJES MASERATI DIFFUSER TESTER REFILL 1000ML UNISEX",
      group: "TESTER",
      ean1: "8056860392689",
    },
    "EDP0071B-TST": {
      sku: "EDP0071B-TST",
      brand: "DR VRANJES",
      desc: "DR VRANJES PEONIA BLACK JASMINE EDP TESTER 100ML",
      group: "TESTER",
      ean1: "EDP0071B-TST",
    },
  };
  function lookupMaster(code) {
    var k = String(code || "").trim().toUpperCase();
    return masterMap[k] ? [masterMap[k]] : null;
  }

  // Case-insensitive EAN key without master match
  assert.equal(
    aggregateLineKey({ sku: "", ean: "abC123", flag: "NOT IN MASTER" }),
    "ean:ABC123"
  );
  assert.equal(
    aggregateLineKey({ sku: "", ean: "abc123", flag: "NOT IN MASTER" }),
    "ean:ABC123"
  );
  // Description-only NIM key stays distinct by desc
  assert.equal(
    aggregateLineKey({ sku: "", ean: "", desc: "Mystery  Candle", flag: "NOT IN MASTER" }),
    "desc:MYSTERY CANDLE"
  );

  // boxesFromExportRows keeps description-only NOT IN MASTER lines
  var parsed = boxesFromExportRows(
    [
      ["PK-1", "", "", "WH", "GAYSORN", "", "U", "Closed", "1/1", 1, 1, "", "FRV00491LBIEU", "DR VRANJES MASERATI TESTER", "", 1, "NOT IN MASTER"],
      ["PK-2", "", "", "WH", "GAYSORN", "", "U", "Closed", "1/1", 1, 1, "", "frv00491lbieu", "DR VRANJES MASERATI TESTER", "", 1, "NOT IN MASTER"],
      ["PK-3", "", "", "WH", "GAYSORN", "", "U", "Closed", "1/1", 1, 1, "FRV00491LBIEU", "8056860392689", "DR VRANJES MASERATI TESTER", "DR VRANJES", 2, ""],
      ["PK-3", "", "", "WH", "GAYSORN", "", "U", "Closed", "1/1", 1, 2, "", "EDP0071B-TST", "peonia tester", "", 1, "NOT IN MASTER"],
      ["PK-3", "", "", "WH", "GAYSORN", "", "U", "Closed", "1/1", 1, 3, "", "unknownCase", "Unknown A", "", 1, "NOT IN MASTER"],
      ["PK-3", "", "", "WH", "GAYSORN", "", "U", "Closed", "1/1", 1, 4, "", "UNKNOWNCASE", "Unknown A", "", 2, "NOT IN MASTER"],
      ["PK-3", "", "", "WH", "GAYSORN", "", "U", "Closed", "1/1", 1, 5, "", "", "Desc Only Mystery", "", 3, "NOT IN MASTER"],
    ],
    [
      "BoxNo", "Created", "Closed", "ShipTo", "From", "RefNo", "PackedBy",
      "Status", "BoxOf", "Box", "Line", "SKU", "EAN scanned", "Description",
      "Brand", "Qty", "Flag",
    ]
  );
  assert.equal(
    parsed.reduce(function (n, b) { return n + b.items.length; }, 0),
    7,
    "all 7 lines including desc-only NIM must be kept"
  );

  var grouped = aggregateGrfLinesByGroup(parsed, { lookupMaster: lookupMaster });
  // FRV00491LBIEU across PK-1 (NIM upper), PK-2 (NIM lower), PK-3 (normal SKU) -> merged to 1 row qty 4 with master SKU + EAN1!
  var mas = grouped.TESTER.find(function (r) { return r.sku === "FRV00491LBIEU"; });
  assert.ok(mas, "FRV00491LBIEU should have master SKU backfilled");
  assert.equal(mas.qty, 4);
  assert.equal(mas.barcode, "8056860392689");
  assert.equal(mas.brand, "DR VRANJES");
  assert.equal(
    grouped.TESTER.filter(function (r) { return /MASERATI/i.test(r.desc); }).length,
    1,
    "no duplicate Maserati rows"
  );

  // EDP0071B-TST gets master SKU backfilled
  var peo = grouped.TESTER.find(function (r) { return r.sku === "EDP0071B-TST"; });
  assert.ok(peo);
  assert.equal(peo.qty, 1);
  assert.equal(peo.brand, "DR VRANJES");

  // Unknown case-insensitive EAN merged to qty 3
  var unk = grouped.STOCK.find(function (r) { return r.barcode.toUpperCase() === "UNKNOWNCASE"; });
  assert.ok(unk);
  assert.equal(unk.qty, 3);

  // Desc-only NIM line preserved with qty 3
  var descOnly = grouped.STOCK.find(function (r) { return r.desc === "Desc Only Mystery"; });
  assert.ok(descOnly);
  assert.equal(descOnly.qty, 3);
});

test("GRF header merges prevent clipping and auto-hide columns H:W only on Product Group sheets", () => {
  var data = buildGrfExcelData({
    boxes: [
      {
        boxNo: "PK-1",
        from: "GAYSORN - DR. VRANJES",
        status: "Closed",
        items: [
          { sku: "S1", ean: "8055596189310", desc: "Stock Item", brand: "DR VRANJES", qty: 5, group: "STOCK" },
          { sku: "T1", ean: "8055596189327", desc: "Tester Item", brand: "DR VRANJES", qty: 3, group: "TESTER" },
        ],
      },
    ],
    grfNo: "17769",
    pullBackFrom: "GAYSORN - DR. VRANJES",
    pullBackBy: "Logistics",
    docDate: "26-DEC-2026",
    remarks: "PULL BACK ALL REMAINING STOCK AND TESTER FROM COUNTER",
  });

  var groupSheets = data.sheets.filter(function (s) {
    return s.sheetKind === "grfProductGroup";
  });
  assert.equal(groupSheets.length, 2);

  groupSheets.forEach(function (sheet) {
    var mergeRefs = (sheet.merges || []).map(function (m) {
      return encodeCell(m.s.r, m.s.c) + ":" + encodeCell(m.e.r, m.e.c);
    });
    assert.deepEqual(mergeRefs, [
      "A1:G1",
      "A3:B3",
      "C3:E3",
      "A4:B4",
      "C4:E4",
      "A5:B5",
      "C5:E5",
      "A6:B6",
      "C6:E6",
      "H6:O6",
      "P6:W6",
    ]);
    assert.deepEqual(findOverlappingMergeRefs(mergeRefs), []);
    assert.equal(sheet.aoa[0][0], "GRF Report");
    assert.equal(sheet.aoa[3][0], "Pull Back FROM :  ");
    assert.equal(sheet.aoa[3][2], "GAYSORN - DR. VRANJES");
    assert.equal(sheet.aoa[4][0], "Pull Back By :  ");
    assert.equal(sheet.aoa[5][0], "Remarks  :");
    assert.equal(sheet.aoa[5][2], "PULL BACK ALL REMAINING STOCK AND TESTER FROM COUNTER");

    var ws = buildStyledGrfWorksheet(sheet);
    for (var c = 0; c <= 6; c++) {
      assert.equal(ws["!cols"][c].hidden, undefined, sheet.name + " col " + c + " must stay visible");
    }
    for (var hc = 7; hc <= 22; hc++) {
      assert.equal(ws["!cols"][hc].hidden, true, sheet.name + " col " + hc + " (H:W) must be hidden");
    }
    assert.equal(ws["!cols"][23].hidden, undefined, sheet.name + " col 23 (X) must stay visible");
    assert.equal(ws["!rows"][0].hpt, 24);
    assert.equal(ws["!rows"][2].hpt, 22);
    assert.equal(ws["!rows"][3].hpt, 22);
    assert.equal(ws["!rows"][4].hpt, 22);
    assert.equal(ws["!rows"][5].hpt, 22);
    assert.equal(ws["!rows"][6].hpt, 20);
    assert.equal(ws["!rows"][7].hpt, 32);
  });

  var plSheet = data.sheets.find(function (s) {
    return s.name === "Packing list";
  });
  assert.ok(plSheet);
  assert.equal(plSheet.hiddenCols, undefined);
  var wsPl = buildStyledGrfWorksheet(plSheet);
  assert.ok(
    (wsPl["!cols"] || []).every(function (col) { return !col || !col.hidden; }),
    "Packing list must not hide any columns"
  );
});