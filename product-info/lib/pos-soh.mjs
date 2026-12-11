/**
 * POS SOH helpers + optional Supabase backend (?soh= feature switch).
 * Mirrors Apps Script product-info/app/soh-addon.gs and RPCs from packing_008_pos_soh.
 * Bump VERSION with APP_VER in index.html.
 */
export var VERSION = "20261211h";

/** Default is Supabase; use ?soh=appscript / ?backend=appscript to roll back to Sheet. */
export var SOH_BACKEND_DEFAULT = "supabase";
export var SOH_BACKEND_LS_KEY = "pk_soh_backend";
export var SOH_BACKEND_URL_PARAM = "soh";
/** Shared with packing/Count: ?backend=appscript|supabase forces; ?backend=default clears. */
export var SOH_BACKEND_FORCE_PARAM = "backend";

export var POS_SOH_RPC = {
  get: "get_pos_soh",
  list: "list_pos_soh",
  replace: "replace_pos_soh",
  delete: "delete_pos_soh",
};

export var SOH_GET_APIS = ["possoh", "possohlist"];
export var SOH_POST_ACTIONS = ["replacepossoh", "deletepossoh"];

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

/** Map get_pos_soh / possoh JSON into the client cache shape. */
export function posSohNormalizeGetResponse(res, counterEcho) {
  var counter = String((res && res.counter) || counterEcho || "").trim();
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

export function posSohNormalizeListResponse(res) {
  var counters = Array.isArray(res && res.counters) ? res.counters : [];
  return {
    ok: !!(res && res.ok),
    counters: counters.map(function (c) {
      return {
        counter: String((c && c.counter) || "").trim(),
        asOf: String((c && c.asOf) || "").trim(),
        skuCount: Number(c && c.skuCount) || 0,
        pcs: Number(c && c.pcs) || 0,
      };
    }),
    error: res && res.error ? String(res.error) : undefined,
  };
}

export function posSohNormalizeReplaceResponse(res, counterEcho) {
  return {
    ok: !!(res && res.ok),
    counter: String((res && res.counter) || counterEcho || "").trim(),
    asOf: String((res && res.asOf) || "").trim(),
    skuCount: Number(res && res.skuCount) || 0,
    pcs: Number(res && res.pcs) || 0,
    importedAt: String((res && res.importedAt) || ""),
    error: res && res.error ? String(res.error) : undefined,
    retryable: !!(res && res.retryable),
  };
}

export function posSohNormalizeDeleteResponse(res, counterEcho) {
  return {
    ok: !!(res && res.ok),
    counter: String((res && res.counter) || counterEcho || "").trim(),
    deleted: Number(res && res.deleted) || 0,
    error: res && res.error ? String(res.error) : undefined,
    retryable: !!(res && res.retryable),
  };
}

/**
 * @param {unknown} raw
 * @returns {"appscript"|"supabase"|null}
 */
export function normalizeSohBackend(raw) {
  var s = String(raw == null ? "" : raw)
    .trim()
    .toLowerCase();
  if (s === "supabase") return "supabase";
  if (s === "appscript" || s === "appsscript" || s === "gas" || s === "sheet")
    return "appscript";
  return null;
}

function parseSearchParams(search) {
  var q = String(search == null ? "" : search);
  if (q.charAt(0) === "?") q = q.slice(1);
  try {
    return new URLSearchParams(q);
  } catch (e) {
    return new URLSearchParams();
  }
}

/**
 * Strip soh= / one-shot backend= override params from the query string (keep other params).
 * @returns {{ search: string, changed: boolean }}
 */
export function stripSohSwitchParams(search) {
  var params = parseSearchParams(search);
  var changed = false;
  if (params.has(SOH_BACKEND_URL_PARAM)) {
    params.delete(SOH_BACKEND_URL_PARAM);
    changed = true;
  }
  var b = String(params.get(SOH_BACKEND_FORCE_PARAM) || "")
    .trim()
    .toLowerCase();
  if (b === "appscript" || b === "appsscript" || b === "gas" || b === "default" || b === "supabase") {
    params.delete(SOH_BACKEND_FORCE_PARAM);
    changed = true;
  }
  var next = params.toString();
  return { search: next ? "?" + next : "", changed: changed };
}

/**
 * Resolve POS SOH backend.
 * Precedence:
 *   1) ?backend=default or ?soh=default → clear stored override → SOH_BACKEND_DEFAULT (supabase)
 *   2) ?backend=appscript|supabase → force that mode (persist)
 *   3) ?soh=supabase|appscript → that mode (persist)
 *   4) localStorage override
 *   5) SOH_BACKEND_DEFAULT (supabase)
 *
 * @returns {{ mode: "appscript"|"supabase", fromUrl: boolean, persisted: boolean, cleared: boolean }}
 */
export function resolveSohBackend(opts) {
  opts = opts || {};
  var search =
    opts.search != null
      ? opts.search
      : typeof location !== "undefined"
        ? location.search
        : "";
  var getItem =
    opts.getItem ||
    function () {
      return null;
    };
  var setItem = opts.setItem || function () {};
  var removeItem = opts.removeItem || function () {};

  var params = parseSearchParams(search);
  var sohRaw = String(params.get(SOH_BACKEND_URL_PARAM) || "")
    .trim()
    .toLowerCase();
  var backendRaw = String(params.get(SOH_BACKEND_FORCE_PARAM) || "")
    .trim()
    .toLowerCase();
  var sohNorm = normalizeSohBackend(sohRaw);
  var backendNorm = normalizeSohBackend(backendRaw);

  var cleared = false;
  if (sohRaw === "default" || backendRaw === "default") {
    try {
      removeItem(SOH_BACKEND_LS_KEY);
    } catch (e) {}
    cleared = true;
  }

  var mode = SOH_BACKEND_DEFAULT;
  var fromUrl = false;
  var persisted = false;

  if (backendNorm === "appscript" || backendNorm === "supabase") {
    mode = backendNorm;
    fromUrl = true;
    try {
      setItem(SOH_BACKEND_LS_KEY, mode);
      persisted = true;
    } catch (e2) {}
  } else if (sohNorm) {
    mode = sohNorm;
    fromUrl = true;
    try {
      setItem(SOH_BACKEND_LS_KEY, mode);
      persisted = true;
    } catch (e3) {}
  } else if (!cleared) {
    var stored = normalizeSohBackend(getItem(SOH_BACKEND_LS_KEY));
    if (stored) {
      mode = stored;
      persisted = true;
    }
  }

  return {
    mode: mode,
    fromUrl: fromUrl,
    persisted: persisted,
    cleared: cleared,
  };
}

/**
 * Badge for backend mode. Supabase (default) shows SOH · Supabase; Sheet only when overridden.
 * @param {"appscript"|"supabase"} mode
 * @param {{fromUrl?:boolean,persisted?:boolean}} [meta]
 */
export function sohBackendBadgeText(mode, meta) {
  meta = meta || {};
  if (mode === "supabase") return "SOH · Supabase";
  if (mode === "appscript" && (meta.fromUrl || meta.persisted)) return "SOH · Sheet";
  return "";
}

export function isSohGetApi(api) {
  return SOH_GET_APIS.indexOf(String(api || "").trim()) >= 0;
}

export function isSohPostAction(action) {
  return SOH_POST_ACTIONS.indexOf(String(action || "").trim()) >= 0;
}

/** Map possoh / possohlist → RPC. */
export function sohGetToRpc(params) {
  params = params || {};
  var api = String(params.api || "").trim();
  if (api === "possoh") {
    return {
      kind: "rpc",
      rpc: POS_SOH_RPC.get,
      args: { p_counter: String(params.counter == null ? "" : params.counter) },
      counter: String(params.counter == null ? "" : params.counter),
    };
  }
  if (api === "possohlist") {
    return { kind: "rpc", rpc: POS_SOH_RPC.list, args: {} };
  }
  return null;
}

/** Map replacepossoh / deletepossoh → RPC. */
export function sohPostToRpc(body) {
  body = body || {};
  var action = String(body.action || "").trim();
  if (action === "replacepossoh") {
    var filtered = posSohFilterReplaceRows(body.rows);
    return {
      kind: "rpc",
      rpc: POS_SOH_RPC.replace,
      args: {
        p_counter: String(body.counter == null ? "" : body.counter),
        p_as_of: String(body.asOf == null ? "" : body.asOf),
        p_source_file: String(body.sourceFile == null ? "" : body.sourceFile),
        p_rows: filtered.rows,
      },
      counter: String(body.counter == null ? "" : body.counter),
    };
  }
  if (action === "deletepossoh") {
    return {
      kind: "rpc",
      rpc: POS_SOH_RPC.delete,
      args: { p_counter: String(body.counter == null ? "" : body.counter) },
      counter: String(body.counter == null ? "" : body.counter),
    };
  }
  return null;
}

export async function invokeSohRpc(client, rpc, args) {
  if (!client || typeof client.rpc !== "function") {
    throw new Error("supabase client missing");
  }
  var res = await client.rpc(rpc, args || {});
  if (res && res.error) {
    var err = res.error;
    var msg =
      (err && (err.message || err.error_description || err.details)) ||
      String(err) ||
      "rpc error";
    var e = new Error(msg);
    e.supabase = err;
    throw e;
  }
  var data = res ? res.data : null;
  if (typeof data === "string") {
    try {
      data = JSON.parse(data);
    } catch (e2) {}
  }
  return data;
}

export async function supabaseSohGet(client, params) {
  var mapped = sohGetToRpc(params);
  if (!mapped) throw new Error("unknown soh get api");
  var data = await invokeSohRpc(client, mapped.rpc, mapped.args);
  if (mapped.rpc === POS_SOH_RPC.list) return posSohNormalizeListResponse(data);
  return posSohNormalizeGetResponse(data, mapped.counter);
}

export async function supabaseSohPost(client, body) {
  var mapped = sohPostToRpc(body);
  if (!mapped) throw new Error("unknown soh post action");
  var data = await invokeSohRpc(client, mapped.rpc, mapped.args);
  if (mapped.rpc === POS_SOH_RPC.delete) {
    return posSohNormalizeDeleteResponse(data, mapped.counter);
  }
  return posSohNormalizeReplaceResponse(data, mapped.counter);
}

var PosSoh = {
  VERSION: VERSION,
  SOH_BACKEND_DEFAULT: SOH_BACKEND_DEFAULT,
  SOH_BACKEND_LS_KEY: SOH_BACKEND_LS_KEY,
  SOH_BACKEND_URL_PARAM: SOH_BACKEND_URL_PARAM,
  SOH_BACKEND_FORCE_PARAM: SOH_BACKEND_FORCE_PARAM,
  POS_SOH_RPC: POS_SOH_RPC,
  SOH_GET_APIS: SOH_GET_APIS,
  SOH_POST_ACTIONS: SOH_POST_ACTIONS,
  posSohCounterKey: posSohCounterKey,
  posSohCleanText: posSohCleanText,
  posSohFilterReplaceRows: posSohFilterReplaceRows,
  posSohNormalizeGetResponse: posSohNormalizeGetResponse,
  posSohNormalizeListResponse: posSohNormalizeListResponse,
  posSohNormalizeReplaceResponse: posSohNormalizeReplaceResponse,
  posSohNormalizeDeleteResponse: posSohNormalizeDeleteResponse,
  normalizeSohBackend: normalizeSohBackend,
  stripSohSwitchParams: stripSohSwitchParams,
  resolveSohBackend: resolveSohBackend,
  sohBackendBadgeText: sohBackendBadgeText,
  isSohGetApi: isSohGetApi,
  isSohPostAction: isSohPostAction,
  sohGetToRpc: sohGetToRpc,
  sohPostToRpc: sohPostToRpc,
  invokeSohRpc: invokeSohRpc,
  supabaseSohGet: supabaseSohGet,
  supabaseSohPost: supabaseSohPost,
};

if (typeof globalThis !== "undefined") {
  globalThis.PosSoh = PosSoh;
}

export default PosSoh;
