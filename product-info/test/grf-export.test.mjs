import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  VERSION,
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

test("VERSION lockstep 20261212d", () => {
  assert.equal(VERSION, "20261212d");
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
    { s: { r: 5, c: 7 }, e: { r: 5, c: 14 } },
    { s: { r: 5, c: 15 }, e: { r: 5, c: 22 } },
  ]);
  assert.deepEqual(findOverlappingMergeRefs(["H6:O6", "P6:W6"]), []);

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

  assert.equal(ws["!rows"][7].hpt, 22);
  assert.equal(ws["!rows"][8].hpt, 18);
  assert.equal(ws["!cols"][4].wch, 54);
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

test("index.html pkGrfAll scopes export to pkSavedActiveCounter", async () => {
  var { readFileSync } = await import("node:fs");
  var { dirname, join } = await import("node:path");
  var { fileURLToPath } = await import("node:url");
  var root = join(dirname(fileURLToPath(import.meta.url)), "..");
  var html = readFileSync(join(root, "index.html"), "utf8");
  assert.match(html, /function pkFilterBoxesForGrfExport\(/);
  assert.match(html, /function pkGrfAll\([\s\S]*?pkFilterBoxesForGrfExport/);
  assert.match(html, /pkSavedActiveCounter\(\)[\s\S]*?filterBoxesByActiveCounter/);
});