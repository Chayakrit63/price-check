/**
 * POS SOH helpers — mirror Apps Script product-info/app/soh-addon.gs
 * and the Phase 1 Supabase RPCs (get/list/replace/delete_pos_soh).
 *
 * Pure mapping only (no network). Client ?soh= switch lands in a later PR.
 */

/** Counter key used for storage / case-insensitive match: lower(trim(name)). */
export function posSohCounterKey(counter) {
  return String(counter == null ? "" : counter).trim().toLowerCase();
}

/** Strip Excel text-prefix quotes then trim — matches soh-addon.gs replacePosSoh. */
export function posSohCleanText(value) {
  return String(value == null ? "" : value)
    .replace(/^['\u2018\u2019]+/, "")
    .trim();
}

/**
 * Filter import rows the same way replacePosSoh / replace_pos_soh do:
 * skip empty SKU, non-finite qty, or qty === 0. Negatives kept if finite.
 * @param {Array<{sku?:unknown,barcode?:unknown,desc?:unknown,qty?:unknown}>} rows
 * @returns {{rows: Array<{sku:string,barcode:string,desc:string,qty:number}>, skuCount:number, pcs:number}}
 */
export function posSohFilterReplaceRows(rows) {
  var out = [];
  var pcs = 0;
  var list = Array.isArray(rows) ? rows : [];
  for (var i = 0; i < list.length; i++) {
    var r = list[i] || {};
    var sku = posSohCleanText(r.sku);
    if (!sku) continue;
    var qty = Number(r.qty);
    if (!isFinite(qty) || qty === 0) continue;
    pcs += qty;
    out.push({
      sku: sku,
      barcode: posSohCleanText(r.barcode),
      desc: String(r.desc == null ? "" : r.desc).trim(),
      qty: qty,
    });
  }
  return { rows: out, skuCount: out.length, pcs: pcs };
}

/**
 * Map a get_pos_soh / possoh JSON body into the shape packing SOH cache expects.
 * Pass-through when already well-formed; never invent rows.
 */
export function posSohNormalizeGetResponse(res, counterEcho) {
  var counter = String(
    (res && res.counter) || counterEcho || ""
  ).trim();
  var rows = Array.isArray(res && res.rows) ? res.rows : [];
  var filtered = posSohFilterReplaceRows(rows);
  return {
    ok: !!(res && res.ok),
    counter: counter,
    asOf: String((res && res.asOf) || "").trim(),
    rows: filtered.rows,
    skuCount:
      typeof (res && res.skuCount) === "number"
        ? res.skuCount
        : filtered.skuCount,
    pcs: typeof (res && res.pcs) === "number" ? res.pcs : filtered.pcs,
    error: res && res.error ? String(res.error) : undefined,
  };
}

export var POS_SOH_RPC = {
  get: "get_pos_soh",
  list: "list_pos_soh",
  replace: "replace_pos_soh",
  delete: "delete_pos_soh",
};
