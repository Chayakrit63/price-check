/**
 * GRF Report (.xlsx) — pure aggregation + SheetJS workbook payload (no DOM).
 * Browser: window.GrfExport
 */
import {
  applyItemMasterToSohRow,
  rowTypeBucket,
  packingCounterCheckShortName,
} from "./catalog-core.mjs";

export var VERSION = "20261211o";

var GRF_COL_HEADERS = [
  "GRF No.",
  "BRAND",
  "SKU",
  "BARCODE",
  "DESCRIPTION",
  "PRODUCT GROUP",
  "QTY",
  "RTV",
  "BXD",
  "ITD",
  "UTB",
  "EMPTY",
  "SPR",
  "TOTAL GIN",
  "DIFF ",
  "RTV",
  "BXD",
  "ITD",
  "UTB",
  "EMPTY",
  "BOLCS044",
  "TOTAL CN",
  "DIFF  AC-GIN",
  "REMARK",
];

var PACKING_LIST_HEADERS = [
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
];

var GROUP_ORDER = ["STOCK", "TESTER", "GWPS", "OTH"];

var MONTHS_UPPER = [
  "JAN",
  "FEB",
  "MAR",
  "APR",
  "MAY",
  "JUN",
  "JUL",
  "AUG",
  "SEP",
  "OCT",
  "NOV",
  "DEC",
];

/** Bangkok calendar date as DD-MMM-YYYY (uppercase month). */
export function formatGrfDocDateBangkok(date, timeZone) {
  var d = date instanceof Date ? date : new Date(date == null ? Date.now() : date);
  if (isNaN(d.getTime())) d = new Date();
  var tz = timeZone || "Asia/Bangkok";
  try {
    var fmt = new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    var parts = {};
    fmt.formatToParts(d).forEach(function (p) {
      if (p.type !== "literal") parts[p.type] = p.value;
    });
    var day = parts.day;
    var monthIdx = Number(parts.month) - 1;
    var mon = MONTHS_UPPER[monthIdx] || parts.month;
    return day + "-" + mon + "-" + parts.year;
  } catch (e) {
    return "";
  }
}

/** YYYYMMDD in Bangkok for filenames. */
export function grfBangkokYmd(date, timeZone) {
  var d = date instanceof Date ? date : new Date(date == null ? Date.now() : date);
  if (isNaN(d.getTime())) d = new Date();
  var tz = timeZone || "Asia/Bangkok";
  try {
    var fmt = new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    var parts = {};
    fmt.formatToParts(d).forEach(function (p) {
      if (p.type !== "literal") parts[p.type] = p.value;
    });
    return parts.year + parts.month + parts.day;
  } catch (e) {
    return "00000000";
  }
}

export function pullBackFromBoxes(boxes) {
  var set = {};
  (boxes || []).forEach(function (b) {
    if (!b || b.status === "Deleted") return;
    var f = String(b.from || "").trim();
    if (f) set[f] = 1;
  });
  return Object.keys(set).sort().join(", ");
}

function normalizeGroupLabel(g) {
  var u = String(g || "")
    .trim()
    .toUpperCase();
  if (!u) return "OTH";
  if (u === "OTHER") return "OTH";
  if (u === "GWPS" || u === "GWP") return "GWPS";
  return u;
}

function lineBucket(line, opts) {
  var row = {
    sku: line.sku,
    desc: line.desc || line.description,
    group: line.group,
    brand: line.brand,
    barcode: line.ean || line.barcode,
    ean: line.ean || line.barcode,
  };
  if (typeof opts.bucketFn === "function") {
    return normalizeGroupLabel(opts.bucketFn(row));
  }
  var merged = applyItemMasterToSohRow(row, opts);
  return normalizeGroupLabel(
    merged.type || rowTypeBucket(merged) || merged.group || "OTH"
  );
}

function enrichLineFields(line, opts) {
  var row = {
    sku: line.sku,
    desc: line.desc || line.description || "",
    group: line.group,
    brand: line.brand || "",
    barcode: line.ean || line.barcode || "",
    ean: line.ean || line.barcode || "",
  };
  var merged = applyItemMasterToSohRow(row, opts);
  return {
    sku: String(line.sku || "").trim(),
    brand: String(merged.brand || line.brand || "").trim(),
    desc: String(merged.desc || line.desc || "").trim(),
    barcode: String(line.ean || line.barcode || merged.barcode || "").trim(),
    group: lineBucket(line, opts),
  };
}

/**
 * Aggregate SKU qty within each product group across boxes.
 * @returns {Record<string, Array<{sku,brand,desc,barcode,group,qty}>>}
 */
