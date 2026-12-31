/**
 * GRF Report (.xlsx) — pure aggregation + SheetJS workbook payload (no DOM).
 * Browser: window.GrfExport
 */
import {
  applyItemMasterToSohRow,
  rowTypeBucket,
  packingCounterCheckShortName,
  formatDisplayBoxNo,
} from "./catalog-core.mjs";

export var VERSION = "20261231b";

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

var GRF_HIDDEN_COL_INDICES = [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22];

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

/** Whether a box is active for GRF export (excludes Deleted and Cancelled). */
export function isActiveGrfBox(box) {
  if (!box) return false;
  var st = String(box.status || "")
    .trim()
    .toLowerCase();
  return st !== "deleted" && st !== "cancelled" && st !== "canceled";
}

export function pullBackFromBoxes(boxes) {
  var set = {};
  (boxes || []).forEach(function (b) {
    if (!isActiveGrfBox(b)) return;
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

/** OOXML `<f>` bodies must not include a leading `=`. */
export function grfOoxmlFormula(formula) {
  var s = String(formula == null ? "" : formula).trim();
  while (s.charAt(0) === "=") s = s.slice(1);
  return s;
}

function isFakeGrfSku(rawSku, flag) {
  var s = String(rawSku || "").trim();
  var u = s.toUpperCase();
  var f = String(flag || "")
    .trim()
    .toUpperCase();
  return !s || u === "NOT IN MASTER" || s === "-" || f === "NOT IN MASTER";
}

function resolveMasterForGrfLine(row, opts) {
  opts = opts || {};
  function pick(list, wantSku) {
    if (!list) return null;
    if (!Array.isArray(list)) return list;
    if (!list.length) return null;
    var want = String(wantSku || "")
      .trim()
      .toUpperCase();
    if (want) {
      for (var i = 0; i < list.length; i++) {
        if (String((list[i] && list[i].sku) || "").toUpperCase() === want) return list[i];
      }
    }
    return list[0];
  }
  var rawSku = String((row && row.sku) || "").trim();
  var skuQuery = isFakeGrfSku(rawSku, "") ? "" : rawSku;
  var bcQuery = String((row && (row.barcode || row.ean)) || "").trim();
  if (typeof opts.lookupMaster === "function") {
    var hit = skuQuery ? pick(opts.lookupMaster(skuQuery), skuQuery) : null;
    if (hit) return hit;
    if (bcQuery) {
      hit = pick(opts.lookupMaster(bcQuery), skuQuery);
      if (hit) return hit;
    }
  }
  if (opts.masterBySku) {
    var su = skuQuery.toUpperCase();
    if (su && opts.masterBySku[su]) return opts.masterBySku[su];
    var bu = bcQuery.toUpperCase();
    if (bu && opts.masterBySku[bu]) return opts.masterBySku[bu];
  }
  return null;
}

/** Aggregate key: normalized SKU, else uppercased EAN, else normalized desc (keeps NOT IN MASTER lines distinct and merges case diffs). */
export function aggregateLineKey(line) {
  var rawSku = String((line && line.sku) || "").trim();
  var skuUp = rawSku.toUpperCase();
  var ean = String(
    (line && (line.ean || line.barcode)) || ""
  ).trim();
  var eanUp = ean.toUpperCase();
  var desc = String((line && (line.desc || line.description)) || "")
    .replace(/\s+/g, " ")
    .trim();
  var fakeSku = isFakeGrfSku(rawSku, line && line.flag);
  if (!fakeSku) return "sku:" + skuUp;
  if (eanUp) return "ean:" + eanUp;
  if (rawSku && skuUp !== "NOT IN MASTER" && rawSku !== "-") return "sku:" + skuUp;
  if (desc) return "desc:" + desc.toUpperCase();
  return "";
}

function enrichLineFields(line, opts) {
  var rawSku = String((line && line.sku) || "").trim();
  var rawEan = String((line && (line.ean || line.barcode)) || "").trim();
  var rawDesc = String((line && (line.desc || line.description)) || "").trim();
  var rawBrand = String((line && line.brand) || "").trim();
  var baseRow = {
    sku: rawSku,
    desc: rawDesc,
    group: line && line.group,
    brand: rawBrand,
    barcode: rawEan,
    ean: rawEan,
  };
  var master = resolveMasterForGrfLine(baseRow, opts);
  var resolvedFromMaster = false;
  var sku = rawSku;
  if (isFakeGrfSku(rawSku, line && line.flag) && master && String(master.sku || "").trim()) {
    sku = String(master.sku).trim();
    resolvedFromMaster = true;
  }
  var merged = applyItemMasterToSohRow(
    Object.assign({}, baseRow, { sku: sku }),
    opts
  );
  var masterBc = String(
    (master && (master.ean1 || master.barcode || master.ean)) ||
      merged.barcode ||
      ""
  ).trim();
  var barcode = rawEan;
  if (!barcode && masterBc) {
    barcode = masterBc;
  } else if (
    resolvedFromMaster &&
    masterBc &&
    barcode &&
    barcode.toUpperCase() === sku.toUpperCase() &&
    masterBc.toUpperCase() !== sku.toUpperCase()
  ) {
    // Scanned/typed the SKU string as EAN when NIM; prefer the master's real EAN1 barcode.
    barcode = masterBc;
  }
  var resolvedGroup = String(
    merged.group ||
      (master && (master.group || master.type)) ||
      (line && line.group) ||
      ""
  ).trim();
  var enrichedForBucket = Object.assign({}, line, {
    sku: sku,
    ean: barcode || rawEan,
    barcode: barcode || rawEan,
    desc: String(merged.desc || rawDesc).trim(),
    brand: String(merged.brand || rawBrand).trim(),
    group: resolvedGroup,
  });
  return {
    sku: sku,
    brand: String(merged.brand || rawBrand).trim(),
    desc: String(merged.desc || rawDesc).trim(),
    barcode: barcode,
    group: lineBucket(enrichedForBucket, opts),
    resolvedFromMaster: resolvedFromMaster,
  };
}

/**
 * Aggregate SKU qty within each product group across boxes.
 * @returns {Record<string, Array<{sku,brand,desc,barcode,group,qty}>>}
 */
export function aggregateGrfLinesByGroup(boxes, opts) {
  opts = opts || {};
  var byGroup = {};
  (boxes || []).forEach(function (b, bi) {
    if (!isActiveGrfBox(b)) return;
    var items = b.items || b.lines || [];
    items.forEach(function (line, li) {
      if (!line) return;
      var qty = Number(line.qty) || 0;
      if (qty <= 0) return;
      var info = enrichLineFields(line, opts);
      var key = aggregateLineKey({
        sku: info.sku,
        ean: info.barcode,
        desc: info.desc,
        flag: info.resolvedFromMaster ? "" : line.flag,
      });
      if (!key) {
        var boxTag = String(b.boxNo || "").trim().toUpperCase() || "B" + bi;
        key = "nim:" + boxTag + ":" + li;
      }
      var g = info.group;
      if (!byGroup[g]) byGroup[g] = {};
      if (!byGroup[g][key]) {
        byGroup[g][key] = {
          sku: info.sku,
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
          String(a.sku || "").localeCompare(String(b.sku || "")) ||
          String(a.barcode || "").localeCompare(String(b.barcode || "")) ||
          String(a.desc || "").localeCompare(String(b.desc || ""))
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
    .trim()
    .replace(/^'+|'+$/g, "")
    .trim()
    .slice(0, 31)
    .replace(/^'+|'+$/g, "")
    .trim();
  return s || "Sheet";
}

/**
 * Case-insensitive unique worksheet names (≤31 chars), appending ` (2)` on collision.
 * @param {Array<{name?: string}>} sheets
 * @returns {Array<{name?: string}>}
 */
export function dedupeGrfWorksheetNames(sheets) {
  var used = Object.create(null);
  function taken(n) {
    return !!used[String(n || "").toLowerCase()];
  }
  function claim(n) {
    used[String(n || "").toLowerCase()] = 1;
  }
  return (sheets || []).map(function (sheet) {
    var base = sanitizeGrfSheetName(sheet.name);
    var name = base;
    var n = 2;
    while (taken(name)) {
      var suffix = " (" + n + ")";
      var maxBase = Math.max(1, 31 - suffix.length);
      name = base.slice(0, maxBase) + suffix;
      n += 1;
    }
    claim(name);
    return Object.assign({}, sheet, { name: name });
  });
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
  var grfNo = String(meta.grfNo || "").trim();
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
  var totalQty = 0;

  rows.forEach(function (row, i) {
    var r0 = dataStart0 + i;
    var qty = Number(row.qty) || 0;
    totalQty += qty;
    aoa[r0] = [
      grfNo,
      row.brand || "",
      row.sku || "",
      row.barcode || "",
      row.desc || "",
      groupLabel || row.group || "",
      qty,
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
      v: 0,
    });
    formulas.push({
      r: r0,
      c: 14,
      f: "=" + cellRef(r0, 13) + "-" + cellRef(r0, 6),
      v: -qty,
    });
    formulas.push({
      r: r0,
      c: 21,
      f: "=SUM(" + cellRef(r0, 15) + ":" + cellRef(r0, 20) + ")",
      v: 0,
    });
    formulas.push({
      r: r0,
      c: 22,
      f: "=" + cellRef(r0, 21) + "-" + cellRef(r0, 6),
      v: -qty,
    });
  });

  var lastData0 = rows.length ? dataStart0 + rows.length - 1 : dataStart0;
  if (rows.length) {
    formulas.push({
      r: 6,
      c: 6,
      f: "=SUM(G" + (dataStart0 + 1) + ":G" + (lastData0 + 1) + ")",
      v: totalQty,
    });
  }

  var merges = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 6 } }, // A1:G1 ("GRF Report", stays inside visible cols A:G)
    { s: { r: 2, c: 0 }, e: { r: 2, c: 1 } }, // A3:B3 ("Doc Date : ")
    { s: { r: 2, c: 2 }, e: { r: 2, c: 4 } }, // C3:E3 (docDate)
    { s: { r: 3, c: 0 }, e: { r: 3, c: 1 } }, // A4:B4 ("Pull Back FROM :  ")
    { s: { r: 3, c: 2 }, e: { r: 3, c: 4 } }, // C4:E4 (pullFrom)
    { s: { r: 4, c: 0 }, e: { r: 4, c: 1 } }, // A5:B5 ("Pull Back By :  ")
    { s: { r: 4, c: 2 }, e: { r: 4, c: 4 } }, // C5:E5 (pullBy)
    { s: { r: 5, c: 0 }, e: { r: 5, c: 1 } }, // A6:B6 ("Remarks  :")
    { s: { r: 5, c: 2 }, e: { r: 5, c: 4 } }, // C6:E6 (remarks)
    { s: { r: 5, c: 7 }, e: { r: 5, c: 14 } }, // H6:O6 ("Receipt Gin Advice")
    { s: { r: 5, c: 15 }, e: { r: 5, c: 22 } }, // P6:W6 ("ACC.")
  ];

  return {
    name: sanitizeGrfSheetName(groupLabel || "GRF"),
    aoa: aoa,
    merges: merges,
    formulas: formulas,
    textCells: textCells,
    cols: [10, 15, 15, 24, 54, 16, 13, 7, 7, 7, 7, 8, 7, 11, 9, 7, 7, 7, 7, 8, 11, 11, 13, 24],
    hiddenCols: GRF_HIDDEN_COL_INDICES.slice(),
    sheetKind: "grfProductGroup",
  };
}

export function buildGrfPackingListSheet(boxes) {
  boxes = (boxes || []).filter(isActiveGrfBox);
  var aoa = [PACKING_LIST_HEADERS.slice()];
  var textCells = [];
  var boxMap = {};

  boxes.forEach(function (b) {
    var items = b.items || b.lines || [];
    var rawNo = String(b.boxNo || "").trim();
    var dispNo = formatDisplayBoxNo(rawNo);
    var fromStr = String(b.from || "");
    items.forEach(function (line, idx) {
      var qty = Number(line.qty) || 0;
      if (qty <= 0) return;
      var r0 = aoa.length;
      var sku = String(line.sku || "").trim();
      var ean = String(line.ean || line.barcode || "").trim();
      aoa.push([
        dispNo,
        String(b.created || b.closed || ""),
        String(b.shipTo || ""),
        fromStr,
        String(b.packedBy || ""),
        String(b.status || ""),
        line.line != null ? line.line : idx + 1,
        sku,
        ean,
        String(line.desc || ""),
        String(line.brand || ""),
        qty,
      ]);
      textCells.push({ r: r0, c: 7, v: sku });
      textCells.push({ r: r0, c: 8, v: ean });
      if (rawNo) {
        if (!boxMap[rawNo]) {
          boxMap[rawNo] = {
            fullNo: rawNo,
            dispNo: dispNo,
            from: fromStr,
            qty: 0,
          };
        }
        boxMap[rawNo].qty += qty;
      }
    });
  });

  var lastLine0 = aoa.length - 1;
  var boxEntries = Object.keys(boxMap)
    .map(function (k) {
      return boxMap[k];
    })
    .sort(function (a, b) {
      if (a.dispNo !== b.dispNo) return a.dispNo < b.dispNo ? -1 : 1;
      if (a.from !== b.from) return a.from < b.from ? -1 : 1;
      return a.fullNo < b.fullNo ? -1 : a.fullNo > b.fullNo ? 1 : 0;
    });
  var dispCount = {};
  var dispFromCount = {};
  boxEntries.forEach(function (entry) {
    dispCount[entry.dispNo] = (dispCount[entry.dispNo] || 0) + 1;
    var dfKey = entry.dispNo + "\u0000" + entry.from;
    dispFromCount[dfKey] = (dispFromCount[dfKey] || 0) + 1;
  });

  var firstSummary0 = -1;
  var gtRow0 = -1;
  var dataStart0 = 1;

  function ensureRowWidth(r0, width) {
    while (aoa.length <= r0) aoa.push([]);
    while (aoa[r0].length < width) aoa[r0].push("");
  }

  if (boxEntries.length) {
    ensureRowWidth(0, 16);
    aoa[0][14] = "Row Labels";
    aoa[0][15] = "Sum of Qty";
    firstSummary0 = 1;
    var grandTotal = 0;
    boxEntries.forEach(function (entry, bi) {
      var r0 = 1 + bi;
      var sumQty = entry.qty || 0;
      grandTotal += sumQty;
      ensureRowWidth(r0, 16);
      aoa[r0][14] = entry.dispNo;
      var dfKey = entry.dispNo + "\u0000" + entry.from;
      if (dispCount[entry.dispNo] === 1) {
        aoa[r0][15] = {
          f:
            "=SUMIF($A$" +
            (dataStart0 + 1) +
            ":$A$" +
            (lastLine0 + 1) +
            ",O" +
            (r0 + 1) +
            ",$L$" +
            (dataStart0 + 1) +
            ":$L$" +
            (lastLine0 + 1) +
            ")",
          v: sumQty,
        };
      } else if (dispFromCount[dfKey] === 1) {
        var escapedFrom = entry.from.replace(/"/g, '""');
        aoa[r0][15] = {
          f:
            "=SUMIFS($L$" +
            (dataStart0 + 1) +
            ":$L$" +
            (lastLine0 + 1) +
            ",$A$" +
            (dataStart0 + 1) +
            ":$A$" +
            (lastLine0 + 1) +
            ",O" +
            (r0 + 1) +
            ",$D$" +
            (dataStart0 + 1) +
            ":$D$" +
            (lastLine0 + 1) +
            ',"' +
            escapedFrom +
            '")',
          v: sumQty,
        };
      } else {
        aoa[r0][15] = sumQty;
      }
    });
    gtRow0 = 1 + boxEntries.length;
    ensureRowWidth(gtRow0, 16);
    aoa[gtRow0][14] = "Grand Total";
    aoa[gtRow0][15] = {
      f: "=SUM(P2:P" + (1 + boxEntries.length) + ")",
      v: grandTotal,
    };
  }

  return {
    name: "Packing list",
    aoa: aoa,
    merges: [],
    formulas: [],
    textCells: textCells,
    cols: [14, 18, 16, 22, 12, 10, 6, 14, 16, 28, 14, 8, 0, 0, 14, 12],
    sheetKind: "packingList",
    packingMeta: {
      lastDataRow0: lastLine0,
      firstSummaryRow0: firstSummary0,
      grandTotalRow0: gtRow0,
    },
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
    var ean = String(cell(r, "EAN scanned") || "").trim();
    var desc = String(cell(r, "Description") || "").trim();
    var flag = String(cell(r, "Flag") || "").trim();
    var qty = Number(String(cell(r, "Qty") || "").replace(/,/g, "")) || 0;
    if ((!sku && !ean && !desc && !flag) || qty <= 0) return;
    byNo[no].items.push({
      line: cell(r, "Line"),
      sku: sku,
      ean: ean,
      flag: flag,
      desc: desc,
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

var STYLE_RGB = {
  gray: "D8D8D8",
  blue: "0000CC",
  cyan: "CCFFFF",
  yellow: "FFFF00",
  green: "74A67B",
  purple: "C57FBE",
  red: "FF0000",
  peach: "FAE2D5",
  black: "000000",
};

function thinEdge() {
  return { style: "thin", color: { rgb: STYLE_RGB.black } };
}

function bordersAll() {
  var e = thinEdge();
  return { top: e, bottom: e, left: e, right: e };
}

function bordersTopBottom() {
  var e = thinEdge();
  return { top: e, bottom: e };
}

function fillSolid(rgb) {
  return { patternType: "solid", fgColor: { rgb: rgb } };
}

function fontStyle(sz, bold, colorRgb, name) {
  return {
    name: name || "Calibri",
    sz: sz,
    bold: !!bold,
    color: { rgb: colorRgb },
  };
}

function mergeCellStyle(ws, r, c, parts) {
  var addr = cellRef(r, c);
  var cell = ws[addr];
  if (!cell) {
    cell = { t: "s", v: "" };
    ws[addr] = cell;
  }
  var prev = cell.s || {};
  cell.s = {
    fill: parts.fill != null ? parts.fill : prev.fill,
    font: parts.font ? Object.assign({}, prev.font || {}, parts.font) : prev.font,
    alignment: parts.alignment
      ? Object.assign({}, prev.alignment || {}, parts.alignment)
      : prev.alignment,
    border: parts.border ? Object.assign({}, prev.border || {}, parts.border) : prev.border,
  };
  if (parts.numFmt) cell.z = parts.numFmt;
}

function rangeStyle(ws, r0, c0, r1, c1, parts) {
  for (var r = r0; r <= r1; r++) {
    for (var c = c0; c <= c1; c++) {
      mergeCellStyle(ws, r, c, parts);
    }
  }
}

function setRowHeights(ws, lastRow0, headerRow0) {
  var rows = [];
  for (var r = 0; r <= lastRow0; r++) {
    var hpt = 18;
    if (r === 0) hpt = 24;
    else if (r >= 2 && r <= 5) hpt = 22;
    else if (r === 6) hpt = 20;
    else if (r === headerRow0) hpt = 32;
    rows[r] = { hpt: hpt };
  }
  ws["!rows"] = rows;
}

/** Apply template styles to one GRF Product Group worksheet (xlsx-js-style `.s`). */
export function applyGrfProductGroupSheetStyles(ws, sheet) {
  if (!ws || !sheet) return;
  var aoa = sheet.aoa || [];
  var lastRow0 = Math.max(0, aoa.length - 1);
  var dataStart0 = 8;
  var lastData0 = lastRow0;

  if (sheet.cols && sheet.cols.length) {
    var hiddenSet = {};
    var hiddenList = Array.isArray(sheet.hiddenCols)
      ? sheet.hiddenCols
      : GRF_HIDDEN_COL_INDICES;
    hiddenList.forEach(function (ci) {
      hiddenSet[ci] = true;
    });
    ws["!cols"] = sheet.cols.map(function (w, ci) {
      var col = w ? { wch: w } : { wch: 10 };
      if (hiddenSet[ci]) col.hidden = true;
      return col;
    });
  }
  setRowHeights(ws, lastRow0, 7);

  var titleFont = fontStyle(14, true, STYLE_RGB.blue);
  var titleFill = fillSolid(STYLE_RGB.gray);
  mergeCellStyle(ws, 0, 0, {
    fill: titleFill,
    font: titleFont,
    alignment: { horizontal: "left", vertical: "center" },
  });
  rangeStyle(ws, 0, 1, 0, 12, {
    fill: titleFill,
    font: titleFont,
    alignment: { horizontal: "center", vertical: "center" },
  });

  var lbl13 = {
    font: fontStyle(13, true, STYLE_RGB.black),
    alignment: { horizontal: "left", vertical: "center" },
  };
  mergeCellStyle(ws, 2, 0, lbl13);
  mergeCellStyle(ws, 2, 2, lbl13);
  mergeCellStyle(ws, 3, 0, lbl13);
  mergeCellStyle(ws, 4, 0, lbl13);
  mergeCellStyle(ws, 5, 0, lbl13);

  rangeStyle(ws, 3, 2, 3, 4, {
    font: fontStyle(14, true, STYLE_RGB.black),
    alignment: { horizontal: "left", vertical: "center" },
    border: bordersTopBottom(),
  });
  rangeStyle(ws, 4, 2, 4, 4, {
    font: fontStyle(13, true, STYLE_RGB.black),
    alignment: { horizontal: "left", vertical: "center" },
    border: bordersTopBottom(),
  });

  rangeStyle(ws, 5, 2, 5, 4, {
    font: fontStyle(12, true, STYLE_RGB.red),
    alignment: { horizontal: "left", vertical: "center" },
    border: { bottom: thinEdge() },
  });

  var bannerBlock = {
    font: fontStyle(12, true, STYLE_RGB.black),
    alignment: { horizontal: "center", vertical: "center", wrapText: true },
    border: bordersAll(),
  };
  rangeStyle(ws, 5, 7, 5, 14, Object.assign({}, bannerBlock, { fill: fillSolid(STYLE_RGB.yellow) }));
  rangeStyle(ws, 5, 15, 5, 22, Object.assign({}, bannerBlock, {
    fill: fillSolid(STYLE_RGB.green),
    font: fontStyle(11, true, STYLE_RGB.black),
  }));

  var jEdge = thinEdge();
  for (var sc = 7; sc <= 11; sc++) {
    var stockBorder = {};
    if (sc === 7) stockBorder.left = jEdge;
    if (sc === 9 || sc === 11) stockBorder.right = jEdge;
    mergeCellStyle(ws, 6, sc, {
      fill: fillSolid(STYLE_RGB.cyan),
      font: fontStyle(13, true, STYLE_RGB.red),
      alignment: { horizontal: "center", vertical: "center" },
      border: stockBorder,
    });
  }

  mergeCellStyle(ws, 6, 6, {
    font: fontStyle(12, true, STYLE_RGB.blue),
    alignment: { horizontal: "center", vertical: "center" },
    numFmt: "#,##0",
  });

  var hdrBase = {
    font: fontStyle(12, true, STYLE_RGB.blue),
    alignment: { horizontal: "center", vertical: "center", wrapText: true },
    border: bordersAll(),
  };
  rangeStyle(ws, 7, 0, 7, 6, Object.assign({}, hdrBase, { fill: fillSolid(STYLE_RGB.gray) }));
  mergeCellStyle(ws, 7, 23, Object.assign({}, hdrBase, { fill: fillSolid(STYLE_RGB.gray) }));
  rangeStyle(ws, 7, 7, 7, 13, Object.assign({}, hdrBase, { fill: fillSolid(STYLE_RGB.cyan) }));
  mergeCellStyle(ws, 7, 14, {
    fill: fillSolid(STYLE_RGB.purple),
    font: fontStyle(11, true, STYLE_RGB.black),
    alignment: { horizontal: "center", vertical: "center", wrapText: true },
    border: bordersAll(),
  });
  rangeStyle(ws, 7, 15, 7, 21, Object.assign({}, hdrBase, { fill: fillSolid(STYLE_RGB.cyan) }));
  mergeCellStyle(ws, 7, 22, {
    fill: fillSolid(STYLE_RGB.purple),
    font: fontStyle(11, true, STYLE_RGB.black),
    alignment: { horizontal: "center", vertical: "center", wrapText: true },
    border: bordersAll(),
  });

  var dataBorder = bordersAll();
  for (var dr = dataStart0; dr <= lastData0; dr++) {
    for (var dc = 0; dc <= 23; dc++) {
      var align = { horizontal: "center", vertical: "center" };
      var fsize = 10;
      var fcolor = STYLE_RGB.black;
      var numFmt = undefined;
      if (dc === 0 || dc === 1 || dc === 3 || dc === 5) {
        fsize = 11;
      } else if (dc === 2 || dc === 4) {
        fsize = 11;
        align.horizontal = "left";
      } else if (dc === 6) {
        fsize = 11;
        numFmt = "#,##0";
      } else if (dc >= 7 && dc <= 22) {
        numFmt = "#,##0";
      } else if (dc === 23) {
        fsize = 11;
        fcolor = STYLE_RGB.red;
      }
      mergeCellStyle(ws, dr, dc, {
        font: fontStyle(fsize, false, fcolor),
        alignment: align,
        border: dataBorder,
        numFmt: numFmt,
      });
    }
  }
}

/** Apply template styles to the Packing list worksheet. */
export function applyGrfPackingListSheetStyles(ws, sheet) {
  if (!ws || !sheet) return;
  var aoa = sheet.aoa || [];
  var meta = sheet.packingMeta || {};
  var lastRow0 = Math.max(0, aoa.length - 1);
  var lastData0 = meta.lastDataRow0 >= 0 ? meta.lastDataRow0 : lastRow0;
  var gtRow0 = meta.grandTotalRow0;

  if (sheet.cols && sheet.cols.length) {
    ws["!cols"] = sheet.cols.map(function (w) {
      return w ? { wch: w } : { wch: 10 };
    });
  }

  var hdr = {
    fill: fillSolid(STYLE_RGB.gray),
    font: fontStyle(11, true, STYLE_RGB.black),
    alignment: { horizontal: "center", vertical: "center" },
    border: bordersAll(),
  };
  rangeStyle(ws, 0, 0, 0, 11, hdr);
  var sumStart = meta.firstSummaryRow0;
  if (sumStart >= 0) {
    mergeCellStyle(ws, 0, 14, hdr);
    mergeCellStyle(ws, 0, 15, hdr);
  }

  var dataFrame = {
    font: fontStyle(11, false, STYLE_RGB.black),
    border: bordersAll(),
    alignment: { horizontal: "left", vertical: "center" },
  };
  for (var r = 1; r <= lastData0; r++) {
    for (var c = 0; c <= 11; c++) {
      var parts = Object.assign({}, dataFrame);
      if (c === 11) {
        parts.fill = fillSolid(STYLE_RGB.peach);
        parts.alignment = { horizontal: "center", vertical: "center" };
        parts.numFmt = "#,##0";
      }
      mergeCellStyle(ws, r, c, parts);
    }
  }

  if (sumStart >= 0) {
    var sumEnd = gtRow0 >= sumStart ? gtRow0 : lastRow0;
    for (var sr = sumStart; sr <= sumEnd; sr++) {
      var rowLbl = String((aoa[sr] && aoa[sr][14]) || "");
      var isGrand = rowLbl === "Grand Total";
      mergeCellStyle(ws, sr, 14, {
        font: fontStyle(11, isGrand, STYLE_RGB.black),
        alignment: { horizontal: "left", vertical: "center" },
        border: bordersAll(),
        fill: isGrand ? fillSolid(STYLE_RGB.gray) : undefined,
      });
      mergeCellStyle(ws, sr, 15, {
        font: fontStyle(11, isGrand, STYLE_RGB.black),
        alignment: { horizontal: "right", vertical: "center" },
        border: bordersAll(),
        fill: isGrand ? fillSolid(STYLE_RGB.gray) : undefined,
        numFmt: "#,##0",
      });
    }
  }
}

/**
 * Apply GRF sheet payload (merges, formulas, text cells) onto a SheetJS worksheet.
 * @param {object} ws
 * @param {{aoa?:Array,merges?:Array,formulas?:Array,textCells?:Array}} sheet
 * @param {function({r:number,c:number}): string} encodeCell
 */
export function applyGrfPayloadToWorksheet(ws, sheet, encodeCell) {
  if (!ws || !sheet || typeof encodeCell !== "function") return;
  (sheet.merges || []).forEach(function (m) {
    if (!ws["!merges"]) ws["!merges"] = [];
    ws["!merges"].push(m);
  });
  (sheet.formulas || []).forEach(function (fc) {
    var addr = encodeCell({ r: fc.r, c: fc.c });
    var cellObj = { t: "n", f: grfOoxmlFormula(fc.f) };
    if (typeof fc.v === "number" && isFinite(fc.v)) cellObj.v = fc.v;
    ws[addr] = cellObj;
  });
  var aoa = sheet.aoa || [];
  aoa.forEach(function (row, r) {
    (row || []).forEach(function (cell, c) {
      if (cell && typeof cell === "object" && cell.f) {
        var addr = encodeCell({ r: r, c: c });
        var aoaCell = { t: "n", f: grfOoxmlFormula(cell.f) };
        if (typeof cell.v === "number" && isFinite(cell.v)) aoaCell.v = cell.v;
        ws[addr] = aoaCell;
      }
    });
  });
  (sheet.textCells || []).forEach(function (tc) {
    var addr = encodeCell({ r: tc.r, c: tc.c });
    if (!ws[addr]) ws[addr] = {};
    ws[addr].t = "s";
    ws[addr].v = String(tc.v == null ? "" : tc.v);
    ws[addr].z = "@";
  });
}

/** Build a .xlsx buffer from `buildGrfExcelData` output (requires SheetJS / xlsx-js-style global). */
export function writeGrfWorkbookBuffer(data, XLSX) {
  if (!data || !XLSX || !XLSX.utils) {
    throw new Error("writeGrfWorkbookBuffer requires SheetJS");
  }
  var wb = XLSX.utils.book_new();
  var sheets = dedupeGrfWorksheetNames(data.sheets || []);
  sheets.forEach(function (sheet) {
    var flat = (sheet.aoa || []).map(function (row) {
      return (row || []).map(function (cell) {
        if (cell && typeof cell === "object" && cell.f) return "";
        return cell;
      });
    });
    var ws = XLSX.utils.aoa_to_sheet(flat);
    applyGrfPayloadToWorksheet(ws, sheet, XLSX.utils.encode_cell);
    applyGrfSheetStyles(ws, sheet);
    XLSX.utils.book_append_sheet(wb, ws, sheet.name);
  });
  return XLSX.write(wb, { bookType: "xlsx", type: "buffer", cellStyles: true });
}

/** Parse `H6:O6` or `H6` into 0-based bounds. */
export function parseMergeRef(ref) {
  var s = String(ref || "").trim();
  if (!s) return null;
  var parts = s.split(":");
  function one(tok) {
    var m = /^([A-Za-z]+)(\d+)$/.exec(tok.trim());
    if (!m || Number(m[2]) < 1) return null;
    var col = 0;
    var letters = m[1].toUpperCase();
    for (var i = 0; i < letters.length; i++) {
      col = col * 26 + (letters.charCodeAt(i) - 64);
    }
    return { r: Number(m[2]) - 1, c: col - 1 };
  }
  var a = one(parts[0]);
  if (!a) return null;
  var b = parts.length > 1 ? one(parts[1]) : a;
  if (!b) return null;
  return {
    s: { r: Math.min(a.r, b.r), c: Math.min(a.c, b.c) },
    e: { r: Math.max(a.r, b.r), c: Math.max(a.c, b.c) },
  };
}

function mergeRectsOverlap(a, b) {
  if (!a || !b) return false;
  var colsOverlap = a.s.c <= b.e.c && b.s.c <= a.e.c;
  var rowsOverlap = a.s.r <= b.e.r && b.s.r <= a.e.r;
  return colsOverlap && rowsOverlap;
}

/** @returns {string[]} pairs of overlapping merge refs (empty when none). */
export function findOverlappingMergeRefs(mergeRefs) {
  var items = (mergeRefs || []).map(function (ref) {
    return { ref: ref, range: parseMergeRef(ref) };
  });
  var out = [];
  for (var i = 0; i < items.length; i++) {
    if (!items[i].range) continue;
    for (var j = i + 1; j < items.length; j++) {
      if (!items[j].range) continue;
      if (mergeRectsOverlap(items[i].range, items[j].range)) {
        out.push(items[i].ref + " x " + items[j].ref);
      }
    }
  }
  return out;
}

/** Collect OOXML `mergeCell ref` values from worksheet XML inside an .xlsx buffer. */
export function mergeRefsFromXlsxSheetXml(xml) {
  var refs = [];
  var re = /<mergeCell[^>]*\sref="([^"]+)"/g;
  var m;
  while ((m = re.exec(String(xml || "")))) refs.push(m[1]);
  return refs;
}

/** Dispatch GRF / Packing list styling onto a SheetJS worksheet. */
export function applyGrfSheetStyles(ws, sheet) {
  if (!ws || !sheet) return;
  if (sheet.sheetKind === "packingList" || sheet.name === "Packing list") {
    applyGrfPackingListSheetStyles(ws, sheet);
    return;
  }
  applyGrfProductGroupSheetStyles(ws, sheet);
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
  var boxes = (opts.boxes || []).filter(isActiveGrfBox);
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
  sheets = dedupeGrfWorksheetNames(sheets);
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
    isActiveGrfBox: isActiveGrfBox,
    formatGrfDocDateBangkok: formatGrfDocDateBangkok,
    grfBangkokYmd: grfBangkokYmd,
    pullBackFromBoxes: pullBackFromBoxes,
    aggregateGrfLinesByGroup: aggregateGrfLinesByGroup,
    orderGrfProductGroups: orderGrfProductGroups,
    sanitizeGrfSheetName: sanitizeGrfSheetName,
    dedupeGrfWorksheetNames: dedupeGrfWorksheetNames,
    grfOoxmlFormula: grfOoxmlFormula,
    aggregateLineKey: aggregateLineKey,
    applyGrfPayloadToWorksheet: applyGrfPayloadToWorksheet,
    writeGrfWorkbookBuffer: writeGrfWorkbookBuffer,
    parseMergeRef: parseMergeRef,
    findOverlappingMergeRefs: findOverlappingMergeRefs,
    mergeRefsFromXlsxSheetXml: mergeRefsFromXlsxSheetXml,
    buildGrfProductGroupSheet: buildGrfProductGroupSheet,
    buildGrfPackingListSheet: buildGrfPackingListSheet,
    grfExportFileName: grfExportFileName,
    boxesFromExportRows: boxesFromExportRows,
    buildGrfExcelData: buildGrfExcelData,
    applyGrfSheetStyles: applyGrfSheetStyles,
    applyGrfProductGroupSheetStyles: applyGrfProductGroupSheetStyles,
    applyGrfPackingListSheetStyles: applyGrfPackingListSheetStyles,
  };
}