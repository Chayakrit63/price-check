/**
 * Stock Count Supabase helpers (Phase 2 PR A — pure mapping only).
 * Client ?count= switch + apiGet/apiPost wiring land in PR B.
 * Bump VERSION when the module is first wired into APP_VER lockstep.
 */
export var VERSION = "20261211f";

export var COUNT_BACKEND_DEFAULT = "appscript";
export var COUNT_BACKEND_LS_KEY = "pk_count_backend";
export var COUNT_BACKEND_URL_PARAM = "count";

export var COUNT_GET_APIS = ["sessions", "session"];
export var COUNT_POST_ACTIONS = [
  "newsess",
  "deletesess",
  "appendsclines",
  "replacescoh",
  "setsohgroup",
];

export var COUNT_RPC = {
  list: "list_sessions",
  get: "get_session",
  getLines: "get_session_lines",
  linesSince: "count_lines_since",
  newSession: "new_session",
  deleteSession: "delete_session",
  appendLines: "append_count_lines",
  replaceSoh: "replace_count_soh",
  setSohGroup: "set_soh_group",
};

/** SC-YYMMDD-NNN+ */
export function isCountSessionNo(no) {
  return /^SC-\d{6}-\d{3,}$/i.test(String(no || "").trim());
}

export function normalizeCountSessionNo(no) {
  var s = String(no == null ? "" : no).trim().toUpperCase();
  return isCountSessionNo(s) ? s : s;
}

/**
 * @param {unknown} raw
 * @returns {"appscript"|"supabase"|null}
 */
export function normalizeCountBackend(raw) {
  var s = String(raw == null ? "" : raw)
    .trim()
    .toLowerCase();
  if (s === "supabase") return "supabase";
  if (s === "appscript" || s === "appsscript" || s === "gas" || s === "sheet")
    return "appscript";
  return null;
}

export function isCountGetApi(api) {
  return COUNT_GET_APIS.indexOf(String(api || "").trim()) >= 0;
}

export function isCountPostAction(action) {
  return COUNT_POST_ACTIONS.indexOf(String(action || "").trim()) >= 0;
}

/** Max lengths / batch sizes (mirrors RPC guards). */
export var COUNT_LIMITS = {
  sessionNo: 40,
  clientId: 80,
  counterCode: 40,
  counterName: 200,
  countedBy: 80,
  eventId: 80,
  sku: 80,
  barcode: 80,
  desc: 240,
  appendLinesMax: 500,
  sohRowsMax: 30000,
  listLimitMax: 200,
  listLimitDefault: 80,
};

export function clampCountListLimit(limit) {
  var n = Number(limit);
  if (!(n > 0)) n = COUNT_LIMITS.listLimitDefault;
  return Math.min(Math.max(Math.floor(n), 1), COUNT_LIMITS.listLimitMax);
}

export function validateNewSessionBody(session) {
  session = session || {};
  var code = String(session.counterCode || "").trim();
  var name = String(session.counterName || "").trim();
  var by = String(session.countedBy || "").trim();
  if (!code && !name) return { ok: false, error: "counter required" };
  if (!by) return { ok: false, error: "countedBy required" };
  if (String(session.clientId || "").length > COUNT_LIMITS.clientId) {
    return { ok: false, error: "clientId too long" };
  }
  return { ok: true };
}

export function validateAppendLines(lines) {
  if (!Array.isArray(lines)) return { ok: false, error: "lines required" };
  if (lines.length > COUNT_LIMITS.appendLinesMax) {
    return { ok: false, error: "too many lines" };
  }
  for (var i = 0; i < lines.length; i++) {
    var id = String((lines[i] && lines[i].eventId) || "").trim();
    if (!id) return { ok: false, error: "eventId required" };
    if (id.length > COUNT_LIMITS.eventId) return { ok: false, error: "eventId too long" };
  }
  return { ok: true };
}

export function validateReplaceSohRows(rows) {
  if (!Array.isArray(rows)) return { ok: false, error: "rows required" };
  if (rows.length > COUNT_LIMITS.sohRowsMax) {
    return { ok: false, error: "too many soh rows" };
  }
  return { ok: true };
}