export function aggregateGrfLinesByGroup(boxes, opts) {
  opts = opts || {};
  var byGroup = {};
  (boxes || []).forEach(function (b) {
    if (!b || b.status === "Deleted") return;
    var items = b.items || b.lines || [];
    items.forEach(function (line) {
      var qty = Number(line.qty) || 0;
      if (qty <= 0) return;
      var info = enrichLineFields(line, opts);
      var sku = info.sku;
      if (!sku) return;
      var g = info.group;
      if (!byGroup[g]) byGroup[g] = {};
      var key = sku.toUpperCase();
      if (!byGroup[g][key]) {
        byGroup[g][key] = {
          sku: sku,
          brand: info.brand,
          desc: info.desc,
          barcode: info.barcode,
          group: g,
          qty: 0,
        };
      }
      byGroup[g][key].qty += qty;
      if (!byGroup[g][key].brand && info.brand) byGroup[g][key].brand = info.brand;
      if (!byGroup[g][key].desc && info.desc) byGroup[g][key].desc = info.desc;
      if (!byGroup[g][key].barcode && info.barcode)
        byGroup[g][key].barcode = info.barcode;
    });
  });
  var out = {};
  Object.keys(byGroup).forEach(function (g) {
    out[g] = Object.keys(byGroup[g])
      .map(function (k) {
        return byGroup[g][k];
      })
      .sort(function (a, b) {
        return (
          String(a.brand || "").localeCompare(String(b.brand || "")) ||
          String(a.sku || "").localeCompare(String(b.sku || ""))
        );
      });
  });
  return out;
}

export function orderGrfProductGroups(groupKeys) {
  var keys = (groupKeys || []).slice();
  var fixed = [];
  GROUP_ORDER.forEach(function (g) {
    if (keys.indexOf(g) >= 0) fixed.push(g);
  });
  var rest = keys
    .filter(function (k) {
      return GROUP_ORDER.indexOf(k) < 0;
    })
    .sort();
  return fixed.concat(rest);
}

/** Excel sheet name: invalid chars stripped, max 31 chars. */
export function sanitizeGrfSheetName(name) {
  var s = String(name || "Sheet")
    .replace(/[\[\]:*?/\\]/g, "_")
    .replace(/^'+|'+$/g, "")
    .trim();
  if (!s) s = "Sheet";
  return s.slice(0, 31);
}

