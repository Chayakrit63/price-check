/**
 * Hybrid Recount Mode — pure helpers for reconcile inline edits.
 * Bump VERSION with APP_VER in index.html.
 */
import { STOCK_COUNT_NO_BATCH_KEY } from "./sc-batch.mjs";

export var VERSION = "20261214g";

/** Debounce window (ms) for batching stepper taps per SKU. */
export var STOCK_COUNT_RECOUNT_DEBOUNCE_MS = 600;

/**
 * Net counted qty shown in UI (committed + pending debounced delta).
 */
export function stockCountRecountEffectiveQty(counted, pendingDelta) {
  var v = (Number(counted) || 0) + (Number(pendingDelta) || 0);
  return v < 0 ? 0 : v;
}

/** Same key as stockCountLineKey (sku → scanned → barcode). */
export function stockCountRecountLineKey(row) {
  row = row || {};
  if (
    row.useBatch &&
    typeof row.reconcileKey === "string" &&
    row.reconcileKey.trim()
  ) {
    return row.reconcileKey.trim().toUpperCase();
  }
  if (row.useBatch && row.sku != null) {
    var su = String(row.sku || row.scanned || row.barcode || "")
      .trim()
      .toUpperCase();
    if (!su) return "";
    var b =
      row.batch == null || row.batch === ""
        ? STOCK_COUNT_NO_BATCH_KEY
        : String(row.batch).trim().toUpperCase();
    return su + "\x1e" + b;
  }
  return String(row.sku || row.scanned || row.barcode || "")
    .trim()
    .toUpperCase();
}

/**
 * Clamp a delta so counted + delta is never below zero.
 * @returns {number} clamped delta (may differ from requested)
 */
export function stockCountRecountClampDelta(counted, delta) {
  var c = Number(counted) || 0;
  var d = Number(delta) || 0;
  if (c + d < 0) d = -c;
  return d === 0 ? 0 : d;
}

/**
 * Apply one step (+1 / -1) onto pending delta without driving effective qty below 0.
 */
export function stockCountRecountApplyStep(counted, pendingDelta, step) {
  var next = (Number(pendingDelta) || 0) + (Number(step) || 0);
  return stockCountRecountClampDelta(counted, next);
}

/**
 * Merge batch deltas (e.g. three +1 taps → +3).
 */
export function stockCountRecountMergePending(pendingDelta, addDelta, counted) {
  return stockCountRecountClampDelta(
    counted,
    (Number(pendingDelta) || 0) + (Number(addDelta) || 0)
  );
}

/**
 * kind for append-only queue: positive → count, negative → adjust.
 */
export function stockCountRecountKindForDelta(delta) {
  var d = Number(delta) || 0;
  if (d > 0) return "count";
  if (d < 0) return "adjust";
  return "count";
}

/**
 * Delta to match POS (= ตรง POS).
 */
export function stockCountRecountPosMatchDelta(pos, counted) {
  var p = Number(pos);
  var c = Number(counted) || 0;
  if (!isFinite(p) || p < 0) return null;
  return stockCountRecountClampDelta(c, p - c);
}

/**
 * Delta from typed target physical count.
 */
export function stockCountRecountTargetDelta(counted, target) {
  if (target == null || String(target).trim() === "") return null;
  var t = Number(target);
  if (!isFinite(t) || t < 0) return null;
  var c = Number(counted) || 0;
  var d = t - c;
  if (d === 0) return null;
  return stockCountRecountClampDelta(c, d);
}

/**
 * Scan log location field (no schema change).
 */
export function stockCountRecountFormatLocation(note) {
  var n = String(note == null ? "" : note).trim();
  if (!n || n.toLowerCase() === "recount") return "Recount";
  return "Recount · " + n;
}

/**
 * Build one append-only line for scQueueLines / count_add_lines.
 * @returns {object|null}
 */
export function stockCountRecountBuildLine(row, delta, meta) {
  meta = meta || {};
  delta = Number(delta) || 0;
  if (!delta) return null;
  row = row || {};
  return {
    eventId: String(meta.eventId || "").trim(),
    kind: stockCountRecountKindForDelta(delta),
    refEventId: String(meta.refEventId || "").trim(),
    mode: "reconcile",
    location: stockCountRecountFormatLocation(meta.note),
    user: String(meta.user || "").trim(),
    ts: String(meta.ts || "").trim(),
    sku: String(row.sku || "").trim(),
    barcode: String(row.barcode || "").trim(),
    desc: String(row.desc || "").trim(),
    qty: delta,
    group: String(row.group || "").trim(),
    flag: String(row.flag || "").trim(),
    scanned: String(row.scanned || row.sku || row.barcode || "").trim(),
    batch:
      row.batch == null || row.batch === ""
        ? null
        : String(row.batch).trim() || null,
  };
}

/**
 * Whether voiding this recount event would drive net qty negative.
 * Uses stockCountVoidMakesNetNegative when provided.
 */
export function stockCountRecountUndoAllowed(lines, event, voidGuard) {
  if (!event || event.kind === "void") return false;
  var qty = Number(event.qty) || 0;
  if (!qty) return false;
  if (typeof voidGuard === "function") return !voidGuard(lines, event);
  return true;
}

var ScRecount = {
  VERSION: VERSION,
  STOCK_COUNT_RECOUNT_DEBOUNCE_MS: STOCK_COUNT_RECOUNT_DEBOUNCE_MS,
  stockCountRecountEffectiveQty: stockCountRecountEffectiveQty,
  stockCountRecountLineKey: stockCountRecountLineKey,
  stockCountRecountClampDelta: stockCountRecountClampDelta,
  stockCountRecountApplyStep: stockCountRecountApplyStep,
  stockCountRecountMergePending: stockCountRecountMergePending,
  stockCountRecountKindForDelta: stockCountRecountKindForDelta,
  stockCountRecountPosMatchDelta: stockCountRecountPosMatchDelta,
  stockCountRecountTargetDelta: stockCountRecountTargetDelta,
  stockCountRecountFormatLocation: stockCountRecountFormatLocation,
  stockCountRecountBuildLine: stockCountRecountBuildLine,
  stockCountRecountUndoAllowed: stockCountRecountUndoAllowed,
};

if (typeof globalThis !== "undefined") {
  globalThis.ScRecount = ScRecount;
}

export default ScRecount;