/** Filter SOH import rows: skip empty SKU and qty=0 (client parse + PosSOH pattern). */
export function filterCountSohRows(rows) {
  var out = [];
  var list = Array.isArray(rows) ? rows : [];
  for (var i = 0; i < list.length; i++) {
    var r = list[i] || {};
    var sku = String(r.sku == null ? "" : r.sku).trim();
    if (!sku) continue;
    var qty = Number(r.qty);
    if (!isFinite(qty) || qty === 0) continue;
    out.push({
      sku: sku,
      barcode: String(r.barcode == null ? "" : r.barcode).trim(),
      brand: String(r.brand == null ? "" : r.brand).trim(),
      desc: String(r.desc == null ? "" : r.desc).trim(),
      qty: qty,
      avgCost: Number(r.avgCost) || 0,
      value: Number(r.value) || 0,
      line: Number(r.line) || out.length + 1,
      group: String(r.group == null ? "" : r.group).trim(),
      groupOverride: String(r.groupOverride == null ? "" : r.groupOverride).trim(),
    });
  }
  return out;
}

export function normalizeCountSession(session) {
  session = session || {};
  return {
    sessionNo: normalizeCountSessionNo(session.sessionNo || session.session_no || ""),
    counterCode: String(session.counterCode || session.counter_code || "").trim(),
    counterName: String(session.counterName || session.counter_name || "").trim(),
    countDate: String(session.countDate || session.count_date || "").trim(),
    countedBy: String(session.countedBy || session.counted_by || "").trim(),
    status: String(session.status || "Open").trim() || "Open",
    clientId: String(session.clientId || session.client_id || "").trim(),
    sohAsOf: String(session.sohAsOf || session.soh_as_of || "").trim(),
    sohFile: String(session.sohFile || session.soh_file || "").trim(),
    sohRows: Number(session.sohRows != null ? session.sohRows : session.soh_rows) || 0,
    sohQty: Number(session.sohQty != null ? session.sohQty : session.soh_qty) || 0,
    brands: session.brands == null ? "" : session.brands,
    countBrands: session.countBrands == null ? session.count_brands || "" : session.countBrands,
    lineCount: Number(session.lineCount != null ? session.lineCount : session.line_count) || 0,
    totalCounted:
      Number(session.totalCounted != null ? session.totalCounted : session.total_counted) || 0,
    created: String(session.created || session.createdAt || "").trim(),
    updated: String(session.updated || session.updatedAt || "").trim(),
    deletedAt: String(session.deletedAt || session.deleted_at || "").trim(),
    deletedBy: String(session.deletedBy || session.deleted_by || "").trim(),
  };
}

export function normalizeCountLine(line) {
  line = line || {};
  return {
    seq: line.seq != null ? Number(line.seq) : undefined,
    line: Number(line.line) || 0,
    eventId: String(line.eventId || line.event_id || "").trim(),
    kind: String(line.kind || "count").trim() || "count",
    refEventId: String(line.refEventId || line.ref_event_id || "").trim(),
    ts: String(line.ts || "").trim(),
    user: String(line.user || line.user_name || "").trim(),
    location: String(line.location || "").trim(),
    mode: String(line.mode || "").trim(),
    scanned: String(line.scanned || "").trim(),
    sku: String(line.sku || "").trim(),
    barcode: String(line.barcode || "").trim(),
    desc: String(line.desc || line.descr || "").trim(),
    qty: Number(line.qty) || 0,
    flag: String(line.flag || "").trim(),
  };
}

export function countGetToRpc(params) {
  params = params || {};
  var api = String(params.api || "").trim();
  if (api === "sessions") {
    return {
      kind: "rpc",
      rpc: COUNT_RPC.list,
      args: {
        p_q: String(params.q == null ? "" : params.q),
        p_limit: clampCountListLimit(params.limit),
      },
    };
  }
  if (api === "session") {
    return {
      kind: "rpc",
      rpc: COUNT_RPC.get,
      args: { p_no: String(params.no == null ? "" : params.no) },
    };
  }
  return null;
}