function colLetter(c) {
  var n = c + 1;
  var s = "";
  while (n > 0) {
    var m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function cellRef(r0, c0) {
  return colLetter(c0) + (r0 + 1);
}

/**
 * Build one GRF Product Group sheet payload.
 * Row indices are 0-based in `aoa`; `formulas` use 0-based r/c.
 */
export function buildGrfProductGroupSheet(meta, rows) {
  meta = meta || {};
  rows = rows || [];
  var grfNo = String(meta.grfNo || "");
  var pullFrom = String(meta.pullBackFrom || "");
  var pullBy = String(meta.pullBackBy || "");
  var docDate = String(meta.docDate || "");
  var remarks = String(meta.remarks || "");
  var groupLabel = String(meta.productGroup || "");

  var aoa = [];
  aoa[0] = ["GRF Report"];
  aoa[1] = [];
  aoa[2] = ["Doc Date : ", "", docDate];
  aoa[3] = ["Pull Back FROM :  ", "", pullFrom];
  aoa[4] = ["Pull Back By :  ", "", pullBy];
  aoa[5] = [
    "Remarks  :",
    "",
    remarks,
    "",
    "",
    "",
    "",
    "Receipt Gin Advice",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "ACC.",
  ];
  aoa[6] = ["", "", "", "", "", "", "", "", "STOCK", "", "TESTER"];
  aoa[7] = GRF_COL_HEADERS.slice();

  var dataStart0 = 8;
  var formulas = [];
  var textCells = [];

  rows.forEach(function (row, i) {
    var r0 = dataStart0 + i;
    var excelRow = r0 + 1;
    aoa[r0] = [
      grfNo,
      row.brand || "",
      row.sku || "",
      row.barcode || "",
      row.desc || "",
      groupLabel || row.group || "",
      Number(row.qty) || 0,
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      remarks,
    ];
    textCells.push({ r: r0, c: 2, v: String(row.sku || "") });
    textCells.push({ r: r0, c: 3, v: String(row.barcode || "") });
    formulas.push({
      r: r0,
      c: 13,
      f: "=SUM(" + cellRef(r0, 7) + ":" + cellRef(r0, 12) + ")",
    });
    formulas.push({
      r: r0,
      c: 14,
      f: "=" + cellRef(r0, 13) + "-" + cellRef(r0, 6),
    });
    formulas.push({
      r: r0,
      c: 21,
      f: "=SUM(" + cellRef(r0, 15) + ":" + cellRef(r0, 20) + ")",
    });
    formulas.push({
      r: r0,
      c: 22,
      f: "=" + cellRef(r0, 21) + "-" + cellRef(r0, 6),
    });
  });

  var lastData0 = rows.length ? dataStart0 + rows.length - 1 : dataStart0;
  if (rows.length) {
    formulas.push({
      r: 6,
      c: 6,
      f: "=SUM(G" + (dataStart0 + 1) + ":G" + (lastData0 + 1) + ")",
    });
  }

  var merges = [
    { s: { r: 5, c: 7 }, e: { r: 5, c: 11 } },
    { s: { r: 5, c: 15 }, e: { r: 5, c: 22 } },
  ];

  return {
    name: sanitizeGrfSheetName(groupLabel || "GRF"),
    aoa: aoa,
    merges: merges,
    formulas: formulas,
    textCells: textCells,
    cols: [10, 14, 14, 16, 36, 14, 8, 6, 6, 6, 6, 6, 6, 10, 8, 6, 6, 6, 6, 6, 10, 10, 12, 18],
  };
}

export function buildGrfPackingListSheet(boxes) {
  boxes = (boxes || []).filter(function (b) {
    return b && b.status !== "Deleted";
  });
  var aoa = [PACKING_LIST_HEADERS.slice()];
  var textCells = [];

  boxes.forEach(function (b) {
    var items = b.items || b.lines || [];
    items.forEach(function (line, idx) {
      var r0 = aoa.length;
      var sku = String(line.sku || "").trim();
      var ean = String(line.ean || line.barcode || "").trim();
      aoa.push([
        String(b.boxNo || ""),
        String(b.created || b.closed || ""),
        String(b.shipTo || ""),
        String(b.from || ""),
        String(b.packedBy || ""),
        String(b.status || ""),
        line.line != null ? line.line : idx + 1,
        sku,
        ean,
        String(line.desc || ""),
        String(line.brand || ""),
        Number(line.qty) || 0,
      ]);
      textCells.push({ r: r0, c: 7, v: sku });
      textCells.push({ r: r0, c: 8, v: ean });
    });
  });

  var lastLine0 = aoa.length - 1;
  var boxNos = {};
  for (var r = 1; r < aoa.length; r++) {
    var bn = String(aoa[r][0] || "").trim();
    if (bn) boxNos[bn] = 1;
  }
  var sortedBoxes = Object.keys(boxNos).sort();
  var firstSummary0 = -1;
  if (sortedBoxes.length) {
    while (aoa[0].length < 16) aoa[0].push("");
    aoa[0][14] = "Row Labels";
    aoa[0][15] = "Sum of Qty";
    sortedBoxes.forEach(function (bn) {
      var r0 = aoa.length;
      if (firstSummary0 < 0) firstSummary0 = r0;
      aoa[r0] = ["", "", "", "", "", "", "", "", "", "", "", "", "", "", bn, ""];
      aoa[r0].length = 16;
      aoa[r0][15] = {
        f:
          "=SUMIF($A$2:$A$" +
          (lastLine0 + 1) +
          ",O" +
          (r0 + 1) +
          ",$L$2:$L$" +
          (lastLine0 + 1) +
          ")",
      };
    });
    var gtRow0 = aoa.length;
    aoa.push([
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "Grand Total",
      "",
    ]);
    if (firstSummary0 >= 0) {
      aoa[gtRow0][15] = {
        f: "=SUM(P" + (firstSummary0 + 1) + ":P" + gtRow0 + ")",
      };
    }
  }

  return {
    name: "Packing list",
    aoa: aoa,
    merges: [],
    formulas: [],
    textCells: textCells,
    cols: [14, 18, 16, 22, 12, 10, 6, 14, 16, 28, 14, 8, 0, 0, 14, 12],
  };
}

export function grfExportFileName(opts) {
  opts = opts || {};
  var token = String(opts.grfNo || "").trim();
  if (!token) token = String(opts.pullBackFrom || "").trim();
  var short = packingCounterCheckShortName(token || "GRF");
  var ymd = opts.ymd || grfBangkokYmd(opts.exportedAt);
  return "GRF_" + short + "_" + ymd + ".xlsx";
}

/** Group export API rows into box objects. */
export function boxesFromExportRows(rows, cols) {
  cols = cols || PACKING_LIST_HEADERS;
  var idx = {};
  (cols || []).forEach(function (c, i) {
    idx[String(c)] = i;
  });
  function cell(r, n) {
    var i = idx[n];
    return i == null ? "" : r[i];
  }
  var byNo = {};
  (rows || []).forEach(function (r) {
    var no = String(cell(r, "BoxNo") || "").trim();
    if (!no) return;
    if (!byNo[no]) {
      byNo[no] = {
        boxNo: no,
        created: String(cell(r, "Created") || ""),
        closed: String(cell(r, "Closed") || ""),
        shipTo: String(cell(r, "ShipTo") || ""),
        from: String(cell(r, "From") || ""),
        packedBy: String(cell(r, "PackedBy") || ""),
        status: String(cell(r, "Status") || ""),
        items: [],
      };
    }
    var sku = String(cell(r, "SKU") || "").trim();
    var qty = Number(String(cell(r, "Qty") || "").replace(/,/g, "")) || 0;
    if (!sku || qty <= 0) return;
    byNo[no].items.push({
      line: cell(r, "Line"),
      sku: sku,
      ean: String(cell(r, "EAN scanned") || "").trim(),
      desc: String(cell(r, "Description") || "").trim(),
      brand: String(cell(r, "Brand") || "").trim(),
      qty: qty,
    });
  });
  return Object.keys(byNo)
    .sort()
    .map(function (k) {
      return byNo[k];
    });
}

/**
 * Full workbook payload for GRF export.
 * @param {{
 *   boxes?: Array,
 *   grfNo?: string,
 *   pullBackFrom?: string,
 *   pullBackBy?: string,
 *   docDate?: string,
 *   remarks?: string,
 *   bucketFn?: function,
 *   lookupMaster?: function,
 *   masterBySku?: object,
 *   exportedAt?: Date|string|number,
 * }} opts
 */
export function buildGrfExcelData(opts) {
  opts = opts || {};
  var boxes = (opts.boxes || []).filter(function (b) {
    return b && b.status !== "Deleted";
  });
  var metaBase = {
    grfNo: String(opts.grfNo || ""),
    pullBackFrom:
      String(opts.pullBackFrom || "").trim() || pullBackFromBoxes(boxes),
    pullBackBy: String(opts.pullBackBy || "Logistics").trim() || "Logistics",
    docDate:
      String(opts.docDate || "").trim() ||
      formatGrfDocDateBangkok(opts.exportedAt),
    remarks: String(opts.remarks || ""),
  };
  var bucketOpts = {
    bucketFn: opts.bucketFn,
    lookupMaster: opts.lookupMaster,
    masterBySku: opts.masterBySku,
  };
  var grouped = aggregateGrfLinesByGroup(boxes, bucketOpts);
  var groupKeys = orderGrfProductGroups(Object.keys(grouped));
  var sheets = [];
  groupKeys.forEach(function (g) {
    var rows = grouped[g] || [];
    if (!rows.length) return;
    sheets.push(
      buildGrfProductGroupSheet(
        Object.assign({ productGroup: g }, metaBase),
        rows
      )
    );
  });
  sheets.push(buildGrfPackingListSheet(boxes));
  return {
    fileName: grfExportFileName({
      grfNo: metaBase.grfNo,
      pullBackFrom: metaBase.pullBackFrom,
      exportedAt: opts.exportedAt,
      ymd: opts.ymd,
    }),
    boxCount: boxes.length,
    lineCount: boxes.reduce(function (n, b) {
      return n + (b.items || b.lines || []).length;
    }, 0),
    meta: metaBase,
    sheets: sheets,
  };
}

if (typeof window !== "undefined") {
  window.GrfExport = {
    VERSION: VERSION,
    formatGrfDocDateBangkok: formatGrfDocDateBangkok,
    grfBangkokYmd: grfBangkokYmd,
    pullBackFromBoxes: pullBackFromBoxes,
    aggregateGrfLinesByGroup: aggregateGrfLinesByGroup,
    orderGrfProductGroups: orderGrfProductGroups,
    sanitizeGrfSheetName: sanitizeGrfSheetName,
    buildGrfProductGroupSheet: buildGrfProductGroupSheet,
    buildGrfPackingListSheet: buildGrfPackingListSheet,
    grfExportFileName: grfExportFileName,
    boxesFromExportRows: boxesFromExportRows,
    buildGrfExcelData: buildGrfExcelData,
  };
}