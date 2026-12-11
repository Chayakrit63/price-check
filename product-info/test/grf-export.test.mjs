import test from "node:test";
import assert from "node:assert/strict";
import {
  VERSION,
  formatGrfDocDateBangkok,
  pullBackFromBoxes,
  aggregateGrfLinesByGroup,
  orderGrfProductGroups,
  buildGrfProductGroupSheet,
  buildGrfPackingListSheet,
  buildGrfExcelData,
  grfExportFileName,
  sanitizeGrfSheetName,
  boxesFromExportRows,
  applyGrfSheetStyles,
} from "../lib/grf-export.mjs";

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

test("VERSION lockstep 20261211p", () => {
  assert.equal(VERSION, "20261211p");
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
    { s: { r: 5, c: 7 }, e: { r: 5, c: 11 } },
    { s: { r: 5, c: 15 }, e: { r: 5, c: 22 } },
  ]);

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
  var pk1Row = sheet.aoa.find((r) => r[14] === "PK-1");
  var pk2Row = sheet.aoa.find((r) => r[14] === "PK-2");
  assert.ok(pk1Row);
  assert.ok(pk2Row);
  assert.match(String(pk1Row[15].f), /^=SUMIF\(\$A\$2:\$A\$/);
  var gt = sheet.aoa.find((r) => r[14] === "Grand Total");
  assert.ok(gt);
  assert.match(String(gt[15].f), /^=SUM\(P\d+:P\d+\)$/);
  assert.equal(sheet.textCells.length >= 2, true);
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