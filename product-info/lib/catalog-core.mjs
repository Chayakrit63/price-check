/**
 * Shared catalog classifier + search (Node tests + browser via window.CatalogCore).
 * Bump VERSION in lockstep with APP_VER in index.html (cache-bust query on the module URL).
 */
import {
  stripBarcodeRaw,
  gtinChecksumOk,
  expandUpce,
  normalizeBarcode,
  barcodeConsensusPush,
  barcodeFormatsForMode,
} from "./cam-barcode.mjs";
import {
  detectBatchColumnIndex,
  importMapHasBatchColumn,
  aggregateSohImportRows,
  sessionHasBatchData,
  stockCountLineKeyWithBatch,
  sohRowForSkuAggregated,
} from "./sc-batch.mjs";
export {
  stripBarcodeRaw,
  gtinChecksumOk,
  expandUpce,
  normalizeBarcode,
  barcodeConsensusPush,
  barcodeFormatsForMode,
};

export var VERSION = "20270101c";

/**
 * Fixed-window throttle decision for persist/flush.
 * Never restart a pending timer — if one is already scheduled, skip.
 * Force → write immediately (caller clears timer).
 * @param {boolean} timerPending
 * @param {boolean} [force]
 * @returns {"write-now"|"skip"|"schedule"}
 */
export function fixedWindowThrottleAction(timerPending, force) {
  if (force) return "write-now";
  if (timerPending) return "skip";
  return "schedule";
}

/**
 * After scFlush finishes, retry if lines/SOH arrived during the sync.
 * @param {Array<{lines?: any[]}>|null|undefined} queue
 * @param {any} pendingSoh
 * @returns {boolean}
 */
export function stockCountFlushNeedsRetry(queue, pendingSoh) {
  if (pendingSoh) return true;
  return (queue || []).some(function (q) {
    return q && q.lines && q.lines.length;
  });
}

/**
 * Stock Count brand chip filter.
 * selectedBrands empty (ทั้งหมด) → pass all rows, including blank brand.
 * Otherwise blank brand must not slip through a selected brand.
 */
export function stockCountBrandPassesFilter(selectedBrands, rowBrand) {
  var brands = selectedBrands || [];
  if (!brands.length) return true;
  return brands.indexOf(rowBrand == null ? "" : String(rowBrand)) >= 0;
}

/**
 * Reconcile diff + status for one SOH/count row.
 * diff is always counted - pos (matches scOverSum / export).
 * Negative POS is never "Not counted" — uncounted neg POS is Over with +|pos|.
 * @param {number} pos
 * @param {number} counted
 * @param {boolean} inSoh
 * @returns {{diff:number,status:string}}
 */
export function stockCountReconcileDiffStatus(pos, counted, inSoh) {
  var p = Number(pos);
  if (!isFinite(p)) p = 0;
  var c = Number(counted) || 0;
  if (!inSoh) return { diff: c, status: "Not in POS" };
  var diff = c - p;
  if (p < 0) {
    return {
      diff: diff,
      status: diff === 0 ? "Match" : diff < 0 ? "Short" : "Over",
    };
  }
  if (c === 0) return { diff: diff, status: "Not counted" };
  if (diff === 0) return { diff: diff, status: "Match" };
  if (diff < 0) return { diff: diff, status: "Short" };
  return { diff: diff, status: "Over" };
}

/**
 * Collect distinct EAN/barcode strings from a catalog or SOH row (order: barcode, ean, ean1–3, eans[]).
 * @param {object|null|undefined} item
 * @returns {string[]}
 */
export function stockCountCollectEans(item) {
  if (!item) return [];
  var out = [];
  var seen = {};
  function add(e) {
    e = String(e || "").trim();
    if (!e || seen[e]) return;
    seen[e] = 1;
    out.push(e);
  }
  add(item.barcode);
  add(item.ean);
  add(item.ean1);
  add(item.ean2);
  add(item.ean3);
  if (Array.isArray(item.eans)) item.eans.forEach(add);
  return out;
}

/**
 * Reconcile UI barcode: SOH / count line first, else catalog EAN1 (+ optional extra EANs).
 * @param {{barcode?:string}} row
 * @param {object|null|undefined} masterItem
 * @returns {{primary:string,extras:string[]}}
 */
export function stockCountReconcileBarcodeDisplay(row, masterItem) {
  row = row || {};
  var fromRow = String(row.barcode || "").trim();
  var eans = stockCountCollectEans(masterItem);
  var primary = fromRow || eans[0] || "";
  var extras = [];
  if (fromRow) {
    eans.forEach(function (e) {
      if (e !== fromRow) extras.push(e);
    });
  } else {
    extras = eans.slice(1);
  }
  return { primary: primary, extras: extras };
}

/**
 * Text filter for reconcile table (#q on กระทบยอด tab): SKU, desc, brand, scanned, barcodes.
 * @param {object} row
 * @param {string} q
 * @param {{primary?:string,extras?:string[]}} [barcodeView]
 */
export function stockCountReconcileRowMatchesQuery(row, q, barcodeView) {
  q = String(q || "")
    .trim()
    .toLowerCase();
  if (!q) return true;
  row = row || {};
  var view = barcodeView || stockCountReconcileBarcodeDisplay(row, null);
  var hay = [
    row.sku,
    row.desc,
    row.brand,
    row.scanned,
    row.barcode,
    view.primary,
    (view.extras || []).join(" "),
  ]
    .join(" ")
    .toLowerCase();
  return hay.indexOf(q) >= 0;
}

var STOCK_COUNT_REC_LOCALE_OPTS = { numeric: true, sensitivity: "base" };

function stockCountRecCollapseWs(s) {
  return String(s || "")
    .replace(/\s+/g, " ")
    .trim();
}

function stockCountRecNormBrand(brand) {
  return stockCountRecCollapseWs(brand).toUpperCase();
}

var STOCK_COUNT_REC_PREFIX_BOUNDARY_RE = /[\s\-:·:\/|.,\u2013\u2014]/;

function stockCountRecPrefixAtBoundary(d, prefixLen) {
  if (prefixLen <= 0) return false;
  if (prefixLen >= d.length) return true;
  return STOCK_COUNT_REC_PREFIX_BOUNDARY_RE.test(d.charAt(prefixLen));
}

function stockCountRecStripLeadingSep(s) {
  return String(s || "")
    .replace(/^[\s\-:·:\/|.,\u2013\u2014]+/, "")
    .trim();
}

/**
 * Description sort key for Stock Count reconcile: text after brand prefix.
 * @param {string} desc
 * @param {string} brand
 * @returns {{brandNorm:string, afterBrand:string}}
 */
export function stockCountRecDescSortKey(desc, brand) {
  var brandNorm = stockCountRecNormBrand(brand);
  var d = stockCountRecCollapseWs(desc);
  if (!d) return { brandNorm: brandNorm, afterBrand: "" };
  var dUpper = d.toUpperCase();
  var after = d;
  if (brandNorm) {
    if (dUpper.indexOf(brandNorm) === 0 && stockCountRecPrefixAtBoundary(d, brandNorm.length)) {
      after = stockCountRecStripLeadingSep(d.slice(brandNorm.length));
    } else {
      var parts = brandNorm.split(/\s+/);
      if (parts.length > 1 && parts[0]) {
        var first = parts[0];
        if (dUpper.indexOf(first) === 0 && stockCountRecPrefixAtBoundary(d, first.length)) {
          after = stockCountRecStripLeadingSep(d.slice(first.length));
        }
      }
    }
  }
  after = stockCountRecCollapseWs(after);
  return { brandNorm: brandNorm, afterBrand: after };
}

/**
 * Comparator for reconcile rows ({ sku, desc, brand }).
 * Brand groups first (empty brand last); then post-brand description; then full desc; then SKU.
 * @param {{sku?:string,desc?:string,brand?:string}} a
 * @param {{sku?:string,desc?:string,brand?:string}} b
 * @returns {number}
 */
export function stockCountRecCompare(a, b) {
  a = a || {};
  b = b || {};
  var ka = stockCountRecDescSortKey(a.desc, a.brand);
  var kb = stockCountRecDescSortKey(b.desc, b.brand);
  var emptyA = !ka.brandNorm;
  var emptyB = !kb.brandNorm;
  if (emptyA !== emptyB) return emptyA ? 1 : -1;
  var cBrand = ka.brandNorm.localeCompare(kb.brandNorm, "en", STOCK_COUNT_REC_LOCALE_OPTS);
  if (cBrand !== 0) return cBrand;
  var cAfter = ka.afterBrand.localeCompare(kb.afterBrand, "en", STOCK_COUNT_REC_LOCALE_OPTS);
  if (cAfter !== 0) return cAfter;
  var fullA = stockCountRecCollapseWs(a.desc);
  var fullB = stockCountRecCollapseWs(b.desc);
  var cDesc = fullA.localeCompare(fullB, "en", STOCK_COUNT_REC_LOCALE_OPTS);
  if (cDesc !== 0) return cDesc;
  return String(a.sku || "").localeCompare(String(b.sku || ""), "en", STOCK_COUNT_REC_LOCALE_OPTS);
}

/** Reconcile chip filter ids (not reconcile status strings). */
export var STOCK_COUNT_RECONCILE_RFILT_SHORT_NC = "__short_nc";
export var STOCK_COUNT_RECONCILE_RFILT_VARIANCE = "__variance";

/**
 * Ordered reconcile status chips (กระทบยอด #sc-rfilt).
 * @returns {Array<{f:string,label:string,showCount:boolean}>}
 */
export function stockCountReconcileRfiltChips() {
  return [
    { f: "All", label: "All", showCount: false },
    { f: STOCK_COUNT_RECONCILE_RFILT_SHORT_NC, label: "ขาดทั้งหมด", showCount: true },
    { f: STOCK_COUNT_RECONCILE_RFILT_VARIANCE, label: "มีผลต่าง", showCount: true },
    { f: "Short", label: "Short", showCount: false },
    { f: "Not counted", label: "Not counted", showCount: false },
    { f: "Over", label: "Over", showCount: false },
    { f: "Match", label: "Match", showCount: false },
    { f: "Not in POS", label: "Not in POS", showCount: false },
  ];
}

/**
 * Whether a reconcile row passes the active status chip filter.
 * Unknown rfilt → pass all (same as All).
 * @param {{status?:string}} row
 * @param {string} [rfilt]
 */
export function stockCountReconcileRowMatchesRfilt(row, rfilt) {
  row = row || {};
  var st = row.status;
  rfilt = rfilt || "All";
  if (rfilt === "All") return true;
  if (rfilt === STOCK_COUNT_RECONCILE_RFILT_SHORT_NC) return st === "Short" || st === "Not counted";
  if (rfilt === STOCK_COUNT_RECONCILE_RFILT_VARIANCE) {
    return st === "Short" || st === "Over" || st === "Not counted" || st === "Not in POS";
  }
  if (rfilt === "Short") return st === "Short";
  if (rfilt === "Over") return st === "Over";
  if (rfilt === "Match") return st === "Match";
  if (rfilt === "Not in POS") return st === "Not in POS";
  if (rfilt === "Not counted") return st === "Not counted";
  return true;
}

/** Show per-row status tag when a combined variance chip is active. */
export function stockCountReconcileRfiltShowsStatusTag(rfilt) {
  return (
    rfilt === STOCK_COUNT_RECONCILE_RFILT_SHORT_NC || rfilt === STOCK_COUNT_RECONCILE_RFILT_VARIANCE
  );
}

/**
 * Chip button label; combined chips append a row count.
 * @param {{label:string,showCount:boolean}} chip
 * @param {number} [count]
 */
export function stockCountReconcileRfiltChipLabel(chip, count) {
  chip = chip || { label: "", showCount: false };
  if (!chip.showCount) return chip.label;
  var n = Number(count);
  if (!isFinite(n) || n < 0) n = 0;
  return chip.label + " " + n;
}

/** CSS slug for reconcile row status tag. */
export function stockCountReconcileStatusTagClass(status) {
  if (status === "Short") return "short";
  if (status === "Not counted") return "not-counted";
  if (status === "Over") return "over";
  if (status === "Not in POS") return "not-in-pos";
  return "other";
}

/**
 * Reconcile KPI summary across a list of reconcile rows.
 * Includes "Not counted" in shortTotal and "Not in POS" in overTotal.
 * @param {Array<{pos?:number,counted?:number,diff?:number,status?:string}>} rows
 */
export function stockCountReconcileSummary(rows) {
  var list = Array.isArray(rows) ? rows : [];
  var out = {
    rowCount: list.length,
    pos: 0,
    counted: 0,
    shortTotal: 0,
    shortCounted: 0,
    notCounted: 0,
    overTotal: 0,
    overCounted: 0,
    notInPos: 0,
  };
  for (var i = 0; i < list.length; i++) {
    var r = list[i] || {};
    var p = Number(r.pos) || 0;
    var c = Number(r.counted) || 0;
    var d = Number(r.diff);
    if (!isFinite(d)) d = c - p;
    out.pos += p;
    out.counted += c;
    if (d < 0) {
      out.shortTotal += d;
      if (r.status === "Not counted") out.notCounted += d;
      else out.shortCounted += d;
    } else if (d > 0) {
      out.overTotal += d;
      if (r.status === "Not in POS") out.notInPos += d;
      else out.overCounted += d;
    }
  }
  return out;
}

/**
 * Active Stock Count filter chips for compact filter bar & Count tab warning.
 * @param {string} [cat]
 * @param {string[]} [brands]
 * @param {boolean} [hideZero]
 * @returns {Array<{kind:"cat"|"brand"|"zero",value:string,label:string}>}
 */
export function stockCountActiveFilterChips(cat, brands, hideZero) {
  var out = [];
  var c = String(cat || "ALL").trim().toUpperCase();
  if (c && c !== "ALL") {
    var map = { STOCK: "Stock", TESTER: "Tester", GWPS: "GWPs", OTH: "OTH" };
    out.push({ kind: "cat", value: c, label: map[c] || String(cat) });
  }
  var bl = Array.isArray(brands) ? brands : [];
  for (var i = 0; i < bl.length; i++) {
    var b = String(bl[i] || "").trim();
    if (b) out.push({ kind: "brand", value: b, label: b });
  }
  if (hideZero === false) {
    out.push({ kind: "zero", value: "0", label: "รวม POS = 0" });
  }
  return out;
}

/**
 * Ordered brand groups for Stock Count Overview table.
 * Appends an unbranded bucket when any row lacks a brand so totals reconcile 100%.
 * @param {Array<{brand?:string}>} useRows
 * @param {string[]} [knownBrands]
 * @returns {Array<{key:string,label:string,isUnbranded:boolean}>}
 */
export function stockCountOverviewBrandGroups(useRows, knownBrands) {
  var rows = Array.isArray(useRows) ? useRows : [];
  var known = Array.isArray(knownBrands) ? knownBrands : [];
  var seen = Object.create(null);
  var out = [];
  for (var i = 0; i < known.length; i++) {
    var kb = String(known[i] || "").trim();
    if (kb && !seen[kb]) {
      seen[kb] = 1;
      out.push({ key: kb, label: kb, isUnbranded: false });
    }
  }
  var hasUnbranded = false;
  for (var j = 0; j < rows.length; j++) {
    var r = rows[j] || {};
    var rb = String(r.brand || "").trim();
    if (!rb) {
      hasUnbranded = true;
    } else if (!seen[rb]) {
      seen[rb] = 1;
      out.push({ key: rb, label: rb, isUnbranded: false });
    }
  }
  if (hasUnbranded) {
    out.push({ key: "__UNBRANDED__", label: "ไม่ระบุแบรนด์", isUnbranded: true });
  }
  return out;
}

/**
 * Strong tester signals that may override a master group of STOCK
 * (not override / GWPS / OTH). Whole-word TST — not inside TSTUDIO etc.
 */
function hasStrongTesterSignal(sku, desc) {
  var s = String(sku || "")
    .trim()
    .toUpperCase();
  var d = String(desc || "").toUpperCase();
  if (/-TST$/.test(s)) return true;
  if (/TESTER/.test(d)) return true;
  if (/\bTST\b/.test(d)) return true;
  return false;
}

/**
 * Classify a product into STOCK | TESTER | GWPS | OTH for packing / remaining filters.
 *
 * Priority (first match wins):
 * 1. Explicit override (stock-count groupOverride, etc.)
 * 2. Master Items `group` / category when present:
 *    - TESTER / OTH → that bucket
 *    - GWP, SAMP, MINI, PR GIFT, EXEC GIFT (and similar) → GWPS
 *      (GWPS wins even if SKU ends with -TST)
 *    - STOCK → TESTER when strong tester signals apply, else STOCK
 * 3. Strong tester signals (also when master group empty/unknown):
 *    - SKU ends with -TST (case-insensitive)
 *    - desc contains TESTER
 *    - desc contains whole-word TST (e.g. "Found. TST")
 * 4. Derived from SKU / description when master group is empty/unknown:
 *    - Tester: SKU like T-… or ends with digit+F/T; sku contains TESTER
 *    - GWPs: desc matches GWP, GIFT, POSM, SAMPLE/SAMP, TOTE BAG, WOVEN BAG
 *    - Other: TRAINING / FIXTURE / DISPLAY in desc
 *    - else Stock (normal saleable)
 *
 * Examples:
 * - STOCK: L3720002 "CACHAREL ANAIS ANAIS EDT 50ML" group=STOCK
 * - TESTER: F8638900-TST "… Found. TST" group=STOCK (strong signal overrides STOCK)
 * - TESTER: T-EXT0029 "… TESTER 100ML" group=TESTER
 * - GWPs: "RED TOTE BAG GWP LARGE", "WOVEN BAG POSM MEDIUM", "EDP SAMPLE 2ML"
 * - OTH: 3111601-TRG "TRAINING" group=OTH
 */
export function itemTypeBucket(sku, desc, masterGroup, override) {
  if (override) return String(override).toUpperCase();
  var g = String(masterGroup || "")
    .toUpperCase()
    .trim();
  if (g === "TESTER") return "TESTER";
  if (g === "OTH" || g === "OTHER") return "OTH";
  if (g && /GWP|SAMP|MINI|PR GIFT|EXEC GIFT|POSM/.test(g)) return "GWPS";
  if (g === "STOCK") {
    if (hasStrongTesterSignal(sku, desc)) return "TESTER";
    return "STOCK";
  }
  var d = String(desc || "").toUpperCase();
  var s = String(sku || "")
    .trim()
    .toUpperCase();
  if (hasStrongTesterSignal(sku, desc)) return "TESTER";
  // Derived SKU shapes — only when master group is empty/unknown (not STOCK)
  if (/^T-/.test(s) || /[0-9][FT]$/.test(s) || /TESTER/.test(s)) return "TESTER";
  // Gift / POSM / sample / branded tote-style bags (Prestige warehouse)
  if (
    /\bGWP\b/.test(d) ||
    /\bGIFT\b/.test(d) ||
    /\bPOSM\b/.test(d) ||
    /\bSAMPLES?\b/.test(d) ||
    /\bSAMP\b/.test(d) ||
    /TOTE\s*BAG/.test(d) ||
    /WOVEN\s*BAG/.test(d)
  ) {
    return "GWPS";
  }
  if (/TRAINING|FIXTURE|\bDISPLAY\b/.test(d)) return "OTH";
  // Unknown master group that isn't empty — treat as Stock unless clearly other
  if (g && g !== "STOCK") {
    // leave non-empty unrecognized groups as STOCK (saleable default)
  }
  return "STOCK";
}

export function rowTypeBucket(row) {
  if (!row) return "STOCK";
  return itemTypeBucket(
    row.sku,
    row.desc || row.description,
    row.group || row.Group || "",
    row.groupOverride || row.groupoverride || ""
  );
}

/**
 * Resolve Item Master row for a SOH / counter-check line.
 * Tries SKU first, then barcode/EAN. `lookupFn(code)` returns an array of
 * master rows (same shape as browser `lookup()`), or null/empty.
 */
export function lookupMasterForSohRow(row, lookupFn) {
  if (!row || typeof lookupFn !== "function") return null;
  function pick(list, skuWant) {
    if (!list || !list.length) return null;
    var want = String(skuWant || "")
      .trim()
      .toUpperCase();
    if (want) {
      for (var i = 0; i < list.length; i++) {
        if (String(list[i].sku || "").toUpperCase() === want) return list[i];
      }
    }
    return list[0];
  }
  var sku = String(row.sku || "").trim();
  var hit = sku ? pick(lookupFn(sku), sku) : null;
  if (hit) return hit;
  var bc = String(row.barcode || row.ean || "").trim();
  if (bc) {
    hit = pick(lookupFn(bc), sku);
    if (hit) return hit;
  }
  return null;
}

/**
 * Prefer Item Master group (and desc when empty) over POS SOH fields.
 * When the SKU/barcode is in the master, master.group wins — POS STOCK must
 * never override master TESTER / GWPS / OTH. Fall back to POS group only when
 * the SKU is missing from the master (or master group is empty).
 * Sets `type` via itemTypeBucket (keeps -TST / TST / TESTER safety net).
 */
export function preferItemMasterFields(row, master) {
  var out = Object.assign({}, row || {});
  var posGroup = String(out.group || out.Group || "").trim();
  if (master) {
    var masterGroup = String(master.group || master.Group || "").trim();
    if (masterGroup) {
      out.group = masterGroup;
    } else if (posGroup) {
      out.group = posGroup;
    }
    if (!String(out.desc || "").trim() && master.desc) {
      out.desc = String(master.desc);
    }
    if (!String(out.brand || "").trim() && (master.brand || master.Brand)) {
      out.brand = String(master.brand || master.Brand);
    }
  }
  out.type = itemTypeBucket(
    out.sku,
    out.desc || out.description,
    out.group || "",
    out.groupOverride || out.groupoverride || ""
  );
  return out;
}

/** Resolve master from lookupFn and/or masterBySku map, then prefer master fields. */
export function applyItemMasterToSohRow(row, opts) {
  opts = opts || {};
  var master = null;
  if (typeof opts.lookupMaster === "function") {
    master = lookupMasterForSohRow(row, opts.lookupMaster);
  }
  if (!master && opts.masterBySku) {
    var sku = String((row && row.sku) || "")
      .trim()
      .toUpperCase();
    if (sku && opts.masterBySku[sku]) master = opts.masterBySku[sku];
    if (!master) {
      var bc = String((row && (row.barcode || row.ean)) || "")
        .trim()
        .toUpperCase();
      if (bc && opts.masterBySku[bc]) master = opts.masterBySku[bc];
    }
  }
  return preferItemMasterFields(row, master);
}

/** Query text only (strips *qty / xqty); qty is ignored on Info tab in the app. */
export function searchQueryOnly(text) {
  return parseSearchQty(text).query;
}

export function parseSearchQty(text) {
  var raw = String(text || "").trim();
  var qty = 1;
  var m = /^(.+?)[\s]*[\*x×]\s*(\d{1,5})$/i.exec(raw);
  if (m) {
    qty = Math.max(1, Math.min(99999, parseInt(m[2], 10) || 1));
    raw = m[1].trim();
  }
  m = /^(.+?)\s+x\s*(\d{1,5})$/i.exec(raw);
  if (m) {
    qty = Math.max(1, Math.min(99999, parseInt(m[2], 10) || 1));
    raw = m[1].trim();
  }
  return { query: raw, qty: qty };
}

/**
 * Shade abbreviations derived from live catalog depth×undertone phrases
 * (Prada Reveal + Valentino cushions). Initials of each word; no collisions
 * in current data. LIGHT PINK (POSM pouch) intentionally excluded — not a shade.
 *
 * Catalog coverage (approx rows matching the phrase):
 *   LN LIGHT NEUTRAL 29 · LW LIGHT WARM 14 · LC LIGHT COOL 12
 *   MN MEDIUM NEUTRAL 20 · MW MEDIUM WARM 13 · MC MEDIUM COOL 10
 *   DN DARK NEUTRAL 6 · DW DARK WARM 3
 */
export var SHADE_ABBREV = {
  LN: "LIGHT NEUTRAL",
  LW: "LIGHT WARM",
  LC: "LIGHT COOL",
  MN: "MEDIUM NEUTRAL",
  MW: "MEDIUM WARM",
  MC: "MEDIUM COOL",
  DN: "DARK NEUTRAL",
  DW: "DARK WARM",
};

export function normalizeSearchText(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRegExp(s) {
  return String(s || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Parse a single token as shade abbrev (+ optional number): MW, mw40, MW-40. */
export function parseShadeAbbrevToken(tok) {
  var m = /^([a-z]{2,4})(?:[\s\-]?(\d{1,3}))?$/i.exec(String(tok || "").trim());
  if (!m) return null;
  var code = m[1].toUpperCase();
  var phrase = SHADE_ABBREV[code];
  if (!phrase) return null;
  return { code: code, phrase: phrase, num: m[2] || null };
}

/**
 * Build match plan: literal tokens (existing AND) + optional shade-expanded clauses.
 * Coalesces "mw" + "40" → MEDIUM WARM 40; accepts "MW40" / "mw-40".
 */
export function buildShadeMatchPlan(query) {
  var raw = normalizeSearchText(query);
  var parts = raw ? raw.split(" ").filter(Boolean) : [];
  var literalTokens = parts.slice();
  var expanded = [];
  var hasShade = false;
  var hasShadeNum = false;
  var i;
  for (i = 0; i < parts.length; i++) {
    var attached = parseShadeAbbrevToken(parts[i]);
    if (attached && attached.num) {
      expanded.push({
        kind: "shade",
        phrase: attached.phrase.toLowerCase(),
        num: attached.num,
        code: attached.code,
      });
      hasShade = true;
      hasShadeNum = true;
      continue;
    }
    if (attached && !attached.num) {
      var next = parts[i + 1];
      if (next && /^\d{1,3}$/.test(next)) {
        expanded.push({
          kind: "shade",
          phrase: attached.phrase.toLowerCase(),
          num: next,
          code: attached.code,
        });
        hasShade = true;
        hasShadeNum = true;
        i++;
        continue;
      }
      expanded.push({
        kind: "shade",
        phrase: attached.phrase.toLowerCase(),
        num: null,
        code: attached.code,
      });
      hasShade = true;
      continue;
    }
    expanded.push({ kind: "word", text: parts[i] });
  }
  return {
    literalTokens: literalTokens,
    expanded: expanded,
    hasShade: hasShade,
    hasShadeNum: hasShadeNum,
  };
}

/**
 * Phrase (+ optional shade number) with word/digit boundaries.
 * Number may sit immediately after OR before the phrase.
 * MW 40 must not match MEDIUM WARM 45 / 140.
 */
export function shadePhraseInHay(hay, phrase, num) {
  var h = normalizeSearchText(hay);
  var esc = escapeRegExp(normalizeSearchText(phrase));
  if (!esc) return false;
  if (num != null && num !== "") {
    var n = String(num);
    var after = new RegExp("(?:^|[^a-z0-9])" + esc + " " + n + "(?![0-9])");
    var before = new RegExp("(?:^|[^a-z0-9])" + n + " " + esc + "(?![a-z0-9])");
    return after.test(h) || before.test(h);
  }
  return new RegExp("(?:^|[^a-z0-9])" + esc + "(?![a-z0-9])").test(h);
}

export function hayMatchesShadePlan(hay, plan) {
  plan = plan || buildShadeMatchPlan("");
  var h = normalizeSearchText(hay);
  var litOk =
    !plan.literalTokens.length ||
    plan.literalTokens.every(function (t) {
      return h.indexOf(t) >= 0;
    });
  var expOk =
    !plan.expanded.length ||
    plan.expanded.every(function (c) {
      if (c.kind === "word") return h.indexOf(c.text) >= 0;
      return shadePhraseInHay(h, c.phrase, c.num);
    });
  // Shade path only counts when we actually expanded something (else same as literal)
  if (!plan.hasShade) expOk = litOk;
  return { litOk: litOk, expOk: expOk, any: litOk || expOk };
}

/** Shared matcher for searchCatalog + Remaining/Counter filters. */
export function textMatchesQuery(hay, query) {
  var q = String(query || "").trim();
  if (!q) return true;
  return hayMatchesShadePlan(hay, buildShadeMatchPlan(q)).any;
}

export function editDistance(a, b) {
  a = String(a || "");
  b = String(b || "");
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  var la = a.length;
  var lb = b.length;
  if (la > 32 || lb > 32) return 99;
  var row = new Array(lb + 1);
  var i, j;
  for (j = 0; j <= lb; j++) row[j] = j;
  for (i = 1; i <= la; i++) {
    var prev = i - 1;
    var cur = i;
    for (j = 1; j <= lb; j++) {
      var next = row[j];
      var cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
      cur = Math.min(next + 1, cur + 1, prev + cost);
      prev = next;
      row[j] = cur;
    }
  }
  return row[lb];
}

function norm(s) {
  return String(s || "")
    .trim()
    .replace(/\s+/g, "");
}

function skuNumericLoose(sku, qn) {
  sku = String(sku || "").trim().toUpperCase();
  qn = String(qn || "").trim().toUpperCase();
  var sl = sku.length, ql = qn.length;
  if (!sl || !ql) return false;
  var qi = 0;
  while (qi < ql && (qn.charCodeAt(qi) < 48 || qn.charCodeAt(qi) > 57)) qi++;
  if (qi === ql) return false;
  var si = 0;
  while (si < sl && (sku.charCodeAt(si) < 48 || sku.charCodeAt(si) > 57)) si++;
  if (si === sl) return false;
  // Require matching letter prefix (allow T- tester prefix on SKU when query has a letter prefix, e.g. ext29 -> T-EXT0029)
  if (si === qi) {
    for (var p = 0; p < qi; p++) if (sku.charCodeAt(p) !== qn.charCodeAt(p)) return false;
  } else if (qi > 0 && si === qi + 2 && sku.charCodeAt(0) === 84 && sku.charCodeAt(1) === 45) {
    for (var p2 = 0; p2 < qi; p2++) if (sku.charCodeAt(p2 + 2) !== qn.charCodeAt(p2)) return false;
  } else {
    return false;
  }
  var qdEnd = qi;
  while (qdEnd < ql && qn.charCodeAt(qdEnd) >= 48 && qn.charCodeAt(qdEnd) <= 57) qdEnd++;
  var sdEnd = si;
  while (sdEnd < sl && sku.charCodeAt(sdEnd) >= 48 && sku.charCodeAt(sdEnd) <= 57) sdEnd++;
  var qz = qi;
  while (qz < qdEnd - 1 && qn.charCodeAt(qz) === 48) qz++;
  var sz = si;
  while (sz < sdEnd - 1 && sku.charCodeAt(sz) === 48) sz++;
  var qNumLen = qdEnd - qz, sNumLen = sdEnd - sz;
  if (qNumLen !== sNumLen) return false;
  for (var k = 0; k < qNumLen; k++) {
    if (sku.charCodeAt(sz + k) !== qn.charCodeAt(qz + k)) return false;
  }
  var qTailLen = ql - qdEnd;
  if (qTailLen > 0) {
    if (sl - sdEnd !== qTailLen) return false;
    for (var t = 0; t < qTailLen; t++) {
      if (sku.charCodeAt(sdEnd + t) !== qn.charCodeAt(qdEnd + t)) return false;
    }
  }
  return true;
}

function rowHay(row) {
  return (
    String(row.sku || "") +
    " " +
    (row.eans || []).join(" ") +
    " " +
    String(row.brand || "") +
    " " +
    String(row.line || "") +
    " " +
    String(row.desc || "")
  ).toLowerCase();
}

function rankRow(row, qn, tokens, wantFuzzy, shadePlan) {
  var rank = 99;
  var cs = row.codesU || [String(row.sku || "").toUpperCase()];
  var j, c, rk;
  for (j = 0; j < cs.length; j++) {
    c = cs[j];
    if (!c) continue;
    rk = 99;
    if (c === qn) rk = 0;
    else if (c.indexOf(qn) === 0) rk = 1;
    else if (c.length >= qn.length && c.slice(-qn.length) === qn) rk = 2;
    else if (qn.length >= 3 && c.indexOf(qn) >= 0) rk = 3;
    else if (qn.length >= 2 && skuNumericLoose(c, qn)) rk = 4;
    if (rk < rank) rank = rk;
  }
  for (j = 0; j < (row.eans || []).length; j++) {
    var e = norm(row.eans[j]).toUpperCase();
    if (e === qn) rank = Math.min(rank, 0);
    else if (e.indexOf(qn) === 0) rank = Math.min(rank, 1);
  }
  var hay = row.hay || rowHay(row);
  if (tokens.length || (shadePlan && shadePlan.hasShade)) {
    var modes = hayMatchesShadePlan(hay, shadePlan || buildShadeMatchPlan(tokens.join(" ")));
    if (modes.litOk) rank = Math.min(rank, 5);
    if (modes.expOk && shadePlan && shadePlan.hasShade) {
      // Shade expansion hit — same band as multi-word; tighter when number present
      rank = Math.min(rank, shadePlan.hasShadeNum ? 5 : 5);
    }
    if (!modes.any && tokens.length > 1 && rank >= 99) return 99;
    if (!modes.any && shadePlan && shadePlan.hasShade && tokens.length && rank >= 99) return 99;
  }
  if (wantFuzzy && qn.length >= 4 && rank >= 99) {
    var words = String(row.desc || "")
      .toUpperCase()
      .split(/[^A-Z0-9]+/)
      .filter(function (w) {
        return w.length >= 4;
      });
    var qU = qn.toUpperCase();
    for (j = 0; j < words.length; j++) {
      if (editDistance(words[j], qU) <= 1) {
        rank = Math.min(rank, 6);
        break;
      }
    }
  }
  return rank;
}

function avClass(av) {
  var s = String(av || "").toLowerCase();
  return s === "active" ? "a" : s.indexOf("stock") >= 0 ? "w" : "o";
}

/**
 * @param {object[]} catalog unpacked rows
 * @param {string} text raw search box text
 * @param {{limit?: number}} opts
 * @returns {{hits: {row: object, rank: number}[], query: string, qty: number}}
 */
export function searchCatalog(catalog, text, opts) {
  opts = opts || {};
  var limit = opts.limit == null ? 12 : opts.limit;
  var parsed = parseSearchQty(text);
  var q = parsed.query;
  var qty = parsed.qty;
  if (q.length < 2 || !catalog.length) return { hits: [], query: q, qty: qty };
  var qn = norm(q).toUpperCase();
  var tokens = q
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  var shadePlan = buildShadeMatchPlan(q);
  var wantFuzzy = qn.length >= 4 && !/^\d+$/.test(qn);
  var hits = [];
  var i, row, rank;
  for (i = 0; i < catalog.length; i++) {
    row = catalog[i];
    rank = rankRow(row, qn, tokens, wantFuzzy, shadePlan);
    if (rank < 99) hits.push({ row: row, rank: rank });
  }
  hits.sort(function (a, b) {
    if (a.rank !== b.rank) return a.rank - b.rank;
    var aa = avClass(a.row.av) === "a" ? 0 : 1;
    var ba = avClass(b.row.av) === "a" ? 0 : 1;
    if (aa !== ba) return aa - ba;
    var an = String(a.row.desc || "").toLowerCase();
    var bn = String(b.row.desc || "").toLowerCase();
    if (an < bn) return -1;
    if (an > bn) return 1;
    return String(a.row.sku).localeCompare(String(b.row.sku));
  });
  return { hits: hits.slice(0, limit), query: q, qty: qty, allHits: hits };
}

export function counterPlaceName(c) {
  if (!c) return "";
  return String(c.name != null ? c.name : c[1] || "").trim();
}

export function counterNamesDeduped(counters) {
  var seen = {};
  var out = [];
  (counters || []).forEach(function (c) {
    var n = counterPlaceName(c);
    if (!n) return;
    var k = n.toLowerCase();
    if (seen[k]) return;
    seen[k] = 1;
    out.push(n);
  });
  return out;
}

/** Pin names first, then other place names; case-insensitive dedupe. */
export function mergePinnedPlaceNames(pinned, names) {
  var seen = {};
  var out = [];
  function add(s) {
    s = String(s || "").trim();
    if (!s) return;
    var k = s.toLowerCase();
    if (seen[k]) return;
    seen[k] = 1;
    out.push(s);
  }
  (pinned || []).forEach(add);
  (names || []).forEach(add);
  return out;
}

/**
 * POS ID token after the first " : " in a place name
 * (e.g. "… : 001" → "001", "… : 054 at Thara Hall…" → "054").
 */
export function placeNamePosId(name) {
  var m = /\s*:\s*([\w.-]+)/.exec(String(name || "").replace(/\s+/g, " ").trim());
  return m ? m[1] : "";
}

/**
 * Compact "From" for packing recent-list line 2.
 * e.g. "MM HOLIDAY Animation at Fashion Hall Siam Paragon : 060 28 Nov - 6 Dec 2026"
 *   → "060 MM HOLIDAY Siam Paragon"
 * "PRESTIGE PRODUCTS : 001" → "001 PRESTIGE PRODUCTS"
 * @param {string} from
 * @param {number} [maxLen]
 */
export function packingShortFrom(from, maxLen) {
  var raw = String(from || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!raw) return "";
  var code = placeNamePosId(raw);
  var head = raw.split(/\s*:\s*/)[0].trim() || raw;
  // Drop trailing event date ranges left in the head (rare)
  head = head
    .replace(/\b\d{1,2}\s+[A-Za-z]{3,9}\s*[-–]\s*\d{1,2}\s+[A-Za-z]{3,9}\s*\d{2,4}\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
  var brand = head;
  var place = "";
  var atParts = head.split(/\s+at\s+/i);
  if (atParts.length > 1) {
    brand = atParts[0].trim();
    place = atParts[atParts.length - 1].trim();
    var pw = place.split(/\s+/).filter(Boolean);
    if (pw.length > 2) place = pw.slice(-2).join(" ");
  }
  brand = brand
    .replace(/\s+(Animation|Pop-?up|Cocktail|Festive|Exhibition|Event)\b.*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
  var parts = [];
  if (code) parts.push(code);
  if (brand) parts.push(brand);
  if (place && place.toLowerCase() !== brand.toLowerCase()) parts.push(place);
  var out = parts.join(" ").trim() || raw;
  var lim = maxLen == null ? 56 : Number(maxLen) || 56;
  if (out.length > lim) out = out.slice(0, lim - 1).replace(/\s+\S*$/, "") + "…";
  return out;
}

/**
 * Count active packing-home filter dimensions (not including text search).
 * @param {{datePreset?:string,fromYmd?:string,toYmd?:string,counter?:string,shipTo?:string,packedBy?:string,status?:string}} filters
 */
export function packingActiveFilterCount(filters) {
  filters = filters || {};
  var n = 0;
  var preset = String(filters.datePreset || "all");
  if (preset && preset !== "all") n++;
  else if (filters.fromYmd || filters.toYmd) n++;
  if (String(filters.counter || "").trim()) n++;
  if (String(filters.shipTo || "").trim()) n++;
  if (String(filters.packedBy || "").trim()) n++;
  if (String(filters.status || "all") !== "all") n++;
  return n;
}

/**
 * Chips for the active-filter strip under search.
 * @returns {{key:string,label:string}[]}
 */
export function packingActiveFilterChips(filters) {
  filters = filters || {};
  var chips = [];
  var preset = String(filters.datePreset || "all");
  if (preset === "today") chips.push({ key: "date", label: "วันนี้ · Today" });
  else if (preset === "yesterday") chips.push({ key: "date", label: "เมื่อวาน · Yesterday" });
  else if (preset === "last7") chips.push({ key: "date", label: "7 วัน · Last 7" });
  else if (preset === "custom") {
    var a = String(filters.fromYmd || "");
    var b = String(filters.toYmd || "");
    chips.push({
      key: "date",
      label: a || b ? (a || "…") + " → " + (b || "…") : "กำหนดเอง · Custom",
    });
  } else if (filters.fromYmd || filters.toYmd) {
    chips.push({
      key: "date",
      label: String(filters.fromYmd || "…") + " → " + String(filters.toYmd || "…"),
    });
  }
  if (String(filters.counter || "").trim()) {
    chips.push({
      key: "counter",
      label: packingShortFrom(filters.counter) || String(filters.counter).trim(),
    });
  }
  if (String(filters.shipTo || "").trim()) {
    chips.push({ key: "shipTo", label: String(filters.shipTo).trim() });
  }
  if (String(filters.packedBy || "").trim()) {
    chips.push({ key: "packedBy", label: String(filters.packedBy).trim() });
  }
  var st = String(filters.status || "all");
  if (st === "open") chips.push({ key: "status", label: "เปิด · Open" });
  else if (st === "closed") chips.push({ key: "status", label: "ปิด · Closed" });
  return chips;
}

/**
 * Clear one chip key from a filters object (immutable-ish copy).
 * @param {object} filters
 * @param {string} key - date|counter|shipTo|packedBy|status
 */
export function packingClearFilterKey(filters, key) {
  var next = Object.assign({}, filters || {});
  if (key === "date") {
    next.datePreset = "all";
    next.fromYmd = "";
    next.toYmd = "";
  } else if (key === "counter") next.counter = "";
  else if (key === "shipTo") next.shipTo = "";
  else if (key === "packedBy") next.packedBy = "";
  else if (key === "status") next.status = "all";
  return next;
}

var PACKING_LIST_ROW_WHEN_FMT = null;
function packingListRowWhenFmt() {
  if (PACKING_LIST_ROW_WHEN_FMT !== null) return PACKING_LIST_ROW_WHEN_FMT;
  try {
    PACKING_LIST_ROW_WHEN_FMT = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Bangkok",
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  } catch (e) {
    PACKING_LIST_ROW_WHEN_FMT = false;
  }
  return PACKING_LIST_ROW_WHEN_FMT || null;
}

/** Format box timestamp for dense list: dd/MM HH:mm (Bangkok when possible). */
export function packingListRowWhen(box) {
  var ms = packingBoxCreatedMs(box);
  if (!ms && box) {
    var raw = String(box.closed || box.created || "").trim();
    if (raw) {
      // Already display-ish: keep dd/MM and time if present
      var m = /^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{1,2}):(\d{2})/.exec(raw);
      if (m) return m[1] + "/" + m[2] + " " + String(m[4]).padStart(2, "0") + ":" + m[5];
      return raw.slice(0, 16);
    }
    return "";
  }
  if (!ms) return "";
  try {
    var fmt = packingListRowWhenFmt();
    if (!fmt) throw new Error("no fmt");
    var parts = fmt.formatToParts(new Date(ms));
    var get = function (t) {
      for (var i = 0; i < parts.length; i++) if (parts[i].type === t) return parts[i].value;
      return "";
    };
    return get("day") + "/" + get("month") + " " + get("hour") + ":" + get("minute");
  } catch (e) {
    var d = new Date(ms);
    var dd = String(d.getDate()).padStart(2, "0");
    var mm = String(d.getMonth() + 1).padStart(2, "0");
    var hh = String(d.getHours()).padStart(2, "0");
    var mi = String(d.getMinutes()).padStart(2, "0");
    return dd + "/" + mm + " " + hh + ":" + mi;
  }
}

/**
 * Soft-match a POS export report name to a counter pick-list entry.
 * Exact match wins; else a single candidate whose name equals the report
 * or starts with it / strips " : <id>" (and optional location suffix)
 * (e.g. report "PRESTIGE PRODUCTS" → "PRESTIGE PRODUCTS : 001",
 * "Kilian Paris Cocktail & Festive Pop-up" → full pinned 054 name).
 * Ambiguous → "".
 */
export function suggestCounterFromReportName(reportName, candidates) {
  var rn = String(reportName || "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  if (!rn) return "";
  var list = candidates || [];
  var i;
  for (i = 0; i < list.length; i++) {
    var exact = String(list[i] || "")
      .replace(/\s+/g, " ")
      .trim();
    if (exact.toLowerCase() === rn) return exact;
  }
  var hits = [];
  for (i = 0; i < list.length; i++) {
    var c = String(list[i] || "")
      .replace(/\s+/g, " ")
      .trim();
    if (!c) continue;
    var cl = c.toLowerCase();
    // Trailing " : id" or " : id at … (dates)" mid-name POS labels
    var base = cl.replace(/\s*:\s*[\w.-]+(?:\s+.*)?$/, "").trim();
    if (base === rn || cl.indexOf(rn) === 0) hits.push(c);
  }
  if (hits.length === 1) return hits[0];
  return "";
}

/** Case-insensitive trim match against a closed-counter hide list. */
export function isClosedPlaceName(name, closed) {
  var k = String(name || "")
    .trim()
    .toLowerCase();
  if (!k) return false;
  return (closed || []).some(function (s) {
    return (
      String(s || "")
        .trim()
        .toLowerCase() === k
    );
  });
}

/**
 * Drop closed counters from a place-name list (case-insensitive, trim).
 * Also drops "CODE · Name" labels whose place name is closed.
 */
export function filterClosedPlaceNames(names, closed) {
  if (!closed || !closed.length) return (names || []).slice();
  return (names || []).filter(function (raw) {
    var s = String(raw || "").trim();
    if (!s) return false;
    if (isClosedPlaceName(s, closed)) return false;
    var place = stripPlaceListLabel(s);
    if (place !== s && isClosedPlaceName(place, closed)) return false;
    return true;
  });
}

/**
 * Seed for Counter check: keep current from if open; else first available; else "".
 */
export function pickOpenPlaceSeed(currentFrom, closed, available) {
  var cur = String(currentFrom || "").trim();
  if (cur && !isClosedPlaceName(cur, closed)) return cur;
  var open = filterClosedPlaceNames(available || [], closed);
  return open.length ? String(open[0]).trim() : "";
}

/** Strip legacy datalist values like "ICON-ADP · ICONSIAM - NICHE ADP" → place name only. */
export function stripPlaceListLabel(s) {
  s = String(s || "").trim();
  var m = /^[A-Za-z0-9][A-Za-z0-9\-]{2,24}\s*·\s*(.+)$/.exec(s);
  return m ? m[1].trim() : s;
}

/**
 * Packing lookup decision after type filter.
 * Multi-SKU hits always require a picker (never auto-pick from "already in box").
 */
export function packingLookupAction(hitCount) {
  var n = Number(hitCount) || 0;
  if (n === 1) return "add";
  if (n > 1) return "pick";
  return "miss";
}

/**
 * Display order for packing box lines: highest `touched` first; for equal/missing
 * touched, later array index first (reverse saved order). Does not mutate input.
 */
export function sortPackingLinesForDisplay(lines) {
  return (lines || [])
    .map(function (l, i) {
      return { l: l, i: i };
    })
    .sort(function (a, b) {
      var ta = Number(a.l && a.l.touched) || 0;
      var tb = Number(b.l && b.l.touched) || 0;
      if (ta !== tb) return tb - ta;
      return b.i - a.i;
    })
    .map(function (x) {
      return x.l;
    });
}

export var PK_BIG_QTY = 20;

export function packingIsBigQty(qty, threshold) {
  var lim = threshold == null ? PK_BIG_QTY : threshold;
  return Number(qty) > lim;
}

/** Summarize packing lines by type bucket (lines + pieces). */
export function packingTypeSummary(lines, bucketFn) {
  bucketFn = bucketFn || rowTypeBucket;
  var out = {
    STOCK: { lines: 0, qty: 0 },
    TESTER: { lines: 0, qty: 0 },
    GWPS: { lines: 0, qty: 0 },
    OTH: { lines: 0, qty: 0 },
    totalLines: 0,
    totalQty: 0,
  };
  (lines || []).forEach(function (l) {
    var q = Number(l.qty) || 0;
    if (q <= 0) return;
    out.totalLines++;
    out.totalQty += q;
    var b = bucketFn(l);
    if (!out[b]) out[b] = { lines: 0, qty: 0 };
    out[b].lines++;
    out[b].qty += q;
  });
  return out;
}

export function packingBigQtyLines(lines, threshold) {
  var lim = threshold == null ? PK_BIG_QTY : threshold;
  return (lines || []).filter(function (l) {
    return (Number(l.qty) || 0) >= lim;
  });
}

/** Status keys for packing review-before-print / review-before-save sheet. */
export var PACKING_REVIEW_STATUS_DEFS = [
  { id: "ALL", th: "ทั้งหมด", en: "All" },
  { id: "packed", th: "แพ็คแล้ว", en: "Packed" },
  { id: "notPacked", th: "ยังไม่แพ็ค", en: "Not packed" },
  { id: "partial", th: "แพ็คบางส่วน", en: "Partial" },
  { id: "mismatch", th: "ต่างกับ POS", en: "Mismatch" },
  { id: "bigQty", th: "จำนวนมาก", en: "Big qty" },
];

export function packingReviewStatusLabel(status) {
  var s = String(status || "ALL").trim();
  for (var i = 0; i < PACKING_REVIEW_STATUS_DEFS.length; i++) {
    if (PACKING_REVIEW_STATUS_DEFS[i].id === s) {
      return (
        PACKING_REVIEW_STATUS_DEFS[i].th +
        " · " +
        PACKING_REVIEW_STATUS_DEFS[i].en
      );
    }
  }
  return PACKING_REVIEW_STATUS_DEFS[0].th + " · " + PACKING_REVIEW_STATUS_DEFS[0].en;
}

export function normalizePackingReviewTypeCat(v) {
  var t = String(v || "ALL")
    .trim()
    .toUpperCase();
  if (t === "OTHER") t = "OTH";
  if (["ALL", "STOCK", "TESTER", "GWPS", "OTH"].indexOf(t) < 0) return "ALL";
  return t;
}

export function normalizePackingReviewStatusCat(v) {
  var s = String(v || "ALL").trim();
  if (!s || /^all$/i.test(s)) return "ALL";
  if (s === "NOT_PACKED" || s === "not_packed" || s === "leftover") s = "notPacked";
  if (s === "BIG" || s === "big" || s === "BIG_QTY") s = "bigQty";
  if (s === "MISS" || s === "over" || s === "missing") s = "mismatch";
  var ok = ["ALL", "packed", "notPacked", "partial", "mismatch", "bigQty"];
  return ok.indexOf(s) >= 0 ? s : "ALL";
}

/**
 * Unified SKU rows for packing review sheet (print/save summary).
 * Union of packed box lines, SOH leftovers, and POS mismatches.
 * Does not mutate packing lines or print/QR payloads.
 *
 * @param {Array} lines
 * @param {object|null} sohMap
 * @param {{ bucketFn?: Function, bigQtyThreshold?: number }} [opts]
 */
export function buildPackingReviewRows(lines, sohMap, opts) {
  opts = opts || {};
  var bucketFn = opts.bucketFn || rowTypeBucket;
  var bigLim = opts.bigQtyThreshold == null ? PK_BIG_QTY : opts.bigQtyThreshold;
  var packedMap = packingSkuQtyMap(lines);
  var byKey = {};

  function touch(sku) {
    sku = String(sku || "")
      .trim()
      .toUpperCase();
    if (!sku) return null;
    if (!byKey[sku]) {
      var sohEnt = sohMap && sohMap[sku];
      byKey[sku] = {
        rowKey: sku,
        sku: sku,
        desc: (sohEnt && sohEnt.desc) || "",
        barcode: (sohEnt && sohEnt.barcode) || "",
        brand: "",
        group: (sohEnt && sohEnt.group) || "",
        packed: Number(packedMap[sku]) || 0,
        soh: sohEnt ? Number(sohEnt.qty) || 0 : 0,
        left: 0,
        type: "STOCK",
        statuses: [],
        warn: "",
        notInMaster: false,
      };
    }
    return byKey[sku];
  }

  (lines || []).forEach(function (l, idx) {
    if (!l) return;
    if (packingLineIsNotInMaster(l)) {
      var q = Number(l.qty) || 0;
      if (!(q > 0)) return;
      var nimKey = counterCheckLineKey(l) || "__NIM__:IDX:" + idx;
      if (!byKey[nimKey]) {
        byKey[nimKey] = {
          rowKey: nimKey,
          sku: "-",
          desc: "",
          barcode: "",
          brand: "",
          group: "",
          packed: 0,
          soh: 0,
          left: 0,
          type: "OTH",
          statuses: [],
          warn: "NOT IN MASTER",
          notInMaster: true,
        };
      }
      var nr = byKey[nimKey];
      nr.packed += q;
      if (l.desc && !nr.desc) nr.desc = String(l.desc);
      var nbc = l.barcode || l.ean || "";
      if (nbc && !nr.barcode) nr.barcode = String(nbc);
      if (l.brand && !nr.brand) nr.brand = String(l.brand);
      if ((l.group || l.Group) && !nr.group) nr.group = String(l.group || l.Group);
      return;
    }
    var sku = String((l && l.sku) || "")
      .trim()
      .toUpperCase();
    if (!sku) return;
    if (!(Number(l.qty) > 0) && !(Number(packedMap[sku]) > 0)) return;
    var r = touch(sku);
    if (!r) return;
    if (l.desc) r.desc = String(l.desc);
    var bc = l.barcode || l.ean || "";
    if (bc && !r.barcode) r.barcode = String(bc);
    if (l.brand && !r.brand) r.brand = String(l.brand);
    if ((l.group || l.Group) && !r.group) r.group = String(l.group || l.Group);
  });

  if (sohMap) {
    Object.keys(sohMap).forEach(function (sku) {
      var soh = Number(sohMap[sku].qty) || 0;
      var p = Number(packedMap[sku]) || 0;
      if (soh > 0 && p < soh) touch(sku);
    });
    packingSohMismatches(lines, sohMap).forEach(function (m) {
      var r = touch(m.sku);
      if (!r) return;
      if (m.desc && !r.desc) r.desc = String(m.desc);
      if (m.warn) r.warn = String(m.warn);
      r.packed = Number(m.packed) || r.packed;
      r.soh = Number(m.soh) || 0;
    });
  }

  return Object.keys(byKey)
    .map(function (key) {
      var r = byKey[key];
      if (!r.notInMaster) {
        r.packed = Number(packedMap[key]) || r.packed || 0;
        if (sohMap && sohMap[key]) r.soh = Number(sohMap[key].qty) || 0;
      } else {
        r.soh = 0;
      }
      r.left = Math.max(0, (Number(r.soh) || 0) - (Number(r.packed) || 0));
      var t = String(bucketFn(r) || (r.notInMaster ? "OTH" : "STOCK")).toUpperCase();
      if (t === "OTHER") t = "OTH";
      r.type = t;
      var st = [];
      if (r.packed > 0) st.push("packed");
      if (r.soh > 0 && r.packed === 0) st.push("notPacked");
      if (r.packed > 0 && r.soh > 0 && r.packed < r.soh) st.push("partial");
      if (sohMap && (r.packed > r.soh || (r.packed > 0 && r.soh === 0))) {
        st.push("mismatch");
      }
      if (r.packed >= bigLim) st.push("bigQty");
      var seen = {};
      r.statuses = st.filter(function (s) {
        if (seen[s]) return false;
        seen[s] = 1;
        return true;
      });
      return r;
    })
    .sort(function (a, b) {
      return (
        a.sku.localeCompare(b.sku) ||
        String(a.barcode || "").localeCompare(String(b.barcode || "")) ||
        String(a.desc || "").localeCompare(String(b.desc || ""))
      );
    });
}

/** Filter review rows by typeCat / statusCat / query (view-only). */
export function filterPackingReviewRows(rows, opts) {
  opts = opts || {};
  var tc = normalizePackingReviewTypeCat(opts.typeCat);
  var sc = normalizePackingReviewStatusCat(opts.statusCat);
  var q = String(opts.query != null ? opts.query : opts.q || "").trim();
  return (rows || []).filter(function (r) {
    if (tc !== "ALL") {
      var t = String(r.type || rowTypeBucket(r) || "").toUpperCase();
      if (t === "OTHER") t = "OTH";
      if (t !== tc) return false;
    }
    if (sc !== "ALL") {
      var sts = r.statuses || [];
      if (sts.indexOf(sc) < 0) return false;
    }
    if (!q) return true;
    var hay =
      String(r.sku || "") +
      " " +
      String(r.barcode || "") +
      " " +
      String(r.desc || "") +
      " " +
      String(r.brand || "");
    return textMatchesQuery(hay, q);
  });
}

function packingReviewRowPcs(r) {
  var p = Number(r && r.packed) || 0;
  if (p > 0) return p;
  return Number(r && r.left) || 0;
}

/** Type chip counts (sku + display pcs) over review rows. */
export function packingReviewTypeCounts(rows) {
  var out = {
    ALL: { sku: 0, qty: 0 },
    STOCK: { sku: 0, qty: 0 },
    TESTER: { sku: 0, qty: 0 },
    GWPS: { sku: 0, qty: 0 },
    OTH: { sku: 0, qty: 0 },
  };
  (rows || []).forEach(function (r) {
    if (!r) return;
    var pcs = packingReviewRowPcs(r);
    out.ALL.sku++;
    out.ALL.qty += pcs;
    var t = String(r.type || rowTypeBucket(r) || "STOCK").toUpperCase();
    if (t === "OTHER") t = "OTH";
    if (!out[t]) t = "OTH";
    out[t].sku++;
    out[t].qty += pcs;
  });
  return out;
}

/** Status chip counts over review rows. */
export function packingReviewStatusCounts(rows) {
  var out = {
    ALL: { sku: 0, qty: 0 },
    packed: { sku: 0, qty: 0 },
    notPacked: { sku: 0, qty: 0 },
    partial: { sku: 0, qty: 0 },
    mismatch: { sku: 0, qty: 0 },
    bigQty: { sku: 0, qty: 0 },
  };
  (rows || []).forEach(function (r) {
    if (!r) return;
    var pcs = packingReviewRowPcs(r);
    out.ALL.sku++;
    out.ALL.qty += pcs;
    (r.statuses || []).forEach(function (s) {
      if (!out[s]) return;
      out[s].sku++;
      out[s].qty += pcs;
    });
  });
  return out;
}

/** Totals for the currently filtered review list. */
export function packingReviewFilterTotals(rows) {
  var sku = 0;
  var packed = 0;
  var soh = 0;
  var left = 0;
  (rows || []).forEach(function (r) {
    sku++;
    packed += Number(r.packed) || 0;
    soh += Number(r.soh) || 0;
    left += Number(r.left) || 0;
  });
  return { sku: sku, packed: packed, soh: soh, left: left };
}

/** Sort pick candidates: SKUs already in the box first, then original order. */
export function sortPickRowsInBoxFirst(rows, inBoxSkuSet) {
  var set = inBoxSkuSet || {};
  return (rows || [])
    .map(function (r, i) {
      return { r: r, i: i, in: !!set[String(r.sku || "").toUpperCase()] };
    })
    .sort(function (a, b) {
      if (a.in !== b.in) return a.in ? -1 : 1;
      return a.i - b.i;
    })
    .map(function (x) {
      return x.r;
    });
}

/**
 * Compute undo result for one add.
 * @returns {{ remove: boolean, nextQty: number }}
 */
export function packingUndoResult(prevQty, addedQty, created) {
  var add = Math.max(1, Math.round(Number(addedQty) || 1));
  var next = Math.max(0, (Number(prevQty) || 0) - add);
  return { remove: next <= 0, nextQty: next };
}

export function typeBucketLabel(bucket) {
  var b = String(bucket || "").toUpperCase();
  if (b === "TESTER") return "Tester";
  if (b === "GWPS") return "GWPs";
  if (b === "OTH") return "OTH";
  if (b === "STOCK") return "Stock";
  return b || "Stock";
}

/**
 * Info-tab "Back to list" state.
 * Keep a list when opening a result from 2+ candidates (search multi, suggestions, recent).
 */
export function infoBackListDecision(hits, opts) {
  opts = opts || {};
  var list = (hits || []).filter(Boolean);
  if (list.length > 1) {
    return {
      showBack: true,
      action: "list",
      hits: list,
      q: opts.q != null ? String(opts.q) : "",
      typeCat: opts.typeCat || "ALL",
    };
  }
  return { showBack: false, action: "search", hits: null, q: "", typeCat: opts.typeCat || "ALL" };
}

export function filterRowsByType(rows, typeCat, bucketFn) {
  bucketFn = bucketFn || rowTypeBucket;
  if (!typeCat || typeCat === "ALL") return rows ? rows.slice() : [];
  return (rows || []).filter(function (r) {
    return bucketFn(r) === typeCat;
  });
}

/**
 * Filter smartSearch hits by Info/Packing type chip (ALL/STOCK/TESTER/GWPS/OTH).
 * Hits carry sku/desc/group — same shape rowTypeBucket expects.
 */
export function smartSearchFilterByType(hits, typeCat, bucketFn) {
  return filterRowsByType(hits, typeCat, bucketFn);
}

/** Full barcode / EAN shape (USB scan or 8–14 digit paste). */
export function isBarcodeShapedQuery(q) {
  return /^\d{8,14}$/.test(String(q || "").trim());
}

/** @deprecated use isBarcodeShapedQuery — kept for callers/tests */
export function isCodeLikeSearchQuery(q) {
  return isBarcodeShapedQuery(q);
}

/**
 * Info Enter: open a suggestion only if the user arrow-navigated, or the top
 * hit is an exact SKU/barcode. Never fuzzy-open a suggestion on Enter.
 */
export function infoAllowEnterSuggestion(opts) {
  opts = opts || {};
  if (opts.userNavigated && opts.hasHighlight) return true;
  if (opts.topIsExactId) return true;
  return false;
}

export function countByType(rows, bucketFn) {
  bucketFn = bucketFn || rowTypeBucket;
  var out = { ALL: 0, STOCK: 0, TESTER: 0, GWPS: 0, OTH: 0 };
  (rows || []).forEach(function (r) {
    var b = bucketFn(r);
    out.ALL++;
    if (out[b] != null) out[b]++;
  });
  return out;
}

/** Strip leading Excel/POS apostrophe ticks from codes. */
export function stripLeadingTick(s) {
  return String(s == null ? "" : s)
    .replace(/^['\u2018\u2019]+/, "")
    .trim();
}

function sohNormHeader(h) {
  return String(h || "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** True when a header cell is a barcode/EAN column (must never bind as SKU). */
function sohHeaderLooksLikeBarcode(h) {
  var n = sohNormHeader(h);
  return /barcode|bar code|\bean\b|บาร์โค้ด|รหัสบาร์โค้ด/.test(n);
}

/**
 * Detect POS inventory header row (Thai + English POS2U).
 * Joined cells are already sohNormHeader()'d and "|"-joined.
 */
function sohIsInventoryHeaderJoined(joined) {
  var j = String(joined || "");
  var hasSku = /รหัสสินค้า|barcode|\bsku\b|item id/.test(j);
  var hasQty = /จำนวน|qty|quantity|soh|on hand/.test(j);
  return hasSku && hasQty;
}

var POS_SOH_HEADERS = {
  // "item id" before loose "code" — and barcode headers are excluded in the matcher.
  sku: [
    "รหัสสินค้า",
    "sku",
    "item id",
    "itemid",
    "itemno",
    "item no",
    "item number",
    "itemcode",
    "code",
  ],
  barcode: ["รหัสบาร์โค้ด", "barcode", "ean", "ean code", "bar code", "บาร์โค้ด"],
  desc: ["ชื่อสินค้า", "description", "item name", "name", "desc", "สินค้า"],
  qty: [
    "จำนวนสินค้าคงเหลือ",
    "quantity balance",
    "qty",
    "quantity",
    "soh",
    "on hand",
    "จำนวนคงเหลือ",
    "จำนวน",
  ],
};

function sohHeaderMatchesAliases(h, aliases, opts) {
  opts = opts || {};
  var n = sohNormHeader(h);
  if (!n) return false;
  if (opts.excludeBarcode && sohHeaderLooksLikeBarcode(n)) return false;
  return (aliases || []).some(function (a) {
    var al = sohNormHeader(a);
    return !!al && (n === al || n.indexOf(al) >= 0);
  });
}

function guessPosSohMap(header) {
  var map = {};
  var used = {};
  Object.keys(POS_SOH_HEADERS).forEach(function (k) {
    for (var i = 0; i < header.length; i++) {
      if (used[i]) continue;
      if (
        sohHeaderMatchesAliases(header[i], POS_SOH_HEADERS[k], {
          excludeBarcode: k === "sku",
        })
      ) {
        map[k] = i;
        used[i] = 1;
        return;
      }
    }
  });
  return map;
}

/**
 * Pull report title + as-of from POS inventory export.
 * Title row often: "รายงานสินค้าคงคลัง : <place> <dd/mm/yyyy>"
 * Timestamp cell (col E): "dd/mm/yyyy HH:MM"
 */
export function extractPosSohMeta(titleRow, timestampCell) {
  var cells = Array.isArray(titleRow) ? titleRow : [titleRow];
  var title = "";
  var i;
  for (i = 0; i < cells.length; i++) {
    var t = String(cells[i] == null ? "" : cells[i]).replace(/\s+/g, " ").trim();
    if (t) {
      title = t;
      break;
    }
  }
  var asOf = String(timestampCell == null ? "" : timestampCell)
    .replace(/\s+/g, " ")
    .trim();
  if (!asOf) {
    var m = /(\d{1,2}\/\d{1,2}\/\d{2,4}(?:\s+\d{1,2}:\d{2})?)\s*$/.exec(title);
    if (m) asOf = m[1];
  }
  var reportName = title
    .replace(/^รายงานสินค้าคงคลัง\s*[:：]\s*/i, "")
    .replace(/\s+\d{1,2}\/\d{1,2}\/\d{2,4}(?:\s+\d{1,2}:\d{2})?\s*$/, "")
    .trim();
  return { title: title, reportName: reportName, asOf: asOf };
}

/**
 * Parse POS inventory summary AOA (xlsx / html table rows).
 * Stores ONLY qty !== 0. Match key is SKU (barcodes may duplicate).
 */
export function parsePosInventoryAoa(aoa, fileName) {
  var rows = aoa || [];
  var headerI = -1;
  var i;
  for (i = 0; i < Math.min(rows.length, 12); i++) {
    var joined = (rows[i] || []).map(sohNormHeader).join("|");
    if (sohIsInventoryHeaderJoined(joined)) {
      headerI = i;
      break;
    }
  }
  if (headerI < 0) {
    return {
      ok: false,
      error: "ไม่พบแถวหัวตาราง SKU/จำนวน",
      fileName: fileName || "",
      title: "",
      reportName: "",
      asOf: "",
      rows: [],
      skuCount: 0,
      pcs: 0,
    };
  }
  var header = (rows[headerI] || []).map(function (h) {
    return String(h || "")
      .replace(/\s+/g, " ")
      .trim();
  });
  var titleRow = headerI > 0 ? rows[0] || [] : [];
  var meta = extractPosSohMeta(titleRow, titleRow[4]);
  var map = guessPosSohMap(header);
  var out = [];
  var pcs = 0;
  var zeroSkipped = 0;
  var noSku = 0;
  for (i = headerI + 1; i < rows.length; i++) {
    var r = rows[i] || [];
    function cell(k) {
      return map[k] == null ? "" : stripLeadingTick(r[map[k]]);
    }
    var sku = cell("sku");
    var barcode = cell("barcode");
    var desc = cell("desc");
    var qtyS = cell("qty");
    var qty = Number(String(qtyS).replace(/,/g, ""));
    if (!sku && !barcode && !desc) continue;
    if (!sku) {
      noSku++;
      continue;
    }
    if (!isFinite(qty)) qty = 0;
    if (qty === 0) {
      zeroSkipped++;
      continue;
    }
    pcs += qty;
    out.push({ sku: sku, barcode: barcode, desc: desc, qty: qty });
  }
  return {
    ok: true,
    fileName: fileName || "",
    title: meta.title,
    reportName: meta.reportName,
    asOf: meta.asOf,
    header: header,
    map: map,
    rows: out,
    skuCount: out.length,
    pcs: pcs,
    zeroSkipped: zeroSkipped,
    noSku: noSku,
  };
}

var SC_SOH_HEADERS = {
  sku: POS_SOH_HEADERS.sku,
  barcode: POS_SOH_HEADERS.barcode,
  brand: ["หมวดหมู่", "brand", "category", "หมวด"],
  desc: POS_SOH_HEADERS.desc,
  qty: POS_SOH_HEADERS.qty,
  avgCost: ["ราคาทุนเฉลี่ย", "avg cost", "average cost", "cost"],
  value: ["มูลค่ารวม", "value", "amount", "มูลค่า", "total"],
};

function guessStockCountSohMap(header) {
  var map = {};
  var used = {};
  Object.keys(SC_SOH_HEADERS).forEach(function (k) {
    for (var i = 0; i < header.length; i++) {
      if (used[i]) continue;
      if (
        sohHeaderMatchesAliases(header[i], SC_SOH_HEADERS[k], {
          excludeBarcode: k === "sku",
        })
      ) {
        map[k] = i;
        used[i] = 1;
        return;
      }
    }
  });
  if (map.batch == null) {
    var bi = detectBatchColumnIndex(header);
    if (bi >= 0) map.batch = bi;
  }
  return map;
}

/**
 * Parse Stock Count POS SOH AOA: drop qty===0 (keep negatives), strip ticks,
 * prefer timestamp cell (row1 col E) as asOf.
 */
export function parseStockCountSohAoa(aoa, fileName) {
  var rows = aoa || [];
  var headerI = -1;
  var i;
  for (i = 0; i < Math.min(rows.length, 12); i++) {
    var joined = (rows[i] || []).map(sohNormHeader).join("|");
    if (sohIsInventoryHeaderJoined(joined)) {
      headerI = i;
      break;
    }
  }
  if (headerI < 0) {
    return {
      ok: false,
      error: "ไม่พบแถวหัวตาราง SKU/จำนวน",
      fileName: fileName || "",
      title: "",
      reportName: "",
      asOf: "",
      rows: [],
      brands: [],
      brandCounts: {},
      header: [],
      map: {},
      skuCount: 0,
      pcs: 0,
      zeroSkipped: 0,
      issues: { noSku: 0, badQty: 0 },
    };
  }
  var header = (rows[headerI] || []).map(function (h) {
    return String(h || "")
      .replace(/\s+/g, " ")
      .trim();
  });
  var titleRow = headerI > 0 ? rows[0] || [] : [];
  var meta = extractPosSohMeta(titleRow, titleRow[4]);
  var map = guessStockCountSohMap(header);
  var out = [];
  var brands = {};
  var pcs = 0;
  var zeroSkipped = 0;
  var issues = { noSku: 0, badQty: 0 };
  for (i = headerI + 1; i < rows.length; i++) {
    var r = rows[i] || [];
    function cell(k) {
      return map[k] == null ? "" : stripLeadingTick(r[map[k]]);
    }
    var sku = cell("sku");
    var barcode = cell("barcode");
    var desc = cell("desc");
    var brand = cell("brand");
    var qtyS = cell("qty");
    var qty = Number(String(qtyS).replace(/,/g, ""));
    if (!sku && !barcode && !desc) continue;
    if (!sku) issues.noSku++;
    if (!isFinite(qty)) {
      qty = 0;
      issues.badQty++;
    }
    if (qty === 0) {
      zeroSkipped++;
      continue;
    }
    if (brand) brands[brand] = (brands[brand] || 0) + 1;
    pcs += qty;
    var row = {
      sku: sku,
      barcode: barcode,
      brand: brand,
      desc: desc,
      qty: qty,
      avgCost: Number(String(cell("avgCost")).replace(/,/g, "")) || 0,
      value: Number(String(cell("value")).replace(/,/g, "")) || 0,
      line: out.length + 1,
    };
    if (map.batch != null) row.batch = cell("batch");
    out.push(row);
  }
  var hasBatchCol = importMapHasBatchColumn(map);
  out = aggregateSohImportRows(out, hasBatchCol);
  pcs = 0;
  out.forEach(function (r) {
    pcs += Number(r.qty) || 0;
  });
  var brandList = Object.keys(brands).sort(function (a, b) {
    return brands[b] - brands[a] || a.localeCompare(b);
  });
  return {
    ok: true,
    fileName: fileName || "",
    title: meta.title,
    reportName: meta.reportName,
    asOf: meta.asOf || "",
    header: header,
    map: map,
    rows: out,
    brands: brandList,
    brandCounts: brands,
    issues: issues,
    headerIndex: headerI,
    skuCount: out.length,
    pcs: pcs,
    zeroSkipped: zeroSkipped,
    // In-memory only (not persisted): full AOA so column remap can rebuild
    rawRows: rows,
  };
}

/**
 * O(1) SOH lookup index by SKU and barcode (uppercased).
 * byBarcode[bc] is always an array (shared EANs may map to several SKUs).
 */
export function buildSohLookupIndex(sohRows) {
  var bySku = Object.create(null);
  var byBarcode = Object.create(null);
  (sohRows || []).forEach(function (r) {
    if (!r) return;
    var sku = String(r.sku || r.SKU || "")
      .trim()
      .toUpperCase();
    var bc = String(r.barcode || r.Barcode || r.ean || r.EAN || "")
      .trim()
      .toUpperCase();
    if (sku && !bySku[sku]) bySku[sku] = r;
    if (bc) {
      if (!byBarcode[bc]) byBarcode[bc] = [];
      byBarcode[bc].push(r);
    }
  });
  return { bySku: bySku, byBarcode: byBarcode };
}

/**
 * Lookup SOH row. When SKU is known, never fall back to barcode
 * (POS-0 SKUs dropped from SOH must not inherit another SKU's qty).
 * Barcode fallback only when sku is empty; unique barcode → that row,
 * shared barcode → null (caller uses picker).
 */
export function findSohInIndex(index, sku, barcode) {
  if (!index) return null;
  var su = String(sku || "")
    .trim()
    .toUpperCase();
  if (su) return index.bySku[su] || null;
  var bu = String(barcode || "")
    .trim()
    .toUpperCase();
  if (!bu) return null;
  var list = index.byBarcode[bu];
  if (!list || !list.length) return null;
  if (list.length === 1) return list[0];
  return null;
}

/**
 * Price Check SOH lookup. Strips leading ticks / whitespace.
 * When sku is non-empty: match by SKU ONLY (null if missing) — never barcode fallback
 * (stock/tester often share one EAN). Barcode fallback only when sku is empty.
 */
export function priceCheckFindSoh(index, sku, barcodes) {
  var su = stripLeadingTick(sku).toUpperCase();
  if (su) return findSohInIndex(index, su, "");
  var list = Array.isArray(barcodes) ? barcodes : barcodes ? [barcodes] : [];
  var i;
  for (i = 0; i < list.length; i++) {
    var bu = stripLeadingTick(list[i]).toUpperCase();
    if (!bu) continue;
    var hit = findSohInIndex(index, "", bu);
    if (hit) return hit;
  }
  return null;
}

/**
 * Build display model for the Price Check SOH row.
 * Returns null when no session SOH is available (caller hides the row).
 */
export function priceCheckSohDisplay(opts) {
  opts = opts || {};
  if (!opts.hasSessionSoh) return null;
  var found = !!opts.sohRow;
  var qty = found ? Number(opts.sohRow.qty) : NaN;
  if (found && !isFinite(qty)) qty = 0;
  var counted = Number(opts.counted);
  if (!isFinite(counted)) counted = 0;
  var sessionNo = String(opts.sessionNo || "").trim();
  var counter = String(opts.counter || "").trim();
  var asOf = String(opts.sohAsOf || "").trim();
  var metaParts = [];
  if (sessionNo) metaParts.push(sessionNo);
  if (counter) metaParts.push(counter);
  if (asOf) metaParts.push("ณ " + asOf);
  return {
    found: found,
    qtyText: found ? String(qty) : "—",
    missingNote: found ? "" : "ไม่อยู่ใน SOH",
    countedText: counted > 0 ? "นับแล้ว " + counted : "",
    metaLine: metaParts.join(" · "),
  };
}

/** Default max age for root Price Check SOH cache (~10 minutes). */
export var ROOT_SOH_CACHE_MAX_AGE_MS = 10 * 60 * 1000;

/**
 * Parse session countDate / created / updated into ms for sorting.
 * Accepts Date, epoch ms, ISO, or D/M/YYYY (Thai sheet style).
 */
export function parseSessionSortMs(v) {
  if (v == null || v === "") return 0;
  if (typeof v === "number" && isFinite(v)) return v;
  if (v instanceof Date) {
    var dt = v.getTime();
    return isFinite(dt) ? dt : 0;
  }
  var s = String(v).trim();
  if (!s) return 0;
  var m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(s);
  if (m) {
    var day = Number(m[1]);
    var mo = Number(m[2]) - 1;
    var y = Number(m[3]);
    if (y < 100) y += 2000;
    var hh = Number(m[4] || 0);
    var mm = Number(m[5] || 0);
    var ss = Number(m[6] || 0);
    var local = new Date(y, mo, day, hh, mm, ss);
    var t = local.getTime();
    return isFinite(t) ? t : 0;
  }
  var parsed = Date.parse(s);
  return isFinite(parsed) ? parsed : 0;
}

/**
 * Most recent non-deleted session that has SOH rows.
 * Sort: countDate (desc), then created/updated (desc), then sessionNo (desc).
 */
export function pickNewestSohSession(sessions) {
  var list = (sessions || []).filter(function (s) {
    if (!s || !s.sessionNo) return false;
    if (s.deleted || s.isDeleted || s.deletedAt) return false;
    var rows = Number(s.sohRows);
    if (isFinite(rows) && rows > 0) return true;
    return !!(s.soh && s.soh.length);
  });
  list.sort(function (a, b) {
    var da = parseSessionSortMs(a.countDate || a.sohAsOf);
    var db = parseSessionSortMs(b.countDate || b.sohAsOf);
    if (db !== da) return db - da;
    var ca =
      parseSessionSortMs(a.createdAt || a.created || a.updated || a.updatedAt) ||
      Number(a.createdAtMs) ||
      0;
    var cb =
      parseSessionSortMs(b.createdAt || b.created || b.updated || b.updatedAt) ||
      Number(b.createdAtMs) ||
      0;
    if (cb !== ca) return cb - ca;
    return String(b.sessionNo || "").localeCompare(String(a.sessionNo || ""));
  });
  return list[0] || null;
}

/** True when savedAt is within maxAgeMs of now (default 10 min). */
export function sohCacheIsFresh(savedAt, now, maxAgeMs) {
  maxAgeMs = maxAgeMs == null ? ROOT_SOH_CACHE_MAX_AGE_MS : maxAgeMs;
  now = now == null ? Date.now() : now;
  var t = Number(savedAt) || 0;
  if (!t) return false;
  return now - t < maxAgeMs;
}

/**
 * Display model for root Price Check SOH line.
 * null → hide; state loading|found|missing.
 */
export function formatRootPriceCheckSoh(opts) {
  opts = opts || {};
  if (opts.loading) {
    return { state: "loading", qty: null, qtyLine: "กำลังโหลดยอด…", metaLine: "" };
  }
  if (!opts.hasSessionSoh) return null;
  var found = !!opts.sohRow;
  var qty = found ? Number(opts.sohRow.qty) : NaN;
  if (found && !isFinite(qty)) qty = 0;
  var sessionNo = String(opts.sessionNo || "").trim();
  var counter = String(opts.counter || "").trim();
  var asOf = String(opts.sohAsOf || "").trim();
  var metaParts = [];
  if (sessionNo) metaParts.push(sessionNo);
  if (counter) metaParts.push(counter);
  if (asOf) metaParts.push("ณ " + asOf);
  return {
    state: found ? "found" : "missing",
    found: found,
    qty: found ? qty : null,
    qtyLine: found ? "คงเหลือ " + qty + " ชิ้น" : "คงเหลือ — (ไม่อยู่ใน SOH)",
    metaLine: metaParts.join(" · "),
  };
}

/**
 * Slim cache payload from api=session response (drop count lines).
 * Always keeps sessionNo + sohAsOf (fallbacks from opts / countDate).
 */
export function slimSessionSohCache(res, fetchedAt, opts) {
  if (!res || !res.ok) return null;
  var soh = res.soh || [];
  if (!soh.length) return null;
  var sess = res.session || {};
  opts = opts || {};
  var sessionNo = String(sess.sessionNo || opts.sessionNo || "").trim();
  var sohAsOf = String(
    sess.sohAsOf || sess.countDate || opts.sohAsOf || opts.countDate || ""
  ).trim();
  return {
    savedAt: fetchedAt != null ? fetchedAt : Date.now(),
    sessionNo: sessionNo,
    counter: sess.counterName || sess.counterCode || opts.counter || opts.counterName || opts.counterCode || "",
    sohAsOf: sohAsOf,
    soh: soh.map(function (r) {
      return {
        sku: r.sku || r.SKU || "",
        barcode: r.barcode || r.Barcode || r.ean || "",
        qty: Number(r.qty != null ? r.qty : r.Qty) || 0,
        desc: r.desc || r.Description || "",
      };
    }),
  };
}

/**
 * Format SOH as-of for display as dd/MM/yyyy HH:mm.
 * Accepts "2/12/26 10:24", "02/12/2026", ISO, Date, epoch ms.
 * Unparseable → trimmed raw string (or "").
 */
export function formatSohAsOfDisplay(raw) {
  if (raw == null) return "";
  if (raw instanceof Date) {
    var dt = raw.getTime();
    if (!isFinite(dt)) return "";
    return pad2(raw.getDate()) + "/" + pad2(raw.getMonth() + 1) + "/" + raw.getFullYear() +
      " " + pad2(raw.getHours()) + ":" + pad2(raw.getMinutes());
  }
  if (typeof raw === "number" && isFinite(raw)) {
    var dNum = new Date(raw);
    if (!isFinite(dNum.getTime())) return "";
    return formatSohAsOfDisplay(dNum);
  }
  var s = String(raw).trim();
  if (!s) return "";
  var ms = parseSessionSortMs(s);
  if (!ms) return s;
  var d = new Date(ms);
  if (!isFinite(d.getTime())) return s;
  return pad2(d.getDate()) + "/" + pad2(d.getMonth() + 1) + "/" + d.getFullYear() +
    " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
}

function pad2(n) {
  n = Number(n) || 0;
  return (n < 10 ? "0" : "") + n;
}

/**
 * Root footer SOH status line (line 2).
 * loading → กำลังโหลด…; no meta → ยังไม่มีข้อมูล; else ณ <asOf> · <sessionNo>
 */
export function formatRootSohFooterLine(opts) {
  opts = opts || {};
  if (opts.loading) return "ยอดคงเหลือ (SOH) กำลังโหลด…";
  var asOf = String(opts.sohAsOf || "").trim();
  var sessionNo = String(opts.sessionNo || "").trim();
  if (!asOf && !sessionNo) return "ยอดคงเหลือ (SOH) — ยังไม่มีข้อมูล";
  var when = formatSohAsOfDisplay(asOf);
  var parts = ["ยอดคงเหลือ (SOH)"];
  if (when) parts.push("ณ " + when);
  else if (asOf) parts.push("ณ " + asOf);
  if (sessionNo) parts.push(sessionNo);
  return parts.join(" · ");
}

/** Compact whitespace-free code (barcode/SKU token). */
export function compactCode(s) {
  return String(s == null ? "" : s)
    .trim()
    .replace(/\s+/g, "");
}

/**
 * Strip leading zeros from an all-digit string. Non-digit → unchanged compact form.
 * Empty/all-zeros → "0".
 */
export function stripLeadingZerosNumeric(code) {
  var c = compactCode(code);
  if (!c) return "";
  if (!/^\d+$/.test(c)) return c;
  return c.replace(/^0+/, "") || "0";
}

/**
 * Keys to index/lookup a barcode so 11/12/13/14-digit forms match after zero-strip.
 * Never emits stripped keys shorter than 8 digits. Codes longer than 14 digits also
 * get first-13 and last-13 keys (concatenated EANs).
 */
export function barcodeIndexKeys(code) {
  var c = compactCode(code);
  if (!c) return [];
  var u = c.toUpperCase();
  if (u === "NOTFOUND" || u === "NOT_FOUND") return [];
  var out = [];
  var seen = Object.create(null);
  function push(v) {
    v = compactCode(v);
    if (!v) return;
    var k = v.toUpperCase();
    if (seen[k]) return;
    seen[k] = 1;
    out.push(v);
  }
  push(c);
  if (/^\d+$/.test(c)) {
    var stripped = stripLeadingZerosNumeric(c);
    if (stripped.length >= 8) push(stripped);
    if (c.length > 14) {
      push(c.slice(0, 13));
      push(c.slice(-13));
      var a = stripLeadingZerosNumeric(c.slice(0, 13));
      var b = stripLeadingZerosNumeric(c.slice(-13));
      if (a.length >= 8) push(a);
      if (b.length >= 8) push(b);
    }
  }
  return out;
}

/** Alias — same key set for lookup as for indexing. */
export function barcodeLookupKeys(code) {
  return barcodeIndexKeys(code);
}

/** True when token looks like a Prestige SKU (letter + alnum/dash). */
export function isSkuLikeToken(tok) {
  tok = String(tok || "").trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9\-]{3,19}$/.test(tok)) return false;
  if (!/[A-Za-z]/.test(tok)) return false;
  return true;
}

/** True when a candidate looks like a product SKU or barcode (≥8 digits after zero-strip). */
export function isProductCodeCandidate(tok) {
  tok = String(tok || "").trim();
  if (!tok) return false;
  if (isSkuLikeToken(tok)) return true;
  var n = compactCode(tok);
  if (!/^\d+$/.test(n)) return false;
  return stripLeadingZerosNumeric(n).length >= 8;
}

export function hasProductCodeCandidate(candidates) {
  var list = Array.isArray(candidates) ? candidates : [];
  for (var i = 0; i < list.length; i++) {
    if (isProductCodeCandidate(list[i])) return true;
  }
  return false;
}

export function isUrlLikeScan(raw) {
  var t = String(raw || "").trim();
  return /^https?:\/\//i.test(t) || /^[a-z][a-z0-9+.-]*:\/\//i.test(t);
}

/**
 * Root Price Check result pricing mode after the sale ends (RSP may equal Discounted).
 * - ask: both RSP and Discounted are 0/blank → "ask supervisor"
 * - regular: no real discount → show RSP as the big price only
 * - sale: Discounted < RSP and > 0 (and PctOff > 0 when provided)
 * @param {{rsp?:number,disc?:number,pct?:number}|null|undefined} row
 * @returns {"ask"|"regular"|"sale"}
 */
export function priceCheckPriceMode(row) {
  var rsp = Number(row && row.rsp);
  var disc = Number(row && row.disc);
  if (!(rsp > 0) && !(disc > 0)) return "ask";
  // No real discount: disc empty/0 with RSP, or disc >= RSP, or PctOff <= 0
  if (!(disc > 0) || !(rsp > 0) || !(disc < rsp)) return "regular";
  var pct = row && row.pct;
  if (pct !== "" && pct != null && typeof pct !== "undefined") {
    var p = Number(pct);
    if (isFinite(p)) {
      if (p > 1) p = p / 100;
      if (p <= 0) return "regular";
    }
  }
  return "sale";
}

/** Amount to show as the big price (฿). 0 when ask. */
export function priceCheckPrimaryAmount(row) {
  var mode = priceCheckPriceMode(row);
  var rsp = Number(row && row.rsp) || 0;
  var disc = Number(row && row.disc) || 0;
  if (mode === "sale") return disc;
  if (mode === "regular") return rsp > 0 ? rsp : disc;
  return 0;
}

/**
 * Close matches for not-found: SKU prefix + barcode edit-distance
 * (≤1, or ≤2 when query digits length ≥12). Returns unique rows, max `limit` (default 5).
 */
export function priceCheckCloseMatches(query, catalog, opts) {
  opts = opts || {};
  var limit = opts.limit == null ? 5 : Math.max(1, Number(opts.limit) || 5);
  var q = String(query || "").trim();
  if (!q || !catalog || !catalog.length) return [];
  var qn = compactCode(q).toUpperCase();
  var qDigits = /^\d+$/.test(qn) ? stripLeadingZerosNumeric(qn) : "";
  var maxDist = qDigits && qDigits.length >= 12 ? 2 : 1;
  var hits = [];
  var seen = Object.create(null);
  function push(row, rank, field, value) {
    if (!row) return;
    var id = String(row.sku || "").toUpperCase() || String(value || "").toUpperCase();
    if (!id || seen[id]) return;
    seen[id] = 1;
    hits.push({ row: row, rank: rank, field: field, value: value });
  }
  var i, j;
  for (i = 0; i < catalog.length; i++) {
    var row = catalog[i];
    var skuU = String(row.sku || "")
      .trim()
      .toUpperCase();
    if (skuU && qn && skuU.indexOf(qn) === 0) push(row, 0, "sku", row.sku);
  }
  for (i = 0; i < catalog.length; i++) {
    row = catalog[i];
    var bcs = [];
    if (Array.isArray(row.eans)) bcs = row.eans.slice();
    if (row.barcode) bcs.push(row.barcode);
    if (row.all) bcs = bcs.concat(String(row.all).split(","));
    for (j = 0; j < bcs.length; j++) {
      var bc = compactCode(bcs[j]);
      if (!bc || !/^\d/.test(bc)) continue;
      var keys = barcodeIndexKeys(bc);
      var k;
      for (k = 0; k < keys.length; k++) {
        var ku = keys[k].toUpperCase();
        var against = qDigits || qn;
        if (!against) continue;
        var dist = editDistance(ku, against);
        if (dist <= maxDist) {
          push(row, 1 + dist, "bc", bcs[j]);
          break;
        }
        // Also compare stripped forms
        if (/^\d+$/.test(ku) && qDigits) {
          var ks = stripLeadingZerosNumeric(ku);
          if (ks.length >= 8) {
            dist = editDistance(ks, qDigits);
            if (dist <= maxDist) {
              push(row, 1 + dist, "bc", bcs[j]);
              break;
            }
          }
        }
      }
    }
  }
  hits.sort(function (a, b) {
    return a.rank - b.rank || String(a.row.sku || "").localeCompare(String(b.row.sku || ""));
  });
  return hits.slice(0, limit).map(function (h) {
    return h.row;
  });
}

/**
 * Unpack product-info Item Master catalog AOA row.
 * Layout: sku, brand, line, desc, group, cat, av, ean1, ean2, ean3
 */
export function unpackItemMasterRow(a) {
  a = a || [];
  var eans = [];
  [a[7], a[8], a[9]].forEach(function (e) {
    e = String(e == null ? "" : e).trim();
    if (e && eans.indexOf(e) < 0) eans.push(e);
  });
  return {
    sku: String(a[0] || ""),
    brand: a[1] || "",
    line: a[2] || "",
    desc: a[3] || "",
    group: a[4] || "",
    cat: a[5] || "",
    av: a[6] || "",
    eans: eans,
  };
}

/** Build O(1) Item Master index (SKU + barcodeIndexKeys). */
export function buildItemMasterIndex(rows) {
  var byKey = Object.create(null);
  var list = [];
  (rows || []).forEach(function (raw) {
    var row = Array.isArray(raw) ? unpackItemMasterRow(raw) : raw;
    if (!row || (!row.sku && !(row.eans && row.eans.length))) return;
    var type = itemTypeBucket(row.sku, row.desc, row.group, "");
    var display = {
      sku: row.sku || "",
      brand: row.brand || "",
      name: row.desc || "",
      desc: row.desc || "",
      size: row.line || row.cat || "",
      barcode: (row.eans && row.eans[0]) || "",
      all: (row.eans || []).join(","),
      eans: row.eans || [],
      group: row.group || "",
      cat: row.cat || "",
      av: row.av || "",
      type: type,
      rsp: 0,
      disc: 0,
      fromMaster: true,
    };
    list.push(display);
    function add(k) {
      k = compactCode(k).toUpperCase();
      if (!k || k === "NOTFOUND" || k === "NOT_FOUND") return;
      if (!byKey[k]) byKey[k] = display;
    }
    add(display.sku);
    (display.eans || []).forEach(function (e) {
      barcodeIndexKeys(e).forEach(add);
    });
  });
  return { byKey: byKey, rows: list };
}

export function findInItemMasterIndex(index, code) {
  if (!index || !index.byKey) return null;
  var c = compactCode(code);
  if (!c) return null;
  var hit = index.byKey[c.toUpperCase()];
  if (hit) return hit;
  var keys = barcodeLookupKeys(c);
  var i;
  for (i = 0; i < keys.length; i++) {
    hit = index.byKey[keys[i].toUpperCase()];
    if (hit) return hit;
  }
  return null;
}

/** TTL helper for Item Master localStorage cache. Default 6h. */
export var ITEM_MASTER_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
export function itemMasterCacheIsFresh(savedAt, now, ttlMs) {
  ttlMs = ttlMs == null ? ITEM_MASTER_CACHE_TTL_MS : ttlMs;
  now = now == null ? Date.now() : now;
  var t = Number(savedAt) || 0;
  if (!t) return false;
  return now - t < ttlMs;
}

/**
 * Stable aggregate / UI key for a stock-count event line.
 * Prefer SKU, else scanned code, else barcode (NOT IN MASTER rows often
 * have empty sku + barcode filled only on scanned).
 */
export function stockCountLineKey(line) {
  return String(
    (line && (line.sku || line.scanned || line.barcode)) || ""
  )
    .trim()
    .toUpperCase();
}

/**
 * Code shown on the count row (display only).
 * Prefer SKU, else full scanned (not truncated barcode), else barcode, else key.
 * Edit/void lookup must use the exact net map key, not this string.
 */
export function stockCountRowCode(entry, key) {
  var sku = String((entry && entry.sku) || "").trim();
  if (sku) return sku;
  var scanned = String((entry && entry.scanned) || "").trim();
  if (scanned) return scanned;
  var bc = String((entry && entry.barcode) || "").trim();
  if (bc) return bc;
  return String(key || "").trim();
}

/**
 * Barcode to store on a NOT IN MASTER accept.
 * Prefer an explicit barcode; else the cleaned scan when it looks like a code.
 */
export function stockCountNotInMasterBarcode(raw, explicit) {
  var ex = String(explicit == null ? "" : explicit).trim();
  if (ex) return ex;
  var s = String(raw == null ? "" : raw).trim();
  if (!s) return "";
  if (/^\d{8,14}$/.test(s)) return s;
  return s.slice(0, 60);
}

/**
 * Net qty map keyed by stockCountLineKey (voids subtract).
 * Fills barcode from scanned when SKU is empty so the UI title/data-sku
 * never depends on a blank barcode field alone.
 * @returns {Record<string, {sku,barcode,scanned,desc,qty,flag,location,ts,user,locs}>}
 */
export function stockCountNetFromLines(lines) {
  var map = Object.create(null);
  (lines || []).forEach(function (l) {
    var k = stockCountLineKey(l);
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
  });
  Object.keys(map).forEach(function (k) {
    var e = map[k];
    var locs = Object.keys(e.locs || {});
    e.location = locs.length === 1 ? locs[0] : "";
    if (!String(e.sku || "").trim() && !String(e.barcode || "").trim()) {
      e.barcode = String(e.scanned || k).trim();
    }
  });
  return map;
}

/** Case-insensitive net lookup by UI data-sku / row code. */
export function stockCountNetLookup(net, code) {
  var k = String(code || "")
    .trim()
    .toUpperCase();
  if (!k || !net) return null;
  return net[k] || null;
}

/**
 * Build a void event that nets out a count row (persistable / syncable).
 * Keeps scanned identity so reload + appendsclines still cancel the counts.
 */
export function stockCountVoidEvent(entry, key, meta) {
  meta = meta || {};
  var code = stockCountRowCode(entry, key);
  var sku = String((entry && entry.sku) || "").trim();
  var scanned = String(
    (entry && (entry.scanned || entry.barcode)) || code || ""
  ).trim();
  var barcode = String((entry && entry.barcode) || (!sku ? scanned : "")).trim();
  var out = {
    kind: "void",
    refEventId: meta.refEventId || "",
    scanned: scanned,
    sku: sku,
    barcode: barcode,
    desc: String((entry && entry.desc) || ""),
    qty: -(Math.abs(Number(entry && entry.qty) || 0) || 0),
    flag: String((entry && entry.flag) || ""),
    location: String((entry && entry.location) || meta.location || ""),
    mode: meta.mode || "key",
    user: meta.user || (entry && entry.user) || "",
  };
  if (entry && entry.batch != null && String(entry.batch).trim() !== "") {
    out.batch = String(entry.batch).trim();
  } else if (entry && entry.batch === null) {
    out.batch = null;
  }
  return out;
}

function stockCountEventLineKey(line, useBatch) {
  if (useBatch) return stockCountLineKeyWithBatch(line, true);
  return stockCountLineKey(line);
}

function stockCountCountedMapForMode(lines, useBatch) {
  if (!useBatch) return stockCountCountedMap(lines);
  var map = Object.create(null);
  (lines || []).forEach(function (l) {
    var k = stockCountLineKeyWithBatch(l, true);
    if (!k) return;
    map[k] = (map[k] || 0) + (Number(l.qty) || 0);
  });
  return map;
}

function stockCountLinesUseBatch(lines, opts) {
  opts = opts || {};
  if (opts.useBatch === true) return true;
  if (opts.useBatch === false) return false;
  return sessionHasBatchData(null, lines);
}

/**
 * After a Stock Count scan: never scroll the page to the pinned row while the
 * camera preview is live (that pushes the camera off-screen on phones).
 * When the camera is off (manual key entry), scroll only if the row is off-screen.
 * @param {{cameraLive?:boolean,rowOffScreen?:boolean}} opts
 */
export function shouldScrollPinAfterScan(opts) {
  opts = opts || {};
  if (opts.cameraLive) return false;
  return !!opts.rowOffScreen;
}

/**
 * While the camera is live, optionally nudge the camera back on-screen
 * (soft keyboard / layout growth) — never scroll to a list pin.
 * @param {{cameraLive?:boolean,cameraOffScreen?:boolean}} opts
 */
export function shouldScrollCameraIntoViewAfterScan(opts) {
  opts = opts || {};
  return !!(opts.cameraLive && opts.cameraOffScreen);
}

/**
 * Display-only order for Count นับ list: newest scan first.
 * Does not mutate stored lines. Forces `lastScanKey` (net key) to index 0 when present.
 * @param {Array<{key?:string,ts?:string,sku?:string}>} rows
 * @param {string} [lastScanKey]
 * @returns {Array}
 */
export function stockCountDisplayRowsNewestFirst(rows, lastScanKey) {
  var list = Array.isArray(rows) ? rows.slice() : [];
  list.sort(function (a, b) {
    var tb = stockCountParseTsMs(b && b.ts);
    var ta = stockCountParseTsMs(a && a.ts);
    if (tb !== ta) return tb - ta;
    var ca = String((a && (a.sku || a.key)) || "");
    var cb = String((b && (b.sku || b.key)) || "");
    return ca.localeCompare(cb);
  });
  var want = String(lastScanKey || "")
    .trim()
    .toUpperCase();
  if (want) {
    var idx = -1;
    for (var i = 0; i < list.length; i++) {
      if (String((list[i] && list[i].key) || "").trim().toUpperCase() === want) {
        idx = i;
        break;
      }
    }
    if (idx > 0) {
      var pin = list.splice(idx, 1)[0];
      list.unshift(pin);
    }
  }
  return list;
}

/**
 * Build in-memory UI state for the most recently committed scan/key-in event.
 * Never persisted or synced.
 * @param {object} rec
 * @param {string} lineKey
 * @param {number} prevQty
 * @param {{ mode?: string, now?: number }} [opts]
 * @returns {{ key: string, sku: string, prevQty: number, delta: number, newQty: number, scannedAt: number, mode: string } | null}
 */
export function stockCountBuildLastScan(rec, lineKey, prevQty, opts) {
  opts = opts || {};
  var key = String(lineKey || "")
    .trim()
    .toUpperCase();
  if (!key) return null;
  var prev = Number(prevQty);
  if (!isFinite(prev)) prev = 0;
  var delta = Number(rec && rec.qty);
  if (!isFinite(delta)) delta = 0;
  var newQty = prev + delta;
  var sku = String((rec && rec.sku) || "").trim();
  var mode = opts.mode
    ? String(opts.mode)
    : rec && rec.mode === "key"
      ? "key"
      : "scan";
  var scannedAt =
    opts.now != null && isFinite(Number(opts.now))
      ? Number(opts.now)
      : Date.now();
  return {
    key: key,
    sku: sku,
    prevQty: prev,
    delta: delta,
    newQty: newQty,
    scannedAt: scannedAt,
    mode: mode,
  };
}

/**
 * Keep SC.lastScan aligned when a local edit/recount changes the matching row.
 * Clears to null when nextQty <= 0 so removed rows never linger.
 */
export function stockCountSyncLastScanOnEdit(
  lastScan,
  targetKey,
  prevQty,
  nextQty,
  opts
) {
  opts = opts || {};
  if (!lastScan || !lastScan.key) return null;
  var k = String(targetKey || "")
    .trim()
    .toUpperCase();
  var curKey = String(lastScan.key || "")
    .trim()
    .toUpperCase();
  if (!k || curKey !== k) return lastScan;
  var after = Number(nextQty);
  if (!isFinite(after)) return lastScan;
  if (after <= 0) return null;
  var before = Number(prevQty);
  if (!isFinite(before)) before = Number(lastScan.newQty) || 0;
  var now =
    opts.now != null && isFinite(Number(opts.now))
      ? Number(opts.now)
      : Date.now();
  return {
    key: curKey,
    sku: String(lastScan.sku || ""),
    prevQty: before,
    delta: after - before,
    newQty: after,
    scannedAt: now,
    mode: opts.mode ? String(opts.mode) : "edit",
  };
}

/** Clear SC.lastScan when the matching row is voided. */
export function stockCountSyncLastScanOnVoid(lastScan, targetKey) {
  if (!lastScan || !lastScan.key) return null;
  var k = String(targetKey || "")
    .trim()
    .toUpperCase();
  var curKey = String(lastScan.key || "")
    .trim()
    .toUpperCase();
  if (k && curKey === k) return null;
  return lastScan;
}

/** Format delta for the Spotlight Hero Card quantity trail (uses Unicode minus). */
export function stockCountFormatLastScanDelta(delta) {
  var d = Number(delta);
  if (!isFinite(d)) d = 0;
  if (d > 0) return "+" + d;
  if (d < 0) return "\u2212" + Math.abs(d);
  return "0";
}

/** True when an element's box is outside the visible viewport (with a small inset). */
export function elementIsOffScreen(el, inset) {
  if (!el || typeof el.getBoundingClientRect !== "function") return false;
  var pad = inset == null ? 8 : inset;
  var r = el.getBoundingClientRect();
  var vh =
    (typeof window !== "undefined" &&
      window.visualViewport &&
      window.visualViewport.height) ||
    (typeof window !== "undefined" && window.innerHeight) ||
    0;
  var vw =
    (typeof window !== "undefined" &&
      window.visualViewport &&
      window.visualViewport.width) ||
    (typeof window !== "undefined" && window.innerWidth) ||
    0;
  if (!vh || !vw) return false;
  return r.bottom < pad || r.top > vh - pad || r.right < pad || r.left > vw - pad;
}

/** Parse Stock Count `scTime` "dd/MM/yyyy HH:mm[:ss]" → epoch ms (0 if bad). */
export function stockCountParseTsMs(ts) {
  var s = String(ts || "").trim();
  var m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(
    s
  );
  if (!m) return 0;
  var y = Number(m[3]);
  if (y < 100) y += 2000;
  var t = new Date(
    y,
    Number(m[2]) - 1,
    Number(m[1]),
    Number(m[4]),
    Number(m[5]),
    Number(m[6] || 0)
  ).getTime();
  return isFinite(t) ? t : 0;
}

function scPad2_(n) {
  return (n < 10 ? "0" : "") + n;
}

/**
 * Log clock: HH:mm:ss today, else dd/MM HH:mm:ss.
 * @param {string} ts
 * @param {Date} [now]
 */
export function stockCountFormatLogClock(ts, now) {
  now = now instanceof Date ? now : new Date();
  var ms = stockCountParseTsMs(ts);
  if (!ms) return String(ts || "");
  var d = new Date(ms);
  var clock =
    scPad2_(d.getHours()) +
    ":" +
    scPad2_(d.getMinutes()) +
    ":" +
    scPad2_(d.getSeconds());
  var same =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (same) return clock;
  return scPad2_(d.getDate()) + "/" + scPad2_(d.getMonth() + 1) + " " + clock;
}

export function stockCountModeLabel(mode) {
  var m = String(mode || "")
    .trim()
    .toLowerCase();
  if (m === "key") return "key qty";
  if (m === "check") return "check";
  if (m === "reconcile") return "กระทบยอด · Recount";
  if (m === "scan" || !m) return "scan +1";
  return m;
}

/**
 * Annotate session lines for the Scan log: voided state, edit labels, keys.
 *
 * Walk each stockCountLineKey in time order. Active counts sit on a stack.
 * - Per-event void (refEventId = that event, |qty| = that event's qty) marks
 *   just that event.
 * - Whole-row void (empty refEventId) or a void whose |qty| exceeds the
 *   referenced event's qty cancels still-active counts for the key at or
 *   before it, up to |qty|, newest first (remainder unused).
 * - A count with refEventId pointing at a void is an edit result (active).
 */
export function stockCountAnnotateLogLines(lines, opts) {
  opts = opts || {};
  lines = lines || [];
  var useBatch = stockCountLinesUseBatch(lines, opts);
  var n = lines.length;
  var byId = Object.create(null);
  var byKey = Object.create(null);
  var i;
  for (i = 0; i < n; i++) {
    var L = lines[i] || {};
    if (L.eventId) byId[String(L.eventId)] = { line: L, index: i };
    var k = stockCountEventLineKey(L, useBatch);
    if (!k) continue;
    if (!byKey[k]) byKey[k] = [];
    byKey[k].push(i);
  }

  var isVoided = Object.create(null);
  var voidedById = Object.create(null);

  Object.keys(byKey).forEach(function (key) {
    var idxs = byKey[key].slice();
    idxs.sort(function (ia, ib) {
      var am = stockCountParseTsMs(lines[ia] && lines[ia].ts);
      var bm = stockCountParseTsMs(lines[ib] && lines[ib].ts);
      if (am !== bm) return am - bm;
      return ia - ib;
    });

    var active = []; // { id, qty }

    function cancelNewest(need, voidId) {
      while (need > 0 && active.length) {
        var top = active[active.length - 1];
        var take = Math.abs(Number(top.qty) || 0);
        if (!top.id || take <= 0) {
          active.pop();
          continue;
        }
        isVoided[top.id] = true;
        voidedById[top.id] = voidId || "";
        active.pop();
        need -= take;
      }
      return need;
    }

    idxs.forEach(function (idx) {
      var ev = lines[idx] || {};
      var id = String(ev.eventId || "");
      var kind = ev.kind || "count";
      var qty = Number(ev.qty) || 0;

      if (kind === "void") {
        var need = Math.abs(qty);
        var ref = String(ev.refEventId || "").trim();
        var refQty =
          ref && byId[ref] ? Math.abs(Number(byId[ref].line.qty) || 0) : 0;
        var exactPerEvent = !!(ref && refQty > 0 && need === refQty);

        if (exactPerEvent) {
          var found = -1;
          var a;
          for (a = 0; a < active.length; a++) {
            if (active[a].id === ref) {
              found = a;
              break;
            }
          }
          if (found >= 0) {
            isVoided[ref] = true;
            voidedById[ref] = id;
            active.splice(found, 1);
          }
        } else {
          // Empty ref, or |qty| ≠ / exceeds referenced event → bulk newest-first
          cancelNewest(need, id);
        }
      } else if (kind === "count" || kind === "adjust" || !kind) {
        if (id && qty) active.push({ id: id, qty: qty });
      }
    });
  });

  var editAfterVoid = Object.create(null);
  for (i = 0; i < n; i++) {
    var c = lines[i] || {};
    if (
      c.kind === "count" &&
      c.refEventId &&
      byId[c.refEventId] &&
      byId[c.refEventId].line.kind === "void"
    ) {
      editAfterVoid[c.refEventId] = c;
    }
  }

  return lines.map(function (raw, index) {
    var l = raw || {};
    var id = String(l.eventId || "");
    var key = stockCountEventLineKey(l, useBatch);
    var code = stockCountRowCode(l, key);
    var voided = !!(id && isVoided[id]);
    var editLabel = "";
    if (l.kind === "count" && l.refEventId && editAfterVoid[l.refEventId] === l) {
      var v = byId[l.refEventId] && byId[l.refEventId].line;
      if (v) {
        // |void.qty| is the removed amount (whole-row or per-event)
        editLabel =
          "แก้ " +
          Math.abs(Number(v.qty) || 0) +
          " → " +
          (Number(l.qty) || 0);
      }
    }
    var qty = Number(l.qty) || 0;
    return {
      line: l,
      index: index,
      key: key,
      code: code,
      ms: stockCountParseTsMs(l.ts),
      isVoid: l.kind === "void",
      isVoided: voided,
      voidedById: voided ? String(voidedById[id] || "") : "",
      editLabel: editLabel,
      canFix:
        (l.kind === "count" || l.kind === "adjust") &&
        !!id &&
        !voided &&
        qty !== 0,
    };
  });
}

/**
 * True if voiding `event` (subtracting its qty from the key net) would
 * push that key's counted net below zero.
 */
export function stockCountVoidMakesNetNegative(lines, event, opts) {
  opts = opts || {};
  if (!event) return true;
  var useBatch = stockCountLinesUseBatch(lines, opts);
  var key = stockCountEventLineKey(event, useBatch);
  if (!key) return true;
  var net = Number(stockCountCountedMapForMode(lines, useBatch)[key]) || 0;
  var signed = Number(event.qty) || 0;
  return net - signed < 0;
}

/** Newest-first by ts, then by original insert index (later first). */
export function stockCountSortLogNewestFirst(annotated) {
  return (annotated || []).slice().sort(function (a, b) {
    var am = a.ms || 0;
    var bm = b.ms || 0;
    if (bm !== am) return bm - am;
    return (b.index || 0) - (a.index || 0);
  });
}

/**
 * Filter annotated log rows.
 * filt: { q, user, location, onlyFixes, onlyNim }
 */
export function stockCountFilterLogRows(rows, filt) {
  filt = filt || {};
  var q = String(filt.q || "")
    .trim()
    .toLowerCase();
  var user = String(filt.user || "")
    .trim()
    .toLowerCase();
  var loc = String(filt.location || "")
    .trim()
    .toLowerCase();
  var onlyFixes = !!filt.onlyFixes;
  var onlyNim = !!filt.onlyNim;
  return (rows || []).filter(function (r) {
    var l = (r && r.line) || {};
    if (onlyNim && String(l.flag || "") !== "NOT IN MASTER") return false;
    if (onlyFixes) {
      if (!(r.isVoid || r.isVoided || r.editLabel)) return false;
    }
    if (user && String(l.user || "").toLowerCase().indexOf(user) < 0) {
      return false;
    }
    if (loc && String(l.location || "").toLowerCase().indexOf(loc) < 0) {
      return false;
    }
    if (q) {
      var hay = (
        (r.code || "") +
        " " +
        (l.desc || "") +
        " " +
        (l.sku || "") +
        " " +
        (l.scanned || "") +
        " " +
        (l.barcode || "")
      ).toLowerCase();
      if (hay.indexOf(q) < 0) return false;
    }
    return true;
  });
}

/**
 * Build sorted+filtered Scan log view with render cap.
 * @returns {{ rows, total, allTotal, hasMore }}
 */
export function stockCountBuildLogView(lines, filt, opts) {
  opts = opts || {};
  var annotated = stockCountSortLogNewestFirst(
    stockCountAnnotateLogLines(lines, opts)
  );
  var filtered = stockCountFilterLogRows(annotated, filt);
  var limit = opts.limit > 0 ? opts.limit : 80;
  return {
    rows: filtered.slice(0, limit),
    total: filtered.length,
    allTotal: annotated.length,
    hasMore: filtered.length > limit,
  };
}

/**
 * Chronological history for one stockCountLineKey with running totals.
 */
export function stockCountCodeHistory(lines, key, opts) {
  opts = opts || {};
  key = String(key || "")
    .trim()
    .toUpperCase();
  var useBatch = stockCountLinesUseBatch(lines, opts);
  var chron = [];
  (lines || []).forEach(function (l, index) {
    if (stockCountEventLineKey(l, useBatch) === key) chron.push({ line: l, index: index });
  });
  chron.sort(function (a, b) {
    var am = stockCountParseTsMs(a.line && a.line.ts);
    var bm = stockCountParseTsMs(b.line && b.line.ts);
    if (am !== bm) return am - bm;
    return a.index - b.index;
  });
  var run = 0;
  return chron.map(function (x) {
    run += Number(x.line && x.line.qty) || 0;
    return { line: x.line, index: x.index, running: run };
  });
}

/**
 * Void a single count event (qty = −that event only; refEventId = its eventId).
 * Returns null if the event cannot be voided.
 */
export function stockCountPerEventVoid(event, meta) {
  meta = meta || {};
  if (!event || event.kind === "void") return null;
  var id = String(event.eventId || "").trim();
  if (!id) return null;
  var qty = Number(event.qty) || 0;
  if (!qty) return null;
  return {
    kind: "void",
    refEventId: id,
    scanned: String(event.scanned || event.barcode || "").trim(),
    sku: String(event.sku || "").trim(),
    barcode: String(event.barcode || "").trim(),
    desc: String(event.desc || ""),
    qty: -qty,
    flag: String(event.flag || ""),
    location: String(event.location || meta.location || ""),
    mode: meta.mode || "key",
    user: meta.user || "",
    batch: event.batch == null ? null : String(event.batch || "").trim() || null,
    group: String(event.group || ""),
  };
}

/**
 * Per-event edit: void the source count + append a new count.
 * meta.voidEventId / meta.newEventId assigned by caller (uids).
 * @returns {{ voidEvent, countEvent }|null}
 */
export function stockCountPerEventEdit(event, newQty, meta) {
  meta = meta || {};
  var voidEv = stockCountPerEventVoid(event, meta);
  if (!voidEv) return null;
  var n = Number(newQty);
  if (!isFinite(n)) return null;
  var voidId = String(meta.voidEventId || "").trim();
  var newId = String(meta.newEventId || "").trim();
  return {
    voidEvent: Object.assign({}, voidEv, voidId ? { eventId: voidId } : {}),
    countEvent: {
      kind: "count",
      eventId: newId || undefined,
      refEventId: voidId,
      scanned: voidEv.scanned,
      sku: voidEv.sku,
      barcode: voidEv.barcode,
      desc: voidEv.desc,
      qty: n,
      flag: voidEv.flag,
      location: voidEv.location,
      mode: meta.mode || "key",
      user: meta.user || "",
      group: voidEv.group || "",
      batch: voidEv.batch == null ? null : voidEv.batch,
    },
  };
}

/**
 * Net counted qty per SKU/code from stock-count event lines (voids subtract).
 * @returns {Record<string, number>}
 */
export function stockCountCountedMap(lines) {
  var map = Object.create(null);
  (lines || []).forEach(function (l) {
    var k = stockCountLineKey(l);
    if (!k) return;
    map[k] = (map[k] || 0) + (Number(l.qty) || 0);
  });
  return map;
}

/**
 * Apply one event onto a counted map (mutates + returns map).
 */
export function stockCountApplyCountedDelta(map, line) {
  map = map || Object.create(null);
  var k = stockCountLineKey(line);
  if (!k) return map;
  map[k] = (map[k] || 0) + (Number(line.qty) || 0);
  return map;
}

/**
 * Read-only Stock Count "check stock" lookup (no mutations).
 * SKU-first SOH; barcode only when no SKU; shared barcode → null + sharedBarcode.
 * @param {{
 *   sohIndex?: {bySku:object,byBarcode:object}|null,
 *   countedMap?: Record<string,number>|null,
 *   sku?: string,
 *   barcode?: string,
 *   desc?: string,
 *   brand?: string,
 *   group?: string,
 *   groupOverride?: string,
 *   inMaster?: boolean,
 *   bucketFn?: function,
 *   source?: string
 * }} opts
 */
export function stockCheckLookup(opts) {
  opts = opts || {};
  var sku = String(opts.sku || "").trim();
  var barcode = String(opts.barcode || "").trim();
  var hasSku = !!sku;
  var inMaster = opts.inMaster != null ? !!opts.inMaster : hasSku;
  var desc = String(opts.desc || "").trim();
  var brand = String(opts.brand || "").trim();
  var group = String(opts.group || "").trim();
  var groupOverride = String(opts.groupOverride || "").trim();
  var sharedBarcode = false;
  var soh = null;
  var index = opts.sohIndex || null;

  if (index) {
    if (hasSku) {
      soh = findSohInIndex(index, sku, "");
    } else if (barcode) {
      var bu = barcode.toUpperCase();
      var list = index.byBarcode && index.byBarcode[bu];
      if (list && list.length > 1) {
        sharedBarcode = true;
        soh = null;
      } else {
        soh = findSohInIndex(index, "", barcode);
      }
    }
  }

  if (soh) {
    if (!desc) desc = String(soh.desc || soh.description || "").trim();
    if (!brand) brand = String(soh.brand || "").trim();
    if (!group) group = String(soh.group || "").trim();
    if (!groupOverride) groupOverride = String(soh.groupOverride || "").trim();
    if (!sku) sku = String(soh.sku || "").trim();
    if (!barcode) barcode = String(soh.barcode || "").trim();
  }

  if (
    hasSku &&
    opts.useBatch === false &&
    Array.isArray(opts.sohRows) &&
    sessionHasBatchData(opts.sohRows, null)
  ) {
    var agg = sohRowForSkuAggregated(opts.sohRows, sku);
    if (agg) {
      soh = agg;
      if (!desc) desc = String(agg.desc || "").trim();
      if (!brand) brand = String(agg.brand || "").trim();
      if (!group) group = String(agg.group || "").trim();
      if (!groupOverride) groupOverride = String(agg.groupOverride || "").trim();
    }
  }

  var countedKey = String(sku || "").trim().toUpperCase();
  var counted =
    countedKey && opts.countedMap && opts.countedMap[countedKey] != null
      ? Number(opts.countedMap[countedKey]) || 0
      : 0;

  var bucketFn = opts.bucketFn || itemTypeBucket;
  var type = bucketFn(sku, desc, group, groupOverride);
  if (type === "OTHER") type = "OTH";
  if (type === "GWP") type = "GWPS";

  var inSoh = !!soh;
  var pos = inSoh ? Number(soh.qty) || 0 : 0;
  var flag = !inMaster ? "NOT IN MASTER" : "";
  var status;
  if (sharedBarcode) {
    status = {
      status: "shared",
      pos: 0,
      counted: counted,
      left: 0,
      over: 0,
      text: "⚠ บาร์โค้ดซ้ำหลาย SKU — เลือกไม่ได้ในโหมดเช็ค",
      className: "miss",
    };
  } else {
    status = formatStockCountSohStatus(pos, counted, { missing: !inSoh });
  }

  return {
    sku: sku,
    barcode: barcode,
    desc: desc,
    brand: brand,
    group: type,
    masterGroup: group,
    pos: pos,
    counted: counted,
    inSoh: inSoh,
    inMaster: inMaster,
    flag: flag,
    sharedBarcode: sharedBarcode,
    status: status,
    source: opts.source || "session",
  };
}

/** Keep newest-first check history capped (in-memory only). */
export function stockCheckPushHistory(hist, item, limit) {
  hist = Array.isArray(hist) ? hist.slice() : [];
  if (item) hist.unshift(item);
  var max = limit > 0 ? limit : 10;
  if (hist.length > max) hist.length = max;
  return hist;
}

/**
 * Normalize for smart search: lower-case, strip spaces/dashes/punct.
 * Keeps Thai (\u0E00–\u0E7F) and Latin letters + digits.
 */
export function smartNorm(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[\s\-_./\\|,;:]+/g, "")
    .replace(/[^\u0E00-\u0E7Fa-z0-9]/gi, "")
    .trim();
}

/** Split into tokens (Thai/English), then strip separators inside each. */
export function smartTokens(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[-_/\\|,;:]+/g, " ")
    .split(/\s+/)
    .map(function (t) {
      return t.replace(/[^\u0E00-\u0E7Fa-z0-9]/gi, "");
    })
    .filter(Boolean);
}

/** Insert spaces at letter↔digit boundaries: edp100 → edp 100, 50ml → 50 ml. */
export function smartSplitAlnumQuery(q) {
  return String(q || "")
    .trim()
    .replace(/([\u0E00-\u0E7Fa-zA-Z])(\d)/g, "$1 $2")
    .replace(/(\d)([\u0E00-\u0E7Fa-zA-Z])/g, "$1 $2");
}

/** Fuzzy only for tokens ≥4 with |len diff| ≤ 2. */
function smartFuzzyOk(a, b) {
  a = String(a || "");
  b = String(b || "");
  if (a.length < 4 || b.length < 4) return false;
  if (Math.abs(a.length - b.length) > 2) return false;
  var maxDist = a.length >= 6 || b.length >= 6 ? 2 : 1;
  return editDistance(a, b) <= maxDist;
}

function smartBinaryPrefixRange(sorted, prefix) {
  if (!sorted || !sorted.length || !prefix) return [0, -1];
  var lo = 0;
  var hi = sorted.length;
  while (lo < hi) {
    var mid = (lo + hi) >> 1;
    if (sorted[mid] < prefix) lo = mid + 1;
    else hi = mid;
  }
  var start = lo;
  var end = start;
  while (end < sorted.length && sorted[end].indexOf(prefix) === 0) end++;
  return [start, end - 1];
}

/**
 * Prebuild catalog token index once. SOH qty applied separately via smartSearchApplySoh.
 * @param {object[]} catalogRows
 * @param {object[]} [sohRows]
 */
export function buildSmartSearchIndex(catalogRows, sohRows) {
  var map = Object.create(null);
  function ensure(sku) {
    var raw = String(sku || "").trim();
    if (!raw) return null;
    var k = raw.toUpperCase();
    if (!map[k]) {
      map[k] = {
        sku: raw,
        barcode: "",
        barcodes: [],
        desc: "",
        brand: "",
        group: "",
        line: "",
        cat: "",
        pos: null,
        hasPos: false,
      };
    }
    return map[k];
  }
  function addBarcode(e, bc) {
    bc = String(bc || "").trim();
    if (!bc || !e) return;
    if (!e.barcode) e.barcode = bc;
    if (e.barcodes.indexOf(bc) < 0) e.barcodes.push(bc);
  }
  (catalogRows || []).forEach(function (r) {
    if (!r) return;
    var e = ensure(r.sku);
    if (!e) return;
    if (!e.desc) e.desc = String(r.desc || "").trim();
    if (!e.brand) e.brand = String(r.brand || "").trim();
    if (!e.group) e.group = String(r.group || r.Group || "").trim();
    if (!e.line) e.line = String(r.line || r.Line || "").trim();
    if (!e.cat) e.cat = String(r.cat || r.Cat || "").trim();
    (r.eans || []).forEach(function (bc) {
      addBarcode(e, bc);
    });
    addBarcode(e, r.barcode);
  });
  // Catalog-only entries here; SOH-only shells added in smartSearchApplySoh
  var entries = [];
  var bySku = Object.create(null); // uppercase exact SKU → entry
  var bySkuNorm = Object.create(null); // smartNorm → entry[]
  var byBarcode = Object.create(null);
  var tokenToIds = Object.create(null);
  var tokensByLen = Object.create(null);
  var sortedSkuKeys = [];
  var sortedBcKeys = [];
  var sortedTokens = [];

  Object.keys(map).forEach(function (k) {
    var e = map[k];
    var tokenSrc = [e.sku, e.brand, e.desc, e.line, e.cat]
      .concat(e.barcodes || [])
      .join(" ");
    var tokens = smartTokens(tokenSrc);
    var id = entries.length;
    var skuUpper = String(e.sku || "").trim().toUpperCase();
    var entry = {
      id: id,
      sku: e.sku,
      skuUpper: skuUpper,
      barcode: e.barcode,
      barcodes: e.barcodes.slice(),
      desc: e.desc,
      brand: e.brand,
      group: e.group,
      line: e.line || "",
      cat: e.cat || "",
      pos: null,
      hasPos: false,
      sohShell: false,
      nSku: smartNorm(e.sku),
      nBcs: (e.barcodes || []).map(smartNorm).filter(Boolean),
      tokens: tokens,
    };
    entries.push(entry);
    if (skuUpper) bySku[skuUpper] = entry;
    if (entry.nSku) {
      if (!bySkuNorm[entry.nSku]) {
        bySkuNorm[entry.nSku] = [];
        sortedSkuKeys.push(entry.nSku);
      }
      bySkuNorm[entry.nSku].push(entry);
    }
    entry.nBcs.forEach(function (b) {
      if (!byBarcode[b]) byBarcode[b] = [];
      byBarcode[b].push(entry);
      sortedBcKeys.push(b);
    });
    tokens.forEach(function (t) {
      if (!tokenToIds[t]) {
        tokenToIds[t] = [];
        sortedTokens.push(t);
        var len = t.length;
        if (!tokensByLen[len]) tokensByLen[len] = [];
        tokensByLen[len].push(t);
      }
      if (tokenToIds[t].indexOf(id) < 0) tokenToIds[t].push(id);
    });
  });
  sortedSkuKeys.sort();
  sortedBcKeys.sort();
  sortedTokens.sort();

  var byId = Object.create(null);
  entries.forEach(function (e) {
    byId[e.id] = e;
  });
  var index = {
    entries: entries,
    byId: byId,
    bySku: bySku,
    bySkuNorm: bySkuNorm,
    byBarcode: byBarcode,
    tokenToIds: tokenToIds,
    tokensByLen: tokensByLen,
    sortedSkuKeys: sortedSkuKeys,
    sortedBcKeys: sortedBcKeys,
    sortedTokens: sortedTokens,
    size: entries.length,
    _nextId: entries.length,
    _sohRef: null,
    _sohLen: -1,
    _sohGen: 0,
  };
  if (sohRows && sohRows.length) smartSearchApplySoh(index, sohRows);
  return index;
}

function smartSortedInsert(arr, value) {
  if (!arr) return;
  var lo = 0;
  var hi = arr.length;
  while (lo < hi) {
    var mid = (lo + hi) >> 1;
    if (arr[mid] < value) lo = mid + 1;
    else hi = mid;
  }
  if (arr[lo] === value) return;
  arr.splice(lo, 0, value);
}

/** Remove every sohShell entry in one pass (no per-shell 18k list copies). */
function smartIndexRemoveAllShells(index) {
  var shellIds = Object.create(null);
  var shells = [];
  var i;
  for (i = 0; i < index.entries.length; i++) {
    var e = index.entries[i];
    if (!e.sohShell) continue;
    shellIds[e.id] = true;
    shells.push(e);
  }
  if (!shells.length) return;

  index.entries = index.entries.filter(function (ent) {
    return !shellIds[ent.id];
  });

  shells.forEach(function (entry) {
    if (index.byId) delete index.byId[entry.id];
    if (entry.skuUpper) delete index.bySku[entry.skuUpper];
    if (entry.nSku && index.bySkuNorm && index.bySkuNorm[entry.nSku]) {
      index.bySkuNorm[entry.nSku] = index.bySkuNorm[entry.nSku].filter(function (x) {
        return !shellIds[x.id];
      });
      if (!index.bySkuNorm[entry.nSku].length) delete index.bySkuNorm[entry.nSku];
    }
    (entry.nBcs || []).forEach(function (b) {
      if (!index.byBarcode[b]) return;
      index.byBarcode[b] = index.byBarcode[b].filter(function (x) {
        return !shellIds[x.id];
      });
      if (!index.byBarcode[b].length) delete index.byBarcode[b];
    });
    (entry.tokens || []).forEach(function (t) {
      if (!index.tokenToIds[t]) return;
      index.tokenToIds[t] = index.tokenToIds[t].filter(function (id) {
        return !shellIds[id];
      });
      if (!index.tokenToIds[t].length) {
        delete index.tokenToIds[t];
        var len = t.length;
        if (index.tokensByLen[len]) {
          index.tokensByLen[len] = index.tokensByLen[len].filter(function (x) {
            return x !== t;
          });
          if (!index.tokensByLen[len].length) delete index.tokensByLen[len];
        }
      }
    });
  });

  index.sortedSkuKeys = index.sortedSkuKeys.filter(function (k) {
    return !!(index.bySkuNorm && index.bySkuNorm[k]);
  });
  index.sortedBcKeys = index.sortedBcKeys.filter(function (k) {
    return !!index.byBarcode[k];
  });
  index.sortedTokens = index.sortedTokens.filter(function (t) {
    return !!index.tokenToIds[t];
  });
  index.size = index.entries.length;
}

function smartIndexAddShell(index, row) {
  var sku = String((row && row.sku) || "").trim();
  if (!sku) return null;
  var skuUpper = sku.toUpperCase();
  if (index.bySku[skuUpper]) return index.bySku[skuUpper];
  var nSku = smartNorm(sku);
  var barcodes = [];
  var bc = String((row && row.barcode) || "").trim();
  if (bc) barcodes.push(bc);
  var desc = String((row && row.desc) || "").trim();
  var brand = String((row && row.brand) || "").trim();
  var group = String((row && (row.group || row.Group)) || "").trim();
  var tokenSrc = [sku, brand, desc].concat(barcodes).join(" ");
  var tokens = smartTokens(tokenSrc);
  var id = index._nextId != null ? index._nextId : index.entries.length;
  index._nextId = id + 1;
  var entry = {
    id: id,
    sku: sku,
    skuUpper: skuUpper,
    barcode: bc,
    barcodes: barcodes.slice(),
    desc: desc,
    brand: brand,
    group: group,
    pos: null,
    hasPos: false,
    sohShell: true,
    nSku: nSku,
    nBcs: barcodes.map(smartNorm).filter(Boolean),
    tokens: tokens,
  };
  index.entries.push(entry);
  if (!index.byId) index.byId = Object.create(null);
  index.byId[id] = entry;
  index.bySku[skuUpper] = entry;
  if (!index.bySkuNorm) index.bySkuNorm = Object.create(null);
  if (nSku) {
    if (!index.bySkuNorm[nSku]) {
      index.bySkuNorm[nSku] = [];
      smartSortedInsert(index.sortedSkuKeys, nSku);
    }
    index.bySkuNorm[nSku].push(entry);
  }
  entry.nBcs.forEach(function (b) {
    if (!index.byBarcode[b]) index.byBarcode[b] = [];
    index.byBarcode[b].push(entry);
    smartSortedInsert(index.sortedBcKeys, b);
  });
  tokens.forEach(function (t) {
    if (!index.tokenToIds[t]) {
      index.tokenToIds[t] = [];
      smartSortedInsert(index.sortedTokens, t);
      var len = t.length;
      if (!index.tokensByLen[len]) index.tokensByLen[len] = [];
      if (index.tokensByLen[len].indexOf(t) < 0) index.tokensByLen[len].push(t);
    }
    if (index.tokenToIds[t].indexOf(id) < 0) index.tokenToIds[t].push(id);
  });
  index.size = index.entries.length;
  return entry;
}

/**
 * Refresh on-hand qty; add SOH-only shells for SKUs missing from catalog.
 * No-op when sohRows is the same array reference with the same length.
 * Previous SOH shells are removed in one batch (no stale carry-over).
 */
export function smartSearchApplySoh(index, sohRows) {
  if (!index || !index.entries) return index;
  sohRows = sohRows || [];
  if (index._sohRef === sohRows && index._sohLen === sohRows.length) return index;
  index._sohRef = sohRows;
  index._sohLen = sohRows.length;
  index._sohGen = (index._sohGen || 0) + 1;

  smartIndexRemoveAllShells(index);

  index.entries.forEach(function (e) {
    e.pos = null;
    e.hasPos = false;
  });
  sohRows.forEach(function (r) {
    if (!r) return;
    var sku = String(r.sku || "").trim();
    if (!sku) return;
    var q = Number(r.qty);
    var e = index.bySku[sku.toUpperCase()];
    if (!e) {
      // Skip qty==0 / non-finite — do not create empty shells
      if (!isFinite(q) || q === 0) return;
      e = smartIndexAddShell(index, r);
    }
    if (!e) return;
    if (!isFinite(q) || q === 0) return;
    e.pos = (e.pos == null ? 0 : e.pos) + q;
    e.hasPos = true;
  });
  return index;
}

/**
 * Stock on-hand tier for smartSearch ordering.
 * 0 = qty > 0 (always first), 1 = zero/missing, 2 = negative (last).
 */
export function smartStockTier(pos, hasPos) {
  if (hasPos && Number(pos) > 0) return 0;
  if (hasPos && Number(pos) < 0) return 2;
  return 1;
}

/** Exact SKU or barcode hit. Prefer uppercase SKU; norm collisions → list. */
export function smartExactIdHit(index, query) {
  if (!index) return null;
  var raw = String(query || "").trim();
  if (!raw) return null;
  var up = raw.toUpperCase();
  if (index.bySku[up]) return { kind: "sku", entries: [index.bySku[up]] };
  var qn = smartNorm(raw);
  if (!qn) return null;
  var normList = (index.bySkuNorm && index.bySkuNorm[qn]) || [];
  if (normList.length === 1) return { kind: "sku", entries: [normList[0]] };
  if (normList.length > 1) return { kind: "sku", entries: normList.slice() };
  var bcs = index.byBarcode[qn];
  if (bcs && bcs.length) return { kind: "barcode", entries: bcs };
  return null;
}

function smartCollectPrefixIds(index, prefix, into, qUpper) {
  if (!prefix || prefix.length < 1) return;
  var range = smartBinaryPrefixRange(index.sortedSkuKeys, prefix);
  var i;
  for (i = range[0]; i <= range[1]; i++) {
    var nKey = index.sortedSkuKeys[i];
    var list = (index.bySkuNorm && index.bySkuNorm[nKey]) || [];
    list.forEach(function (e) {
      if (!e) return;
      // Exact uppercase SKU wins; norm-full match / prefix share rank 1
      var rk = qUpper && e.skuUpper === qUpper ? 0 : 1;
      var prev = into[e.id];
      if (prev == null || rk < prev) into[e.id] = rk;
    });
  }
  range = smartBinaryPrefixRange(index.sortedBcKeys, prefix);
  for (i = range[0]; i <= range[1]; i++) {
    var key = index.sortedBcKeys[i];
    (index.byBarcode[key] || []).forEach(function (ent) {
      var prev = into[ent.id];
      var rk = key === prefix ? 0 : 1;
      if (prev == null || rk < prev) into[ent.id] = rk;
    });
  }
}

/**
 * Match one query token → Set of entry ids + whether fuzzy was required.
 * Product-word prefix of query (`qt.indexOf(et)===0`) only if et.length ≥ 3.
 * Fuzzy: once per distinct token; tokens ≥4; |len|≤2.
 */
function smartMatchTokenIds(index, qt, noFuzzy) {
  var out = Object.create(null); // id -> "exact"|"prefix"|"fuzzy"|"stem"
  if (!qt) return { ids: out, fuzzy: false };
  var fuzzy = false;
  // Exact token
  (index.tokenToIds[qt] || []).forEach(function (id) {
    out[id] = "exact";
  });
  // Prefix: product token starts with query (qt), via sorted tokens
  if (qt.length >= 1) {
    var range = smartBinaryPrefixRange(index.sortedTokens, qt);
    var i;
    for (i = range[0]; i <= range[1]; i++) {
      var tok = index.sortedTokens[i];
      if (tok === qt) continue;
      (index.tokenToIds[tok] || []).forEach(function (id) {
        if (!out[id]) out[id] = "prefix";
      });
    }
  }
  if (noFuzzy) return { ids: out, fuzzy: false };
  // Query starts with a short product word (e.g. spice ⊂ spicebmb) — weaker than fuzzy
  if (qt.length >= 3) {
    for (i = 3; i < qt.length; i++) {
      var et = qt.slice(0, i);
      if (!index.tokenToIds[et]) continue;
      (index.tokenToIds[et] || []).forEach(function (id) {
        if (!out[id]) out[id] = "stem";
      });
    }
  }
  // Fuzzy once for this distinct token — only same-ish length buckets.
  // May upgrade a prior "stem" hit (spice ⊂ spicebmb) to real fuzzy (spicebomb).
  if (qt.length >= 4) {
    var len;
    for (len = qt.length - 2; len <= qt.length + 2; len++) {
      if (len < 4) continue;
      (index.tokensByLen[len] || []).forEach(function (et) {
        if (!smartFuzzyOk(et, qt)) return;
        fuzzy = true;
        (index.tokenToIds[et] || []).forEach(function (id) {
          if (!out[id] || out[id] === "stem") out[id] = "fuzzy";
        });
      });
    }
  }
  return { ids: out, fuzzy: fuzzy };
}

function smartMatchKindRank(kind) {
  if (kind === "stem") return 4; // below fuzzy whole-word
  if (kind === "fuzzy") return 3;
  return 2; // exact token / product-prefix
}

var SMART_SHADE_HINT_RE = /(?:^|\s)(?:ln|lw|lc|mn|mw|mc|dn|dw)(?:[\s\-]?\d{1,3})?(?:$|\s)/i;

function smartMatchShadePlan(index, shadePlan, tokenCache, noFuzzy, idRanks) {
  var shadeClauses = [];
  var wordClauses = [];
  var shadeExactTokens = [];
  shadePlan.expanded.forEach(function (c) {
    if (c.kind === "shade") {
      shadeClauses.push(c);
      smartTokens(c.phrase).forEach(function (pt) {
        if (shadeExactTokens.indexOf(pt) < 0) shadeExactTokens.push(pt);
      });
      if (c.num != null && c.num !== "") {
        var nt = String(c.num).toLowerCase();
        if (shadeExactTokens.indexOf(nt) < 0) shadeExactTokens.push(nt);
      }
    } else if (c.kind === "word" && c.text) {
      var wt = smartTokens(c.text);
      var wSplit = smartTokens(smartSplitAlnumQuery(c.text));
      if (wt.length) {
        wordClauses.push({
          raw: wt,
          split: wSplit.length && wSplit.join("\0") !== wt.join("\0") ? wSplit : null,
        });
      }
    }
  });
  if (!shadeClauses.length || !shadeExactTokens.length) return;
  var postingLists = [];
  var missingExact = false;
  shadeExactTokens.forEach(function (st) {
    var list = index.tokenToIds[st];
    if (!list || !list.length) missingExact = true;
    else postingLists.push(list);
  });
  if (missingExact || !postingLists.length) return;
  postingLists.sort(function (a, b) {
    return a.length - b.length;
  });
  wordClauses.forEach(function (wc) {
    wc.raw.forEach(function (t) {
      if (!tokenCache[t]) tokenCache[t] = smartMatchTokenIds(index, t, noFuzzy);
    });
    if (wc.split) {
      wc.split.forEach(function (t) {
        if (!tokenCache[t]) tokenCache[t] = smartMatchTokenIds(index, t, noFuzzy);
      });
    }
  });
  var extraSets = [];
  var pi;
  for (pi = 1; pi < postingLists.length; pi++) {
    var sMap = Object.create(null);
    postingLists[pi].forEach(function (id) {
      sMap[id] = 1;
    });
    extraSets.push(sMap);
  }
  function wordTokensRankForId(toks, idStr) {
    var rk = 2;
    var ti;
    for (ti = 0; ti < toks.length; ti++) {
      var m = tokenCache[toks[ti]].ids[idStr];
      if (!m) return 99;
      var mr = smartMatchKindRank(m);
      if (mr > rk) rk = mr;
    }
    return rk;
  }
  postingLists[0].forEach(function (id) {
    var si;
    for (si = 0; si < extraSets.length; si++) {
      if (!extraSets[si][id]) return;
    }
    var idStr = String(id);
    var rkWord = 2;
    var wi;
    for (wi = 0; wi < wordClauses.length; wi++) {
      var wc = wordClauses[wi];
      var wr = wordTokensRankForId(wc.raw, idStr);
      if (wc.split) {
        var wrSplit = wordTokensRankForId(wc.split, idStr);
        if (wrSplit < wr) wr = wrSplit;
      }
      if (wr >= 99) return;
      if (wr > rkWord) rkWord = wr;
    }
    if (noFuzzy && rkWord >= 3) return;
    var entry = index.byId && index.byId[id];
    if (!entry) return;
    var hay = [entry.sku, entry.brand, entry.desc, entry.line, entry.cat].join(" ");
    var allShadeOk = shadeClauses.every(function (sc) {
      return shadePhraseInHay(hay, sc.phrase, sc.num);
    });
    if (!allShadeOk) return;
    // Verified shade match ranks above generic/fuzzy hits while exact/prefix SKU (0/1) still wins first
    var rkShade = rkWord - 0.5;
    if (idRanks[id] == null || rkShade < idRanks[id]) idRanks[id] = rkShade;
  });
}

/**
 * Fast type-ahead over a prebuilt smart index.
 * Exact SKU/barcode pinned at top; then on-hand > 0; then match quality; neg last.
 * opts.typeCat / opts.bucketFn — filter by type BEFORE limit cut.
 * opts.limit === 0 — no cut (return all matches after type filter).
 * opts.noFuzzy — exact/prefix/substring only (no fuzzy/stem); for Enter lists.
 * opts.ignorePos — ignore index SOH (skip sohShell entries & POS tie-breaking); for isolated Packing SOH ranking.
 * Joined letter+digit queries (edp100) also match split tokens (edp + 100).
 * Shade abbreviations (lw20, lw 20, LW-20, mw40) reuse buildShadeMatchPlan + shadePhraseInHay.
 */
export function smartSearch(index, query, opts) {
  opts = opts || {};
  var limit = opts.limit == null ? 20 : opts.limit;
  var typeCat = opts.typeCat || "ALL";
  var bucketFn = opts.bucketFn || rowTypeBucket;
  var noFuzzy = !!opts.noFuzzy;
  var ignorePos = !!opts.ignorePos;
  if (!index || !index.entries || !index.entries.length) return [];
  var qRaw = String(query || "").trim();
  if (qRaw.length < 1) return [];
  var qn = smartNorm(qRaw);
  var qTokens = smartTokens(qRaw);
  if (!qn && !qTokens.length) return [];

  var scored = Object.create(null); // skuUpper -> {entry, rank}
  function consider(entry, rank) {
    if (!entry || rank >= 99) return;
    if (ignorePos && entry.sohShell) return;
    if (noFuzzy && rank >= 3) return;
    if (typeCat && typeCat !== "ALL" && bucketFn(entry) !== typeCat) return;
    var key = String(entry.sku || "").toUpperCase();
    if (!key) return;
    var prev = scored[key];
    if (!prev || rank < prev.rank) scored[key] = { entry: entry, rank: rank };
  }

  // Exact + prefix via maps / sorted keys
  var idRanks = Object.create(null);
  var qUpper = qRaw.toUpperCase();
  if (qn) {
    smartCollectPrefixIds(index, qn, idRanks, qUpper);
  }
  // Prefer literal uppercase SKU even when norm collides with another
  if (index.bySku[qUpper]) {
    idRanks[index.bySku[qUpper].id] = 0;
  }

  var tokenCache = Object.create(null);
  function matchTokenGroup(tokens) {
    if (!tokens || !tokens.length) return;
    var uniq = [];
    tokens.forEach(function (qt) {
      if (!tokenCache[qt]) {
        tokenCache[qt] = smartMatchTokenIds(index, qt, noFuzzy);
        uniq.push(qt);
      } else if (uniq.indexOf(qt) < 0) {
        uniq.push(qt);
      }
    });
    if (!uniq.length) return;
    var first = tokenCache[uniq[0]];
    Object.keys(first.ids).forEach(function (idStr) {
      var id = +idStr;
      var all = true;
      var rk = smartMatchKindRank(first.ids[idStr]);
      var t;
      for (t = 1; t < uniq.length; t++) {
        var m = tokenCache[uniq[t]].ids[idStr];
        if (!m) {
          all = false;
          break;
        }
        var mr = smartMatchKindRank(m);
        if (mr > rk) rk = mr;
      }
      if (!all) return;
      if (noFuzzy && rk >= 3) return;
      if (idRanks[id] == null || rk < idRanks[id]) idRanks[id] = rk;
    });
    // Single-token fuzzy/prefix/stem
    if (uniq.length === 1) {
      Object.keys(first.ids).forEach(function (idStr) {
        var id = +idStr;
        var rk = smartMatchKindRank(first.ids[idStr]);
        if (noFuzzy && rk >= 3) return;
        if (idRanks[id] == null || rk < idRanks[id]) idRanks[id] = rk;
      });
    }
  }

  // Primary tokens + letter/digit-split form (edp100 → edp + 100; keep 50ml prefix too)
  var shadePlan = SMART_SHADE_HINT_RE.test(qRaw) ? buildShadeMatchPlan(qRaw) : null;
  var hasShade = !!(shadePlan && shadePlan.hasShade);
  matchTokenGroup(qTokens);
  if (!hasShade) {
    var splitTokens = smartTokens(smartSplitAlnumQuery(qRaw));
    if (splitTokens.length && splitTokens.join("\0") !== qTokens.join("\0")) {
      matchTokenGroup(splitTokens);
    }
  } else {
    smartMatchShadePlan(index, shadePlan, tokenCache, noFuzzy, idRanks);
  }

  Object.keys(idRanks).forEach(function (idStr) {
    var entry = index.byId && index.byId[+idStr];
    consider(entry, idRanks[idStr]);
  });

  var hits = Object.keys(scored).map(function (k) {
    return scored[k];
  });
  hits.sort(function (a, b) {
    // Exact SKU/barcode pinned at top
    var ea = a.rank === 0 ? 0 : 1;
    var eb = b.rank === 0 ? 0 : 1;
    if (ea !== eb) return ea - eb;
    // Own-SKU exact beats alternate-barcode exact (both rank 0)
    if (a.rank === 0 && b.rank === 0 && qUpper) {
      var aOwn = a.entry.skuUpper === qUpper ? 0 : 1;
      var bOwn = b.entry.skuUpper === qUpper ? 0 : 1;
      if (aOwn !== bOwn) return aOwn - bOwn;
    }
    if (!ignorePos) {
      var ta = smartStockTier(a.entry.pos, a.entry.hasPos);
      var tb = smartStockTier(b.entry.pos, b.entry.hasPos);
      if (ta !== tb) return ta - tb;
    }
    if (a.rank !== b.rank) return a.rank - b.rank;
    if (!ignorePos) {
      var pa = a.entry.hasPos ? Math.abs(Number(a.entry.pos) || 0) : -1;
      var pb = b.entry.hasPos ? Math.abs(Number(b.entry.pos) || 0) : -1;
      if (pa !== pb) return pb - pa;
    }
    return String(a.entry.sku).localeCompare(String(b.entry.sku));
  });
  var sliced = limit === 0 ? hits : hits.slice(0, limit);
  return sliced.map(function (h) {
    var hasPos = !ignorePos && !!h.entry.hasPos;
    var pos = hasPos ? h.entry.pos : null;
    return {
      sku: h.entry.sku,
      barcode: h.entry.barcode || "",
      desc: h.entry.desc || "",
      brand: h.entry.brand || "",
      group: h.entry.group || "",
      line: h.entry.line || "",
      cat: h.entry.cat || "",
      pos: pos,
      hasPos: hasPos,
      rank: h.rank,
      stockTier: hasPos ? smartStockTier(pos, true) : 1,
    };
  });
}

/**
 * Re-rank smartSearch hits using an isolated SOH map (e.g. Packing counter's pkActiveSohMap)
 * without mutating the shared smart index or leaking Info tab SOH.
 * - Exact SKU/barcode (rank === 0) stays pinned at top (own SKU before alt barcode).
 * - If sohMap is null/empty: keeps exact query-match relevance order.
 * - If sohMap is present: stockTier (qty > 0 first, 0/missing next, qty < 0 last),
 *   preserving query-match relevance order within each stock tier.
 */
export function smartSearchRankBySohMap(hits, sohMap, query) {
  var list = Array.isArray(hits) ? hits : [];
  if (!list.length) return [];
  var qUpper = String(query || "").trim().toUpperCase();
  var hasMap = !!(sohMap && typeof sohMap === "object" && Object.keys(sohMap).length > 0);
  var wrapped = list.map(function (h, idx) {
    var skuU = String((h && (h.sku || (h.row && h.row.sku))) || "")
      .trim()
      .toUpperCase();
    var pos = null;
    var hasPos = false;
    var tier = 1;
    if (hasMap && skuU) {
      var rec = sohMap[skuU];
      if (rec != null) {
        var q = typeof rec === "number" ? rec : Number(rec.qty);
        if (isFinite(q) && q !== 0) {
          pos = q;
          hasPos = true;
          tier = smartStockTier(q, true);
        }
      }
    }
    return {
      hit: h,
      idx: idx,
      skuU: skuU,
      rank: h && h.rank != null ? Number(h.rank) : 99,
      pos: pos,
      hasPos: hasPos,
      tier: tier,
    };
  });
  if (hasMap) {
    wrapped.sort(function (a, b) {
      var ea = a.rank === 0 ? 0 : 1;
      var eb = b.rank === 0 ? 0 : 1;
      if (ea !== eb) return ea - eb;
      if (a.rank === 0 && b.rank === 0 && qUpper) {
        var aOwn = a.skuU === qUpper ? 0 : 1;
        var bOwn = b.skuU === qUpper ? 0 : 1;
        if (aOwn !== bOwn) return aOwn - bOwn;
      }
      if (a.tier !== b.tier) return a.tier - b.tier;
      return a.idx - b.idx;
    });
  }
  return wrapped.map(function (w) {
    var out = Object.assign({}, w.hit);
    out.pos = w.pos;
    out.hasPos = w.hasPos;
    out.stockTier = w.tier;
    return out;
  });
}

/**
 * Realtime Stock Count POS vs counted status (grey/green/red/amber/yellow).
 * Negative POS (uncounted) → amber "POS −n (ติดลบ)", not red over.
 * Over = counted > POS only when POS >= 0; any count vs negative POS is
 * labeled as over relative to 0 with a clear ติดลบ note.
 * @param {number} posQty
 * @param {number} countedQty
 * @param {{ missing?: boolean }} [opts]
 */
export function formatStockCountSohStatus(posQty, countedQty, opts) {
  opts = opts || {};
  var counted = Number(countedQty) || 0;
  if (opts.missing) {
    return {
      status: "missing",
      pos: 0,
      counted: counted,
      left: -counted,
      over: counted > 0 ? counted : 0,
      text: "⚠ ไม่มีใน POS · นับแล้ว " + counted,
      className: "miss",
    };
  }
  var pos = Number(posQty);
  if (!isFinite(pos)) pos = 0;
  if (pos < 0) {
    // Unicode minus so UI shows "POS −2 (ติดลบ)" not ASCII hyphen
    var posLabel = "POS \u2212" + Math.abs(pos) + " (ติดลบ)";
    var negDiff = counted - pos; // matches reconcile / scOverSum (e.g. −2→3 = +5)
    if (counted === 0) {
      return {
        status: "neg",
        pos: pos,
        counted: 0,
        left: -negDiff,
        over: negDiff,
        text: posLabel,
        className: "miss",
      };
    }
    return {
      status: "over",
      pos: pos,
      counted: counted,
      left: -negDiff,
      over: negDiff,
      text: posLabel + " · นับแล้ว " + counted + " · เกิน " + negDiff,
      className: "over",
    };
  }
  var diff = counted - pos;
  if (diff > 0) {
    return {
      status: "over",
      pos: pos,
      counted: counted,
      left: -diff,
      over: diff,
      text: "POS " + pos + " · นับแล้ว " + counted + " · เกิน " + diff,
      className: "over",
    };
  }
  if (diff === 0 && (pos !== 0 || counted !== 0)) {
    return {
      status: "done",
      pos: pos,
      counted: counted,
      left: 0,
      over: 0,
      text: "✓ POS " + pos + " · นับแล้ว " + counted + " · เหลือ 0",
      className: "done",
    };
  }
  return {
    status: "ok",
    pos: pos,
    counted: counted,
    left: pos - counted,
    over: 0,
    text: "POS " + pos + " · นับแล้ว " + counted + " · เหลือ " + (pos - counted),
    className: "ok",
  };
}

/** Type chip counts for Stock Count import rows (sku + pcs). */
export function stockCountImportTypeCounts(rows, bucketFn) {
  bucketFn = bucketFn || rowTypeBucket;
  var out = {
    ALL: { sku: 0, qty: 0 },
    STOCK: { sku: 0, qty: 0 },
    TESTER: { sku: 0, qty: 0 },
    GWPS: { sku: 0, qty: 0 },
    OTH: { sku: 0, qty: 0 },
  };
  (rows || []).forEach(function (r) {
    if (!r) return;
    var q = Number(r.qty) || 0;
    out.ALL.sku++;
    out.ALL.qty += q;
    var t = String(
      r.type ||
        bucketFn({
          sku: r.sku,
          desc: r.desc,
          group: r.group || r.masterGroup || "",
          groupOverride: r.groupOverride || "",
        }) ||
        "STOCK"
    ).toUpperCase();
    if (t === "OTHER") t = "OTH";
    if (!out[t]) t = "OTH";
    out[t].sku++;
    out[t].qty += q;
  });
  return out;
}

/**
 * Filter Stock Count import rows by selected brands + typeCat.
 * Empty selBrands with brandsPresent=false → all rows.
 */
export function filterStockCountImportRows(rows, opts) {
  opts = opts || {};
  var tc = String(opts.typeCat || "ALL")
    .trim()
    .toUpperCase();
  if (tc === "OTHER") tc = "OTH";
  var sel = opts.selBrands;
  var brandFilter = Array.isArray(sel) && sel.length > 0;
  var allow = {};
  if (brandFilter) sel.forEach(function (b) {
    allow[String(b)] = 1;
  });
  var bucketFn = opts.bucketFn || rowTypeBucket;
  return (rows || []).filter(function (r) {
    if (brandFilter && !allow[r.brand]) return false;
    if (tc && tc !== "ALL") {
      var t = String(
        r.type ||
          bucketFn({
            sku: r.sku,
            desc: r.desc,
            group: r.group || r.masterGroup || "",
            groupOverride: r.groupOverride || "",
          }) ||
          "STOCK"
      ).toUpperCase();
      if (t === "OTHER") t = "OTH";
      if (t !== tc) return false;
    }
    return true;
  });
}

/** True when a packing / counter-check line is NOT IN MASTER (no real SKU). */
export function packingLineIsNotInMaster(line) {
  var rawSku = String((line && line.sku) || "").trim();
  var skuUp = rawSku.toUpperCase();
  var flagUp = String((line && line.flag) || "")
    .trim()
    .toUpperCase();
  return (
    !rawSku ||
    rawSku === "-" ||
    skuUp === "NOT IN MASTER" ||
    flagUp === "NOT IN MASTER"
  );
}

/**
 * Deterministic aggregate key for counter check / packed maps.
 * Real SKUs: uppercase trimmed SKU (unchanged). NOT IN MASTER: synthetic per barcode/desc.
 */
export function counterCheckLineKey(line) {
  if (!packingLineIsNotInMaster(line)) {
    return String((line && line.sku) || "")
      .trim()
      .toUpperCase();
  }
  var bc = String((line && (line.barcode || line.ean)) || "").trim();
  if (bc) return "__NIM__:" + bc.toUpperCase();
  var desc = String((line && line.desc) || "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, " ");
  if (desc) return "__NIM__:DESC:" + desc.slice(0, 80);
  return "__NIM__:UNKNOWN";
}

function counterCheckSohBarcodeTallyUnique(tally) {
  var index = Object.create(null);
  Object.keys(tally).forEach(function (ku) {
    var skus = Object.keys(tally[ku]);
    if (skus.length === 1) index[ku] = skus[0];
  });
  return index;
}

/**
 * Exact (compact) vs normalized (barcodeIndexKeys) POS barcode indexes for Counter Check.
 * Ambiguous/shared codes are omitted from each map. Lookup tries exact first, then normalized.
 * @param {object|null|undefined} sohMap
 * @returns {{ exact: Record<string,string>, normalized: Record<string,string> }}
 */
export function counterCheckSohBarcodeIndex(sohMap) {
  var exactTally = Object.create(null);
  var normTally = Object.create(null);
  Object.keys(sohMap || {}).forEach(function (sku) {
    var qty = Number(sohMap[sku] && sohMap[sku].qty) || 0;
    if (qty <= 0) return;
    var bc = sohMap[sku].barcode;
    var compact = compactCode(bc);
    if (compact) {
      var exactKu = compact.toUpperCase();
      if (!exactTally[exactKu]) exactTally[exactKu] = Object.create(null);
      exactTally[exactKu][sku] = 1;
    }
    barcodeIndexKeys(bc).forEach(function (k) {
      var ku = String(k).toUpperCase();
      if (!normTally[ku]) normTally[ku] = Object.create(null);
      normTally[ku][sku] = 1;
    });
  });
  return {
    exact: counterCheckSohBarcodeTallyUnique(exactTally),
    normalized: counterCheckSohBarcodeTallyUnique(normTally),
  };
}

/**
 * Counter Check line key — reconciles NOT IN MASTER scans to POS SOH when code matches SKU or a unique barcode.
 * @param {object} line
 * @param {object|null|undefined} [sohMap]
 * @param {object|null|undefined} [sohBarcodeIndex] — from counterCheckSohBarcodeIndex(sohMap)
 */
export function resolveCounterCheckLineKey(line, sohMap, sohBarcodeIndex) {
  if (!packingLineIsNotInMaster(line)) {
    return String((line && line.sku) || "")
      .trim()
      .toUpperCase();
  }
  if (!sohMap) return counterCheckLineKey(line);
  var idx =
    sohBarcodeIndex != null
      ? sohBarcodeIndex
      : counterCheckSohBarcodeIndex(sohMap);
  var exactIdx = idx.exact || Object.create(null);
  var normIdx = idx.normalized || Object.create(null);
  var code = String((line && (line.barcode || line.ean)) || "").trim();
  if (code) {
    var codeUp = code.toUpperCase();
    if (sohMap[codeUp] && Number(sohMap[codeUp].qty) > 0) return codeUp;
    var compact = compactCode(code);
    if (compact) {
      var exactSku = exactIdx[compact.toUpperCase()];
      if (exactSku) return exactSku;
    }
    var matchedSkus = Object.create(null);
    var lookupKeys = barcodeIndexKeys(code);
    for (var ki = 0; ki < lookupKeys.length; ki++) {
      var ku = String(lookupKeys[ki]).toUpperCase();
      var sku = normIdx[ku];
      if (sku) matchedSkus[sku] = 1;
    }
    var distinct = Object.keys(matchedSkus);
    if (distinct.length === 1) return distinct[0];
  }
  return counterCheckLineKey(line);
}

/** By PK / Excel SKU column — matched POS SKU when a NIM line reconciled. */
export function counterCheckByPkSkuCell(line, resolvedKey) {
  var rk = String(resolvedKey || "");
  if (rk && rk.indexOf("__NIM__:") !== 0) return rk;
  return counterCheckDisplaySku(line);
}

/** User-visible SKU cell (never exposes internal __NIM__ keys). */
export function counterCheckDisplaySku(lineOrRow) {
  if (packingLineIsNotInMaster(lineOrRow)) return "-";
  var sku = String((lineOrRow && lineOrRow.sku) || "").trim();
  return sku ? sku.toUpperCase() : "";
}

/** Row lookup key; prefers stored rowKey from packingCounterCheck. */
export function counterCheckRowKey(row) {
  if (row && row.rowKey) return String(row.rowKey);
  return counterCheckLineKey(row || {});
}

function counterCheckLineCountable(line) {
  var q = Number(line && line.qty) || 0;
  if (q <= 0) return false;
  if (!packingLineIsNotInMaster(line)) {
    return !!String((line && line.sku) || "").trim();
  }
  var bc = String((line && (line.barcode || line.ean)) || "").trim();
  var desc = String((line && line.desc) || "").trim();
  return !!(bc || desc || packingLineIsNotInMaster(line));
}

/** Map packing lines → { SKU_UPPER: totalQty } across all boxes (real SKUs only). */
export function packingSkuQtyMap(lines) {
  var map = {};
  (lines || []).forEach(function (l) {
    if (packingLineIsNotInMaster(l)) return;
    var sku = String((l && l.sku) || "")
      .trim()
      .toUpperCase();
    if (!sku) return;
    var q = Number(l.qty) || 0;
    if (q <= 0) return;
    map[sku] = (map[sku] || 0) + q;
  });
  return map;
}

/**
 * Counter Check draft overlay only — real SKUs plus NOT IN MASTER via resolveCounterCheckLineKey.
 * @param {object|null|undefined} [sohMap] — when omitted, falls back to counterCheckLineKey (no NIM→POS reconcile).
 */
export function counterCheckDraftQtyMap(lines, sohMap) {
  var map = {};
  var bcIdx = sohMap ? counterCheckSohBarcodeIndex(sohMap) : null;
  (lines || []).forEach(function (l) {
    if (!counterCheckLineCountable(l)) return;
    var key = sohMap
      ? resolveCounterCheckLineKey(l, sohMap, bcIdx)
      : counterCheckLineKey(l);
    if (!key) return;
    var q = Number(l.qty) || 0;
    map[key] = (map[key] || 0) + q;
  });
  return map;
}

/** Build SOH lookup { SKU_UPPER: { qty, barcode, desc, group } } from rows. */
export function sohMapFromRows(rows) {
  var map = {};
  (rows || []).forEach(function (r) {
    var sku = String((r && r.sku) || "")
      .trim()
      .toUpperCase();
    if (!sku) return;
    var q = Number(r.qty) || 0;
    if (q === 0) return;
    var g = String((r && (r.group || r.Group)) || "").trim();
    if (!map[sku]) {
      map[sku] = {
        qty: 0,
        barcode: r.barcode || "",
        desc: r.desc || "",
        group: g,
      };
    }
    map[sku].qty += q;
    if (r.barcode && !map[sku].barcode) map[sku].barcode = r.barcode;
    if (r.desc && !map[sku].desc) map[sku].desc = r.desc;
    if (g && !map[sku].group) map[sku].group = g;
  });
  return map;
}

/**
 * Inline POS line math for packing list rows.
 * packed = cumulative qty for SKU across ALL boxes of this PK.
 * @returns {{ status: 'ok'|'done'|'over', soh: number, packed: number, left: number, over: number, text: string, className: string }}
 */
export function formatPackingSohLine(sohQty, packedQty) {
  return formatPackingSohLineDetailed(sohQty, packedQty, null);
}

/**
 * Line SOH text. When packedThis is a number, show counter-wide packed + this-box qty:
 *   POS 6 · แพ็คแล้ว 3 (กล่องนี้ 1) · เหลือ 3
 * Over-pack (packedAll > soh) uses className "over" (red) and เกิน.
 */
export function formatPackingSohLineDetailed(sohQty, packedAllQty, packedThisQty) {
  var soh = Math.max(0, Number(sohQty) || 0);
  var packed = Math.max(0, Number(packedAllQty) || 0);
  var hasThis = packedThisQty != null && packedThisQty !== "";
  var packedThis = hasThis ? Math.max(0, Number(packedThisQty) || 0) : null;
  var thisBit =
    packedThis != null ? " (กล่องนี้ " + packedThis + ")" : "";
  if (packed > soh) {
    var over = packed - soh;
    return {
      status: "over",
      soh: soh,
      packed: packed,
      packedThis: packedThis,
      left: soh - packed,
      over: over,
      text:
        "POS " +
        soh +
        " · แพ็คแล้ว " +
        packed +
        thisBit +
        " · เกิน " +
        over,
      className: "over",
    };
  }
  var left = soh - packed;
  if (left === 0) {
    return {
      status: "done",
      soh: soh,
      packed: packed,
      packedThis: packedThis,
      left: 0,
      over: 0,
      text:
        "✓ POS " +
        soh +
        " · แพ็คแล้ว " +
        packed +
        thisBit +
        " · เหลือ 0",
      className: "done",
    };
  }
  return {
    status: "ok",
    soh: soh,
    packed: packed,
    packedThis: packedThis,
    left: left,
    over: 0,
    text:
      "POS " +
      soh +
      " · แพ็คแล้ว " +
      packed +
      thisBit +
      " · เหลือ " +
      left,
    className: "ok",
  };
}

/**
 * Full line info when SOH map is loaded (null if no map / blank sku).
 * missing → yellow warning text; otherwise formatPackingSohLine.
 */
export function packingSohLineInfo(sku, packedQty, sohMap) {
  return packingSohLineInfoDetailed(sku, packedQty, null, sohMap);
}

/**
 * @param {string} sku
 * @param {number} packedAllQty - packed across counter (all PKs + draft)
 * @param {number|null} packedThisQty - packed in open PK only (optional)
 * @param {object} sohMap
 */
export function packingSohLineInfoDetailed(sku, packedAllQty, packedThisQty, sohMap) {
  if (!sohMap) return null;
  var k = String(sku || "")
    .trim()
    .toUpperCase();
  if (!k) return null;
  var packed = Math.max(0, Number(packedAllQty) || 0);
  var rec = sohMap[k];
  if (!rec) {
    return {
      status: "missing",
      soh: 0,
      packed: packed,
      packedThis:
        packedThisQty != null && packedThisQty !== ""
          ? Math.max(0, Number(packedThisQty) || 0)
          : null,
      left: 0,
      over: 0,
      text: "⚠ ไม่มีใน POS ของ counter นี้",
      className: "miss",
      warn: "ไม่มีใน POS ของ counter นี้",
    };
  }
  return formatPackingSohLineDetailed(rec.qty, packed, packedThisQty);
}

/** Flatten many PK bundles → { SKU: qty }. Same aggregation as packingCounterCheck. */
export function packingCounterPackedMap(pkBundles) {
  var packed = {};
  (pkBundles || []).forEach(function (bundle) {
    var part = packingSkuQtyMap(bundle && bundle.lines ? bundle.lines : bundle);
    Object.keys(part).forEach(function (sku) {
      packed[sku] = (packed[sku] || 0) + part[sku];
    });
  });
  return packed;
}

/**
 * Merge server counter totals with the open draft:
 * packedAll = otherPksMap + thisBoxLocalMap
 * (otherPksMap should exclude the open boxNo's saved lines).
 */
export function packingMergeCounterPacked(otherPksMap, thisBoxLocalMap) {
  var out = {};
  Object.keys(otherPksMap || {}).forEach(function (sku) {
    out[sku] = Number(otherPksMap[sku]) || 0;
  });
  Object.keys(thisBoxLocalMap || {}).forEach(function (sku) {
    out[sku] = (out[sku] || 0) + (Number(thisBoxLocalMap[sku]) || 0);
  });
  return out;
}

/** Summary from an already-aggregated packed map (counter-wide). */
export function packingSohSummaryFromPacked(sohMap, packedMap) {
  if (!sohMap) return null;
  return packingSohSummary(
    Object.keys(packedMap || {}).map(function (sku) {
      return { sku: sku, qty: packedMap[sku] };
    }),
    sohMap
  );
}

/** Short badge for picker/suggestions: "POS 57" or "" if unknown/no SOH. */
export function formatSohPosBadge(sku, sohMap) {
  if (!sohMap) return "";
  var k = String(sku || "")
    .trim()
    .toUpperCase();
  if (!k || !sohMap[k]) return "";
  return "POS " + (Number(sohMap[k].qty) || 0);
}

/**
 * Sticky last-scanned status (short).
 * @returns {{ text: string, className: string } | null}
 */
export function formatPackingSohLastStatus(info) {
  if (!info) return null;
  if (info.status === "missing") {
    return { text: "ไม่มีใน POS", className: "miss" };
  }
  if (info.status === "done") {
    return { text: "✓ ครบ", className: "done" };
  }
  if (info.status === "over") {
    return {
      text: "แพ็ค " + info.packed + " / POS " + info.soh + " · เกิน " + info.over,
      className: "over",
    };
  }
  return {
    text: "แพ็ค " + info.packed + " / POS " + info.soh + " · เหลือ " + info.left,
    className: "ok",
  };
}

/**
 * Whole-list SOH summary for packing pullback.
 * packedPcs counts only SKUs present in SOH (not missing-from-POS packed qty).
 * doneSku = packed >= soh; overSku ⊆ done; leftoverSku = packed < soh.
 * @returns {null | {
 *   posPcs, packedPcs, sohSkuCount, doneSku, overSku, missingSku, leftoverSku, leftoverPcs
 * }}
 */
export function packingSohSummary(lines, sohMap) {
  if (!sohMap) return null;
  var packed = packingSkuQtyMap(lines);
  var posPcs = 0;
  var packedPcs = 0;
  var sohSkuCount = 0;
  var doneSku = 0;
  var overSku = 0;
  var leftoverSku = 0;
  var leftoverPcs = 0;
  Object.keys(sohMap).forEach(function (sku) {
    var soh = Number(sohMap[sku].qty) || 0;
    if (soh <= 0) return;
    sohSkuCount++;
    posPcs += soh;
    var p = packed[sku] || 0;
    packedPcs += p;
    if (p > soh) overSku++;
    if (p >= soh) doneSku++;
    else {
      leftoverSku++;
      leftoverPcs += soh - p;
    }
  });
  var missingSku = 0;
  Object.keys(packed).forEach(function (sku) {
    if (!sohMap[sku]) missingSku++;
  });
  return {
    posPcs: posPcs,
    packedPcs: packedPcs,
    sohSkuCount: sohSkuCount,
    doneSku: doneSku,
    overSku: overSku,
    missingSku: missingSku,
    leftoverSku: leftoverSku,
    leftoverPcs: leftoverPcs,
  };
}

/**
 * Counter-level SOH check across many packing lists.
 * @param {object} sohMap - { SKU: { qty, barcode, desc } }
 * @param {Array<{ boxNo?: string, lines: Array<{sku,qty,desc?,ean?,barcode?,brand?}> }>} pkBundles
 * @returns {null | {
 *   totals: {
 *     pkCount, packedPcs, sohPcs, sohSkuCount,
 *     doneSku, leftoverSku, leftoverPcs, overSku, overPcs, missingSku, missingPcs
 *   },
 *   rows: Array<{
 *     sku, desc, barcode, brand, soh, packed, left, over, status, boxNos
 *   }>,
 *   leftover, over, missing, done
 * }}
 */
export function packingCounterCheck(sohMap, pkBundles) {
  if (!sohMap) return null;
  var bundles = pkBundles || [];
  var sohBcIdx = counterCheckSohBarcodeIndex(sohMap);
  var packed = {};
  var meta = {};
  var boxSet = {};
  bundles.forEach(function (bundle) {
    var boxNo = String((bundle && bundle.boxNo) || "").trim();
    if (boxNo) boxSet[boxNo] = 1;
    (bundle && bundle.lines ? bundle.lines : []).forEach(function (l) {
      if (!counterCheckLineCountable(l)) return;
      var key = resolveCounterCheckLineKey(l, sohMap, sohBcIdx);
      if (!key) return;
      var q = Number(l.qty) || 0;
      packed[key] = (packed[key] || 0) + q;
      if (!meta[key])
        meta[key] = {
          desc: "",
          barcode: "",
          brand: "",
          boxNos: {},
          notInMaster:
            key.indexOf("__NIM__:") === 0 && packingLineIsNotInMaster(l),
        };
      if (l.desc && !meta[key].desc) meta[key].desc = String(l.desc);
      var bc = l.barcode || l.ean || "";
      if (bc && !meta[key].barcode) meta[key].barcode = String(bc);
      if (l.brand && !meta[key].brand) meta[key].brand = String(l.brand);
      if (boxNo) meta[key].boxNos[boxNo] = 1;
    });
  });

  var sohPcs = 0;
  var sohSkuCount = 0;
  var doneSku = 0;
  var leftoverSku = 0;
  var leftoverPcs = 0;
  var overSku = 0;
  var overPcs = 0;
  var packedPcs = 0;
  var completionPackedPcs = 0;
  Object.keys(packed).forEach(function (sku) {
    packedPcs += packed[sku];
  });

  var rows = [];
  Object.keys(sohMap).forEach(function (sku) {
    var soh = Number(sohMap[sku].qty) || 0;
    if (soh <= 0) return;
    sohSkuCount++;
    sohPcs += soh;
    var p = packed[sku] || 0;
    completionPackedPcs += counterCheckCreditedPackedQty(soh, p);
    var m = meta[sku] || { desc: "", barcode: "", brand: "", boxNos: {} };
    var status;
    var left = 0;
    var over = 0;
    // ครบ = exact match only; เกิน counted separately (done+leftover+over = sohSkuCount)
    if (p > soh) {
      status = "over";
      over = p - soh;
      overSku++;
      overPcs += over;
    } else if (p === soh) {
      status = "done";
      doneSku++;
    } else {
      status = "leftover";
      left = soh - p;
      leftoverSku++;
      leftoverPcs += left;
    }
    rows.push({
      rowKey: sku,
      sku: sku,
      desc: sohMap[sku].desc || m.desc || "",
      barcode: sohMap[sku].barcode || m.barcode || "",
      brand: m.brand || "",
      // POS group only — enrichCounterCheck prefers Item Master group when present
      group: sohMap[sku].group || "",
      soh: soh,
      packed: p,
      left: left,
      over: over,
      status: status,
      notInMaster: false,
      boxNos: Object.keys(m.boxNos || {}).sort(),
    });
  });

  var missingSku = 0;
  var missingPcs = 0;
  var missing = [];
  Object.keys(packed).forEach(function (key) {
    // Only positive POS SOH counts as "in POS". Qty 0 / empty entries must not
    // swallow packed lines (e.g. -TST pseudo-SKUs, or stale zero rows).
    var sohQty = sohMap[key] ? Number(sohMap[key].qty) || 0 : 0;
    if (sohQty > 0) return;
    missingSku++;
    missingPcs += packed[key];
    var m = meta[key] || {
      desc: "",
      barcode: "",
      brand: "",
      boxNos: {},
      notInMaster: key.indexOf("__NIM__:") === 0,
    };
    var nim = !!m.notInMaster || key.indexOf("__NIM__:") === 0;
    missing.push({
      rowKey: key,
      sku: nim ? "-" : key,
      desc: m.desc || (sohMap[key] && sohMap[key].desc) || "",
      barcode: m.barcode || (sohMap[key] && sohMap[key].barcode) || "",
      brand: m.brand || "",
      soh: 0,
      packed: packed[key],
      left: 0,
      over: packed[key],
      status: "missing",
      notInMaster: nim,
      flag: nim ? "NOT IN MASTER" : "",
      boxNos: Object.keys(m.boxNos || {}).sort(),
    });
  });

  rows.sort(function (a, b) {
    if (a.status !== b.status) {
      var order = { leftover: 0, over: 1, done: 2 };
      return (order[a.status] || 9) - (order[b.status] || 9);
    }
    if (a.status === "leftover") return b.left - a.left || a.sku.localeCompare(b.sku);
    if (a.status === "over") return b.over - a.over || a.sku.localeCompare(b.sku);
    return a.sku.localeCompare(b.sku);
  });

  var leftover = rows.filter(function (r) {
    return r.status === "leftover";
  });
  var over = rows.filter(function (r) {
    return r.status === "over";
  });
  var done = rows.filter(function (r) {
    return r.status === "done";
  });

  return {
    totals: {
      pkCount: Object.keys(boxSet).length || bundles.length,
      packedPcs: packedPcs,
      completionPackedPcs: completionPackedPcs,
      sohPcs: sohPcs,
      sohSkuCount: sohSkuCount,
      doneSku: doneSku,
      leftoverSku: leftoverSku,
      leftoverPcs: leftoverPcs,
      overSku: overSku,
      overPcs: overPcs,
      missingSku: missingSku,
      missingPcs: missingPcs,
    },
    rows: rows.concat(missing),
    leftover: leftover,
    over: over,
    missing: missing,
    done: done,
  };
}

/**
 * Filter leftover list by query (sku / barcode / desc), optional brand,
 * and optional typeCat (ALL|STOCK|TESTER|GWPS|OTH). Uses row.type when set,
 * else rowTypeBucket(row).
 */
export function filterSohLeftover(rows, query, brand, typeCat) {
  var q = String(query || "").trim();
  var b = String(brand || "")
    .trim()
    .toLowerCase();
  var tc = String(typeCat || "ALL")
    .trim()
    .toUpperCase();
  if (tc === "OTHER") tc = "OTH";
  return (rows || []).filter(function (r) {
    if (tc && tc !== "ALL") {
      var t = String(r.type || rowTypeBucket(r) || "").toUpperCase();
      if (t === "OTHER") t = "OTH";
      if (t !== tc) return false;
    }
    if (b && String(r.brand || "").toLowerCase() !== b) return false;
    if (!q) return true;
    var hay =
      String(r.sku || "") +
      " " +
      String(r.barcode || "") +
      " " +
      String(r.desc || "") +
      " " +
      String(r.brand || "");
    return textMatchesQuery(hay, q);
  });
}

/**
 * Counts of remaining SKUs + leftover qty per type bucket (for filter chips).
 * @returns {{ ALL:{sku:number,qty:number}, STOCK:…, TESTER:…, GWPS:…, OTH:… }}
 */
export function sohLeftoverTypeCounts(rows) {
  var out = {
    ALL: { sku: 0, qty: 0 },
    STOCK: { sku: 0, qty: 0 },
    TESTER: { sku: 0, qty: 0 },
    GWPS: { sku: 0, qty: 0 },
    OTH: { sku: 0, qty: 0 },
  };
  (rows || []).forEach(function (r) {
    if (!r) return;
    var left = Number(r.left) || 0;
    var t = String(r.type || rowTypeBucket(r) || "STOCK").toUpperCase();
    if (t === "OTHER") t = "OTH";
    if (!out[t]) t = "OTH";
    out.ALL.sku += 1;
    out.ALL.qty += left;
    out[t].sku += 1;
    out[t].qty += left;
  });
  return out;
}

/**
 * Extract size/weight from a product description (100ML, 100 ML, 50G).
 * @returns {{ value: number, unit: string, key: string }|null}
 */
export function parseItemSize(desc) {
  var m = /(\d+(?:\.\d+)?)\s*(ML|G)\b/i.exec(String(desc || ""));
  if (!m) return null;
  var value = Number(m[1]);
  if (!isFinite(value) || value <= 0) return null;
  var unit = String(m[2] || "").toUpperCase();
  return { value: value, unit: unit, key: String(value) + unit };
}

var SWAP_DESC_STOP = {
  EDT: 1,
  EDP: 1,
  PERFUME: 1,
  PARFUM: 1,
  SPRAY: 1,
  TESTER: 1,
  VAPORISATEUR: 1,
  FLACON: 1,
  THE: 1,
  AND: 1,
  FOR: 1,
  WITH: 1,
  ML: 1,
  ASMB: 1,
};

/** Significant description tokens for swap matching (size stripped). */
export function swapDescTokens(desc) {
  var d = String(desc || "")
    .toUpperCase()
    .replace(/(\d+(?:\.\d+)?)\s*(ML|G)\b/gi, " ")
    .replace(/[^A-Z0-9\u0E00-\u0E7F]+/g, " ")
    .trim();
  if (!d) return [];
  var out = [];
  var seen = {};
  d.split(/\s+/).forEach(function (tok) {
    if (tok.length < 3) return;
    if (SWAP_DESC_STOP[tok]) return;
    if (seen[tok]) return;
    seen[tok] = 1;
    out.push(tok);
  });
  return out;
}

/**
 * True when descriptions are "very similar" for swap detection
 * (shared ≥2 significant tokens, or one long shared token ≥8 chars).
 */
export function descsVerySimilar(a, b) {
  var ta = swapDescTokens(a);
  var tb = swapDescTokens(b);
  if (!ta.length || !tb.length) return false;
  var setB = {};
  tb.forEach(function (t) {
    setB[t] = 1;
  });
  var shared = 0;
  var longHit = false;
  ta.forEach(function (t) {
    if (!setB[t]) return;
    shared++;
    if (t.length >= 8) longHit = true;
  });
  return shared >= 2 || longHit;
}

function counterCheckSwapStatusesOk(sa, sb) {
  var a = String(sa || "");
  var b = String(sb || "");
  if (a === b) return false;
  var pair = a < b ? a + "|" + b : b + "|" + a;
  return (
    pair === "leftover|over" ||
    pair === "leftover|missing" ||
    pair === "missing|over"
  );
}

function counterCheckSizeKey(row) {
  if (row && row.size && row.size.key) return row.size.key;
  var parsed = parseItemSize(row && row.desc);
  return parsed ? parsed.key : "";
}

/**
 * Detect สลับ (swapped) pairs among counter-check rows.
 * Same barcode (preferred) or very similar description, same size/ML,
 * different SKU, and complementary issue statuses (short↔over / short↔No POS / over↔No POS).
 *
 * @returns {Array<{ a: object, b: object, reason: string, size: string }>}
 */
export function detectCounterCheckSwaps(rows) {
  var list = (rows || []).filter(function (r) {
    return (
      r &&
      r.sku &&
      !r.notInMaster &&
      r.status &&
      r.status !== "done"
    );
  });
  var pairs = [];
  var used = {};

  function tryPair(i, j, reason) {
    var a = list[i];
    var b = list[j];
    if (!a || !b) return;
    var sa = counterCheckRowKey(a);
    var sb = counterCheckRowKey(b);
    if (!sa || !sb || sa === sb) return;
    if (used[sa] || used[sb]) return;
    if (!counterCheckSwapStatusesOk(a.status, b.status)) return;
    var ka = counterCheckSizeKey(a);
    var kb = counterCheckSizeKey(b);
    if (!ka || !kb || ka !== kb) return;
    used[sa] = 1;
    used[sb] = 1;
    pairs.push({ a: a, b: b, reason: reason, size: ka });
  }

  // 1) Same barcode groups
  var byBc = {};
  list.forEach(function (r, idx) {
    var bc = String(r.barcode || "")
      .replace(/\s+/g, "")
      .trim();
    if (!bc) return;
    if (!byBc[bc]) byBc[bc] = [];
    byBc[bc].push(idx);
  });
  Object.keys(byBc).forEach(function (bc) {
    var idxs = byBc[bc];
    if (idxs.length < 2) return;
    for (var i = 0; i < idxs.length; i++) {
      for (var j = i + 1; j < idxs.length; j++) {
        tryPair(idxs[i], idxs[j], "barcode");
      }
    }
  });

  // 2) Similar description + same size (rows not already paired)
  for (var i = 0; i < list.length; i++) {
    var a = list[i];
    var sa = counterCheckRowKey(a);
    if (!sa || used[sa]) continue;
    for (var j = i + 1; j < list.length; j++) {
      var b = list[j];
      var sb = counterCheckRowKey(b);
      if (!sb || used[sb]) continue;
      if (!descsVerySimilar(a.desc, b.desc)) continue;
      tryPair(i, j, "desc");
    }
  }

  return pairs;
}

/**
 * Annotate counter-check rows with type / size / swap partner / draft pcs.
 * Does not change existing status meanings (leftover|over|missing|done).
 * Prefer Item Master group (via opts.lookupMaster / opts.masterBySku) over POS.
 * @param {object} check
 * @param {{
 *   draftPacked?: Record<string, number>,
 *   lookupMaster?: function,
 *   masterBySku?: Record<string, object>
 * }} [opts]
 *   draftPacked = SKU→qty from the open unsaved PK (ยังไม่บันทึก).
 */
export function enrichCounterCheck(check, opts) {
  if (!check) return null;
  opts = opts || {};
  var draftMap = opts.draftPacked || opts.draftMap || {};
  var rows = (check.rows || []).map(function (r) {
    var merged = applyItemMasterToSohRow(r, opts);
    var size = parseItemSize(merged.desc);
    var rowKey = counterCheckRowKey(merged);
    var draftPacked = Number(draftMap[rowKey]) || 0;
    return Object.assign({}, merged, {
      type: String(merged.type || rowTypeBucket(merged) || "STOCK").toUpperCase(),
      size: size,
      swapWith: "",
      swapNote: "",
      swapped: false,
      draftPacked: draftPacked,
    });
  });
  var bySku = {};
  rows.forEach(function (r) {
    bySku[counterCheckRowKey(r)] = r;
  });
  var pairs = detectCounterCheckSwaps(rows);
  pairs.forEach(function (p) {
    var a = bySku[counterCheckRowKey(p.a)];
    var b = bySku[counterCheckRowKey(p.b)];
    if (!a || !b) return;
    a.swapWith = String(b.sku);
    a.swapNote = "สลับกับ " + b.sku;
    a.swapped = true;
    b.swapWith = String(a.sku);
    b.swapNote = "สลับกับ " + a.sku;
    b.swapped = true;
  });
  function slice(status) {
    return rows.filter(function (r) {
      return r.status === status;
    });
  }
  function sliceIssue(issue) {
    return rows.filter(function (r) {
      return counterCheckRowMatchesIssue(r, issue);
    });
  }
  var swappedRows = sliceIssue("swapped");
  var notStarted = sliceIssue("notStarted");
  var partial = sliceIssue("partial");
  var nearDone = sliceIssue("nearDone");
  var unsaved = sliceIssue("unsaved");
  var totals = Object.assign({}, check.totals || {}, {
    swappedSku: swappedRows.length,
    swappedPairs: pairs.length,
    notStartedSku: notStarted.length,
    partialSku: partial.length,
    nearDoneSku: nearDone.length,
    unsavedSku: unsaved.length,
    unsavedPcs: unsaved.reduce(function (n, r) {
      return n + (Number(r.draftPacked) || 0);
    }, 0),
  });
  return Object.assign({}, check, {
    rows: rows,
    leftover: slice("leftover"),
    over: slice("over"),
    missing: slice("missing"),
    done: slice("done"),
    swapped: swappedRows,
    notStarted: notStarted,
    partial: partial,
    nearDone: nearDone,
    unsaved: unsaved,
    swapPairs: pairs,
    totals: totals,
  });
}

/**
 * Chip / filter defs for Counter check issue row.
 * Overlapping views (notStarted+partial = leftover); add new keys here + matcher.
 */
export var COUNTER_CHECK_ISSUE_DEFS = [
  { key: "ALL", label: "All" },
  { key: "issues", label: "มีปัญหา" },
  { key: "notStarted", label: "ยังไม่เริ่ม" },
  { key: "partial", label: "แพ็คบางส่วน" },
  { key: "nearDone", label: "ใกล้ครบ" },
  { key: "leftover", label: "ขาด" },
  { key: "over", label: "เกิน" },
  { key: "missing", label: "No POS" },
  { key: "done", label: "ครบ" },
  { key: "swapped", label: "สลับ" },
  { key: "notInMaster", label: "No Master" },
  { key: "unsaved", label: "ยังไม่บันทึก" },
];

export var COUNTER_CHECK_TYPE_DEFS = [
  { key: "ALL", label: "All" },
  { key: "STOCK", label: "Stock" },
  { key: "TESTER", label: "Tester" },
  { key: "GWPS", label: "GWPs" },
  { key: "OTH", label: "Other" },
];

/**
 * Left pcs for one counter-check row — same as All SKUs "Left":
 * max(0, POS SOH − packed). Prefer stored `left` when present.
 */
function counterCheckRowRemaining(r) {
  if (!r) return 0;
  if (r.left != null && r.left !== "") {
    var stored = Number(r.left);
    if (isFinite(stored)) return stored > 0 ? stored : 0;
  }
  var soh = Number(r.soh) || 0;
  var packed = Number(r.packed) || 0;
  var rem = soh - packed;
  return rem > 0 ? rem : 0;
}

/** Normalize issue chip / filter keys (Thai aliases → canonical). */
export function normalizeCounterCheckIssueCat(issue) {
  var ic = String(issue || "ALL")
    .trim()
    .toLowerCase();
  if (!ic || ic === "all") return "ALL";
  if (ic === "มีปัญหา" || ic === "issues" || ic === "issue" || ic === "discrepancy" || ic === "diff")
    return "issues";
  if (ic === "ขาด" || ic === "short" || ic === "leftover") return "leftover";
  if (ic === "เกิน" || ic === "over") return "over";
  if (ic === "nopos" || ic === "no_pos" || ic === "no pos" || ic === "missing")
    return "missing";
  if (ic === "ครบ" || ic === "ok" || ic === "done") return "done";
  if (ic === "สลับ" || ic === "swap" || ic === "swapped") return "swapped";
  if (
    ic === "notinmaster" ||
    ic === "not_in_master" ||
    ic === "not-in-master" ||
    ic === "not in master" ||
    ic === "nomaster" ||
    ic === "no master" ||
    ic === "nim"
  )
    return "notInMaster";
  if (
    ic === "ยังไม่เริ่ม" ||
    ic === "notstarted" ||
    ic === "not_started" ||
    ic === "not-started"
  )
    return "notStarted";
  if (
    ic === "แพ็คบางส่วน" ||
    ic === "partial" ||
    ic === "part" ||
    ic === "inprogress"
  )
    return "partial";
  if (
    ic === "ใกล้ครบ" ||
    ic === "neardone" ||
    ic === "near_done" ||
    ic === "near-done"
  )
    return "nearDone";
  if (
    ic === "ยังไม่บันทึก" ||
    ic === "unsaved" ||
    ic === "draft" ||
    ic === "open"
  )
    return "unsaved";
  return String(issue || "").trim() || "ALL";
}

/**
 * Whether a row belongs in an issue chip / filter (overlapping views allowed).
 * ขาด = leftover status; ยังไม่เริ่ม / แพ็คบางส่วน partition leftover;
 * ใกล้ครบ = packed>0 and left∈{1,2}; ยังไม่บันทึก = draftPacked>0;
 * มีปัญหา = leftover|over|missing; No Master = notInMaster.
 */
export function counterCheckRowMatchesIssue(r, issueCat) {
  if (!r) return false;
  var ic = normalizeCounterCheckIssueCat(issueCat);
  if (!ic || ic === "ALL") return true;
  var soh = Number(r.soh) || 0;
  var packed = Number(r.packed) || 0;
  var left = counterCheckRowRemaining(r);
  var st = String(r.status || "");
  if (ic === "issues") return st === "leftover" || st === "over" || st === "missing";
  if (ic === "swapped") return !!r.swapped;
  if (ic === "notInMaster") {
    return !!(r.notInMaster || String(r.flag || "").toUpperCase() === "NOT IN MASTER");
  }
  if (ic === "leftover" || ic === "over" || ic === "missing" || ic === "done") {
    return st === ic;
  }
  if (ic === "notStarted") return soh > 0 && packed === 0;
  if (ic === "partial") return soh > 0 && packed > 0 && packed < soh;
  if (ic === "nearDone") return packed > 0 && left >= 1 && left <= 2;
  if (ic === "unsaved") return (Number(r.draftPacked) || 0) > 0;
  return st === ic;
}

/**
 * Overlapping flag labels for Excel Flags column (Thai).
 * @returns {string[]}
 */
export function counterCheckRowFlags(r) {
  var flags = [];
  if (!r) return flags;
  if (counterCheckRowMatchesIssue(r, "notStarted")) flags.push("ยังไม่เริ่ม");
  if (counterCheckRowMatchesIssue(r, "partial")) flags.push("แพ็คบางส่วน");
  if (counterCheckRowMatchesIssue(r, "nearDone")) flags.push("ใกล้ครบ");
  if (r.swapped) flags.push("สลับ");
  if (counterCheckRowMatchesIssue(r, "unsaved")) flags.push("ยังไม่บันทึก");
  if (r.notInMaster || String(r.flag || "").toUpperCase() === "NOT IN MASTER") {
    flags.push("NOT IN MASTER");
  }
  return flags;
}

/**
 * Aggregate SKU / packed / remaining for a counter-check row set.
 * Remaining = sum of Left (SOH − packed, min 0) — matches All SKUs Left.
 * Packed includes No POS rows so totals reconcile with Summary Packed pcs.
 * @returns {{ sku: number, packed: number, remaining: number }}
 */
export function counterCheckRowStats(rows, opts) {
  opts = opts || {};
  var useDraft = !!opts.useDraftPacked;
  var out = { sku: 0, packed: 0, remaining: 0 };
  (rows || []).forEach(function (r) {
    if (!r) return;
    out.sku += 1;
    out.packed += useDraft
      ? Number(r.draftPacked) || 0
      : Number(r.packed) || 0;
    out.remaining += counterCheckRowRemaining(r);
  });
  return out;
}

function emptyChipStat() {
  return { sku: 0, packed: 0, remaining: 0 };
}

function addChipStat(bucket, r, useDraft) {
  bucket.sku += 1;
  bucket.packed += useDraft
    ? Number(r.draftPacked) || 0
    : Number(r.packed) || 0;
  bucket.remaining += counterCheckRowRemaining(r);
}

/**
 * Two-line chip copy: title = "ขาด 422", sub = "แพ็ค 87 · เหลือ 3485".
 * Pure string helper so UI stays thin and future issue keys reuse the same shape.
 */
export function formatCounterCheckChipLines(label, stats) {
  var s = stats || emptyChipStat();
  return {
    title: String(label || "") + " " + (Number(s.sku) || 0),
    sub:
      "แพ็ค " +
      (Number(s.packed) || 0) +
      " · เหลือ " +
      (Number(s.remaining) || 0),
  };
}

/**
 * Type chip stats (Stock/Tester/GWPs/Other) for a row set already scoped by
 * the other filter (e.g. current issue). Keys stay stable for new groups.
 * @returns {{ ALL, STOCK, TESTER, GWPS, OTH }} each { sku, packed, remaining }
 */
export function counterCheckTypeCounts(rows) {
  var out = {
    ALL: emptyChipStat(),
    STOCK: emptyChipStat(),
    TESTER: emptyChipStat(),
    GWPS: emptyChipStat(),
    OTH: emptyChipStat(),
  };
  (rows || []).forEach(function (r) {
    if (!r) return;
    var t = String(r.type || rowTypeBucket(r) || "STOCK").toUpperCase();
    if (t === "OTHER") t = "OTH";
    if (!out[t]) t = "OTH";
    addChipStat(out.ALL, r, false);
    addChipStat(out[t], r, false);
  });
  return out;
}

/**
 * Issue chip stats within a row set already scoped by the other filter.
 * Includes overlapping views (notStarted/partial/nearDone/unsaved).
 * Unsaved.packed = sum(draftPacked) so the chip shows draft pcs.
 * @returns {Record<string, { sku: number, packed: number, remaining: number }>}
 */
export function counterCheckIssueCounts(rows) {
  var out = {
    ALL: emptyChipStat(),
    issues: emptyChipStat(),
    notStarted: emptyChipStat(),
    partial: emptyChipStat(),
    nearDone: emptyChipStat(),
    leftover: emptyChipStat(),
    over: emptyChipStat(),
    missing: emptyChipStat(),
    done: emptyChipStat(),
    swapped: emptyChipStat(),
    notInMaster: emptyChipStat(),
    unsaved: emptyChipStat(),
  };
  (rows || []).forEach(function (r) {
    if (!r) return;
    addChipStat(out.ALL, r, false);
    COUNTER_CHECK_ISSUE_DEFS.forEach(function (def) {
      if (def.key === "ALL") return;
      if (!counterCheckRowMatchesIssue(r, def.key)) return;
      if (!out[def.key]) out[def.key] = emptyChipStat();
      addChipStat(out[def.key], r, def.key === "unsaved");
    });
  });
  return out;
}

/** Issue keys shown on the Counter check donut + status breakdown card. */
export var COUNTER_CHECK_DASH_ISSUE_KEYS = [
  "done",
  "partial",
  "notStarted",
  "over",
];

/**
 * Packed qty credited toward SOH completion for one SKU (caps over-packs).
 * @param {number} soh
 * @param {number} packed
 */
export function counterCheckCreditedPackedQty(soh, packed) {
  var s = Number(soh) || 0;
  if (s <= 0) return 0;
  var p = Number(packed) || 0;
  if (p < 0) p = 0;
  return Math.min(p, s);
}

/**
 * Sum credited packed + POS pcs for donut / group completion %.
 * @param {Array<{ soh?: number, packed?: number }>} rows
 * @returns {{ credited: number, pos: number }}
 */
export function counterCheckRowsCompletionPacked(rows) {
  var credited = 0;
  var pos = 0;
  (rows || []).forEach(function (r) {
    if (!r) return;
    var soh = Number(r.soh) || 0;
    if (soh <= 0) return;
    pos += soh;
    credited += counterCheckCreditedPackedQty(soh, r.packed);
  });
  return { credited: credited, pos: pos };
}

function counterCheckGroupTypeCompletion(rows, typeKey) {
  var credited = 0;
  var pos = 0;
  (rows || []).forEach(function (r) {
    if (!r) return;
    var t = String(r.type || rowTypeBucket(r) || "STOCK").toUpperCase();
    if (t === "OTHER") t = "OTH";
    if (t !== typeKey) return;
    var soh = Number(r.soh) || 0;
    if (soh <= 0) return;
    pos += soh;
    credited += counterCheckCreditedPackedQty(soh, r.packed);
  });
  return { credited: credited, pos: pos };
}

/**
 * Packed ÷ POS pcs completion % (0–100), safe when pos is 0.
 * @param {number} packedPcs
 * @param {number} posPcs POS target (SOH pcs or group packed+remaining)
 */
export function counterCheckPcsCompletionPct(packedPcs, posPcs) {
  var pos = Number(posPcs) || 0;
  if (pos <= 0) return 0;
  var packed = Number(packedPcs) || 0;
  var pct = (packed / pos) * 100;
  if (pct < 0) pct = 0;
  if (pct > 100) pct = 100;
  return Math.round(pct * 10) / 10;
}

/** Progress bar / % tone: green ≥90%, amber 65–89%, red <65%. */
export function counterCheckProgressTone(pct) {
  var n = Number(pct) || 0;
  if (n >= 90) return "ok";
  if (n >= 65) return "warn";
  return "bad";
}

/**
 * Donut segment sizes from issue chip stats (SKU counts).
 * @param {Record<string, { sku?: number }>} issueCounts
 * @returns {{ segments: Array<{ key: string, count: number }>, totalSku: number }}
 */
export function counterCheckDonutSegments(issueCounts) {
  issueCounts = issueCounts || {};
  var segments = [];
  var totalSku = 0;
  COUNTER_CHECK_DASH_ISSUE_KEYS.forEach(function (key) {
    var bucket = issueCounts[key];
    var count = bucket ? Number(bucket.sku) || 0 : 0;
    if (count < 0) count = 0;
    totalSku += count;
    segments.push({ key: key, count: count });
  });
  return { segments: segments, totalSku: totalSku };
}

/**
 * SVG stroke-dasharray arcs for an inline donut (no external chart lib).
 * @param {Array<{ key: string, count: number }>} segments
 * @param {{ r?: number, stroke?: number }} [opts]
 * @returns {Array<{ key: string, dash: string, offset: number, len: number }>}
 */
export function counterCheckDonutArcs(segments, opts) {
  opts = opts || {};
  var r = Number(opts.r) || 48;
  var stroke = Number(opts.stroke) || 14;
  var C = 2 * Math.PI * r;
  var total =
    (segments || []).reduce(function (n, s) {
      return n + (Number(s.count) || 0);
    }, 0) || 0;
  var use = total > 0 ? total : 1;
  var offset = 0;
  var out = [];
  (segments || []).forEach(function (seg) {
    var count = Number(seg.count) || 0;
    if (count <= 0) return;
    var len = (count / use) * C;
    out.push({
      key: seg.key,
      dash: len + " " + (C - len),
      offset: offset,
      len: len,
      stroke: stroke,
      r: r,
    });
    offset += len;
  });
  return out;
}

function counterCheckGroupLeftSku(rows, typeKey) {
  var n = 0;
  (rows || []).forEach(function (r) {
    if (!r || (Number(r.soh) || 0) <= 0) return;
    var t = String(r.type || rowTypeBucket(r) || "STOCK").toUpperCase();
    if (t === "OTHER") t = "OTH";
    if (t !== typeKey) return;
    if ((Number(r.left) || 0) > 0 || r.status === "leftover") n++;
  });
  return n;
}

/**
 * Horizontal group progress rows for the Counter check dashboard.
 * Uses type chip stats (packed + remaining = POS pcs per group).
 */
export function counterCheckGroupBars(typeCounts, rows) {
  typeCounts = typeCounts || {};
  var list = [];
  var hasRows = Array.isArray(rows);
  COUNTER_CHECK_TYPE_DEFS.forEach(function (def) {
    if (def.key === "ALL") return;
    var st = typeCounts[def.key] || emptyChipStat();
    var comp = counterCheckGroupTypeCompletion(rows, def.key);
    var pos = hasRows
      ? comp.pos
      : (Number(st.packed) || 0) + (Number(st.remaining) || 0);
    var pct = counterCheckPcsCompletionPct(
      hasRows ? comp.credited : Number(st.packed) || 0,
      pos
    );
    list.push({
      key: def.key,
      label: def.label,
      sku: Number(st.sku) || 0,
      packed: Number(st.packed) || 0,
      remaining: Number(st.remaining) || 0,
      pos: pos,
      pct: pct,
      tone: counterCheckProgressTone(pct),
      leftSku: counterCheckGroupLeftSku(rows, def.key),
    });
  });
  var any = list.some(function (g) {
    return g.sku > 0;
  });
  return any ? list.filter(function (g) { return g.sku > 0; }) : list;
}

/**
 * Filter counter-check rows by search / brand / typeCat / issueCat.
 * issueCat supports overlapping views (issues|notStarted|partial|nearDone|notInMaster|unsaved)
 * plus leftover|over|missing|done|swapped. Search also matches PK box numbers.
 */
export function filterCounterCheckRows(rows, opts) {
  opts = opts || {};
  var q = String(opts.query != null ? opts.query : opts.q || "").trim();
  var b = String(opts.brand || "")
    .trim()
    .toLowerCase();
  var tc = String(opts.typeCat || "ALL")
    .trim()
    .toUpperCase();
  if (tc === "OTHER") tc = "OTH";
  var ic = normalizeCounterCheckIssueCat(opts.issueCat || opts.tab || "ALL");
  return (rows || []).filter(function (r) {
    if (!r) return false;
    if (tc && tc !== "ALL") {
      var t = String(r.type || rowTypeBucket(r) || "").toUpperCase();
      if (t === "OTHER") t = "OTH";
      if (t !== tc) return false;
    }
    if (ic && ic !== "ALL" && !counterCheckRowMatchesIssue(r, ic)) return false;
    if (b && String(r.brand || "").toLowerCase() !== b) return false;
    if (!q) return true;
    var hay =
      String(r.sku || "") +
      " " +
      String(r.barcode || "") +
      " " +
      String(r.desc || "") +
      " " +
      String(r.brand || "") +
      " " +
      String(r.swapWith || "") +
      " " +
      (Array.isArray(r.boxNos)
        ? r.boxNos
            .map(function (no) {
              return String(no) + " " + formatDisplayBoxNo(no);
            })
            .join(" ")
        : "");
    return textMatchesQuery(hay, q);
  });
}

/** Sort options for Counter check reconciliation table. */
export var COUNTER_CHECK_SORT_DEFS = [
  { key: "default", label: "ค่าเริ่มต้น · Default" },
  { key: "shortDesc", label: "ขาดมากสุด → น้อย" },
  { key: "overDesc", label: "เกิน / No POS มากสุด" },
  { key: "absDiffDesc", label: "ส่วนต่างมากสุด |Diff|" },
  { key: "pctAsc", label: "% ครบต่ำสุด → สูงสุด" },
  { key: "sohDesc", label: "ยอด POS มากสุด" },
  { key: "skuAsc", label: "SKU A → Z" },
  { key: "brandAsc", label: "Brand A → Z" },
];

/** Signed variance: Packed − POS SOH (negative = short, positive = over / No POS, 0 = exact). */
export function counterCheckRowDiff(r) {
  if (!r) return 0;
  return (Number(r.packed) || 0) - (Number(r.soh) || 0);
}

/** Row completion % (0–100, 1 decimal). Returns null when POS SOH is 0 (No POS). */
export function counterCheckRowPct(r) {
  if (!r) return 0;
  var soh = Number(r.soh) || 0;
  if (soh <= 0) return null;
  return counterCheckPcsCompletionPct(Number(r.packed) || 0, soh);
}

/** Sort Counter check rows without mutating the input array. */
export function sortCounterCheckRows(rows, sortKey) {
  var list = (rows || []).slice();
  var key = String(sortKey || "default").trim();
  if (!key || key === "default") return list;
  function tieId(r) {
    return String(
      (r && (r.sku || r.barcode || r.desc)) || ""
    ).toUpperCase();
  }
  function extraOf(r) {
    if (!r) return 0;
    if (String(r.status) === "missing") return Number(r.packed) || 0;
    return Number(r.over) || Math.max(0, counterCheckRowDiff(r));
  }
  return list.sort(function (a, b) {
    var diff = 0;
    if (key === "shortDesc") {
      diff = counterCheckRowRemaining(b) - counterCheckRowRemaining(a);
      if (!diff) diff = (Number(b.soh) || 0) - (Number(a.soh) || 0);
    } else if (key === "overDesc") {
      diff = extraOf(b) - extraOf(a);
      if (!diff) diff = (Number(b.packed) || 0) - (Number(a.packed) || 0);
    } else if (key === "absDiffDesc") {
      diff =
        Math.abs(counterCheckRowDiff(b)) - Math.abs(counterCheckRowDiff(a));
      if (!diff) diff = counterCheckRowRemaining(b) - counterCheckRowRemaining(a);
    } else if (key === "pctAsc") {
      var pa = counterCheckRowPct(a);
      var pb = counterCheckRowPct(b);
      var va = pa == null ? 101 : pa;
      var vb = pb == null ? 101 : pb;
      diff = va - vb;
      if (!diff) diff = counterCheckRowRemaining(b) - counterCheckRowRemaining(a);
    } else if (key === "sohDesc") {
      diff = (Number(b.soh) || 0) - (Number(a.soh) || 0);
      if (!diff) diff = counterCheckRowRemaining(b) - counterCheckRowRemaining(a);
    } else if (key === "skuAsc") {
      diff = tieId(a).localeCompare(tieId(b));
    } else if (key === "brandAsc") {
      diff = String(a.brand || "\uffff").localeCompare(
        String(b.brand || "\uffff")
      );
      if (!diff) diff = counterCheckRowRemaining(b) - counterCheckRowRemaining(a);
    }
    if (diff) return diff;
    return tieId(a).localeCompare(tieId(b));
  });
}

/** Executive KPI metrics for Counter check hero cards & Summary sheet. */
export function counterCheckKpiSummary(check, rows) {
  var t = (check && check.totals) || {};
  var list = rows || (check && check.rows) || [];
  var posPcs = Number(t.sohPcs) || 0;
  var packedPcs = Number(t.packedPcs) || 0;
  var credited = Number(t.completionPackedPcs);
  if (!isFinite(credited)) credited = counterCheckRowsCompletionPacked(list).credited;
  var pct = counterCheckPcsCompletionPct(credited, posPcs);
  var notStartedSku = 0;
  var partialSku = 0;
  var nimSku = 0;
  var nimPcs = 0;
  var issueSku = 0;
  list.forEach(function (r) {
    if (!r) return;
    if (counterCheckRowMatchesIssue(r, "notStarted")) notStartedSku += 1;
    else if (counterCheckRowMatchesIssue(r, "partial")) partialSku += 1;
    if (counterCheckRowMatchesIssue(r, "issues")) issueSku += 1;
    if (counterCheckRowMatchesIssue(r, "notInMaster")) {
      nimSku += 1;
      nimPcs += Number(r.packed) || 0;
    }
  });
  var overPcs = Number(t.overPcs) || 0;
  var missingPcs = Number(t.missingPcs) || 0;
  return {
    pct: pct,
    tone: counterCheckProgressTone(pct),
    sohSkuCount: Number(t.sohSkuCount) || 0,
    sohPcs: posPcs,
    packedPcs: packedPcs,
    creditedPcs: credited,
    pkCount: Number(t.pkCount) || 0,
    netVariance: packedPcs - posPcs,
    doneSku: Number(t.doneSku) || 0,
    leftoverSku: Number(t.leftoverSku) || 0,
    leftoverPcs: Number(t.leftoverPcs) || 0,
    notStartedSku: notStartedSku,
    partialSku: partialSku,
    overSku: Number(t.overSku) || 0,
    overPcs: overPcs,
    missingSku: Number(t.missingSku) || 0,
    missingPcs: missingPcs,
    extraPcs: overPcs + missingPcs,
    issueSku: issueSku,
    swappedSku: Number(t.swappedSku) || 0,
    swapPairCount: Array.isArray(check && check.swapPairs) ? check.swapPairs.length : 0,
    notInMasterSku: nimSku,
    notInMasterPcs: nimPcs,
  };
}

/** Brand-level progress & discrepancy summary, ordered by total discrepancy pcs desc. */
export function counterCheckBrandBreakdown(rows, opts) {
  opts = opts || {};
  var limit = Number(opts.limit) || 0;
  var by = {};
  (rows || []).forEach(function (r) {
    if (!r) return;
    var br = String(r.brand || "").trim() || "—";
    if (!by[br]) {
      by[br] = {
        brand: br,
        skuCount: 0,
        issueSku: 0,
        posPcs: 0,
        packedPcs: 0,
        creditedPcs: 0,
        leftPcs: 0,
        overPcs: 0,
        missingPcs: 0,
      };
    }
    var b = by[br];
    var soh = Number(r.soh) || 0;
    var packed = Number(r.packed) || 0;
    b.skuCount += 1;
    if (counterCheckRowMatchesIssue(r, "issues")) b.issueSku += 1;
    b.posPcs += soh;
    b.packedPcs += packed;
    if (soh > 0) b.creditedPcs += counterCheckCreditedPackedQty(soh, packed);
    b.leftPcs += counterCheckRowRemaining(r);
    if (String(r.status) === "over") b.overPcs += Number(r.over) || Math.max(0, packed - soh);
    if (String(r.status) === "missing") b.missingPcs += packed;
  });
  var list = Object.keys(by)
    .map(function (k) {
      var b = by[k];
      b.diffPcs = b.packedPcs - b.posPcs;
      b.discrepancyPcs = b.leftPcs + b.overPcs + b.missingPcs;
      b.pct = counterCheckPcsCompletionPct(b.creditedPcs, b.posPcs);
      b.tone = counterCheckProgressTone(b.pct);
      return b;
    })
    .sort(function (a, b) {
      return (
        b.discrepancyPcs - a.discrepancyPcs ||
        b.posPcs - a.posPcs ||
        a.brand.localeCompare(b.brand)
      );
    });
  return limit > 0 ? list.slice(0, limit) : list;
}

/**
 * Map each counter-check rowKey → sorted per-PK qty breakdown:
 * `{ [rowKey]: [{ boxNo, qty, boxSeqs }] }`.
 */
export function counterCheckBuildRowPkMap(bundles, sohMap) {
  var sohBcIdx = sohMap ? counterCheckSohBarcodeIndex(sohMap) : null;
  var acc = {};
  (bundles || []).forEach(function (b) {
    if (!b) return;
    var no = String(b.boxNo || "").trim() || "(เปิดอยู่)";
    if (no === "__open__") no = "(เปิดอยู่)";
    (b.lines || []).forEach(function (l) {
      if (!counterCheckLineCountable(l)) return;
      var qty = Number(l.qty) || 0;
      if (qty <= 0) return;
      var lk = sohMap
        ? resolveCounterCheckLineKey(l, sohMap, sohBcIdx)
        : counterCheckLineKey(l);
      if (!lk) return;
      if (!acc[lk]) acc[lk] = {};
      if (!acc[lk][no]) acc[lk][no] = { boxNo: no, qty: 0, boxSeqs: {} };
      acc[lk][no].qty += qty;
      var seq = Math.round(Number(l.boxSeq != null ? l.boxSeq : l.box) || 1) || 1;
      acc[lk][no].boxSeqs[seq] = 1;
    });
  });
  var out = {};
  Object.keys(acc).forEach(function (lk) {
    out[lk] = Object.keys(acc[lk])
      .sort()
      .map(function (no) {
        var entry = acc[lk][no];
        return {
          boxNo: entry.boxNo,
          qty: entry.qty,
          boxSeqs: Object.keys(entry.boxSeqs)
            .map(Number)
            .sort(function (a, c) {
              return a - c;
            }),
        };
      });
  });
  return out;
}

/**
 * Per-PK box reconciliation overview so staff can inspect each box and spot
 * which boxes hold over/No-POS/NOT-IN-MASTER/swapped items.
 */
export function counterCheckBuildPkOverview(bundles, check, sohMap) {
  var rows = (check && check.rows) || [];
  var byKey = {};
  rows.forEach(function (r) {
    var k = counterCheckRowKey(r);
    if (k) byKey[k] = r;
  });
  var sohBcIdx = sohMap ? counterCheckSohBarcodeIndex(sohMap) : null;
  var byBox = {};
  (bundles || []).forEach(function (b) {
    if (!b) return;
    var rawNo = String(b.boxNo || "").trim();
    var isOpen =
      !rawNo || rawNo === "__open__" || rawNo.indexOf("(เปิดอยู่") === 0;
    var no = !rawNo || rawNo === "__open__" ? "(เปิดอยู่)" : rawNo;
    var draftId = String(b.draftId || "").trim();
    if (!byBox[no]) {
      byBox[no] = {
        boxNo: no,
        draftId: draftId,
        isOpen: isOpen,
        lineCount: 0,
        totalPcs: 0,
        issueCount: 0,
        overCount: 0,
        missingCount: 0,
        leftoverCount: 0,
        nimCount: 0,
        swappedCount: 0,
        items: [],
      };
    } else if (draftId && !byBox[no].draftId) {
      byBox[no].draftId = draftId;
    }
    var box = byBox[no];
    (b.lines || []).forEach(function (l) {
      if (!counterCheckLineCountable(l)) return;
      var qty = Number(l.qty) || 0;
      if (qty <= 0) return;
      var lk = sohMap
        ? resolveCounterCheckLineKey(l, sohMap, sohBcIdx)
        : counterCheckLineKey(l);
      var info = byKey[lk] || null;
      var st = info ? String(info.status || "") : "missing";
      var soh = info ? Number(info.soh) || 0 : 0;
      var packed = info ? Number(info.packed) || 0 : qty;
      var isNim = !!(
        (info && info.notInMaster) ||
        packingLineIsNotInMaster(l)
      );
      var isSwapped = !!(info && info.swapped);
      var isBoxAlert = st === "over" || st === "missing" || isNim || isSwapped;
      box.lineCount += 1;
      box.totalPcs += qty;
      if (st === "over") box.overCount += 1;
      if (st === "missing") box.missingCount += 1;
      if (st === "leftover") box.leftoverCount += 1;
      if (isNim) box.nimCount += 1;
      if (isSwapped) box.swappedCount += 1;
      if (isBoxAlert) box.issueCount += 1;
      box.items.push({
        rowKey: lk,
        sku: info ? counterCheckDisplaySku(info) : String(l.sku || "").trim(),
        barcode: String(
          (info && info.barcode) || l.barcode || l.ean || ""
        ).trim(),
        desc: String((info && info.desc) || l.desc || "").trim(),
        brand: String((info && info.brand) || l.brand || "").trim(),
        type: info
          ? String(info.type || rowTypeBucket(info) || "STOCK").toUpperCase()
          : rowTypeBucket(l),
        qty: qty,
        soh: soh,
        packed: packed,
        diff: packed - soh,
        status: st,
        notInMaster: isNim,
        swapped: isSwapped,
        swapNote: info ? String(info.swapNote || "") : "",
        boxSeq:
          Math.round(Number(l.boxSeq != null ? l.boxSeq : l.box) || 1) || 1,
      });
    });
  });
  return Object.keys(byBox)
    .map(function (k) {
      return byBox[k];
    })
    .sort(function (a, b) {
      return (
        b.issueCount - a.issueCount ||
        (a.isOpen === b.isOpen ? 0 : a.isOpen ? -1 : 1) ||
        a.boxNo.localeCompare(b.boxNo)
      );
    });
}

/**
 * Format targeted reconciliation text reports for LINE / team chat.
 * Modes: "executive" | "shortage" | "overMissing" | "swapped"
 */
export function formatCounterCheckCopyReport(mode, opts) {
  opts = opts || {};
  var counter = String(opts.counter || "").trim();
  var asOf = String(opts.asOf || "—").trim();
  var check = opts.check || { rows: [], totals: {}, swapPairs: [] };
  var rows = opts.rows || check.rows || [];
  var kpi = counterCheckKpiSummary(check, rows);
  var rowPkMap = opts.rowPkMap || {};
  var includedOpen = !!opts.includedOpen;
  var m = String(mode || "executive").trim();

  function fmtPkTrail(r) {
    var k = counterCheckRowKey(r);
    var pks = (k && rowPkMap[k]) || null;
    if (pks && pks.length) {
      return pks
        .map(function (p) {
          return formatDisplayBoxNo(p.boxNo) + " ×" + p.qty;
        })
        .join(", ");
    }
    return (r.boxNos || []).map(formatDisplayBoxNo).join(", ");
  }

  function skuDisp(r) {
    var s = counterCheckDisplaySku(r);
    if (r.notInMaster && r.barcode) return (s === "-" ? r.barcode : s + " / " + r.barcode);
    return s || r.barcode || "-";
  }

  var varSign = kpi.netVariance > 0 ? "+" + kpi.netVariance : String(kpi.netVariance);
  var head = [
    "Counter check · " + counter,
    "SOH ณ " + asOf + " · " + kpi.sohSkuCount + " SKU · " + kpi.sohPcs + " ชิ้น",
    "PK " + kpi.pkCount + (includedOpen ? " (รวมใบที่เปิดอยู่)" : "") +
      " · แพ็ค " + kpi.packedPcs + " ชิ้น · ครบ " + kpi.pct + "% (ส่วนต่าง " + varSign + ")",
  ];

  if (m === "shortage") {
    var shorts = sortCounterCheckRows(
      rows.filter(function (r) {
        return counterCheckRowMatchesIssue(r, "leftover");
      }),
      "shortDesc"
    );
    var lines = head.concat([
      "--- รายการที่ยังขาด (" + shorts.length + " SKU / ขาด " + kpi.leftoverPcs + " ชิ้น) ---",
    ]);
    if (!shorts.length) {
      lines.push("✓ ไม่มีรายการขาด แพ็คครบตาม POS แล้ว");
    } else {
      shorts.slice(0, 100).forEach(function (r) {
        lines.push(
          "- [" + (r.type || "STOCK") + "] " + skuDisp(r) +
            " | ขาด " + r.left + " (POS " + r.soh + " / แพ็ค " + r.packed + ") · " +
            String(r.desc || "").slice(0, 56)
        );
      });
      if (shorts.length > 100) lines.push("… +" + (shorts.length - 100) + " รายการ");
    }
    return lines.join("\n");
  }

  if (m === "overMissing") {
    var extras = sortCounterCheckRows(
      rows.filter(function (r) {
        var st = String(r.status || "");
        return st === "over" || st === "missing";
      }),
      "overDesc"
    );
    var lines2 = head.concat([
      "--- เกิน + No POS (" + extras.length + " SKU / +" + kpi.extraPcs + " ชิ้น) ---",
    ]);
    if (!extras.length) {
      lines2.push("✓ ไม่มีรายการเกินหรือไม่มีใน POS");
    } else {
      extras.slice(0, 100).forEach(function (r) {
        var tag = r.status === "missing" ? "No POS +" + r.packed : "เกิน +" + r.over + " (POS " + r.soh + "/แพ็ค " + r.packed + ")";
        var pks = fmtPkTrail(r);
        lines2.push(
          "- " + skuDisp(r) + " [" + tag + "]" +
            (r.notInMaster ? " [NIM]" : "") +
            " · " + String(r.desc || "").slice(0, 48) +
            (pks ? " | กล่อง: " + pks : "")
        );
      });
      if (extras.length > 100) lines2.push("… +" + (extras.length - 100) + " รายการ");
    }
    return lines2.join("\n");
  }

  if (m === "swapped") {
    var pairs = (check && check.swapPairs) || [];
    var lines3 = head.concat(["--- คู่ที่คาดว่าสแกนสลับ (" + pairs.length + " คู่) ---"]);
    if (!pairs.length) {
      lines3.push("✓ ไม่พบคู่ที่คาดว่าสแกนสลับ");
    } else {
      pairs.forEach(function (p, idx) {
        var aIsExtra = p.a && (p.a.status === "over" || p.a.status === "missing");
        var overRow = aIsExtra ? p.a : p.b;
        var shortRow = aIsExtra ? p.b : p.a;
        var oPk = overRow ? fmtPkTrail(overRow) : "";
        var sPk = shortRow ? fmtPkTrail(shortRow) : "";
        lines3.push(
          (idx + 1) + ". (" + (p.size || "—") + " · " + (p.reason === "barcode" ? "บาร์โค้ดเดียวกัน" : "ชื่อคล้ายกัน") + ")"
        );
        if (overRow) lines3.push("   ฝั่งเกิน/No POS: " + skuDisp(overRow) + " · POS " + overRow.soh + " / แพ็ค " + overRow.packed + (oPk ? " · กล่อง " + oPk : ""));
        if (shortRow) lines3.push("   ฝั่งขาด: " + skuDisp(shortRow) + " · POS " + shortRow.soh + " / แพ็ค " + shortRow.packed + (sPk ? " · กล่อง " + sPk : ""));
      });
    }
    return lines3.join("\n");
  }

  // Default: "executive"
  var typeCounts = counterCheckTypeCounts(rows);
  var groups = counterCheckGroupBars(typeCounts, rows);
  var out = head.concat([
    "ครบ " + kpi.doneSku + " · ขาด " + kpi.leftoverSku + " SKU (-" + kpi.leftoverPcs + " ชิ้น) · เกิน " +
      kpi.overSku + " SKU (+" + kpi.overPcs + ") · No POS " + kpi.missingSku + " (+" + kpi.missingPcs + ")" +
      (kpi.swappedSku ? " · สลับ " + kpi.swappedSku : "") +
      (kpi.notInMasterSku ? " · NIM " + kpi.notInMasterSku : ""),
    "",
    "แยกตามกลุ่ม (By Group):",
  ]);
  groups.forEach(function (g) {
    out.push(
      "• " + g.label + ": " + g.pct + "% (แพ็ค " + g.packed + " / POS " + g.pos +
        (g.remaining > 0 ? " · ขาด " + g.remaining + " ชิ้น" : " · ครบ") + ")"
    );
  });
  var topIssues = sortCounterCheckRows(
    rows.filter(function (r) {
      return counterCheckRowMatchesIssue(r, "issues");
    }),
    "absDiffDesc"
  ).slice(0, 10);
  if (topIssues.length) {
    out.push("");
    out.push("Top " + topIssues.length + " ส่วนต่างมากสุด:");
    topIssues.forEach(function (r) {
      var d = counterCheckRowDiff(r);
      var ds = d > 0 ? "+" + d : String(d);
      out.push("- " + skuDisp(r) + " (" + ds + ") POS " + r.soh + " / แพ็ค " + r.packed + " · " + String(r.desc || "").slice(0, 44));
    });
  }
  return out.join("\n");
}

export function packingCounterCheckIssueLabel(issue) {
  var ic = normalizeCounterCheckIssueCat(issue);
  if (ic === "ALL") return "All";
  for (var i = 0; i < COUNTER_CHECK_ISSUE_DEFS.length; i++) {
    if (COUNTER_CHECK_ISSUE_DEFS[i].key === ic)
      return COUNTER_CHECK_ISSUE_DEFS[i].label;
  }
  return packingCounterCheckStatusLabel(issue);
}

export function packingCounterCheckStatusLabel(status) {
  var ic = normalizeCounterCheckIssueCat(status);
  if (ic === "issues") return "มีปัญหา";
  if (ic === "notInMaster") return "NOT IN MASTER";
  if (ic === "leftover") return "ยังไม่แพ็ค";
  if (ic === "notStarted") return "ยังไม่เริ่ม";
  if (ic === "partial") return "แพ็คบางส่วน";
  if (ic === "nearDone") return "ใกล้ครบ";
  if (ic === "unsaved") return "ยังไม่บันทึก";
  if (ic === "over") return "เกิน";
  if (ic === "missing") return "ไม่มีใน POS";
  if (ic === "done") return "ครบ";
  if (ic === "swapped") return "สลับ";
  if (status === "leftover") return "ยังไม่แพ็ค";
  return String(status || "");
}

/** Short safe token for CounterCheck_*.xlsx filenames. */
export function packingCounterCheckShortName(counter) {
  var s = String(counter || "").trim();
  if (!s) return "Counter";
  var cut = s.split(/\s+at\s+/i)[0].trim() || s;
  var out = cut
    .replace(/[^\w\u0E00-\u0E7F]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "");
  return (out || "Counter").slice(0, 48);
}

/**
 * Format yyyymmdd-hhmm in a fixed timezone (default Asia/Bangkok).
 * @param {Date|string|number} [date]
 * @param {string} [timeZone]
 */
export function packingCounterCheckExportStamp(date, timeZone) {
  var d = date instanceof Date ? date : new Date(date == null ? Date.now() : date);
  if (isNaN(d.getTime())) d = new Date();
  var tz = timeZone || "Asia/Bangkok";
  var fmt;
  try {
    fmt = new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  } catch (e) {
    var pad = function (n) {
      return n < 10 ? "0" + n : String(n);
    };
    return (
      d.getFullYear() +
      pad(d.getMonth() + 1) +
      pad(d.getDate()) +
      "-" +
      pad(d.getHours()) +
      pad(d.getMinutes())
    );
  }
  var parts = {};
  fmt.formatToParts(d).forEach(function (p) {
    if (p.type !== "literal") parts[p.type] = p.value;
  });
  // en-GB hourCycle can yield "24" for midnight — normalize
  var hour = parts.hour === "24" ? "00" : parts.hour;
  return parts.year + parts.month + parts.day + "-" + hour + parts.minute;
}

var CTR_CHECK_ALL_HEADERS = [
  "Status",
  "Group",
  "Issue",
  "Flags",
  "Brand",
  "SKU",
  "Barcode",
  "Description",
  "POS SOH",
  "Packed",
  "Left",
  "Over",
  "Swap",
  "PK nos",
];

var CTR_CHECK_ENHANCED_HEADERS = CTR_CHECK_ALL_HEADERS.concat([
  "Diff (Packed-POS)",
  "% Done",
]);

var CTR_CHECK_SKU_TEXT_COLS = [5, 6]; // SKU, Barcode
var CTR_CHECK_SKU_COLS = [12, 10, 10, 22, 14, 14, 16, 40, 10, 10, 10, 10, 18, 28];
var CTR_CHECK_ENHANCED_COLS = CTR_CHECK_SKU_COLS.concat([15, 10]);

/** Status sheet order for Excel (full unfiltered lists). */
var CTR_CHECK_STATUS_SHEETS = [
  { key: "notStarted", name: "ยังไม่เริ่ม" },
  { key: "partial", name: "แพ็คบางส่วน" },
  { key: "nearDone", name: "ใกล้ครบ" },
  { key: "leftover", name: "ยังไม่แพ็ค" },
  { key: "over", name: "เกิน" },
  { key: "missing", name: "ไม่มีใน POS" },
  { key: "done", name: "ครบ" },
  { key: "swapped", name: "สลับ" },
  { key: "unsaved", name: "ยังไม่บันทึก" },
];

/** Default column order for Apps Script packing CSV export. */
export var PK_EXPORT_CSV_COLS = [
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
  "Flag",
];

/**
 * Convert export API rows → { boxNo: { boxNo, lines[] } } for counter check.
 * Preserves NOT IN MASTER lines (empty SKU, "-", or Flag).
 */
export function pkExportRowsToLines(res, defaultCols) {
  var cols = (res && res.cols) || defaultCols || PK_EXPORT_CSV_COLS;
  var idx = {};
  cols.forEach(function (c, i) {
    idx[String(c)] = i;
  });
  function cell(r, n) {
    var i = idx[n];
    return i == null ? "" : r[i];
  }
  var byBox = {};
  (res && res.rows ? res.rows : []).forEach(function (r) {
    var no = String(cell(r, "BoxNo") || "").trim();
    if (!no) return;
    var st = String(cell(r, "Status") || "").trim().toLowerCase();
    if (st === "deleted" || st === "cancelled" || st === "canceled") return;
    var skuRaw = String(cell(r, "SKU") || "").trim();
    var flag = String(cell(r, "Flag") || "").trim();
    var ean = String(cell(r, "EAN scanned") || "").trim();
    var desc = String(cell(r, "Description") || "").trim();
    var qty = Number(String(cell(r, "Qty") || "").replace(/,/g, "")) || 0;
    if (qty <= 0) return;
    var boxRaw = String(cell(r, "Box") || "").trim();
    var boxNum = boxRaw === "" ? NaN : Number(boxRaw);
    var boxSeq =
      isFinite(boxNum) && boxNum > 0 && Math.round(boxNum) === boxNum
        ? Math.round(boxNum)
        : null;
    var line = {
      sku: skuRaw,
      qty: qty,
      ean: ean,
      barcode: ean,
      desc: desc,
      brand: String(cell(r, "Brand") || "").trim(),
      flag: flag,
    };
    if (boxSeq != null) line.boxSeq = boxSeq;
    if (!counterCheckLineCountable(line)) return;
    if (packingLineIsNotInMaster(line)) {
      line.flag = "NOT IN MASTER";
      if (skuRaw === "-" || !skuRaw) line.sku = "";
    }
    if (!byBox[no]) byBox[no] = { boxNo: no, lines: [] };
    byBox[no].lines.push(line);
  });
  return byBox;
}

/**
 * Pure workbook payload for Counter check Excel export (no SheetJS).
 * Default mode preserves legacy sheet order (Summary, All SKUs, By PK, status sheets, Filtered).
 * Opt-in `enhanced: true` adds Diff / % Done columns, styled totals rows with cached SUM values,
 * side-by-side By Group & By Brand tables on Summary, optional Action Needed sheet,
 * and `exportMode: "full" | "issues" | "filtered"`.
 *
 * Totals must reconcile: sum(All SKUs.Packed) == sum(By PK.Qty) == Summary Packed pcs.
 */
export function buildCounterCheckExcelData(opts) {
  opts = opts || {};
  var check = opts.check;
  if (!check || !check.totals) return null;
  var counter = String(opts.counter || "").trim();
  var asOf = String(opts.asOf || "").trim();
  var includedOpen = !!opts.includedOpen;
  var bundles = opts.bundles || [];
  var stamp = opts.stamp || packingCounterCheckExportStamp(opts.exportedAt);
  var short = packingCounterCheckShortName(counter);
  var exportMode = String(opts.exportMode || "full").trim();
  var enhanced = !!opts.enhanced || exportMode === "issues" || exportMode === "filtered";
  var filePrefix =
    exportMode === "issues"
      ? "CounterCheck_Issues_"
      : exportMode === "filtered"
        ? "CounterCheck_Filtered_"
        : "CounterCheck_";
  var fileName = filePrefix + short + "_" + stamp + ".xlsx";
  var t = check.totals;
  var filter = opts.filter || null;
  var allRows = check.rows || [];
  var viewRows =
    opts.viewRows ||
    (filter ? filterCounterCheckRows(allRows, filter) : allRows.slice());
  var filterActive = false;
  if (filter) {
    var tc = String(filter.typeCat || "ALL").toUpperCase();
    var ic = String(filter.issueCat || "ALL").toLowerCase();
    if (tc && tc !== "ALL") filterActive = true;
    if (ic && ic !== "all") filterActive = true;
    if (filter.brand) filterActive = true;
    if (String(filter.query || filter.q || "").trim()) filterActive = true;
  }

  var pkSet = {};
  bundles.forEach(function (b) {
    var no = String((b && b.boxNo) || "").trim();
    if (no && no !== "__open__") pkSet[no] = 1;
  });
  allRows.forEach(function (r) {
    (r.boxNos || []).forEach(function (n) {
      if (n && n !== "__open__" && n !== "(เปิดอยู่)") pkSet[n] = 1;
    });
  });
  var pkNos = Object.keys(pkSet).sort();

  var filterNote = "";
  if (filterActive) {
    var bits = [];
    if (filter.typeCat && String(filter.typeCat).toUpperCase() !== "ALL")
      bits.push("Group=" + String(filter.typeCat).toUpperCase());
    if (filter.issueCat && String(filter.issueCat).toLowerCase() !== "all")
      bits.push("Issue=" + packingCounterCheckIssueLabel(filter.issueCat));
    if (filter.brand) bits.push("Brand=" + filter.brand);
    if (filter.query || filter.q) bits.push("Search=" + (filter.query || filter.q));
    filterNote = bits.length ? bits.join("; ") : "All";
  }

  var kpi = counterCheckKpiSummary(check, allRows);
  var sohMap = opts.sohMap || null;
  var rowPkMap = enhanced ? counterCheckBuildRowPkMap(bundles, sohMap) : null;

  var summaryAoa = [
    ["Field", "Value"],
    ["Counter", counter],
    ["SOH as-of", asOf || "—"],
    ["Export time", stamp],
    ["PK count", t.pkCount],
    ["PK numbers", pkNos.map(formatDisplayBoxNo).join(", ")],
    ["Included open draft", includedOpen ? "Yes" : "No"],
    ["SOH SKU", t.sohSkuCount],
    ["SOH pcs", t.sohPcs],
    ["Packed pcs", t.packedPcs],
    ["Done SKU", t.doneSku],
    ["Leftover SKU", t.leftoverSku],
    ["Leftover pcs", t.leftoverPcs],
    ["Over SKU", t.overSku],
    ["Over pcs", t.overPcs],
    ["Not-in-POS SKU", t.missingSku],
    ["Not-in-POS pcs", t.missingPcs || 0],
    ["Swapped SKU", t.swappedSku || 0],
    ["All SKUs rows", allRows.length],
    ["Active filters", filterNote || "—"],
    ["Filtered SKU rows", filterActive ? viewRows.length : "—"],
  ];

  var summaryMeta = null;
  if (enhanced) {
    summaryAoa.push(["Completion %", kpi.pct + "%"]);
    summaryAoa.push(["Net Variance (Packed - POS)", kpi.netVariance]);
    summaryAoa.push(["Issues SKU", kpi.issueSku]);
    summaryAoa.push(["NOT IN MASTER SKU", kpi.notInMasterSku]);

    var ensureSumRow = function (r0) {
      while (summaryAoa.length <= r0) summaryAoa.push(["", ""]);
      while (summaryAoa[r0].length < 11) summaryAoa[r0].push("");
    };
    var groupBars = counterCheckGroupBars(counterCheckTypeCounts(allRows), allRows);
    var grpHdrRow = 0;
    ensureSumRow(grpHdrRow);
    var grpHeaders = ["By Group", "SKU", "POS", "Packed", "Left", "Over", "Diff", "% Done"];
    for (var gi = 0; gi < grpHeaders.length; gi++) summaryAoa[grpHdrRow][3 + gi] = grpHeaders[gi];
    groupBars.forEach(function (g, idx) {
      var r0 = 1 + idx;
      ensureSumRow(r0);
      var grpOver = allRows.reduce(function (n, r) {
        var rt = String((r && (r.type || rowTypeBucket(r))) || "STOCK").toUpperCase();
        if (rt === "OTHER") rt = "OTH";
        if (rt !== g.key) return n;
        if (String(r.status) === "over") return n + (Number(r.over) || 0);
        if (String(r.status) === "missing") return n + (Number(r.packed) || 0);
        return n;
      }, 0);
      summaryAoa[r0][3] = g.label;
      summaryAoa[r0][4] = g.sku;
      summaryAoa[r0][5] = g.pos;
      summaryAoa[r0][6] = g.packed;
      summaryAoa[r0][7] = g.remaining;
      summaryAoa[r0][8] = grpOver;
      summaryAoa[r0][9] = g.packed - g.pos;
      summaryAoa[r0][10] = g.pos > 0 ? g.pct / 100 : 0;
    });

    var brands = counterCheckBrandBreakdown(allRows, { limit: 25 });
    var brStartRow = 1 + groupBars.length + 2;
    ensureSumRow(brStartRow);
    var brHeaders = ["By Brand", "SKU", "POS", "Packed", "Left", "Over+NoPOS", "Diff", "% Done"];
    for (var bi = 0; bi < brHeaders.length; bi++) summaryAoa[brStartRow][3 + bi] = brHeaders[bi];
    brands.forEach(function (b, idx) {
      var r0 = brStartRow + 1 + idx;
      ensureSumRow(r0);
      summaryAoa[r0][3] = b.brand;
      summaryAoa[r0][4] = b.skuCount;
      summaryAoa[r0][5] = b.posPcs;
      summaryAoa[r0][6] = b.packedPcs;
      summaryAoa[r0][7] = b.leftPcs;
      summaryAoa[r0][8] = b.overPcs + b.missingPcs;
      summaryAoa[r0][9] = b.diffPcs;
      summaryAoa[r0][10] = b.posPcs > 0 ? b.pct / 100 : 0;
    });

    summaryMeta = {
      kind: "summary",
      groupHeaderRow: grpHdrRow,
      groupEndRow: groupBars.length,
      brandHeaderRow: brStartRow,
      brandEndRow: brStartRow + brands.length,
    };
  }

  function skuRow(r) {
    var group = String(r.type || rowTypeBucket(r) || "").toUpperCase();
    if (group === "OTHER") group = "OTH";
    var issue = packingCounterCheckIssueLabel(r.status);
    if (r.swapped && String(r.status) !== "done") {
      issue = issue + " · สลับ";
    }
    var pkStr = (r.boxNos || []).map(formatDisplayBoxNo).join(", ");
    if (enhanced && rowPkMap) {
      var rk = counterCheckRowKey(r);
      var pks = rk && rowPkMap[rk];
      if (pks && pks.length) {
        pkStr = pks
          .map(function (p) {
            return formatDisplayBoxNo(p.boxNo) + " (" + p.qty + ")";
          })
          .join(", ");
      }
    }
    var base = [
      packingCounterCheckStatusLabel(r.status),
      group,
      issue,
      counterCheckRowFlags(r).join(" · "),
      String(r.brand || ""),
      String(r.sku || ""),
      String(r.barcode || ""),
      String(r.desc || ""),
      Number(r.soh) || 0,
      Number(r.packed) || 0,
      Number(r.left) || 0,
      Number(r.over) || 0,
      String(r.swapNote || r.swapWith || ""),
      pkStr,
    ];
    if (enhanced) {
      var diffVal = counterCheckRowDiff(r);
      var pctVal = counterCheckRowPct(r);
      base.push(diffVal);
      base.push(pctVal == null ? "" : pctVal / 100);
    }
    return base;
  }

  function buildSkuSheet(name, list) {
    var headers = enhanced
      ? CTR_CHECK_ENHANCED_HEADERS.slice()
      : CTR_CHECK_ALL_HEADERS.slice();
    var rowsAoa = (list || []).map(skuRow);
    var aoa = [headers].concat(rowsAoa);
    var formulas = [];
    var sheetMeta = null;
    if (enhanced) {
      var dataCount = rowsAoa.length;
      var totRow0 = -1;
      if (dataCount > 0) {
        var sumSoh = 0;
        var sumPacked = 0;
        var sumLeft = 0;
        var sumOver = 0;
        var sumDiff = 0;
        (list || []).forEach(function (r) {
          sumSoh += Number(r.soh) || 0;
          sumPacked += Number(r.packed) || 0;
          sumLeft += Number(r.left) || 0;
          sumOver += Number(r.over) || 0;
          sumDiff += counterCheckRowDiff(r);
        });
        var comp = counterCheckRowsCompletionPacked(list || []);
        var totPct = comp.pos > 0 ? counterCheckPcsCompletionPct(comp.credited, comp.pos) / 100 : "";
        totRow0 = aoa.length;
        var lastEx = dataCount + 1;
        aoa.push([
          "รวม · TOTAL",
          "",
          dataCount + " SKU",
          "",
          "",
          "",
          "",
          "",
          sumSoh,
          sumPacked,
          sumLeft,
          sumOver,
          "",
          "",
          sumDiff,
          totPct,
        ]);
        formulas.push({ r: totRow0, c: 8, f: "SUM(I2:I" + lastEx + ")", v: sumSoh });
        formulas.push({ r: totRow0, c: 9, f: "SUM(J2:J" + lastEx + ")", v: sumPacked });
        formulas.push({ r: totRow0, c: 10, f: "SUM(K2:K" + lastEx + ")", v: sumLeft });
        formulas.push({ r: totRow0, c: 11, f: "SUM(L2:L" + lastEx + ")", v: sumOver });
        formulas.push({ r: totRow0, c: 14, f: "SUM(O2:O" + lastEx + ")", v: sumDiff });
      }
      sheetMeta = {
        kind: "skuTable",
        statusCol: 0,
        numCols: [8, 9, 10, 11, 14],
        diffCol: 14,
        pctCol: 15,
        totalsRow: totRow0,
      };
    }
    return {
      name: name,
      aoa: aoa,
      textCols: CTR_CHECK_SKU_TEXT_COLS.slice(),
      freeze: true,
      autofilter: true,
      cols: enhanced ? CTR_CHECK_ENHANCED_COLS.slice() : CTR_CHECK_SKU_COLS.slice(),
      formulas: formulas,
      sheetMeta: sheetMeta,
    };
  }

  // SKU → All SKUs row (same matching key as packingCounterCheck)
  var bySku = {};
  allRows.forEach(function (r) {
    var k = counterCheckRowKey(r);
    if (k) bySku[k] = r;
  });

  var byPkHeader = [
    "PK no",
    "Box",
    "SKU",
    "Barcode",
    "Description",
    "Brand",
    "Qty",
    "POS SOH",
    "Remaining SOH",
  ];
  if (enhanced) byPkHeader.push("Status", "Diff (Packed-POS)");
  var byPkAoa = [byPkHeader];
  var byPkIssuesAoa = [byPkHeader.slice()];
  var sohBcIdx = sohMap ? counterCheckSohBarcodeIndex(sohMap) : null;
  var byPkPacked = 0;
  var byPkIssuesPacked = 0;
  bundles.forEach(function (b) {
    var rawNo = String((b && b.boxNo) || "").trim() || "(เปิดอยู่)";
    if (rawNo === "__open__") rawNo = "(เปิดอยู่)";
    var no = rawNo === "(เปิดอยู่)" ? rawNo : formatDisplayBoxNo(rawNo);
    (b.lines || []).forEach(function (l) {
      if (!counterCheckLineCountable(l)) return;
      var qty = Number(l.qty) || 0;
      if (qty <= 0) return;
      byPkPacked += qty;
      var box =
        Math.round(Number(l.boxSeq != null ? l.boxSeq : l.box) || 1) || 1;
      var lk = sohMap
        ? resolveCounterCheckLineKey(l, sohMap, sohBcIdx)
        : counterCheckLineKey(l);
      var skuDisp = counterCheckByPkSkuCell(l, lk);
      var info = bySku[lk];
      var posSoh = info ? Number(info.soh) || 0 : 0;
      var packedTotal = info ? Number(info.packed) || 0 : qty;
      // Same as All SKUs Left for leftover; negative when over / not in POS
      var remaining = posSoh - packedTotal;
      var notInPos = !info || info.status === "missing" || !(posSoh > 0);
      var posCell = notInPos ? "" : posSoh;
      var remCell = notInPos ? remaining + " · not in POS" : remaining;
      var rowOut = [
        no,
        box,
        skuDisp,
        String(l.barcode || l.ean || ""),
        String(l.desc || ""),
        String(l.brand || ""),
        qty,
        posCell,
        remCell,
      ];
      if (enhanced) {
        rowOut.push(info ? packingCounterCheckStatusLabel(info.status) : "ไม่มีใน POS");
        rowOut.push(packedTotal - posSoh);
      }
      byPkAoa.push(rowOut);
      if (
        !info ||
        counterCheckRowMatchesIssue(info, "issues") ||
        info.notInMaster ||
        info.swapped
      ) {
        byPkIssuesPacked += qty;
        byPkIssuesAoa.push(rowOut.slice());
      }
    });
  });

  function wrapByPkSheet(name, aoaRows, totalQty) {
    var formulas = [];
    var totRow0 = -1;
    if (enhanced && aoaRows.length > 1) {
      var lastEx = aoaRows.length;
      totRow0 = aoaRows.length;
      var totRow = ["รวม · TOTAL", "", (aoaRows.length - 1) + " lines", "", "", "", totalQty, "", "", "", ""];
      aoaRows = aoaRows.concat([totRow]);
      formulas.push({ r: totRow0, c: 6, f: "SUM(G2:G" + lastEx + ")", v: totalQty });
    }
    return {
      name: name,
      aoa: aoaRows,
      textCols: [2, 3],
      freeze: true,
      autofilter: true,
      cols: enhanced
        ? [16, 6, 14, 16, 40, 14, 8, 10, 16, 14, 15]
        : [16, 6, 14, 16, 40, 14, 8, 10, 16],
      formulas: formulas,
      sheetMeta: enhanced
        ? {
            kind: "byPk",
            statusCol: 9,
            numCols: [6, 7, 10],
            diffCol: 10,
            totalsRow: totRow0,
          }
        : null,
    };
  }

  var summarySheet = {
    name: "Summary",
    aoa: summaryAoa,
    textCols: [0, 1],
    freeze: true,
    autofilter: false,
    cols: enhanced ? [26, 44, 3, 18, 8, 10, 10, 10, 12, 10, 10] : [22, 60],
    sheetMeta: summaryMeta,
  };

  var actionRows = sortCounterCheckRows(
    allRows.filter(function (r) {
      return counterCheckRowMatchesIssue(r, "issues");
    }),
    "absDiffDesc"
  );

  var sheets;
  if (exportMode === "issues") {
    sheets = [
      summarySheet,
      buildSkuSheet("Action Needed", actionRows),
      wrapByPkSheet("By PK (Issues)", byPkIssuesAoa, byPkIssuesPacked),
    ];
  } else if (exportMode === "filtered") {
    sheets = [
      summarySheet,
      buildSkuSheet("Filtered", viewRows),
    ];
  } else {
    sheets = [
      summarySheet,
      buildSkuSheet("All SKUs", allRows),
      wrapByPkSheet("By PK", byPkAoa, byPkPacked),
    ];
    if (opts.includeActionSheet) {
      sheets.splice(1, 0, buildSkuSheet("Action Needed", actionRows));
    }
    if (opts.includeStatusSheets) {
      CTR_CHECK_STATUS_SHEETS.forEach(function (s) {
        // Full unfiltered status lists — never apply the UI issue/group filter here
        var list =
          check[s.key] ||
          allRows.filter(function (r) {
            return counterCheckRowMatchesIssue(r, s.key);
          });
        sheets.push(buildSkuSheet(s.name, list));
      });
    }
    if (filterActive) {
      sheets.push(buildSkuSheet("Filtered", viewRows));
    }
  }

  return {
    fileName: fileName,
    shortName: short,
    stamp: stamp,
    pkNos: pkNos,
    byPkPacked: byPkPacked,
    allPacked: allRows.reduce(function (n, r) {
      return n + (Number(r.packed) || 0);
    }, 0),
    sheets: sheets,
  };
}

/**
 * Line identity key used in packing drafts (S:SKU or N:…).
 * Prefer server-provided `k` when present. N: keys match index.html `norm`
 * (trim + strip all whitespace) then uppercase — not trim-only.
 */
export function packingLineKey(line) {
  if (!line) return "";
  if (line.k && String(line.k).trim().toUpperCase() !== "S:-") return String(line.k);
  if (!packingLineIsNotInMaster(line)) {
    var sku = String(line.sku || "")
      .trim()
      .toUpperCase();
    if (sku) return "S:" + sku;
  }
  var raw = norm(line.ean || line.barcode || line.desc || "").toUpperCase();
  return raw ? "N:" + raw : "";
}

/**
 * Whether a poll/flush response may replace local packing lines.
 * Requires supportsDelta; rejects server rev older than local (slow GET after flush).
 */
export function packingShouldApplyServerBox(serverBox, localRev) {
  if (!serverBox || !serverBox.supportsDelta) return false;
  var srvRev = serverBox.rev;
  if (
    localRev != null &&
    localRev !== "" &&
    srvRev != null &&
    srvRev !== "" &&
    isFinite(Number(localRev)) &&
    isFinite(Number(srvRev)) &&
    Number(srvRev) < Number(localRev)
  ) {
    return false;
  }
  return true;
}

/**
 * Skip external get_box/realtime apply while this box's append_pack_ops flush is in-flight,
 * unconfirmed sent ops remain queued, a save is running, or a modal/sheet is open.
 * - source === "save" always applies (e.g. STALE_VERSION inside trySave).
 * - source === "flush" may apply during saving (when sheet is closed) and with sent ops.
 * - source === "edit" may apply when opening an existing draft from view/edit.
 * @param {{flushing?:boolean, flushingBoxNo?: string, boxNo?: string, source?: string, saving?:boolean, sheetOpen?:boolean, hasUnconfirmedSentOps?:boolean}} opts
 */
export function packingShouldDeferServerBoxApply(opts) {
  opts = opts || {};
  var src = String(opts.source || "");
  if (src === "save") return false;
  if (opts.sheetOpen && src !== "edit") return true;
  if (opts.saving && src !== "flush") return true;
  if (opts.hasUnconfirmedSentOps && src !== "flush") return true;
  if (!opts.flushing) return false;
  if (src === "flush") return false;
  var a = String(opts.flushingBoxNo || "")
    .trim()
    .toUpperCase();
  var b = String(opts.boxNo || "")
    .trim()
    .toUpperCase();
  if (!a || !b) return !!opts.flushing;
  return a === b;
}

/**
 * Pending ops safe to overlay onto a server snapshot.
 * Excludes in-flight / already-acked opIds so we never double-count
 * when get_box already includes those ops.
 * @param {Array} pendingOps
 * @param {{excludeOpIds?: Object|string[]}|null} [opts]
 * @returns {Array}
 */
export function packingPendingOpsForApply(pendingOps, opts) {
  opts = opts || {};
  var exclude = {};
  var raw = opts.excludeOpIds;
  if (Array.isArray(raw)) {
    raw.forEach(function (id) {
      var k = String(id || "").trim();
      if (k) exclude[k] = 1;
    });
  } else if (raw && typeof raw === "object") {
    Object.keys(raw).forEach(function (k) {
      if (raw[k]) exclude[String(k).trim()] = 1;
    });
  }
  return (pendingOps || []).filter(function (op) {
    if (!op) return false;
    var id = String(op.opId || "").trim();
    if (id && exclude[id]) return false;
    return true;
  });
}

/** Regenerable catalog cache keys (Price Check + Item Master share origin quota). */
export var PACKING_LS_CATALOG_KEY_RE = /^(productInfo\.cat|priceCheck\.(cat|itemMaster|scSoh)|pc_cat)/i;
/** Regenerable recent boxes list cache key — safe to evict on quota full. */
export var PACKING_LS_LIST_KEY = "productInfo.pack.list";
/** Mirror draft prefix — stale ones may be evicted; keep active box mirror. */
export var PACKING_LS_DRAFT_PREFIX = "productInfo.pack.draft.";

/**
 * True for QuotaExceededError / common browser quota codes.
 * @param {*} err
 */
export function packingIsStorageQuotaError(err) {
  if (!err) return false;
  var name = String(err.name || "");
  var code = err.code;
  var msg = String(err.message || "");
  if (name === "QuotaExceededError" || name === "NS_ERROR_DOM_QUOTA_REACHED") return true;
  if (code === 22 || code === 1014) return true;
  if (/quota|storage full/i.test(msg)) return true;
  return false;
}

/**
 * Ordered localStorage keys safe to remove when quota is full.
 * Catalog caches first, then recent boxes list cache, then stale pack.draft.* (never keepKeys / keepMirrorKey).
 * @param {string[]} allKeys
 * @param {{keepKeys?: string[], keepMirrorKey?: string, catalogKeyRe?: RegExp, listKey?: string, draftPrefix?: string}|null} [opts]
 * @returns {string[]}
 */
export function packingLocalStorageEvictKeys(allKeys, opts) {
  opts = opts || {};
  var keep = {};
  (opts.keepKeys || []).forEach(function (k) {
    k = String(k || "");
    if (k) keep[k] = 1;
  });
  var keepMirror = String(opts.keepMirrorKey || "");
  if (keepMirror) keep[keepMirror] = 1;
  var catalogRe = opts.catalogKeyRe || PACKING_LS_CATALOG_KEY_RE;
  var listKey = opts.listKey != null ? String(opts.listKey) : PACKING_LS_LIST_KEY;
  var draftPrefix =
    opts.draftPrefix != null ? String(opts.draftPrefix) : PACKING_LS_DRAFT_PREFIX;
  var catalogs = [];
  var listCaches = [];
  var drafts = [];
  (allKeys || []).forEach(function (k) {
    k = String(k || "");
    if (!k || keep[k]) return;
    if (catalogRe.test(k)) catalogs.push(k);
    else if (listKey && k === listKey) listCaches.push(k);
    else if (draftPrefix && k.indexOf(draftPrefix) === 0) drafts.push(k);
  });
  return catalogs.concat(listCaches, drafts);
}

/**
 * localStorage.setItem with one quota-eviction retry.
 * Evicts regenerable catalog caches + recent boxes list cache + stale pack.draft.* only.
 * @param {{setItem: Function, removeItem?: Function, key?: Function, length?: number}} storage
 * @param {string} key
 * @param {string} value
 * @param {{keepKeys?: string[], keepMirrorKey?: string, keys?: string[]}|null} [opts]
 * @returns {{ok: boolean, evicted: string[], retried: boolean}}
 */
export function packingTrySetLocalStorage(storage, key, value, opts) {
  opts = opts || {};
  key = String(key || "");
  var out = { ok: false, evicted: [], retried: false };
  if (!storage || typeof storage.setItem !== "function" || !key) return out;
  try {
    storage.setItem(key, value);
    out.ok = true;
    return out;
  } catch (e1) {
    if (!packingIsStorageQuotaError(e1)) {
      // Still attempt eviction once for any setItem failure during packing persist.
    }
  }
  var allKeys = [];
  try {
    if (Array.isArray(opts.keys)) {
      allKeys = opts.keys.slice();
    } else if (typeof storage.key === "function" && typeof storage.length === "number") {
      for (var i = 0; i < storage.length; i++) {
        var kk = storage.key(i);
        if (kk != null) allKeys.push(String(kk));
      }
    }
  } catch (eKeys) {}
  var toEvict = packingLocalStorageEvictKeys(allKeys, opts);
  toEvict.forEach(function (ek) {
    try {
      if (typeof storage.removeItem === "function") storage.removeItem(ek);
      out.evicted.push(ek);
    } catch (eRm) {}
  });
  out.retried = true;
  try {
    storage.setItem(key, value);
    out.ok = true;
  } catch (e2) {
    out.ok = false;
  }
  return out;
}

/**
 * H6: Merge RAM + storage delta op queues without losing another tab's ops
 * and without resurrecting opIds already acknowledged/dropped in this tab.
 * @param {Array<{boxNo:string, ops:Array}>} ramQueue
 * @param {Array<{boxNo:string, ops:Array}>} storageQueue
 * @param {Object<string, any>|null} [ackedOpIds]
 * @returns {Array<{boxNo:string, ops:Array}>}
 */
export function packingMergeOpsQueues(ramQueue, storageQueue, ackedOpIds) {
  var ack = ackedOpIds || {};
  var order = [];
  var buckets = {};
  function ingest(q) {
    (Array.isArray(q) ? q : []).forEach(function (b) {
      if (!b || !b.boxNo) return;
      var rawNo = String(b.boxNo).trim();
      var key = rawNo.toUpperCase();
      if (!key) return;
      if (!buckets[key]) {
        buckets[key] = { boxNo: rawNo, ops: [], byId: {} };
        order.push(key);
      }
      var dst = buckets[key];
      (Array.isArray(b.ops) ? b.ops : []).forEach(function (op) {
        if (!op) return;
        var id = op.opId ? String(op.opId) : "";
        if (id && ack[id]) return;
        if (id && dst.byId[id]) {
          if (op._sent) dst.byId[id]._sent = true;
          return;
        }
        var copy = Object.assign({}, op);
        dst.ops.push(copy);
        if (id) dst.byId[id] = copy;
      });
    });
  }
  ingest(ramQueue);
  ingest(storageQueue);
  var out = [];
  order.forEach(function (key) {
    var b = buckets[key];
    if (b.ops.length) out.push({ boxNo: b.boxNo, ops: b.ops });
  });
  return out;
}

/**
 * Positive qty diffs (local − server[+pendingOps]) as seed delta partials (no opId).
 * Used when a boxNo is first assigned or on first contact with a delta-capable server
 * so in-progress draft lines are not wiped by an empty/partial server box.
 */
export function packingSeedDeltaPartials(localLines, serverLines, pendingOps) {
  function qtyByMapKey(lines) {
    var m = {};
    (lines || []).forEach(function (l) {
      if (!l) return;
      var mk = packingLineMapKey(l);
      if (!mk || mk.charAt(0) === "|") return;
      var q = Number(l.qty) || 0;
      if (q <= 0) return;
      m[mk] = (m[mk] || 0) + q;
    });
    return m;
  }
  function metaByMapKey(lines) {
    var m = {};
    (lines || []).forEach(function (l) {
      if (!l) return;
      var mk = packingLineMapKey(l);
      if (!mk || mk.charAt(0) === "|") return;
      if (!m[mk]) m[mk] = l;
    });
    return m;
  }
  var effectiveServer =
    Array.isArray(pendingOps) && pendingOps.length > 0
      ? applyPackingOps(serverLines || [], pendingOps).lines
      : serverLines;
  var localQ = qtyByMapKey(localLines);
  var serverQ = qtyByMapKey(effectiveServer);
  var meta = metaByMapKey(localLines);
  var out = [];
  Object.keys(localQ).forEach(function (mk) {
    var diff = localQ[mk] - (serverQ[mk] || 0);
    if (!(diff > 0)) return;
    var l = meta[mk] || {};
    var lineKey = packingLineKey(l);
    if (!lineKey) {
      var pipe = mk.indexOf("|");
      lineKey = pipe >= 0 ? mk.slice(0, pipe) : mk;
    }
    var boxSeq = Math.round(Number(l.boxSeq != null ? l.boxSeq : l.box) || 1) || 1;
    out.push({
      lineKey: lineKey,
      k: lineKey,
      sku: String(l.sku || ""),
      ean: String(l.ean || l.barcode || ""),
      desc: String(l.desc || ""),
      brand: String(l.brand || ""),
      flag: String(l.flag || ""),
      boxSeq: boxSeq,
      deltaQty: diff,
    });
  });
  return out;
}

/**
 * C3: paired delta shifts when deleting an empty sub-box `deletedSeq` and renumbering > k down by 1.
 * Sorted ascending by original boxSeq so seq-1 is always vacated before higher boxes shift into it.
 * @returns {Array<{ line: object, deltaQty: number }>}
 */
export function packingDeleteEmptyBoxDeltas(lines, deletedSeq) {
  var k = Math.max(1, Math.round(Number(deletedSeq) || 1));
  var rows = [];
  (lines || []).forEach(function (l, idx) {
    if (!l) return;
    var seq = Math.round(Number(l.boxSeq != null ? l.boxSeq : l.box) || 1) || 1;
    var qty = Number(l.qty) || 0;
    if (!(seq > k) || !(qty > 0)) return;
    rows.push({ l: l, seq: seq, qty: qty, idx: idx });
  });
  rows.sort(function (a, b) {
    return a.seq - b.seq || a.idx - b.idx;
  });
  var out = [];
  rows.forEach(function (r) {
    var l = r.l;
    var base = {
      k: l.k || "",
      sku: l.sku || "",
      ean: l.ean || "",
      desc: l.desc || "",
      brand: l.brand || "",
      flag: l.flag || "",
    };
    out.push({ line: Object.assign({}, base, { boxSeq: r.seq }), deltaQty: -r.qty });
    out.push({ line: Object.assign({}, base, { boxSeq: r.seq - 1 }), deltaQty: r.qty });
  });
  return out;
}

/** Map key includes boxSeq so multi-box PKs stay separate. */
export function packingLineMapKey(line) {
  var seq = Math.round(Number(line && (line.boxSeq != null ? line.boxSeq : line.box)) || 1);
  if (!(seq > 0)) seq = 1;
  return packingLineKey(line) + "|" + seq;
}

/**
 * Build one idempotent packing delta op.
 * @returns {object|null}
 */
export function buildPackingDeltaOp( partial ) {
  partial = partial || {};
  var opId = String(partial.opId || "").trim();
  var deltaQty = Number(partial.deltaQty);
  if (!opId || !isFinite(deltaQty) || deltaQty === 0) return null;
  var boxSeq = Math.round(Number(partial.boxSeq) || 1) || 1;
  var sku = String(partial.sku || "").trim();
  var ean = String(partial.ean || partial.barcode || "").trim();
  var desc = String(partial.desc || "").trim();
  var brand = String(partial.brand || "").trim();
  var flag = String(partial.flag || "").trim();
  var lineKey =
    String(partial.lineKey || "").trim() ||
    packingLineKey({ sku: sku, ean: ean, desc: desc, flag: flag, k: partial.k });
  if (!lineKey) return null;
  return {
    opId: opId,
    deviceId: String(partial.deviceId || "").trim(),
    clientTs: Number(partial.clientTs) || Date.now(),
    boxNo: String(partial.boxNo || "").trim(),
    lineKey: lineKey,
    sku: sku,
    ean: ean,
    desc: desc,
    brand: brand,
    flag: flag,
    boxSeq: boxSeq,
    deltaQty: deltaQty,
  };
}

/**
 * Apply packing delta ops onto base lines. Duplicate opIds (in ops or seenOpIds) are skipped.
 * Negative deltas reduce qty; lines at qty<=0 are removed.
 *
 * @param {Array} baseLines
 * @param {Array} ops
 * @param {{ seenOpIds?: Object }} [opts]
 * @returns {{ lines: Array, applied: Array, skippedDup: string[], seenOpIds: Object }}
 */
export function applyPackingOps(baseLines, ops, opts) {
  opts = opts || {};
  var seenOpIds = {};
  Object.keys(opts.seenOpIds || {}).forEach(function (k) {
    seenOpIds[k] = 1;
  });
  var map = {};
  (baseLines || []).forEach(function (l) {
    if (!l) return;
    var qty = Number(l.qty) || 0;
    if (qty <= 0) return;
    var key = packingLineMapKey(l);
    if (!key || key.charAt(0) === "|") return;
    var boxSeq = Math.round(Number(l.boxSeq != null ? l.boxSeq : l.box) || 1) || 1;
    var prev = map[key];
    if (prev) {
      prev.qty = (Number(prev.qty) || 0) + qty;
      if (!prev.sku && l.sku) prev.sku = String(l.sku);
      if (!prev.ean && (l.ean || l.barcode)) prev.ean = String(l.ean || l.barcode);
      if (!prev.desc && l.desc) prev.desc = String(l.desc);
      if (!prev.brand && l.brand) prev.brand = String(l.brand);
      if (!prev.flag && l.flag) prev.flag = String(l.flag);
      if (!prev.lastDeviceId && l.lastDeviceId) prev.lastDeviceId = l.lastDeviceId;
      if (!prev.lastOpAt && l.lastOpAt) prev.lastOpAt = l.lastOpAt;
    } else {
      map[key] = {
        k: packingLineKey(l),
        sku: String(l.sku || ""),
        ean: String(l.ean || l.barcode || ""),
        desc: String(l.desc || ""),
        brand: String(l.brand || ""),
        flag: String(l.flag || ""),
        boxSeq: boxSeq,
        qty: qty,
        lastDeviceId: l.lastDeviceId || "",
        lastOpAt: l.lastOpAt || "",
      };
    }
  });

  var applied = [];
  var skippedDup = [];
  (ops || []).forEach(function (raw) {
    var op = buildPackingDeltaOp(raw) || raw;
    var id = String((op && op.opId) || "").trim();
    if (!id) return;
    if (seenOpIds[id]) {
      skippedDup.push(id);
      return;
    }
    seenOpIds[id] = 1;
    var delta = Number(op.deltaQty);
    if (!isFinite(delta) || delta === 0) return;
    var boxSeq = Math.round(Number(op.boxSeq) || 1) || 1;
    var lineKey =
      String(op.lineKey || "").trim() ||
      packingLineKey({
        sku: op.sku,
        ean: op.ean,
        desc: op.desc,
        flag: op.flag,
        k: op.k,
      });
    if (!lineKey) return;
    var key = lineKey + "|" + boxSeq;
    var cur = map[key];
    if (!cur) {
      if (delta < 0) {
        applied.push(op);
        return;
      }
      cur = {
        k: lineKey,
        sku: String(op.sku || ""),
        ean: String(op.ean || ""),
        desc: String(op.desc || ""),
        brand: String(op.brand || ""),
        flag: String(op.flag || ""),
        boxSeq: boxSeq,
        qty: 0,
        lastDeviceId: "",
        lastOpAt: "",
      };
      map[key] = cur;
    }
    cur.qty = (Number(cur.qty) || 0) + delta;
    if (op.sku) cur.sku = String(op.sku);
    if (op.ean) cur.ean = String(op.ean);
    if (op.desc) cur.desc = String(op.desc);
    if (op.brand) cur.brand = String(op.brand);
    if (op.flag != null && String(op.flag) !== "") cur.flag = String(op.flag);
    if (op.deviceId) cur.lastDeviceId = String(op.deviceId);
    if (op.clientTs) cur.lastOpAt = op.clientTs;
    if (cur.qty <= 0) delete map[key];
    applied.push(op);
  });

  var lines = Object.keys(map)
    .map(function (k) {
      return map[k];
    })
    .filter(function (l) {
      return (Number(l.qty) || 0) > 0;
    });

  return {
    lines: lines,
    applied: applied,
    skippedDup: skippedDup,
    seenOpIds: seenOpIds,
  };
}

/** True when localRev is set and differs from serverRev. */
export function packingStaleVersion(localRev, serverRev) {
  if (localRev == null || localRev === "" || serverRev == null || serverRev === "") return false;
  return Number(localRev) !== Number(serverRev);
}

/** Client POST budget for packing save/flush (must exceed server tryLock retries + write). */
export var PACKING_SAVE_POST_TIMEOUT_MS = 90000;
/** Max savebox attempts including the first try. */
export var PACKING_SAVE_MAX_ATTEMPTS = 3;

/** Network / lock / timeout errors that are safe to retry. */
export function packingIsTransientSaveError(err) {
  var msg = String((err && err.message) || err || "");
  return /timeout|Failed to fetch|NetworkError|jsonp|offline|http 5\d\d|LOCK_|lock busy|ScriptError|flush pending|flush network|network flush/i.test(
    msg
  );
}

/** Backoff delay before retry attemptIndex 0,1,2… */
export function packingSaveRetryDelayMs(attemptIndex) {
  var delays = [1500, 4000, 8000];
  var i = Math.min(Math.max(0, Number(attemptIndex) || 0), delays.length - 1);
  return delays[i];
}

/** Whether another savebox POST should be attempted. attempt is 1-based count so far. */
export function packingSaveShouldRetry(attempt, maxAttempts, err) {
  var max = maxAttempts != null ? Number(maxAttempts) : PACKING_SAVE_MAX_ATTEMPTS;
  if (!(attempt < max)) return false;
  return packingIsTransientSaveError(err);
}

/** Stable save id for one logical close; reuse across retries. */
export function packingEnsureSaveId(existing, nowMs, rand) {
  var s = String(existing || "").trim();
  if (s) return s;
  var t = nowMs != null ? Number(nowMs) : Date.now();
  var r = rand != null ? String(rand) : String(Math.floor(Math.random() * 1e9));
  return "sv-" + t + "-" + r;
}

/**
 * C1: deterministic fingerprint of a packing box save payload (header + boxCount + sorted positive lines).
 * Any edit to lines, qty, boxSeq, header, or boxCount changes the fingerprint.
 */
export function packingSavePayloadFingerprint(box) {
  if (!box || typeof box !== "object") return "";
  var rawLines = box.lines || box.items || [];
  var maxSeq = 1;
  var l = [];
  for (var i = 0; i < rawLines.length; i++) {
    var ln = rawLines[i];
    if (!ln) continue;
    var qty = Number(ln.qty) || 0;
    if (!(qty > 0)) continue;
    var seq = Math.round(Number(ln.boxSeq != null ? ln.boxSeq : ln.box) || 1) || 1;
    if (seq > maxSeq) maxSeq = seq;
    l.push(
      JSON.stringify([
        packingLineMapKey(ln),
        seq,
        qty,
        String(ln.sku || "").trim(),
        String(ln.ean || ln.barcode || "").trim(),
        String(ln.desc || "").trim(),
        String(ln.brand || "").trim(),
        String(ln.flag || "").trim(),
      ])
    );
  }
  l.sort();
  var n = Math.max(1, Math.round(Number(box.boxCount) || 1), maxSeq);
  var h = [
    String(box.boxNo || "").trim().toUpperCase(),
    String(box.from || "").trim(),
    String(box.shipTo || "").trim(),
    String(box.refNo || "").trim(),
    String(box.packedBy || "").trim(),
    String(box.note || "").trim(),
  ];
  return JSON.stringify({ h: h, n: n, l: l });
}

/** C1: clear saveId + fingerprint on a draft after any content/header/boxCount mutation. */
export function packingInvalidateSaveId(box) {
  if (box && typeof box === "object") {
    delete box.saveId;
    delete box.saveIdFp;
  }
  return box;
}

/**
 * C1: reuse existing saveId only when payload fingerprint matches (or legacy draft lacks saveIdFp);
 * otherwise mint a fresh saveId so server never replays stale items over new edits.
 * @returns {{ saveId: string, fingerprint: string, reused: boolean }}
 */
export function packingResolveSaveId(box, nowMs, rand) {
  var fp = packingSavePayloadFingerprint(box);
  var existingId = String((box && box.saveId) || "").trim();
  var existingFp = String((box && box.saveIdFp) || "").trim();
  var reused = !!(existingId && (!existingFp || existingFp === fp));
  var saveId = reused ? existingId : packingEnsureSaveId("", nowMs, rand);
  return { saveId: saveId, fingerprint: fp, reused: reused };
}

/** Qty multiset keyed by packingLineMapKey (sku/lineKey|boxSeq). */
export function packingLineQtyMap(lines) {
  var m = Object.create(null);
  (lines || []).forEach(function (l) {
    if (!l) return;
    var key = packingLineMapKey(l);
    if (!key || key.charAt(0) === "|") return;
    var q = Number(l.qty) || 0;
    if (q <= 0) return;
    m[key] = (m[key] || 0) + q;
  });
  return m;
}

/** True when local and server line qty multisets are identical. */
export function packingSaveLinesMatch(localLines, serverLines) {
  var a = packingLineQtyMap(localLines);
  var b = packingLineQtyMap(serverLines);
  var ak = Object.keys(a).sort();
  var bk = Object.keys(b).sort();
  if (ak.length !== bk.length) return false;
  var i;
  for (i = 0; i < ak.length; i++) {
    if (ak[i] !== bk[i]) return false;
    if (Number(a[ak[i]]) !== Number(b[bk[i]])) return false;
  }
  return true;
}

function packingEffectiveBoxCount(box) {
  var maxSeq = 1;
  var rawLines = (box && (box.lines || box.items)) || [];
  for (var i = 0; i < rawLines.length; i++) {
    var ln = rawLines[i];
    if (!ln) continue;
    if (!(Number(ln.qty) > 0)) continue;
    var seq = Math.round(Number(ln.boxSeq != null ? ln.boxSeq : ln.box) || 1) || 1;
    if (seq > maxSeq) maxSeq = seq;
  }
  return Math.max(1, Math.round(Number(box && box.boxCount) || 1), maxSeq);
}

/** Compare saved box header fields that matter for “same save” (from / shipTo / refNo / packedBy / note / boxCount). */
export function packingSaveMetaMatch(localBox, serverBox) {
  function normLow(v) {
    return String(v == null ? "" : v)
      .trim()
      .toLowerCase();
  }
  function normTrim(v) {
    return String(v == null ? "" : v).trim();
  }
  if (!localBox || !serverBox) return false;
  if (normLow(localBox.from) !== normLow(serverBox.from)) return false;
  if (normLow(localBox.shipTo) !== normLow(serverBox.shipTo)) return false;
  if (normTrim(localBox.refNo) !== normTrim(serverBox.refNo)) return false;
  if (normTrim(localBox.packedBy) !== normTrim(serverBox.packedBy)) return false;
  if (normTrim(localBox.note) !== normTrim(serverBox.note)) return false;
  if (packingEffectiveBoxCount(localBox) !== packingEffectiveBoxCount(serverBox)) return false;
  return true;
}

/**
 * After a savebox timeout, decide if a subsequent GET already shows THIS save landed.
 * Never trust status=open or status=closed alone. Always require a closed status
 * (closed/edited/saved/done/complete), matching line qty multiset, and matching header/boxCount.
 * When localBox.reopened is true, also require server rev > local expected rev so header/boxCount-only
 * edits on an already-closed box are not dropped as false-positive recoveries.
 */
export function packingSaveAlreadyApplied(localBox, serverBox) {
  if (!localBox || !serverBox) return false;
  var localNo = String(localBox.boxNo || "")
    .trim()
    .toUpperCase();
  var serverNo = String(serverBox.boxNo || "")
    .trim()
    .toUpperCase();
  if (!localNo || localNo !== serverNo) return false;
  var st = String(serverBox.status || "")
    .trim()
    .toLowerCase();
  if (
    st !== "closed" &&
    st !== "edited" &&
    st !== "saved" &&
    st !== "done" &&
    st !== "complete"
  ) {
    return false;
  }

  var localLines = localBox.lines || localBox.items || [];
  var serverLines = serverBox.lines || serverBox.items || [];
  if (!packingSaveLinesMatch(localLines, serverLines)) return false;
  if (!packingSaveMetaMatch(localBox, serverBox)) return false;

  if (localBox.reopened) {
    var expected = localBox.rev;
    var srv = serverBox.rev;
    if (
      expected == null ||
      expected === "" ||
      srv == null ||
      srv === "" ||
      !isFinite(Number(expected)) ||
      !isFinite(Number(srv)) ||
      !(Number(srv) > Number(expected))
    ) {
      return false;
    }
  }
  return true;
}

/** Worst-case wall clock for savebox attempts: attempts × timeout + backoff between them. */
export function packingSaveMaxWaitMs(maxAttempts, timeoutMs) {
  var max = maxAttempts != null ? Number(maxAttempts) : PACKING_SAVE_MAX_ATTEMPTS;
  var t = timeoutMs != null ? Number(timeoutMs) : PACKING_SAVE_POST_TIMEOUT_MS;
  if (!(max > 0)) max = PACKING_SAVE_MAX_ATTEMPTS;
  if (!(t > 0)) t = PACKING_SAVE_POST_TIMEOUT_MS;
  var backoff = 0;
  var i;
  for (i = 0; i < max - 1; i++) backoff += packingSaveRetryDelayMs(i);
  return max * t + backoff;
}

/**
 * pkFlushPackOps start policy.
 * @returns {"start"|"reuse"|"wait"|"empty"|"disabled"}
 */
export function packingFlushStartAction(opts) {
  opts = opts || {};
  if (opts.disabled) return "disabled";
  if (!opts.boxNo) return "empty";
  if (!(opts.pendingCount > 0)) return "empty";
  if (opts.flushing) {
    var cur = String(opts.flushingBoxNo || "").trim().toUpperCase();
    var want = String(opts.boxNo || "").trim().toUpperCase();
    if (cur && want && cur !== want) return "wait";
    return "reuse";
  }
  return "start";
}

/**
 * H9: True only when counter-wide packtotals cache belongs to the same counter,
 * loaded cleanly, AND excluded the exact current boxNo (prevents 2x double-count).
 */
export function packingShouldUseCounterPacked(box, ctrPack) {
  if (!box || !ctrPack || ctrPack.backendOk !== true) return false;
  var bFrom = String(box.from || "").trim().toLowerCase();
  var cFrom = String(ctrPack.counter || "").trim().toLowerCase();
  if (!bFrom || bFrom !== cFrom) return false;
  var bNo = String(box.boxNo || "").trim().toUpperCase();
  var cExcl = String(ctrPack.exclude || "").trim().toUpperCase();
  return bNo === cExcl;
}

/**
 * True when appendpackops hit an unknown RPC/action (not a missing box).
 * Must not match generic "not found" (e.g. "box not found").
 */
export function packingAppendOpsIsUnknownApi(res) {
  if (!res) return false;
  var err = String(res.error || res.message || res.err || "").toLowerCase();
  if (/unknown\s*(api|action)|not\s*implemented|function.*does\s*not\s*exist/i.test(err)) return true;
  if (/invalid\s*api|unsupported/.test(err)) return true;
  return false;
}

/** Terminal box-gone errors — safe to drop queued ops (not transient / closed-box). */
export function packingFlushShouldDropQueuedOps(res) {
  if (!res || res.ok !== false) return false;
  var err = String(res.error || "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "_");
  if (err === "BOX_DELETED" || err === "BOX_CANCELLED" || err === "BOX_REMOVED") return true;
  if (res.status === "Deleted" || res.status === "Cancelled") return true;
  return false;
}

/** Exponential backoff for pack-op flush after network failure (ms). */
export function packingFlushBackoffMs(attemptIndex) {
  var base = 3000;
  var cap = 30000;
  var i = Math.max(0, Number(attemptIndex) || 0);
  return Math.min(cap, base * Math.pow(2, i));
}

/**
 * Merge top-level append_pack_ops / get_box fields onto res.box for apply.
 * @param {object} res
 * @param {{ supabaseBackend?: boolean }} [opts]
 */
export function packingNormalizeServerBox(res, opts) {
  opts = opts || {};
  if (!res) return null;
  var box = res.box || null;
  if (
    !box &&
    (res.supportsDelta ||
      res.rev != null ||
      res.peers ||
      Array.isArray(res.items) ||
      Array.isArray(res.lines))
  )
    box = {};
  if (!box) return null;
  if (box.items == null && Array.isArray(res.items)) box.items = res.items;
  if (box.lines == null && Array.isArray(res.lines)) box.lines = res.lines;
  if (box.supportsDelta == null && res.supportsDelta != null) box.supportsDelta = res.supportsDelta;
  if (box.supportsDelta == null && opts.supabaseBackend) box.supportsDelta = true;
  if (box.rev == null && res.rev != null) box.rev = res.rev;
  if (!box.peers && res.peers) box.peers = res.peers;
  return box;
}

/** Presence heartbeat — at most this often while packing. */
export var PACKING_PRESENCE_INTERVAL_MS = 30000;
/** Stop presence if no local user action for this long. */
export var PACKING_PRESENCE_IDLE_MS = 120000;
/** Base poll interval for api=box + packtotals. */
export var PACKING_POLL_INTERVAL_MS = 20000;
/** Cap when GETs are slow/erroring. */
export var PACKING_POLL_MAX_INTERVAL_MS = 60000;
/** GET duration above this → double poll interval. */
export var PACKING_POLL_SLOW_MS = 10000;
/** Debounce appendpackops after last scan (also flushed before save). */
export var PACKING_FLUSH_DEBOUNCE_MS = 3000;

/** Default load window for Packing recent-boxes list (filters need the full set). */
export var PACKING_RECENT_LIST_LIMIT = 1000;

/**
 * YYYY-MM-DD in Asia/Bangkok (no DST — fixed +07:00).
 * @param {number|Date} [ms]
 */
export function packingBangkokYmd(ms) {
  var d = ms instanceof Date ? ms : new Date(ms == null ? Date.now() : ms);
  if (isNaN(d.getTime())) d = new Date();
  try {
    var parts = {};
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Bangkok",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(d)
      .forEach(function (p) {
        if (p.type !== "literal") parts[p.type] = p.value;
      });
    if (parts.year && parts.month && parts.day)
      return parts.year + "-" + parts.month + "-" + parts.day;
  } catch (e) {}
  var pad = function (n) {
    return n < 10 ? "0" + n : String(n);
  };
  // Fallback: treat local as Bangkok when Intl missing
  return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
}

/** Add whole days to a YYYY-MM-DD string (calendar math, no TZ). */
export function packingYmdAddDays(ymd, days) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || "").trim());
  if (!m) return "";
  var dt = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + (Number(days) || 0)));
  var pad = function (n) {
    return n < 10 ? "0" + n : String(n);
  };
  return dt.getUTCFullYear() + "-" + pad(dt.getUTCMonth() + 1) + "-" + pad(dt.getUTCDate());
}

/** Start/end ms for a Bangkok calendar day (inclusive end = next midnight − 1ms). */
export function packingBangkokDayBounds(ymd) {
  var s = String(ymd || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return { startMs: null, endMs: null };
  var start = Date.parse(s + "T00:00:00+07:00");
  if (!isFinite(start)) return { startMs: null, endMs: null };
  return { startMs: start, endMs: start + 86400000 - 1 };
}

/**
 * Parse Packing display dates ("DD/MM/YYYY HH:MM" / "DD/MM/YYYY") as Bangkok wall time.
 * @returns {number} epoch ms or 0
 */
export function packingParseDisplayDateMs(raw) {
  var s = String(raw == null ? "" : raw).trim();
  if (!s) return 0;
  var m =
    /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(s);
  if (!m) {
    var t = Date.parse(s);
    return isFinite(t) ? t : 0;
  }
  var pad = function (n) {
    return n < 10 ? "0" + n : String(n);
  };
  var ymd = m[3] + "-" + pad(+m[2]) + "-" + pad(+m[1]);
  var hh = pad(m[4] != null ? +m[4] : 0);
  var mm = pad(m[5] != null ? +m[5] : 0);
  var ss = pad(m[6] != null ? +m[6] : 0);
  var ms = Date.parse(ymd + "T" + hh + ":" + mm + ":" + ss + "+07:00");
  return isFinite(ms) ? ms : 0;
}

/** Created/packed instant for a box (createdTs preferred). */
export function packingBoxCreatedMs(box) {
  if (!box) return 0;
  var ts = Number(box.createdTs);
  if (ts > 0 && isFinite(ts)) return ts;
  return packingParseDisplayDateMs(box.created) || packingParseDisplayDateMs(box.closed);
}

/**
 * Date range for recent-boxes filter.
 * @param {"today"|"yesterday"|"last7"|"all"|"custom"|string} preset
 * @param {{ nowMs?: number, fromYmd?: string, toYmd?: string }} [opts]
 */
export function packingListDateBounds(preset, opts) {
  opts = opts || {};
  var now = opts.nowMs != null ? Number(opts.nowMs) : Date.now();
  if (!isFinite(now)) now = Date.now();
  var p = String(preset || "all").trim().toLowerCase();
  if (p === "all" || !p) return { startMs: null, endMs: null, preset: "all" };
  var today = packingBangkokYmd(now);
  if (p === "today") {
    var t = packingBangkokDayBounds(today);
    return { startMs: t.startMs, endMs: t.endMs, preset: "today" };
  }
  if (p === "yesterday") {
    var y = packingBangkokDayBounds(packingYmdAddDays(today, -1));
    return { startMs: y.startMs, endMs: y.endMs, preset: "yesterday" };
  }
  if (p === "last7" || p === "7d" || p === "last7days") {
    var from7 = packingBangkokDayBounds(packingYmdAddDays(today, -6));
    var to7 = packingBangkokDayBounds(today);
    return { startMs: from7.startMs, endMs: to7.endMs, preset: "last7" };
  }
  if (p === "custom") {
    var a = String(opts.fromYmd || "").trim();
    var b = String(opts.toYmd || "").trim();
    if (!a && !b) return { startMs: null, endMs: null, preset: "custom" };
    if (a && b && a > b) {
      var tmp = a;
      a = b;
      b = tmp;
    }
    var start = a ? packingBangkokDayBounds(a).startMs : null;
    var end = b ? packingBangkokDayBounds(b).endMs : null;
    return { startMs: start, endMs: end, preset: "custom" };
  }
  return { startMs: null, endMs: null, preset: "all" };
}

/**
 * Normalize Open/Closed status filter.
 * Open = not Closed/Cancelled/Deleted (Draft/Open/Edited count as open).
 */
export function packingRecentStatusMatch(status, want) {
  var w = String(want || "all").trim().toLowerCase();
  if (!w || w === "all") return true;
  var st = String(status == null ? "" : status).trim().toLowerCase();
  var closed = st === "closed";
  if (w === "closed") return closed;
  if (w === "open") return !closed && st !== "deleted" && st !== "cancelled" && st !== "canceled";
  return true;
}

/**
 * Filter Packing recent boxes (AND). Always drops Deleted.
 * @param {object[]} boxes
 * @param {{
 *   q?: string, datePreset?: string, fromYmd?: string, toYmd?: string, nowMs?: number,
 *   counter?: string, shipTo?: string, packedBy?: string, status?: string
 * }} [filters]
 */
export function filterPackingRecentBoxes(boxes, filters) {
  filters = filters || {};
  var q = String(filters.q || "")
    .trim()
    .toLowerCase();
  var bounds = packingListDateBounds(filters.datePreset || "all", {
    nowMs: filters.nowMs,
    fromYmd: filters.fromYmd,
    toYmd: filters.toYmd,
  });
  var counter = String(filters.counter || "")
    .trim()
    .toLowerCase();
  var shipTo = String(filters.shipTo || "")
    .trim()
    .toLowerCase();
  var packedBy = String(filters.packedBy || "")
    .trim()
    .toLowerCase();
  var status = filters.status || "all";
  return (boxes || []).filter(function (b) {
    if (!b || !b.boxNo) return false;
    var st = String(b.status || "").trim();
    if (st.toLowerCase() === "deleted") return false;
    if (!packingRecentStatusMatch(st, status)) return false;
    if (counter) {
      var from = String(b.from || "")
        .trim()
        .toLowerCase();
      if (from !== counter) return false;
    }
    if (shipTo) {
      var ship = String(b.shipTo || "")
        .trim()
        .toLowerCase();
      if (ship !== shipTo) return false;
    }
    if (packedBy) {
      var by = String(b.packedBy || "")
        .trim()
        .toLowerCase();
      if (by !== packedBy) return false;
    }
    if (bounds.startMs != null || bounds.endMs != null) {
      var ms = packingBoxCreatedMs(b);
      if (!ms) return false;
      if (bounds.startMs != null && ms < bounds.startMs) return false;
      if (bounds.endMs != null && ms > bounds.endMs) return false;
    }
    if (q) {
      var hay = (
        b.boxNo +
        " " +
        formatDisplayBoxNo(b.boxNo) +
        " " +
        (b.shipTo || "") +
        " " +
        (b.from || "") +
        " " +
        (b.refNo || "") +
        " " +
        (b.packedBy || "")
      ).toLowerCase();
      if (hay.indexOf(q) < 0) return false;
    }
    return true;
  });
}

/**
 * Unique facet values from loaded boxes for filter dropdowns.
 * @returns {{ counters: {value:string,label:string,code:string}[], shipTos: string[], packers: string[] }}
 */
export function packingRecentFilterFacets(boxes, counters) {
  var ctrByName = {};
  (counters || []).forEach(function (c) {
    var name = String((c && c.name) || "")
      .trim()
      .toLowerCase();
    if (name) ctrByName[name] = c;
  });
  var seenC = {},
    seenS = {},
    seenP = {};
  var countersOut = [],
    shipTos = [],
    packers = [];
  (boxes || []).forEach(function (b) {
    if (!b || String(b.status || "").toLowerCase() === "deleted") return;
    var from = String(b.from || "").trim();
    if (from) {
      var fk = from.toLowerCase();
      if (!seenC[fk]) {
        seenC[fk] = 1;
        var meta = ctrByName[fk];
        var code = meta ? String(meta.code || "").trim() : "";
        if (!code) {
          var m = /^(\d{2,4})\b/.exec(from) || /:\s*(\d{2,4})\b/.exec(from);
          if (m) code = m[1];
        }
        var short = packingCounterCheckShortName(from).replace(/_/g, " ");
        var label = code ? code + " · " + short : short || from;
        countersOut.push({ value: from, label: label, code: code });
      }
    }
    var ship = String(b.shipTo || "").trim();
    if (ship) {
      var sk = ship.toLowerCase();
      if (!seenS[sk]) {
        seenS[sk] = 1;
        shipTos.push(ship);
      }
    }
    var by = String(b.packedBy || "").trim();
    if (by) {
      var pk = by.toLowerCase();
      if (!seenP[pk]) {
        seenP[pk] = 1;
        packers.push(by);
      }
    }
  });
  countersOut.sort(function (a, b) {
    return String(a.label).localeCompare(String(b.label));
  });
  shipTos.sort(function (a, b) {
    return a.localeCompare(b);
  });
  packers.sort(function (a, b) {
    return a.localeCompare(b);
  });
  return { counters: countersOut, shipTos: shipTos, packers: packers };
}

/**
 * Build combobox rows: pinned first (pin_order), then rest; exclude hidden; filter by query.
 * @param {{value?:string,label?:string,code?:string,name?:string}|string}[] items
 * @param {string} [query]
 * @param {string[]} [pinnedNames] ordered pinned place names
 */
export function packingComboboxFilter(items, query, pinnedNames) {
  var q = String(query || "")
    .trim()
    .toLowerCase();
  var pinnedOrder = {};
  (pinnedNames || []).forEach(function (n, i) {
    var k = String(n || "")
      .trim()
      .toLowerCase();
    if (k && pinnedOrder[k] == null) pinnedOrder[k] = i;
  });
  var normed = [];
  var seen = {};
  (items || []).forEach(function (it) {
    var value, label, code, name;
    if (typeof it === "string") {
      value = String(it).trim();
      label = value;
      code = "";
      name = value;
    } else if (it && typeof it === "object") {
      value = String(it.value != null ? it.value : it.name || it.label || "").trim();
      name = String(it.name != null ? it.name : value).trim();
      code = String(it.code || "").trim();
      label = String(it.label || (code ? code + " · " + name : name || value)).trim();
    } else return;
    if (!value) return;
    var key = value.toLowerCase();
    if (seen[key]) return;
    seen[key] = 1;
    var hay = (code + " " + name + " " + label + " " + value).toLowerCase();
    if (q && hay.indexOf(q) < 0) return;
    var pin = pinnedOrder[name.toLowerCase()];
    if (pin == null) pin = pinnedOrder[value.toLowerCase()];
    normed.push({
      value: value,
      label: label || value,
      code: code,
      name: name,
      pinned: pin != null,
      pinOrder: pin != null ? pin : 999999,
    });
  });
  normed.sort(function (a, b) {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (a.pinOrder !== b.pinOrder) return a.pinOrder - b.pinOrder;
    return String(a.label).localeCompare(String(b.label));
  });
  return normed;
}

/**
 * Place/counter combobox source from Supabase counters (+ extras), hidden excluded.
 */
export function packingPlaceComboItems(counters, extras, pinnedNames, hiddenNames) {
  var hide = {};
  (hiddenNames || []).forEach(function (n) {
    var k = String(n || "")
      .trim()
      .toLowerCase();
    if (k) hide[k] = 1;
  });
  var items = [];
  (counters || []).forEach(function (c) {
    if (!c || c.hidden) return;
    var name = String(c.name || "").trim();
    if (!name) return;
    if (hide[name.toLowerCase()]) return;
    var code = String(c.code || "").trim();
    items.push({
      value: name,
      name: name,
      code: code,
      label: code ? code + " · " + name : name,
      pin_order: c.pin_order,
      pinned: !!c.pinned,
    });
  });
  (extras || []).forEach(function (s) {
    var v = String(s || "").trim();
    if (!v) return;
    if (hide[v.toLowerCase()]) return;
    items.push({ value: v, name: v, code: "", label: v });
  });
  var pin = pinnedNames || [];
  if (!pin.length) {
    pin = (counters || [])
      .filter(function (c) {
        return c && c.pinned && !c.hidden;
      })
      .sort(function (a, b) {
        var pa = a.pin_order != null ? a.pin_order : 999999;
        var pb = b.pin_order != null ? b.pin_order : 999999;
        if (pa !== pb) return pa - pb;
        return String(a.name || "").localeCompare(String(b.name || ""));
      })
      .map(function (c) {
        return String(c.name || "").trim();
      })
      .filter(Boolean);
  }
  return packingComboboxFilter(items, "", pin);
}

/** Open/Draft/empty = still packing; Closed/Cancelled/Deleted = stop presence. */
export function packingBoxIsOpenStatus(status) {
  var st = String(status == null ? "" : status)
    .trim()
    .toLowerCase();
  if (!st) return true;
  if (
    st === "closed" ||
    st === "edited" ||
    st === "saved" ||
    st === "done" ||
    st === "complete" ||
    st === "cancelled" ||
    st === "canceled" ||
    st === "deleted"
  ) {
    return false;
  }
  return true;
}

/**
 * Whether to POST packpresence now.
 * @param {{
 *   boxNo?: string, status?: string, pageVisible?: boolean, onBoxScreen?: boolean,
 *   saving?: boolean, flushing?: boolean, lastUserActMs?: number, lastPresenceMs?: number,
 *   nowMs?: number, idleMs?: number, intervalMs?: number
 * }} opts
 */
export function packingPresenceShouldSend(opts) {
  opts = opts || {};
  if (opts.saving || opts.flushing) return false;
  if (!opts.pageVisible) return false;
  if (!opts.onBoxScreen) return false;
  if (!String(opts.boxNo || "").trim()) return false;
  if (!packingBoxIsOpenStatus(opts.status)) return false;
  var now = opts.nowMs != null ? Number(opts.nowMs) : Date.now();
  var lastAct = Number(opts.lastUserActMs) || 0;
  var idleMs = opts.idleMs != null ? Number(opts.idleMs) : PACKING_PRESENCE_IDLE_MS;
  if (!(now - lastAct <= idleMs)) return false;
  var lastSent = Number(opts.lastPresenceMs) || 0;
  var interval =
    opts.intervalMs != null ? Number(opts.intervalMs) : PACKING_PRESENCE_INTERVAL_MS;
  if (!(interval > 0)) interval = PACKING_PRESENCE_INTERVAL_MS;
  if (lastSent > 0 && now - lastSent < interval) return false;
  return true;
}

/**
 * Next poll delay after a cycle.
 * Slow (>10s) or errored → double (cap 60s); fast success → reset to 20s.
 */
export function packingPollNextIntervalMs(prevIntervalMs, durationMs, errored) {
  var base = PACKING_POLL_INTERVAL_MS;
  var max = PACKING_POLL_MAX_INTERVAL_MS;
  var slow = PACKING_POLL_SLOW_MS;
  var prev = Number(prevIntervalMs);
  if (!(prev > 0)) prev = base;
  if (errored || (durationMs != null && Number(durationMs) > slow)) {
    return Math.min(max, Math.max(base, prev) * 2);
  }
  return base;
}

/**
 * Whether to start a poll cycle (api=box + packtotals).
 * @returns {boolean}
 */
export function packingPollShouldRun(opts) {
  opts = opts || {};
  if (opts.saving || opts.flushing) return false;
  if (!opts.pageVisible) return false;
  if (!opts.onBoxScreen) return false;
  if (!String(opts.boxNo || "").trim()) return false;
  if (opts.pollInFlight) return false;
  return true;
}

/**
 * Devices (excluding me) seen within windowMs.
 * @param {Array<{deviceId:string,lastSeen:number}>} devices
 */
export function packingActivePeers(devices, myDeviceId, nowMs, windowMs) {
  var now = nowMs != null ? Number(nowMs) : Date.now();
  var win = windowMs != null ? Number(windowMs) : 30000;
  var me = String(myDeviceId || "");
  return (devices || []).filter(function (d) {
    if (!d || !d.deviceId) return false;
    if (String(d.deviceId) === me) return false;
    var seen = Number(d.lastSeen) || 0;
    return now - seen <= win;
  });
}

export function packingPeerBannerText(peers) {
  var n = (peers || []).length;
  if (n <= 0) return "";
  if (n === 1) return "อีก 1 เครื่องกำลังแพ็คกล่องนี้";
  return "อีก " + n + " เครื่องกำลังแพ็คกล่องนี้";
}

/** Default packing-list QR payload budget (bytes). */
export var PACK_QR_MAX = 2000;
/** Clip length for product name on QR lines (after brand strip). */
export var PACK_QR_DESC_CLIP = 28;

/** UTF-8 byte length (browser TextEncoder or encodeURIComponent fallback). */
export function utf8ByteLen(s) {
  s = String(s == null ? "" : s);
  try {
    if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(s).length;
  } catch (e) {}
  try {
    return unescape(encodeURIComponent(s)).length;
  } catch (e2) {
    return s.length;
  }
}

/**
 * Strip brand from a packing-line description for compact QR text.
 * Prefer the line's brand field (multi-word brands stripped fully).
 * Without brand, strip the leading token (common "BRAND NAME …" shape).
 * Never returns empty when desc had content — falls back to original.
 */
export function stripBrandFromPackDesc(desc, brand) {
  var raw = String(desc || "").replace(/\s+/g, " ").trim();
  if (!raw) return "";
  var b = String(brand || "").replace(/\s+/g, " ").trim();
  if (b) {
    var re = new RegExp("^" + escapeRegExp(b) + "(?:\\s+|$)", "i");
    var stripped = raw.replace(re, "").trim();
    return stripped || raw;
  }
  var m = raw.match(/^(\S+)\s+(.+)$/);
  if (m && m[2]) return m[2].trim() || raw;
  return raw;
}

/** Clip description to maxLen chars (default 28), ellipsis when truncated. */
export function clipPackQrDesc(s, maxLen) {
  var lim = maxLen == null ? PACK_QR_DESC_CLIP : Number(maxLen) || PACK_QR_DESC_CLIP;
  s = String(s || "").replace(/\s+/g, " ").trim();
  if (s.length <= lim) return s;
  if (lim <= 1) return "…";
  return s.slice(0, lim - 1).trim() + "…";
}

/** Line id for QR: SKU, else EAN when not-in-master / missing SKU. */
export function packQrLineId(line) {
  var l = line || {};
  var id = String(l.sku || "").trim();
  if (!id || l.flag === "NOT IN MASTER") {
    id = String(l.ean || l.barcode || id || "").trim() || "UNKNOWN";
  }
  return id;
}

/**
 * One body line for packing QR.
 * mode "desc" → `SKU xN clippedName`; mode "sku" → `SKU xN` only.
 */
export function formatPackQrLine(line, mode) {
  var id = packQrLineId(line);
  var qty = Number(line && line.qty) || 0;
  var base = id + " x" + qty;
  if (String(mode || "desc").toLowerCase() === "sku") return base;
  var name = clipPackQrDesc(stripBrandFromPackDesc(line && line.desc, line && line.brand));
  return name ? base + " " + name : base;
}

/**
 * Build packing-list QR plaintext.
 *
 * Strategy (uniform format within one QR — never mix desc/sku lines):
 * 1. Brand-stripped + 28-char clipped descriptions for every line.
 * 2. If over maxBytes → every line SKU+qty only.
 * 3. If still over → truncate with `...+N more`, then shorten To/From.
 *
 * @param {{
 *   boxNo?: string,
 *   boxSeq?: number,
 *   boxCount?: number,
 *   shipTo?: string,
 *   from?: string,
 *   refNo?: string,
 * }} meta
 * @param {Array<{sku?,ean?,barcode?,desc?,brand?,qty?,flag?}>} lines
 * @param {number} [maxBytes]
 * @param {(s:string)=>number} [utf8Len] byte-length fn (defaults to utf8ByteLen)
 * @returns {string}
 */
export function buildPackQrText(meta, lines, maxBytes, utf8Len) {
  meta = meta || {};
  var cap = maxBytes == null ? PACK_QR_MAX : Number(maxBytes) || PACK_QR_MAX;
  var len = typeof utf8Len === "function" ? utf8Len : utf8ByteLen;
  var items = (lines || []).filter(function (l) {
    return (Number(l && l.qty) || 0) > 0;
  });
  var skuCount = items.length;
  var pcs = items.reduce(function (n, l) {
    return n + (Number(l.qty) || 0);
  }, 0);
  var ref = String(meta.refNo || "")
    .replace(/\s+/g, " ")
    .trim();
  var boxNo = String(meta.boxNo || "").trim();
  var k = Math.round(Number(meta.boxSeq != null ? meta.boxSeq : meta.activeBox) || 1) || 1;
  var n = Math.round(Number(meta.boxCount != null ? meta.boxCount : 1) || 1) || 1;
  var first = boxNo ? boxNo + " BOX " + k + "/" + n : "";
  var ship = String(meta.shipTo || "")
    .replace(/\s+/g, " ")
    .trim();
  var from = String(meta.from || "")
    .replace(/\s+/g, " ")
    .trim();
  var foot = "Total " + skuCount + " SKU / " + pcs + " pcs";

  function headOf(sh, fr) {
    var h = [];
    if (first) h.push(first);
    h.push("To: " + sh);
    if (fr) h.push("From: " + fr);
    if (ref) h.push("Ref/GRF: " + ref);
    return h.join("\n") + "\n\n";
  }

  function bodyLines(mode) {
    return items.map(function (l) {
      return formatPackQrLine(l, mode);
    });
  }

  function build(body, take, sh, fr) {
    var more = body.length - take;
    var mid = body.slice(0, take);
    if (more > 0) mid.push("...+" + more + " more");
    return headOf(sh, fr) + (mid.length ? mid.join("\n") + "\n" : "") + foot;
  }

  function fitOrTruncate(body, sh0, fr0) {
    var sh = sh0;
    var fr = fr0;
    var text = build(body, body.length, sh, fr);
    if (len(text) <= cap) return text;
    var take = body.length;
    while (take > 0 && len(build(body, take, sh, fr)) > cap) take--;
    text = build(body, take, sh, fr);
    var orig = sh;
    var origF = fr;
    while (sh.length > 8 && len(text) > cap) {
      sh = sh.slice(0, Math.max(8, sh.length - 8)).trim();
      text = build(body, take, sh + (sh.length < orig.length ? "…" : ""), fr);
    }
    while (fr.length > 8 && len(text) > cap) {
      fr = fr.slice(0, Math.max(8, fr.length - 8)).trim();
      text = build(body, take, sh, fr + (fr.length < origF.length ? "…" : ""));
    }
    return text;
  }

  var descBody = bodyLines("desc");
  var withDesc = build(descBody, descBody.length, ship, from);
  if (len(withDesc) <= cap) return withDesc;

  var skuBody = bodyLines("sku");
  var withSku = build(skuBody, skuBody.length, ship, from);
  if (len(withSku) <= cap) return withSku;

  return fitOrTruncate(skuBody, ship, from);
}

/** Matches both legacy PK-YYMMDD-### and per-counter PK-<TAG>-YYMMDD-### box numbers. */
export var PACK_BOX_NO_RE = /^PK-(?:[A-Z0-9]{2,12}-)?\d{6}-\d{3,}$/i;

/** True when text is a valid legacy or per-counter Packing box number. */
export function isPackBoxNo(text) {
  return PACK_BOX_NO_RE.test(String(text == null ? "" : text).trim());
}

var PACK_DISPLAY_TAG_BOX_NO_RE = /^PK-[A-Z0-9]{2,12}-(\d{6}-\d{3,})$/i;

/**
 * Human-visible Packing box number (hides per-counter tag segment).
 * PK-CLPD-261228-001 → PK-261228-001; legacy PK-261228-004 unchanged.
 * @param {unknown} boxNo
 * @returns {string}
 */
export function formatDisplayBoxNo(boxNo) {
  var s = String(boxNo == null ? "" : boxNo).trim();
  if (!s) return s;
  var m = PACK_DISPLAY_TAG_BOX_NO_RE.exec(s);
  if (m) return ("PK-" + m[1]).toUpperCase();
  return s;
}

/**
 * Parse a scanned Packing barcode, QR payload, or typed box number.
 * Supports both legacy PK-YYMMDD-### and per-counter PK-<TAG>-YYMMDD-###,
 * with optional "BOX k/n" (both spaced text and camera-stripped QR text).
 * @param {unknown} text
 * @returns {{ boxNo: string, boxSeq: number, boxCount: number }|null}
 */
export function parsePackScan(text) {
  var raw = String(text == null ? "" : text)
    .replace(/^\uFEFF/, "")
    .trim();
  if (!raw) return null;
  var first = raw.split(/\r?\n/, 1)[0].trim().toUpperCase();
  var m =
    /^(PK-(?:[A-Z0-9]{2,12}-)?\d{6}-\d{3,})(?:\s*BOX\s*(\d+)\s*\/\s*(\d+))?(?=$|\s|TO:|FROM:|REF\/|TOTAL)/.exec(
      first
    );
  if (!m) return null;
  return {
    boxNo: m[1],
    boxSeq: m[2] ? Number(m[2]) : 0,
    boxCount: m[3] ? Number(m[3]) : 0,
  };
}

var PACK_SHORT_BOX_NO_RE = /^PK-\d{6}-\d{3,}$/i;
var PACK_TAGGED_BOX_NO_RE = /^PK-[A-Z0-9]{2,12}-\d{6}-\d{3,}$/i;

/**
 * Safely resolve a typed/Enter Packing box number without opening another counter's box.
 * - Full tagged boxNo (PK-HQPR-261228-006) or multi-line QR / "BOX k/n" scan -> open directly.
 * - Short boxNo (PK-261228-014 / PK-261229-001):
 *   1) Search active counter (`from_counter`) first by `formatDisplayBoxNo(boxNo)` — open only if exactly 1 matches.
 *   2) Otherwise (no active counter / "__ALL__", multiple matches, or only other counters match) ->
 *      return `{ action: "list" }` so staff pick from the list instead of guessing.
 * @param {unknown} input
 * @param {{ boxes?: Array, drafts?: Array|Object, activeCounter?: string, currentBoxFrom?: string }} [opts]
 * @returns {{ action: "open"|"list", boxNo?: string, boxSeq?: number, query?: string, matches?: Array, reason: string }|null}
 */
export function resolveShortPackBoxEnter(input, opts) {
  opts = opts || {};
  var raw = String(input == null ? "" : input)
    .replace(/^\uFEFF/, "")
    .trim();
  if (!raw) return null;
  var parsed = parsePackScan(raw);
  if (!parsed || !parsed.boxNo) return null;
  var boxNo = String(parsed.boxNo).trim().toUpperCase();
  var boxSeq = Number(parsed.boxSeq) || 0;
  if (PACK_TAGGED_BOX_NO_RE.test(boxNo) || !PACK_SHORT_BOX_NO_RE.test(raw)) {
    return { action: "open", boxNo: boxNo, boxSeq: boxSeq, reason: "full" };
  }
  var targetDisp = formatDisplayBoxNo(boxNo).toUpperCase();
  var seen = Object.create(null);
  var allMatches = [];
  function addCandidate(b) {
    if (!b || !b.boxNo) return;
    var st = String(b.status || "").trim().toLowerCase();
    if (st === "deleted") return;
    var full = String(b.boxNo).trim().toUpperCase();
    if (!full || seen[full]) return;
    if (formatDisplayBoxNo(full).toUpperCase() !== targetDisp) return;
    seen[full] = 1;
    allMatches.push({
      boxNo: full,
      from: String(b.from || b.from_counter || "").trim(),
      status: String(b.status || "").trim(),
    });
  }
  var drafts = opts.drafts;
  if (Array.isArray(drafts)) {
    drafts.forEach(addCandidate);
  } else if (drafts && typeof drafts === "object") {
    Object.keys(drafts).forEach(function (k) {
      addCandidate(drafts[k]);
    });
  }
  (Array.isArray(opts.boxes) ? opts.boxes : []).forEach(addCandidate);

  var activeRaw = String(opts.activeCounter || "").trim();
  // Never fall back to currentBoxFrom (e.g. stale PK.cur after pkBackToMain) when
  // activeCounter is "__ALL__" or empty — always route to list instead of auto-opening.
  var effCounter = activeRaw && activeRaw !== "__ALL__" ? activeRaw : "";
  var ctrKey = effCounter.toLowerCase();

  if (ctrKey) {
    var ctrMatches = allMatches.filter(function (m) {
      return m.from.toLowerCase() === ctrKey;
    });
    if (ctrMatches.length === 1) {
      return {
        action: "open",
        boxNo: ctrMatches[0].boxNo,
        boxSeq: boxSeq,
        reason: "active-counter",
      };
    }
    return {
      action: "list",
      query: targetDisp,
      matches: ctrMatches.length ? ctrMatches : allMatches,
      reason:
        ctrMatches.length > 1
          ? "ambiguous-in-counter"
          : allMatches.length
          ? "other-counter"
          : "not-found",
    };
  }

  return {
    action: "list",
    query: targetDisp,
    matches: allMatches,
    reason: allMatches.length > 1 ? "ambiguous" : "no-counter",
  };
}

/**
 * Extract a valid Packing box number from a URL query string (?box=...).
 * Supports legacy PK-YYMMDD-### and per-counter PK-<TAG>-YYMMDD-###.
 * @param {unknown} search
 * @returns {string} uppercase boxNo or ""
 */
export function parsePackBoxDeepLink(search) {
  var q = String(search == null ? "" : search).trim();
  if (!q) return "";
  if (q.charAt(0) === "?") q = q.slice(1);
  try {
    var params = new URLSearchParams(q);
    var v = String(params.get("box") || "").trim();
    if (v && isPackBoxNo(v)) return v.toUpperCase();
  } catch (e) {}
  var m = /(?:^|&)box=(PK-(?:[A-Z0-9]{2,12}-)?\d{6}-\d{3,})(?=&|$)/i.exec(q);
  return m ? m[1].toUpperCase() : "";
}

/**
 * Mirror of SQL pk_internal.counter_base_tag(p_code):
 * last '-' segment (or full code), uppercase A-Z0-9 only, max 6 chars.
 */
export function packingCounterBaseTag(code) {
  var s = String(code == null ? "" : code).trim();
  if (!s) return "";
  var parts = s.split("-");
  var tail = parts.length > 1 ? parts[parts.length - 1] : s;
  return tail
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 6);
}

/**
 * Deterministic mirror of SQL pk_internal.resolve_counter_tag() for counter rows.
 * Guarantees unique tags (2..12 chars A-Z0-9) even when counters.code is duplicated.
 * @param {{ id: number|string, code?: string, name?: string }[]} counters
 * @returns {Record<string, string>} map of lower(trim(name)) -> tag
 */
export function packingResolveCounterTags(counters) {
  var list = (counters || []).slice().sort(function (a, b) {
    return (Number(a && a.id) || 0) - (Number(b && b.id) || 0);
  });
  var baseCounts = Object.create(null);
  list.forEach(function (c) {
    var b = packingCounterBaseTag(c && c.code);
    baseCounts[b] = (baseCounts[b] || 0) + 1;
  });
  var byKey = Object.create(null);
  var used = Object.create(null);
  list.forEach(function (c) {
    if (!c) return;
    var key = String(c.name || "").trim().toLowerCase();
    if (!key || byKey[key]) return;
    var b = packingCounterBaseTag(c.code);
    var cid = String(c.id == null ? "" : c.id).trim();
    var cand;
    if (b.length >= 2 && baseCounts[b] === 1 && !used[b]) {
      cand = b;
    } else if (b.length >= 1) {
      var sep = /\d$/.test(b) ? "C" : "";
      cand = (b.slice(0, 5) + sep + cid).slice(0, 12);
    } else {
      cand = ("C" + cid).slice(0, 12);
    }
    var tag = cand;
    var tries = 0;
    while (used[tag]) {
      tries += 1;
      var sfx = String(tries);
      tag = cand.slice(0, 12 - sfx.length) + sfx;
    }
    used[tag] = 1;
    byKey[key] = tag;
  });
  return byKey;
}

/**
 * Check one SKU against SOH.
 * @returns {{ status: 'ok'|'missing'|'over', packed: number, soh: number, warn?: string }}
 */
export function packingSohCheck(sku, packedQty, sohMap) {
  var info = packingSohLineInfo(sku, packedQty, sohMap);
  if (!info) return { status: "ok", packed: Number(packedQty) || 0, soh: 0 };
  if (info.status === "missing") {
    return {
      status: "missing",
      packed: info.packed,
      soh: 0,
      warn: info.warn || "ไม่มีใน POS ของ counter นี้",
    };
  }
  if (info.status === "over") {
    return {
      status: "over",
      packed: info.packed,
      soh: info.soh,
      warn: "แพ็ค " + info.packed + " / POS มี " + info.soh,
    };
  }
  return { status: "ok", packed: info.packed, soh: info.soh };
}

/** Mismatches for a packing list vs SOH (missing + over). */
export function packingSohMismatches(lines, sohMap) {
  if (!sohMap) return [];
  var packed = packingSkuQtyMap(lines);
  var out = [];
  Object.keys(packed).forEach(function (sku) {
    var c = packingSohCheck(sku, packed[sku], sohMap);
    if (c.status === "ok") return;
    out.push({
      sku: sku,
      packed: c.packed,
      soh: c.soh,
      status: c.status,
      warn: c.warn,
      desc: (sohMap[sku] && sohMap[sku].desc) || "",
    });
  });
  out.sort(function (a, b) {
    if (a.status !== b.status) return a.status === "missing" ? -1 : 1;
    return a.sku.localeCompare(b.sku);
  });
  return out;
}

/** SOH SKUs still left (packed < soh) — pullback completeness. */
export function packingSohLeftover(lines, sohMap) {
  if (!sohMap) return [];
  var packed = packingSkuQtyMap(lines);
  var out = [];
  Object.keys(sohMap).forEach(function (sku) {
    var soh = Number(sohMap[sku].qty) || 0;
    var p = packed[sku] || 0;
    if (soh > 0 && p < soh) {
      out.push({
        sku: sku,
        packed: p,
        soh: soh,
        left: soh - p,
        desc: sohMap[sku].desc || "",
        barcode: sohMap[sku].barcode || "",
        group: sohMap[sku].group || "",
      });
    }
  });
  out.sort(function (a, b) {
    return b.left - a.left || a.sku.localeCompare(b.sku);
  });
  return out;
}

/** Short chip text: "SOH ณ 22/11 15:35 · 110 SKU" */
export function formatSohChip(asOf, skuCount) {
  var a = String(asOf || "").trim();
  var short = a;
  var m = /^(\d{1,2})\/(\d{1,2})(?:\/\d{2,4})?\s+(\d{1,2}:\d{2})/.exec(a);
  if (m) short = m[1] + "/" + m[2] + " " + m[3];
  else {
    m = /^(\d{1,2})\/(\d{1,2})/.exec(a);
    if (m) short = m[1] + "/" + m[2];
  }
  var n = Number(skuCount) || 0;
  return "SOH ณ " + (short || "—") + " · " + n + " SKU";
}

/* ---------- Packing Laptop Scan Focus Stage (in-memory only) ---------- */

export var PACKING_SCAN_STAGE_MAX_HISTORY = 5;
export var PACKING_SCAN_DUP_WINDOW_MS = 3000;

export function packingScanStageCreate(boxId) {
  return {
    boxId: String(boxId || ""),
    seq: 0,
    history: [],
    flashSeq: 0,
  };
}

export function packingScanStageFormatGapSec(ms) {
  var n = Number(ms);
  if (!isFinite(n) || n < 0) return "";
  if (n === 0) return "0.0";
  return Math.max(0.1, Math.round(n / 100) / 10).toFixed(1);
}

export function packingScanStageRecord(stage, entry, opts) {
  opts = opts || {};
  var maxHistory =
    opts.maxHistory > 0
      ? Math.floor(opts.maxHistory)
      : PACKING_SCAN_STAGE_MAX_HISTORY;
  var dupWindowMs =
    opts.dupWindowMs != null && Number(opts.dupWindowMs) >= 0
      ? Number(opts.dupWindowMs)
      : PACKING_SCAN_DUP_WINDOW_MS;
  entry = entry || {};
  var boxId = String(
    entry.boxId != null ? entry.boxId : (stage && stage.boxId) || ""
  );
  var base =
    stage && String(stage.boxId || "") === boxId
      ? stage
      : packingScanStageCreate(boxId);
  var hist = Array.isArray(base.history) ? base.history.slice() : [];
  var lastActive = null;
  for (var i = 0; i < hist.length; i++) {
    if (hist[i] && !hist[i].undone) {
      lastActive = hist[i];
      break;
    }
  }
  var key = String(entry.key || "")
    .trim()
    .toUpperCase();
  var boxSeq = Math.max(1, Math.round(Number(entry.boxSeq) || 1));
  var scannedAt =
    entry.scannedAt != null && isFinite(Number(entry.scannedAt))
      ? Number(entry.scannedAt)
      : Date.now();
  var isDup = false;
  var dupCount = 1;
  var dupGapMs = null;
  if (
    lastActive &&
    lastActive.key === key &&
    Number(lastActive.boxSeq) === boxSeq
  ) {
    var gap = scannedAt - Number(lastActive.scannedAt || 0);
    if (gap >= 0 && gap <= dupWindowMs) {
      isDup = true;
      dupCount = (Number(lastActive.dupCount) || 1) + 1;
      dupGapMs = gap;
    }
  }
  var nextSeq = (Number(base.seq) || 0) + 1;
  var prevQty = Math.max(0, Number(entry.prevQty) || 0);
  var delta = Math.max(1, Math.round(Number(entry.delta) || 1));
  var newQty =
    entry.newQty != null && isFinite(Number(entry.newQty))
      ? Math.max(0, Number(entry.newQty))
      : prevQty + delta;
  var rec = {
    seq: nextSeq,
    scannedAt: scannedAt,
    key: key,
    sku: String(entry.sku || "").trim(),
    ean: String(entry.ean || "").trim(),
    brand: String(entry.brand || "").trim(),
    desc: String(entry.desc || "").trim(),
    group: String(entry.group || "").trim(),
    prevQty: prevQty,
    delta: delta,
    newQty: newQty,
    boxSeq: boxSeq,
    isDup: isDup,
    dupCount: dupCount,
    dupGapMs: dupGapMs,
    notInMaster: !!entry.notInMaster,
    undone: false,
  };
  hist.unshift(rec);
  if (hist.length > maxHistory) hist = hist.slice(0, maxHistory);
  return {
    stage: {
      boxId: boxId,
      seq: nextSeq,
      history: hist,
      flashSeq: (Number(base.flashSeq) || 0) + 1,
    },
    entry: rec,
  };
}

export function packingScanStageMarkUndone(stage, target) {
  if (!stage || !Array.isArray(stage.history)) return stage || null;
  target = target || {};
  var targetSeq = Number(target.seq) || 0;
  var targetKey = String(target.key || "")
    .trim()
    .toUpperCase();
  var hasBoxSeq = target.boxSeq != null && target.boxSeq !== "";
  var targetBoxSeq = hasBoxSeq ? Number(target.boxSeq) : null;
  var marked = false;
  var hist = stage.history.map(function (h) {
    if (marked || !h || h.undone) return h;
    var match = false;
    if (targetSeq > 0) {
      match = Number(h.seq) === targetSeq;
    } else if (targetKey) {
      match =
        h.key === targetKey &&
        (targetBoxSeq == null || Number(h.boxSeq) === targetBoxSeq);
    }
    if (match) {
      marked = true;
      return Object.assign({}, h, { undone: true });
    }
    return h;
  });
  if (!marked) return stage;
  return {
    boxId: String(stage.boxId || ""),
    seq: Number(stage.seq) || 0,
    history: hist,
    flashSeq: Number(stage.flashSeq) || 0,
  };
}

export function packingScanStageActivePair(stage) {
  var hist = stage && Array.isArray(stage.history) ? stage.history : [];
  var active = [];
  for (var i = 0; i < hist.length && active.length < 2; i++) {
    if (hist[i] && !hist[i].undone) active.push(hist[i]);
  }
  return {
    latest: active[0] || null,
    previous: active[1] || null,
  };
}

export function packingScanStageShiftBoxSeqAfterDelete(stage, deletedSeq) {
  var del = Math.round(Number(deletedSeq) || 0);
  if (!stage || !Array.isArray(stage.history) || del < 1) return stage || null;
  var changed = false;
  var hist = stage.history.map(function (h) {
    if (h && Number(h.boxSeq) > del) {
      changed = true;
      return Object.assign({}, h, { boxSeq: Number(h.boxSeq) - 1 });
    }
    return h;
  });
  if (!changed) return stage;
  return {
    boxId: String(stage.boxId || ""),
    seq: Number(stage.seq) || 0,
    history: hist,
    flashSeq: Number(stage.flashSeq) || 0,
  };
}

export function packingScanStageNeedsScroll(rect, viewportHeight, topInset) {
  if (!rect) return false;
  var vh = Number(viewportHeight) || 0;
  var pad = topInset == null ? 8 : Number(topInset);
  var top = Number(rect.top);
  var bottom = Number(rect.bottom);
  var height = Number(rect.height != null ? rect.height : bottom - top);
  if (!isFinite(top) || !isFinite(bottom) || !vh) return false;
  // Hidden (display:none) element reports 0x0 rect
  if (height <= 0 && top === 0 && bottom === 0) return false;
  // Top clipped above viewport
  if (top < pad) return true;
  // Bottom clipped below viewport (skip if already parked near top on short viewports)
  if (bottom > vh - pad && top > pad + 24) return true;
  return false;
}

if (typeof window !== "undefined") {
  window.CatalogCore = {
    VERSION: VERSION,
    fixedWindowThrottleAction: fixedWindowThrottleAction,
    stockCountFlushNeedsRetry: stockCountFlushNeedsRetry,
    stockCountBrandPassesFilter: stockCountBrandPassesFilter,
    stockCountReconcileDiffStatus: stockCountReconcileDiffStatus,
    stockCountCollectEans: stockCountCollectEans,
    stockCountReconcileBarcodeDisplay: stockCountReconcileBarcodeDisplay,
    stockCountReconcileRowMatchesQuery: stockCountReconcileRowMatchesQuery,
    stockCountRecDescSortKey: stockCountRecDescSortKey,
    stockCountRecCompare: stockCountRecCompare,
    STOCK_COUNT_RECONCILE_RFILT_SHORT_NC: STOCK_COUNT_RECONCILE_RFILT_SHORT_NC,
    STOCK_COUNT_RECONCILE_RFILT_VARIANCE: STOCK_COUNT_RECONCILE_RFILT_VARIANCE,
    stockCountReconcileRfiltChips: stockCountReconcileRfiltChips,
    stockCountReconcileRowMatchesRfilt: stockCountReconcileRowMatchesRfilt,
    stockCountReconcileRfiltShowsStatusTag: stockCountReconcileRfiltShowsStatusTag,
    stockCountReconcileRfiltChipLabel: stockCountReconcileRfiltChipLabel,
    stockCountReconcileStatusTagClass: stockCountReconcileStatusTagClass,
    stockCountReconcileSummary: stockCountReconcileSummary,
    stockCountActiveFilterChips: stockCountActiveFilterChips,
    stockCountOverviewBrandGroups: stockCountOverviewBrandGroups,
    itemTypeBucket: itemTypeBucket,
    rowTypeBucket: rowTypeBucket,
    lookupMasterForSohRow: lookupMasterForSohRow,
    preferItemMasterFields: preferItemMasterFields,
    applyItemMasterToSohRow: applyItemMasterToSohRow,
    parseSearchQty: parseSearchQty,
    searchQueryOnly: searchQueryOnly,
    counterPlaceName: counterPlaceName,
    counterNamesDeduped: counterNamesDeduped,
    mergePinnedPlaceNames: mergePinnedPlaceNames,
    placeNamePosId: placeNamePosId,
    suggestCounterFromReportName: suggestCounterFromReportName,
    isClosedPlaceName: isClosedPlaceName,
    filterClosedPlaceNames: filterClosedPlaceNames,
    pickOpenPlaceSeed: pickOpenPlaceSeed,
    stripPlaceListLabel: stripPlaceListLabel,
    packingLookupAction: packingLookupAction,
    sortPackingLinesForDisplay: sortPackingLinesForDisplay,
    PK_BIG_QTY: PK_BIG_QTY,
    packingIsBigQty: packingIsBigQty,
    packingTypeSummary: packingTypeSummary,
    packingBigQtyLines: packingBigQtyLines,
    PACKING_REVIEW_STATUS_DEFS: PACKING_REVIEW_STATUS_DEFS,
    packingReviewStatusLabel: packingReviewStatusLabel,
    normalizePackingReviewTypeCat: normalizePackingReviewTypeCat,
    normalizePackingReviewStatusCat: normalizePackingReviewStatusCat,
    buildPackingReviewRows: buildPackingReviewRows,
    filterPackingReviewRows: filterPackingReviewRows,
    packingReviewTypeCounts: packingReviewTypeCounts,
    packingReviewStatusCounts: packingReviewStatusCounts,
    packingReviewFilterTotals: packingReviewFilterTotals,
    sortPickRowsInBoxFirst: sortPickRowsInBoxFirst,
    packingUndoResult: packingUndoResult,
    typeBucketLabel: typeBucketLabel,
    infoBackListDecision: infoBackListDecision,
    searchCatalog: searchCatalog,
    filterRowsByType: filterRowsByType,
    countByType: countByType,
    editDistance: editDistance,
    stripLeadingTick: stripLeadingTick,
    extractPosSohMeta: extractPosSohMeta,
    parsePosInventoryAoa: parsePosInventoryAoa,
    parseStockCountSohAoa: parseStockCountSohAoa,
    buildSohLookupIndex: buildSohLookupIndex,
    findSohInIndex: findSohInIndex,
    priceCheckFindSoh: priceCheckFindSoh,
    priceCheckSohDisplay: priceCheckSohDisplay,
    ROOT_SOH_CACHE_MAX_AGE_MS: ROOT_SOH_CACHE_MAX_AGE_MS,
    parseSessionSortMs: parseSessionSortMs,
    pickNewestSohSession: pickNewestSohSession,
    sohCacheIsFresh: sohCacheIsFresh,
    formatRootPriceCheckSoh: formatRootPriceCheckSoh,
    slimSessionSohCache: slimSessionSohCache,
    formatSohAsOfDisplay: formatSohAsOfDisplay,
    formatRootSohFooterLine: formatRootSohFooterLine,
    compactCode: compactCode,
    stripLeadingZerosNumeric: stripLeadingZerosNumeric,
    barcodeIndexKeys: barcodeIndexKeys,
    barcodeLookupKeys: barcodeLookupKeys,
    isSkuLikeToken: isSkuLikeToken,
    isProductCodeCandidate: isProductCodeCandidate,
    hasProductCodeCandidate: hasProductCodeCandidate,
    isUrlLikeScan: isUrlLikeScan,
    priceCheckCloseMatches: priceCheckCloseMatches,
    priceCheckPriceMode: priceCheckPriceMode,
    priceCheckPrimaryAmount: priceCheckPrimaryAmount,
    unpackItemMasterRow: unpackItemMasterRow,
    buildItemMasterIndex: buildItemMasterIndex,
    findInItemMasterIndex: findInItemMasterIndex,
    ITEM_MASTER_CACHE_TTL_MS: ITEM_MASTER_CACHE_TTL_MS,
    itemMasterCacheIsFresh: itemMasterCacheIsFresh,
    stockCountLineKey: stockCountLineKey,
    stockCountRowCode: stockCountRowCode,
    stockCountNotInMasterBarcode: stockCountNotInMasterBarcode,
    stockCountNetFromLines: stockCountNetFromLines,
    shouldScrollPinAfterScan: shouldScrollPinAfterScan,
    shouldScrollCameraIntoViewAfterScan: shouldScrollCameraIntoViewAfterScan,
    stockCountDisplayRowsNewestFirst: stockCountDisplayRowsNewestFirst,
    stockCountBuildLastScan: stockCountBuildLastScan,
    stockCountSyncLastScanOnEdit: stockCountSyncLastScanOnEdit,
    stockCountSyncLastScanOnVoid: stockCountSyncLastScanOnVoid,
    stockCountFormatLastScanDelta: stockCountFormatLastScanDelta,
    elementIsOffScreen: elementIsOffScreen,
    stockCountNetLookup: stockCountNetLookup,
    stockCountVoidEvent: stockCountVoidEvent,
    stockCountParseTsMs: stockCountParseTsMs,
    stockCountFormatLogClock: stockCountFormatLogClock,
    stockCountModeLabel: stockCountModeLabel,
    stockCountAnnotateLogLines: stockCountAnnotateLogLines,
    stockCountVoidMakesNetNegative: stockCountVoidMakesNetNegative,
    stockCountSortLogNewestFirst: stockCountSortLogNewestFirst,
    stockCountFilterLogRows: stockCountFilterLogRows,
    stockCountBuildLogView: stockCountBuildLogView,
    stockCountCodeHistory: stockCountCodeHistory,
    stockCountPerEventVoid: stockCountPerEventVoid,
    stockCountPerEventEdit: stockCountPerEventEdit,
    stockCountCountedMap: stockCountCountedMap,
    stockCountApplyCountedDelta: stockCountApplyCountedDelta,
    formatStockCountSohStatus: formatStockCountSohStatus,
    stockCheckLookup: stockCheckLookup,
    stockCheckPushHistory: stockCheckPushHistory,
    smartNorm: smartNorm,
    smartTokens: smartTokens,
    smartSplitAlnumQuery: smartSplitAlnumQuery,
    smartStockTier: smartStockTier,
    buildSmartSearchIndex: buildSmartSearchIndex,
    smartSearchApplySoh: smartSearchApplySoh,
    smartExactIdHit: smartExactIdHit,
    smartSearch: smartSearch,
    smartSearchRankBySohMap: smartSearchRankBySohMap,
    smartSearchFilterByType: smartSearchFilterByType,
    isBarcodeShapedQuery: isBarcodeShapedQuery,
    isCodeLikeSearchQuery: isCodeLikeSearchQuery,
    infoAllowEnterSuggestion: infoAllowEnterSuggestion,
    stockCountImportTypeCounts: stockCountImportTypeCounts,
    filterStockCountImportRows: filterStockCountImportRows,
    packingLineIsNotInMaster: packingLineIsNotInMaster,
    counterCheckLineKey: counterCheckLineKey,
    counterCheckSohBarcodeIndex: counterCheckSohBarcodeIndex,
    resolveCounterCheckLineKey: resolveCounterCheckLineKey,
    counterCheckByPkSkuCell: counterCheckByPkSkuCell,
    counterCheckDisplaySku: counterCheckDisplaySku,
    counterCheckRowKey: counterCheckRowKey,
    counterCheckDraftQtyMap: counterCheckDraftQtyMap,
    pkExportRowsToLines: pkExportRowsToLines,
    PK_EXPORT_CSV_COLS: PK_EXPORT_CSV_COLS,
    packingSkuQtyMap: packingSkuQtyMap,
    sohMapFromRows: sohMapFromRows,
    packingSohCheck: packingSohCheck,
    packingSohMismatches: packingSohMismatches,
    packingSohLeftover: packingSohLeftover,
    formatSohChip: formatSohChip,
    formatPackingSohLine: formatPackingSohLine,
    formatPackingSohLineDetailed: formatPackingSohLineDetailed,
    packingSohLineInfo: packingSohLineInfo,
    packingSohLineInfoDetailed: packingSohLineInfoDetailed,
    packingCounterPackedMap: packingCounterPackedMap,
    packingMergeCounterPacked: packingMergeCounterPacked,
    packingSohSummaryFromPacked: packingSohSummaryFromPacked,
    formatSohPosBadge: formatSohPosBadge,
    formatPackingSohLastStatus: formatPackingSohLastStatus,
    packingSohSummary: packingSohSummary,
    SHADE_ABBREV: SHADE_ABBREV,
    normalizeSearchText: normalizeSearchText,
    parseShadeAbbrevToken: parseShadeAbbrevToken,
    buildShadeMatchPlan: buildShadeMatchPlan,
    shadePhraseInHay: shadePhraseInHay,
    hayMatchesShadePlan: hayMatchesShadePlan,
    textMatchesQuery: textMatchesQuery,
    filterSohLeftover: filterSohLeftover,
    sohLeftoverTypeCounts: sohLeftoverTypeCounts,
    parseItemSize: parseItemSize,
    swapDescTokens: swapDescTokens,
    descsVerySimilar: descsVerySimilar,
    detectCounterCheckSwaps: detectCounterCheckSwaps,
    enrichCounterCheck: enrichCounterCheck,
    COUNTER_CHECK_ISSUE_DEFS: COUNTER_CHECK_ISSUE_DEFS,
    COUNTER_CHECK_TYPE_DEFS: COUNTER_CHECK_TYPE_DEFS,
    counterCheckRowStats: counterCheckRowStats,
    counterCheckRowFlags: counterCheckRowFlags,
    counterCheckRowMatchesIssue: counterCheckRowMatchesIssue,
    normalizeCounterCheckIssueCat: normalizeCounterCheckIssueCat,
    formatCounterCheckChipLines: formatCounterCheckChipLines,
    counterCheckTypeCounts: counterCheckTypeCounts,
    counterCheckIssueCounts: counterCheckIssueCounts,
    COUNTER_CHECK_DASH_ISSUE_KEYS: COUNTER_CHECK_DASH_ISSUE_KEYS,
    counterCheckCreditedPackedQty: counterCheckCreditedPackedQty,
    counterCheckRowsCompletionPacked: counterCheckRowsCompletionPacked,
    counterCheckPcsCompletionPct: counterCheckPcsCompletionPct,
    counterCheckProgressTone: counterCheckProgressTone,
    counterCheckDonutSegments: counterCheckDonutSegments,
    counterCheckDonutArcs: counterCheckDonutArcs,
    counterCheckGroupBars: counterCheckGroupBars,
    filterCounterCheckRows: filterCounterCheckRows,
    COUNTER_CHECK_SORT_DEFS: COUNTER_CHECK_SORT_DEFS,
    counterCheckRowDiff: counterCheckRowDiff,
    counterCheckRowPct: counterCheckRowPct,
    sortCounterCheckRows: sortCounterCheckRows,
    counterCheckKpiSummary: counterCheckKpiSummary,
    counterCheckBrandBreakdown: counterCheckBrandBreakdown,
    counterCheckBuildRowPkMap: counterCheckBuildRowPkMap,
    counterCheckBuildPkOverview: counterCheckBuildPkOverview,
    formatCounterCheckCopyReport: formatCounterCheckCopyReport,
    packingCounterCheckIssueLabel: packingCounterCheckIssueLabel,
    packingCounterCheck: packingCounterCheck,
    packingCounterCheckStatusLabel: packingCounterCheckStatusLabel,
    packingCounterCheckShortName: packingCounterCheckShortName,
    packingCounterCheckExportStamp: packingCounterCheckExportStamp,
    buildCounterCheckExcelData: buildCounterCheckExcelData,
    packingLineKey: packingLineKey,
    packingLineMapKey: packingLineMapKey,
    packingShouldApplyServerBox: packingShouldApplyServerBox,
    packingShouldDeferServerBoxApply: packingShouldDeferServerBoxApply,
    packingPendingOpsForApply: packingPendingOpsForApply,
    PACKING_LS_CATALOG_KEY_RE: PACKING_LS_CATALOG_KEY_RE,
    PACKING_LS_LIST_KEY: PACKING_LS_LIST_KEY,
    PACKING_LS_DRAFT_PREFIX: PACKING_LS_DRAFT_PREFIX,
    packingIsStorageQuotaError: packingIsStorageQuotaError,
    packingLocalStorageEvictKeys: packingLocalStorageEvictKeys,
    packingTrySetLocalStorage: packingTrySetLocalStorage,
    packingMergeOpsQueues: packingMergeOpsQueues,
    packingSeedDeltaPartials: packingSeedDeltaPartials,
    packingDeleteEmptyBoxDeltas: packingDeleteEmptyBoxDeltas,
    applyPackingOps: applyPackingOps,
    packingStaleVersion: packingStaleVersion,
    PACKING_SAVE_POST_TIMEOUT_MS: PACKING_SAVE_POST_TIMEOUT_MS,
    PACKING_SAVE_MAX_ATTEMPTS: PACKING_SAVE_MAX_ATTEMPTS,
    packingIsTransientSaveError: packingIsTransientSaveError,
    packingSaveRetryDelayMs: packingSaveRetryDelayMs,
    packingSaveShouldRetry: packingSaveShouldRetry,
    packingEnsureSaveId: packingEnsureSaveId,
    packingSavePayloadFingerprint: packingSavePayloadFingerprint,
    packingInvalidateSaveId: packingInvalidateSaveId,
    packingResolveSaveId: packingResolveSaveId,
    packingLineQtyMap: packingLineQtyMap,
    packingSaveLinesMatch: packingSaveLinesMatch,
    packingSaveMetaMatch: packingSaveMetaMatch,
    packingSaveAlreadyApplied: packingSaveAlreadyApplied,
    packingSaveMaxWaitMs: packingSaveMaxWaitMs,
    packingFlushStartAction: packingFlushStartAction,
    packingShouldUseCounterPacked: packingShouldUseCounterPacked,
    packingAppendOpsIsUnknownApi: packingAppendOpsIsUnknownApi,
    packingFlushShouldDropQueuedOps: packingFlushShouldDropQueuedOps,
    packingFlushBackoffMs: packingFlushBackoffMs,
    packingNormalizeServerBox: packingNormalizeServerBox,
    PACKING_PRESENCE_INTERVAL_MS: PACKING_PRESENCE_INTERVAL_MS,
    PACKING_PRESENCE_IDLE_MS: PACKING_PRESENCE_IDLE_MS,
    PACKING_POLL_INTERVAL_MS: PACKING_POLL_INTERVAL_MS,
    PACKING_POLL_MAX_INTERVAL_MS: PACKING_POLL_MAX_INTERVAL_MS,
    PACKING_POLL_SLOW_MS: PACKING_POLL_SLOW_MS,
    PACKING_FLUSH_DEBOUNCE_MS: PACKING_FLUSH_DEBOUNCE_MS,
    PACKING_RECENT_LIST_LIMIT: PACKING_RECENT_LIST_LIMIT,
    packingBangkokYmd: packingBangkokYmd,
    packingYmdAddDays: packingYmdAddDays,
    packingBangkokDayBounds: packingBangkokDayBounds,
    packingParseDisplayDateMs: packingParseDisplayDateMs,
    packingBoxCreatedMs: packingBoxCreatedMs,
    packingListDateBounds: packingListDateBounds,
    packingRecentStatusMatch: packingRecentStatusMatch,
    filterPackingRecentBoxes: filterPackingRecentBoxes,
    packingRecentFilterFacets: packingRecentFilterFacets,
    packingComboboxFilter: packingComboboxFilter,
    packingPlaceComboItems: packingPlaceComboItems,
    packingShortFrom: packingShortFrom,
    packingActiveFilterCount: packingActiveFilterCount,
    packingActiveFilterChips: packingActiveFilterChips,
    packingClearFilterKey: packingClearFilterKey,
    packingListRowWhen: packingListRowWhen,
    packingBoxIsOpenStatus: packingBoxIsOpenStatus,
    packingPresenceShouldSend: packingPresenceShouldSend,
    packingPollNextIntervalMs: packingPollNextIntervalMs,
    packingPollShouldRun: packingPollShouldRun,
    packingActivePeers: packingActivePeers,
    packingPeerBannerText: packingPeerBannerText,
    PACK_QR_MAX: PACK_QR_MAX,
    PACK_QR_DESC_CLIP: PACK_QR_DESC_CLIP,
    utf8ByteLen: utf8ByteLen,
    stripBrandFromPackDesc: stripBrandFromPackDesc,
    clipPackQrDesc: clipPackQrDesc,
    packQrLineId: packQrLineId,
    formatPackQrLine: formatPackQrLine,
    buildPackQrText: buildPackQrText,
    PACK_BOX_NO_RE: PACK_BOX_NO_RE,
    isPackBoxNo: isPackBoxNo,
    formatDisplayBoxNo: formatDisplayBoxNo,
    parsePackScan: parsePackScan,
    resolveShortPackBoxEnter: resolveShortPackBoxEnter,
    parsePackBoxDeepLink: parsePackBoxDeepLink,
    packingCounterBaseTag: packingCounterBaseTag,
    packingResolveCounterTags: packingResolveCounterTags,
    buildPackingDeltaOp: buildPackingDeltaOp,
    stripBarcodeRaw: stripBarcodeRaw,
    gtinChecksumOk: gtinChecksumOk,
    expandUpce: expandUpce,
    normalizeBarcode: normalizeBarcode,
    barcodeConsensusPush: barcodeConsensusPush,
    barcodeFormatsForMode: barcodeFormatsForMode,
    PACKING_SCAN_STAGE_MAX_HISTORY: PACKING_SCAN_STAGE_MAX_HISTORY,
    PACKING_SCAN_DUP_WINDOW_MS: PACKING_SCAN_DUP_WINDOW_MS,
    packingScanStageCreate: packingScanStageCreate,
    packingScanStageFormatGapSec: packingScanStageFormatGapSec,
    packingScanStageRecord: packingScanStageRecord,
    packingScanStageMarkUndone: packingScanStageMarkUndone,
    packingScanStageActivePair: packingScanStageActivePair,
    packingScanStageShiftBoxSeqAfterDelete:
      packingScanStageShiftBoxSeqAfterDelete,
    packingScanStageNeedsScroll: packingScanStageNeedsScroll,
  };
}