export function countPostToRpc(body) {
  body = body || {};
  var action = String(body.action || "").trim();
  if (action === "newsess") {
    return {
      kind: "rpc",
      rpc: COUNT_RPC.newSession,
      args: { p_session: body.session || {} },
    };
  }
  if (action === "deletesess") {
    return {
      kind: "rpc",
      rpc: COUNT_RPC.deleteSession,
      args: {
        p_no: String(body.sessionNo || ""),
        p_deleted_by: String(body.deletedBy || ""),
      },
    };
  }
  if (action === "appendsclines") {
    return {
      kind: "rpc",
      rpc: COUNT_RPC.appendLines,
      args: {
        p_session_no: String(body.sessionNo || ""),
        p_lines: Array.isArray(body.lines) ? body.lines : [],
      },
    };
  }
  if (action === "replacescoh") {
    var brands = body.brands;
    var countBrands = body.countBrands;
    return {
      kind: "rpc",
      rpc: COUNT_RPC.replaceSoh,
      args: {
        p_session_no: String(body.sessionNo || ""),
        p_soh_file: String(body.sohFile || ""),
        p_soh_as_of: String(body.sohAsOf || ""),
        p_brands: Array.isArray(brands) ? brands : brands == null ? [] : brands,
        p_count_brands: Array.isArray(countBrands)
          ? countBrands
          : countBrands == null
            ? []
            : countBrands,
        p_rows: filterCountSohRows(body.rows),
      },
    };
  }
  if (action === "setsohgroup") {
    return {
      kind: "rpc",
      rpc: COUNT_RPC.setSohGroup,
      args: {
        p_session_no: String(body.sessionNo || ""),
        p_sku: String(body.sku || ""),
        p_group_override: String(body.groupOverride || ""),
      },
    };
  }
  return null;
}

export function normalizeListSessionsResponse(res) {
  var sessions = Array.isArray(res && res.sessions) ? res.sessions : [];
  return {
    ok: !!(res && res.ok),
    sessions: sessions.map(normalizeCountSession),
    error: res && res.error ? String(res.error) : undefined,
  };
}

export function normalizeGetSessionResponse(res) {
  if (!res || !res.ok) {
    return {
      ok: false,
      error: String((res && res.error) || "not found"),
      session: null,
      soh: [],
      lines: [],
    };
  }
  return {
    ok: true,
    session: normalizeCountSession(res.session),
    soh: (Array.isArray(res.soh) ? res.soh : []).map(function (r) {
      return {
        sku: String((r && r.sku) || "").trim(),
        barcode: String((r && r.barcode) || "").trim(),
        brand: String((r && r.brand) || "").trim(),
        desc: String((r && (r.desc || r.descr)) || "").trim(),
        qty: Number(r && r.qty) || 0,
        avgCost: Number(r && (r.avgCost != null ? r.avgCost : r.avg_cost)) || 0,
        value: Number(r && r.value) || 0,
        line: Number(r && r.line) || 0,
        group: String((r && (r.group || r.grp)) || "").trim(),
        groupOverride: String(
          (r && (r.groupOverride || r.group_override)) || ""
        ).trim(),
      };
    }),
    lines: (Array.isArray(res.lines) ? res.lines : []).map(normalizeCountLine),
  };
}

var StockCountBackend = {
  VERSION: VERSION,
  COUNT_BACKEND_DEFAULT: COUNT_BACKEND_DEFAULT,
  COUNT_BACKEND_LS_KEY: COUNT_BACKEND_LS_KEY,
  COUNT_BACKEND_URL_PARAM: COUNT_BACKEND_URL_PARAM,
  COUNT_GET_APIS: COUNT_GET_APIS,
  COUNT_POST_ACTIONS: COUNT_POST_ACTIONS,
  COUNT_RPC: COUNT_RPC,
  COUNT_LIMITS: COUNT_LIMITS,
  isCountSessionNo: isCountSessionNo,
  normalizeCountSessionNo: normalizeCountSessionNo,
  normalizeCountBackend: normalizeCountBackend,
  isCountGetApi: isCountGetApi,
  isCountPostAction: isCountPostAction,
  clampCountListLimit: clampCountListLimit,
  validateNewSessionBody: validateNewSessionBody,
  validateAppendLines: validateAppendLines,
  validateReplaceSohRows: validateReplaceSohRows,
  filterCountSohRows: filterCountSohRows,
  normalizeCountSession: normalizeCountSession,
  normalizeCountLine: normalizeCountLine,
  countGetToRpc: countGetToRpc,
  countPostToRpc: countPostToRpc,
  normalizeListSessionsResponse: normalizeListSessionsResponse,
  normalizeGetSessionResponse: normalizeGetSessionResponse,
};

if (typeof globalThis !== "undefined") {
  globalThis.StockCountBackend = StockCountBackend;
}

export default StockCountBackend;
