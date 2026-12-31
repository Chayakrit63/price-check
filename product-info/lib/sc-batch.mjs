/**
 * Stock Count batch-level helpers (SOH import, picker, reconcile, CSV).
 * Bump VERSION with APP_VER in index.html.
 */
export var VERSION = "20261231c";

/** localStorage suffix: productInfo.scBatchCheck.{sessionNo} */
export var STOCK_COUNT_BATCH_CHECK_STORAGE_PREFIX = "productInfo.scBatchCheck.";

/** Internal reconcile key segment when batch is null but session uses batches. */
export var STOCK_COUNT_NO_BATCH_KEY = "__NO_BATCH__";

/** Exact header match only (trimmed, case-insensitive). */
export var BATCH_HEADER_ALIASES = [
  "batch",
  "batch no",
  "lot",
  "lot no",
  "batch/lot",
];

/**
 * @param {unknown} raw
 * @returns {string|null} uppercase trimmed batch or null
 */
export function normalizeBatch(raw) {
  var s = String(raw == null ? "" : raw)
    .replace(/^['\u2018\u2019]+/, "")
    .trim()
    .toUpperCase();
  return s || null;
}

function normHeader(h) {
  return String(h || "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * @param {string[]} header
 * @returns {number} column index or -1
 */
export function detectBatchColumnIndex(header) {
  header = header || [];
  for (var i = 0; i < header.length; i++) {
    var h = normHeader(header[i]);
    if (!h) continue;
    for (var j = 0; j < BATCH_HEADER_ALIASES.length; j++) {
      if (h === BATCH_HEADER_ALIASES[j]) return i;
    }
  }
  return -1;
}

/** Column index where Batch is inserted in Check1stStep header (after ItemNo FDA). */
export function check1stStepBatchColumnIndex(baseHeader) {
  var h = baseHeader || [];
  var idx = h.indexOf("ItemNo FDA");
  return idx >= 0 ? idx + 1 : 1;
}

export function check1stStepLogHeader(baseHeader, useBatch) {
  var h = (baseHeader || []).slice();
  if (useBatch) {
    h.splice(check1stStepBatchColumnIndex(baseHeader), 0, "Batch");
  }
  return h;
}

/** Insert batch value at the same index as check1stStepLogHeader. */
export function check1stStepInsertBatchInRow(baseRow, baseHeader, useBatch, batchValue) {
  var row = (baseRow || []).slice();
  if (!useBatch) return row;
  row.splice(check1stStepBatchColumnIndex(baseHeader), 0, batchValue == null ? "" : String(batchValue));
  return row;
}

export function batchPickerShouldIgnoreKeyTarget(target) {
  if (!target) return false;
  var tag = String(target.tagName || "").toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return !!target.isContentEditable;
}

/**
 * @returns {string|null} batch chosen by digit key 1-9, or null if not a pick
 */
export function batchPickerDigitPick(batches, digitKey) {
  if (!/^[1-9]$/.test(String(digitKey || ""))) return null;
  var d = Number(digitKey);
  var list = batches || [];
  if (d < 1 || d > list.length) return null;
  return list[d - 1];
}

/** @param {object} map guessed column map from parse */
export function importMapHasBatchColumn(map) {
  return !!(map && map.batch != null && map.batch >= 0);
}

/**
 * Effective batch mode: session SOH/lines carry batch AND user toggle is on.
 * @param {boolean} sessionHasBatch
 * @param {boolean} [batchCheckEnabled] device toggle (default on when omitted)
 */
export function stockCountEffectiveUseBatch(sessionHasBatch, batchCheckEnabled) {
  if (!sessionHasBatch) return false;
  if (batchCheckEnabled === false) return false;
  return true;
}

export function stockCountBatchCheckStorageKey(sessionNo) {
  return STOCK_COUNT_BATCH_CHECK_STORAGE_PREFIX + String(sessionNo || "").trim();
}

/** @param {string|null|undefined} stored raw localStorage value */
export function stockCountBatchCheckEnabledFromStorage(stored) {
  if (stored == null || stored === "") return true;
  var s = String(stored).trim().toLowerCase();
  if (s === "0" || s === "false" || s === "off" || s === "no") return false;
  return true;
}

/**
 * Sum POS qty across all batch rows for one SKU (SKU-level reconcile when toggle off).
 */
export function sohQtySumForSku(sohRows, sku) {
  var su = String(sku || "")
    .trim()
    .toUpperCase();
  if (!su) return 0;
  var sum = 0;
  (sohRows || []).forEach(function (r) {
    if (
      String(r.sku || "")
        .trim()
        .toUpperCase() !== su
    )
      return;
    sum += Number(r.qty) || 0;
  });
  return sum;
}

/**
 * First SOH row for SKU with qty = sum across batches (metadata from first hit).
 */
export function sohRowForSkuAggregated(sohRows, sku) {
  var su = String(sku || "")
    .trim()
    .toUpperCase();
  if (!su) return null;
  var base = null;
  var sum = 0;
  (sohRows || []).forEach(function (r) {
    if (
      String(r.sku || "")
        .trim()
        .toUpperCase() !== su
    )
      return;
    if (!base) base = r;
    sum += Number(r.qty) || 0;
  });
  if (!base) return null;
  var out = Object.assign({}, base);
  out.qty = sum;
  delete out.batch;
  return out;
}

/**
 * Collapse per-batch SOH into one row per SKU (sums qty; drops batch).
 */
export function aggregateSohBySku(sohRows) {
  var map = Object.create(null);
  var order = [];
  (sohRows || []).forEach(function (r) {
    r = r || {};
    var su = String(r.sku || "")
      .trim()
      .toUpperCase();
    if (!su) return;
    if (!map[su]) {
      var row = Object.assign({}, r);
      row.qty = 0;
      delete row.batch;
      map[su] = row;
      order.push(su);
    }
    map[su].qty += Number(r.qty) || 0;
    if (!map[su].barcode && r.barcode) map[su].barcode = r.barcode;
    if (!map[su].desc && r.desc) map[su].desc = r.desc;
    if (!map[su].brand && r.brand) map[su].brand = r.brand;
  });
  return order.map(function (k) {
    return map[k];
  });
}

/** True when any SOH or line carries a non-empty batch. */
export function sessionHasBatchData(soh, lines) {
  function anyBatch(rows) {
    var list = rows || [];
    for (var i = 0; i < list.length; i++) {
      if (normalizeBatch(list[i] && list[i].batch)) return true;
    }
    return false;
  }
  return anyBatch(soh) || anyBatch(lines);
}

/**
 * Net / reconcile map key.
 * @param {string} sku
 * @param {string|null|undefined} batch
 * @param {boolean} useBatch
 */
/** SKU/code segment of a batch-aware net map key (before \\x1e batch suffix). */
export function stockCountNetKeyCodePart(netKey) {
  return String(netKey || "").split("\x1e")[0] || "";
}

/**
 * ItemNo FDA for Check1stStep summary export (batch mode); never emits internal net key.
 * @param {object} netEntry entry from stockCountNetFromLines
 * @param {string} netKey map key
 */
export function check1stStepItemNoFromNet(netEntry, netKey) {
  netEntry = netEntry || {};
  var sku = String(netEntry.sku || "").trim();
  if (sku) return sku;
  var scanned = String(netEntry.scanned || "").trim();
  if (scanned) return scanned;
  var barcode = String(netEntry.barcode || "").trim();
  if (barcode) return barcode;
  return stockCountNetKeyCodePart(netKey);
}

export function stockCountNetKey(sku, batch, useBatch) {
  var su = String(sku || "")
    .trim()
    .toUpperCase();
  if (!su) return "";
  if (!useBatch) return su;
  var b = normalizeBatch(batch);
  return su + "\x1e" + (b || STOCK_COUNT_NO_BATCH_KEY);
}

/**
 * Key from a count line or reconcile row.
 */
export function stockCountLineKeyWithBatch(line, useBatch) {
  line = line || {};
  if (!useBatch) {
    return String((line.sku || line.scanned || line.barcode) || "")
      .trim()
      .toUpperCase();
  }
  return stockCountNetKey(
    line.sku || line.scanned || line.barcode,
    line.batch,
    true
  );
}

/**
 * Distinct non-empty batches for a SKU in session SOH (sorted).
 */
export function sohDistinctBatchesForSku(sohRows, sku) {
  var su = String(sku || "")
    .trim()
    .toUpperCase();
  if (!su) return [];
  var seen = Object.create(null);
  var out = [];
  (sohRows || []).forEach(function (r) {
    if (!r) return;
    if (
      String(r.sku || "")
        .trim()
        .toUpperCase() !== su
    )
      return;
    var b = normalizeBatch(r.batch);
    if (!b || seen[b]) return;
    seen[b] = 1;
    out.push(b);
  });
  out.sort(function (a, b) {
    return a.localeCompare(b);
  });
  return out;
}

/**
 * @param {string[]} distinctBatches non-empty normalized batches
 * @returns {{action:"none"|"auto"|"pick", batch?:string|null, batches?:string[]}}
 */
export function batchPickerDecision(distinctBatches) {
  var list = (distinctBatches || []).filter(Boolean);
  if (!list.length) return { action: "none", batch: null };
  if (list.length === 1) return { action: "auto", batch: list[0] };
  return { action: "pick", batches: list.slice() };
}

/**
 * Sum qty per SKU+batch when hasBatchColumn; otherwise pass rows through (no batch field).
 */
export function aggregateSohImportRows(rows, hasBatchColumn) {
  var list = Array.isArray(rows) ? rows : [];
  if (!hasBatchColumn) {
    return list.map(function (r) {
      var o = Object.assign({}, r);
      delete o.batch;
      return o;
    });
  }
  var map = Object.create(null);
  var out = [];
  list.forEach(function (r) {
    r = r || {};
    var sku = String(r.sku == null ? "" : r.sku).trim();
    if (!sku) return;
    var batch = normalizeBatch(r.batch);
    var key = sku.toUpperCase() + "\x1e" + (batch || "");
    if (!map[key]) {
      map[key] = {
        sku: sku,
        barcode: String(r.barcode == null ? "" : r.barcode).trim(),
        brand: String(r.brand == null ? "" : r.brand).trim(),
        desc: String(r.desc == null ? "" : r.desc).trim(),
        qty: 0,
        avgCost: Number(r.avgCost) || 0,
        value: Number(r.value) || 0,
        group: String(r.group == null ? "" : r.group).trim(),
        groupOverride: String(r.groupOverride == null ? "" : r.groupOverride).trim(),
        batch: batch,
        line: 0,
      };
      out.push(map[key]);
    }
    var qty = Number(r.qty);
    if (!isFinite(qty)) qty = 0;
    map[key].qty += qty;
    if (!map[key].barcode && r.barcode) map[key].barcode = String(r.barcode).trim();
    if (!map[key].desc && r.desc) map[key].desc = String(r.desc).trim();
  });
  var filtered = [];
  out.forEach(function (row, idx) {
    if (!row.qty) return;
    row.line = idx + 1;
    filtered.push(row);
  });
  return filtered;
}

/**
 * @returns {Record<string, object>} net map like stockCountNetFromLines
 */
export function stockCountNetFromLines(lines, useBatch) {
  if (!useBatch) return null;
  var map = Object.create(null);
  (lines || []).forEach(function (l) {
    var k = stockCountLineKeyWithBatch(l, true);
    if (!k) return;
    if (!map[k]) {
      map[k] = {
        sku: "",
        barcode: "",
        scanned: "",
        desc: "",
        qty: 0,
        location: "",
        ts: "",
        flag: "",
        batch: normalizeBatch(l.batch),
        locs: {},
        user: (l && l.user) || "",
      };
    }
    map[k].qty += Number(l.qty) || 0;
    if (l.barcode) map[k].barcode = String(l.barcode);
    if (l.desc) map[k].desc = l.desc;
    if (l.sku) map[k].sku = l.sku;
    if (l.scanned) map[k].scanned = String(l.scanned);
    if (l.flag) map[k].flag = l.flag;
    if (l.location) map[k].locs[l.location] = 1;
    if (l.ts) map[k].ts = l.ts;
    if (l.user) map[k].user = l.user;
    if (l.batch != null) map[k].batch = normalizeBatch(l.batch);
  });
  Object.keys(map).forEach(function (k) {
    var e = map[k];
    var locs = Object.keys(e.locs || {});
    e.location = locs.length === 1 ? locs[0] : "";
    if (!String(e.sku || "").trim() && !String(e.barcode || "").trim()) {
      e.barcode = String(e.scanned || stockCountNetKeyCodePart(k) || "").trim();
    }
  });
  return map;
}

export function stockCountCountedMap(lines, useBatch) {
  if (!useBatch) return null;
  var map = Object.create(null);
  (lines || []).forEach(function (l) {
    var k = stockCountLineKeyWithBatch(l, true);
    if (!k) return;
    map[k] = (map[k] || 0) + (Number(l.qty) || 0);
  });
  return map;
}

export function stockCountApplyCountedDelta(map, line, useBatch) {
  if (!useBatch) return map;
  map = map || Object.create(null);
  var k = stockCountLineKeyWithBatch(line, true);
  if (!k) return map;
  map[k] = (map[k] || 0) + (Number(line.qty) || 0);
  return map;
}

export function stockCountNetLookup(net, code) {
  var k = String(code || "")
    .trim()
    .toUpperCase();
  if (!k || !net) return null;
  if (net[k]) return net[k];
  return null;
}

/**
 * POS qty for sku+batch from SOH rows.
 */
export function sohQtyForSkuBatch(sohRows, sku, batch) {
  var su = String(sku || "")
    .trim()
    .toUpperCase();
  var b = normalizeBatch(batch);
  if (!su) return { row: null, qty: 0 };
  var rows = sohRows || [];
  if (!b) {
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (
        String(r.sku || "")
          .trim()
          .toUpperCase() === su &&
        !normalizeBatch(r.batch)
      ) {
        return { row: r, qty: Number(r.qty) || 0 };
      }
    }
    return { row: null, qty: 0 };
  }
  for (var j = 0; j < rows.length; j++) {
    var r2 = rows[j];
    if (
      String(r2.sku || "")
        .trim()
        .toUpperCase() === su &&
      normalizeBatch(r2.batch) === b
    ) {
      return { row: r2, qty: Number(r2.qty) || 0 };
    }
  }
  return { row: null, qty: 0 };
}

/**
 * Build reconcile rows (same shape as scReconcile push).
 * @param {function|undefined} diffStatus (pos, counted, inSoh) -> {diff, status}
 */
export function buildStockCountReconcileRows(sohRows, netMap, opts) {
  opts = opts || {};
  var useBatch = !!opts.useBatch;
  var brandOf =
    typeof opts.brandOf === "function"
      ? opts.brandOf
      : function (rec) {
          return (rec && rec.brand) || "";
        };
  var rows = [];
  var seen = Object.create(null);

  function diffStatus(pos, counted, inSoh) {
    if (typeof opts.diffStatus === "function") {
      return opts.diffStatus(pos, counted, inSoh);
    }
    var diff = counted - pos;
    var status = !inSoh
      ? "Not in POS"
      : pos < 0
        ? diff === 0
          ? "Match"
          : diff < 0
            ? "Short"
            : "Over"
        : counted === 0
          ? "Not counted"
          : diff === 0
            ? "Match"
            : diff < 0
              ? "Short"
              : "Over";
    return { diff: diff, status: status };
  }

  function push(rec, n, inSoh) {
    var sku =
      rec.sku ||
      rec.SKU ||
      (n && n.sku) ||
      "";
    var barcode = rec.barcode || (n && n.barcode) || "";
    var desc =
      rec.desc ||
      rec.Description ||
      (n && n.desc) ||
      "";
    var brand = brandOf(rec);
    var pos = Number(rec.qty) || 0;
    var counted = n ? n.qty : 0;
    var ds = diffStatus(pos, counted, inSoh);
    var batch = useBatch
      ? normalizeBatch(rec.batch != null ? rec.batch : n && n.batch)
      : null;
    if (useBatch && !batch && n && n.batch === null) {
      batch = null;
    }
    rows.push({
      sku: sku,
      barcode: barcode,
      scanned: (n && n.scanned) || sku || barcode,
      flag: (n && n.flag) || "",
      brand: brand,
      desc: desc,
      pos: pos,
      counted: counted,
      diff: ds.diff,
      status: ds.status,
      group: rec.group,
      groupOverride: rec.groupOverride,
      location: n ? n.location : "",
      batch: batch,
      reconcileKey: stockCountNetKey(sku, batch, useBatch),
    });
  }

  if (!useBatch) {
    (sohRows || []).forEach(function (r) {
      var k = String(r.sku || "").toUpperCase();
      seen[k] = 1;
      push(r, netMap[k], true);
    });
    Object.keys(netMap || {}).forEach(function (k) {
      if (seen[k]) return;
      var n = netMap[k];
      push(
        {
          sku: n.sku,
          barcode: n.barcode,
          desc: n.desc,
          brand: "",
          qty: 0,
        },
        n,
        false
      );
    });
    return rows;
  }

  (sohRows || []).forEach(function (r) {
    var k = stockCountNetKey(r.sku, r.batch, true);
    seen[k] = 1;
    push(r, netMap[k], true);
  });

  var skuHasBatchedSoh = Object.create(null);
  (sohRows || []).forEach(function (r) {
    if (normalizeBatch(r.batch)) {
      skuHasBatchedSoh[
        String(r.sku || "")
          .trim()
          .toUpperCase()
      ] = 1;
    }
  });

  Object.keys(netMap || {}).forEach(function (k) {
    if (seen[k]) return;
    var n = netMap[k];
    var skuU = String(n.sku || "")
      .trim()
      .toUpperCase();
    var batch = normalizeBatch(n.batch);
    if (!batch && skuHasBatchedSoh[skuU]) {
      push(
        {
          sku: n.sku,
          barcode: n.barcode,
          desc: n.desc,
          brand: "",
          qty: 0,
          batch: null,
        },
        n,
        false
      );
      return;
    }
    push(
      {
        sku: n.sku,
        barcode: n.barcode,
        desc: n.desc,
        brand: "",
        qty: 0,
        batch: batch,
      },
      n,
      false
    );
  });
  return rows;
}

export function reconcileCsvColumns(useBatch) {
  var cols = [
    "SKU",
    "Barcode",
    "Brand",
    "Description",
    "POS SOH",
    "Counted",
    "Diff",
    "Status",
  ];
  if (useBatch) cols.splice(1, 0, "Batch");
  return cols;
}

export function reconcileRowToCsv(row, useBatch) {
  row = row || {};
  var base = [
    row.sku,
    row.barcode,
    row.brand,
    row.desc,
    row.pos,
    row.counted,
    row.diff,
    row.status,
  ];
  if (useBatch) {
    var b = normalizeBatch(row.batch);
    var label = b || (row.batch === null ? "(no batch)" : "");
    base.splice(1, 0, label);
  }
  return base;
}

export function batchBadgeHtml(batch) {
  var b = normalizeBatch(batch);
  if (!b) return "";
  return (
    ' <span class="sc-batch-badge" title="Batch">' + escapeHtml(b) + "</span>"
  );
}

function escapeHtml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Void net check for a single event (batch-aware).
 */
export function stockCountVoidMakesNetNegative(lines, event, useBatch) {
  if (!useBatch) return null;
  if (!event) return true;
  var key = stockCountLineKeyWithBatch(event, true);
  if (!key) return true;
  var map = stockCountCountedMap(lines, true);
  var net = Number(map[key]) || 0;
  var signed = Number(event.qty) || 0;
  return net - signed < 0;
}

/**
 * True when Stock Count camera should resume after closing a sheet (batch/shared-EAN picker).
 * Only resumes if the camera was actually paused by openSheet (camPaused), user enabled camera,
 * and no sheet or key-qty stage (SC.stage) is open.
 */
export function stockCountShouldResumeCamAfterSheet(st) {
  st = st || {};
  return !!(
    st.mode === "count" &&
    st.scView === "work" &&
    st.scWork === "count" &&
    st.camUserOn &&
    st.camOk &&
    st.camPaused &&
    !st.scanning &&
    !st.starting &&
    !st.pkSheetOpen &&
    !st.hasStage
  );
}

var ScBatch = {
  VERSION: VERSION,
  STOCK_COUNT_NO_BATCH_KEY: STOCK_COUNT_NO_BATCH_KEY,
  BATCH_HEADER_ALIASES: BATCH_HEADER_ALIASES,
  normalizeBatch: normalizeBatch,
  detectBatchColumnIndex: detectBatchColumnIndex,
  importMapHasBatchColumn: importMapHasBatchColumn,
  STOCK_COUNT_BATCH_CHECK_STORAGE_PREFIX: STOCK_COUNT_BATCH_CHECK_STORAGE_PREFIX,
  stockCountEffectiveUseBatch: stockCountEffectiveUseBatch,
  stockCountBatchCheckStorageKey: stockCountBatchCheckStorageKey,
  stockCountBatchCheckEnabledFromStorage: stockCountBatchCheckEnabledFromStorage,
  sohQtySumForSku: sohQtySumForSku,
  sohRowForSkuAggregated: sohRowForSkuAggregated,
  aggregateSohBySku: aggregateSohBySku,
  sessionHasBatchData: sessionHasBatchData,
  stockCountNetKeyCodePart: stockCountNetKeyCodePart,
  check1stStepItemNoFromNet: check1stStepItemNoFromNet,
  stockCountNetKey: stockCountNetKey,
  stockCountLineKeyWithBatch: stockCountLineKeyWithBatch,
  sohDistinctBatchesForSku: sohDistinctBatchesForSku,
  batchPickerDecision: batchPickerDecision,
  aggregateSohImportRows: aggregateSohImportRows,
  stockCountNetFromLines: stockCountNetFromLines,
  stockCountCountedMap: stockCountCountedMap,
  stockCountApplyCountedDelta: stockCountApplyCountedDelta,
  stockCountNetLookup: stockCountNetLookup,
  sohQtyForSkuBatch: sohQtyForSkuBatch,
  buildStockCountReconcileRows: buildStockCountReconcileRows,
  reconcileCsvColumns: reconcileCsvColumns,
  reconcileRowToCsv: reconcileRowToCsv,
  check1stStepBatchColumnIndex: check1stStepBatchColumnIndex,
  check1stStepLogHeader: check1stStepLogHeader,
  check1stStepInsertBatchInRow: check1stStepInsertBatchInRow,
  batchPickerShouldIgnoreKeyTarget: batchPickerShouldIgnoreKeyTarget,
  batchPickerDigitPick: batchPickerDigitPick,
  batchBadgeHtml: batchBadgeHtml,
  stockCountVoidMakesNetNegative: stockCountVoidMakesNetNegative,
  stockCountShouldResumeCamAfterSheet: stockCountShouldResumeCamAfterSheet,
};

if (typeof globalThis !== "undefined") {
  globalThis.ScBatch = ScBatch;
}

export default ScBatch;