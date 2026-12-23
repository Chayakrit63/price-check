/**
 * Stock Count helpers + optional Supabase backend (?count= feature switch).
 * Mirrors Apps Script SC actions and RPCs from packing_009_stock_count.
 * Bump VERSION with APP_VER in index.html.
 */
export var VERSION = "20261223a";

/** Default is Supabase; use ?count=appscript / ?backend=appscript to roll back to Sheet. */
export var COUNT_BACKEND_DEFAULT = "supabase";
export var COUNT_BACKEND_LS_KEY = "pk_count_backend";
export var COUNT_BACKEND_URL_PARAM = "count";
/** Shared with packing/SOH: ?backend=appscript|supabase forces; ?backend=default clears. */
export var COUNT_BACKEND_FORCE_PARAM = "backend";

/** Multi-phone delta poll interval (no Realtime). */
export var COUNT_DELTA_POLL_MS = 18000;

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

/** Cache store names separated by backend so appscript/supabase never mix. */
export var COUNT_CACHE_APPSCRIPT = {
  persistKey: "productInfo.count.v1",
  listStoreKey: "productInfo.sc.sessions.v1",
  sessionDbName: "productInfo.sc.open.v1",
  tombstoneKey: "productInfo.sc.tombstones.v1",
};
export var COUNT_CACHE_SUPABASE = {
  persistKey: "productInfo.count.sb.v1",
  listStoreKey: "productInfo.sc.sessions.sb.v1",
  sessionDbName: "productInfo.sc.open.sb.v1",
  tombstoneKey: "productInfo.sc.tombstones.sb.v1",
};

export function countCacheKeys(mode) {
  return mode === "supabase" ? COUNT_CACHE_SUPABASE : COUNT_CACHE_APPSCRIPT;
}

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
    var row = {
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
    };
    if (r.batch != null && String(r.batch).trim()) {
      row.batch = String(r.batch).trim();
    }
    out.push(row);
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
  var seqRaw = line.seq != null ? Number(line.seq) : NaN;
  var out = {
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
  if (line.batch != null && String(line.batch).trim()) {
    out.batch = String(line.batch).trim();
  } else if (line.batch === null) {
    out.batch = null;
  }
  if (isFinite(seqRaw)) out.seq = seqRaw;
  return out;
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
 * Strip count= / one-shot backend= override params from the query string.
 * @returns {{ search: string, changed: boolean }}
 */
export function stripCountSwitchParams(search) {
  var params = parseSearchParams(search);
  var changed = false;
  if (params.has(COUNT_BACKEND_URL_PARAM)) {
    params.delete(COUNT_BACKEND_URL_PARAM);
    changed = true;
  }
  var b = String(params.get(COUNT_BACKEND_FORCE_PARAM) || "")
    .trim()
    .toLowerCase();
  if (
    b === "appscript" ||
    b === "appsscript" ||
    b === "gas" ||
    b === "default" ||
    b === "supabase"
  ) {
    params.delete(COUNT_BACKEND_FORCE_PARAM);
    changed = true;
  }
  var next = params.toString();
  return { search: next ? "?" + next : "", changed: changed };
}

/**
 * Resolve Stock Count backend.
 * Precedence (mirrors resolveSohBackend):
 *   1) ?backend=default or ?count=default → clear stored override → COUNT_BACKEND_DEFAULT (supabase)
 *   2) ?backend=appscript|supabase → force that mode (persist)
 *   3) ?count=supabase|appscript → that mode (persist)
 *   4) localStorage override
 *   5) COUNT_BACKEND_DEFAULT (supabase)
 *
 * @returns {{ mode: "appscript"|"supabase", fromUrl: boolean, persisted: boolean, cleared: boolean }}
 */
export function resolveCountBackend(opts) {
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
  var countRaw = String(params.get(COUNT_BACKEND_URL_PARAM) || "")
    .trim()
    .toLowerCase();
  var backendRaw = String(params.get(COUNT_BACKEND_FORCE_PARAM) || "")
    .trim()
    .toLowerCase();
  var countNorm = normalizeCountBackend(countRaw);
  var backendNorm = normalizeCountBackend(backendRaw);

  var cleared = false;
  if (countRaw === "default" || backendRaw === "default") {
    try {
      removeItem(COUNT_BACKEND_LS_KEY);
    } catch (e) {}
    cleared = true;
  }

  var mode = COUNT_BACKEND_DEFAULT;
  var fromUrl = false;
  var persisted = false;

  if (backendNorm === "appscript" || backendNorm === "supabase") {
    mode = backendNorm;
    fromUrl = true;
    try {
      setItem(COUNT_BACKEND_LS_KEY, mode);
      persisted = true;
    } catch (e2) {}
  } else if (countNorm) {
    mode = countNorm;
    fromUrl = true;
    try {
      setItem(COUNT_BACKEND_LS_KEY, mode);
      persisted = true;
    } catch (e3) {}
  } else if (!cleared) {
    var stored = normalizeCountBackend(getItem(COUNT_BACKEND_LS_KEY));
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
 * Badge for Count backend. Empty on default Supabase; Sheet override shows Count · Sheet.
 * Prefer combinedBackendBadgeText when SOH + Count both active.
 */
export function countBackendBadgeText(mode, meta) {
  meta = meta || {};
  if (mode === "appscript") return "Count · Sheet";
  return "";
}

/**
 * Combine SOH + Count + Catalog badges.
 * All on default Supabase → "" (lets #app-ver-label show).
 * Any Sheet override → SOH · Sheet / Count · Sheet / Catalog · Sheet.
 */
export function combinedBackendBadgeText(sohMode, countMode, sohMeta, countMeta, catalogMode) {
  sohMeta = sohMeta || {};
  countMeta = countMeta || {};
  var parts = [];
  if (sohMode === "appscript") parts.push("SOH · Sheet");
  if (countMode === "appscript") parts.push("Count · Sheet");
  if (catalogMode === "appscript") parts.push("Catalog · Sheet");
  return parts.join(" · ");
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
        batch:
          r && r.batch != null && String(r.batch).trim()
            ? String(r.batch).trim()
            : r && r.batch === null
              ? null
              : undefined,
      };
    }),
    lines: (Array.isArray(res.lines) ? res.lines : []).map(normalizeCountLine),
  };
}

export function normalizeMutateSessionResponse(res) {
  if (!res || !res.ok) {
    return {
      ok: false,
      error: String((res && res.error) || "error"),
      session: res && res.session ? normalizeCountSession(res.session) : null,
      sessionNo: res && res.sessionNo ? String(res.sessionNo) : "",
      inserted: Number(res && res.inserted) || 0,
      updated: Number(res && res.updated) || 0,
      retryable: !!(res && res.retryable),
    };
  }
  return {
    ok: true,
    session: res.session ? normalizeCountSession(res.session) : null,
    sessionNo: String(
      (res.sessionNo || (res.session && res.session.sessionNo) || "")
    ),
    inserted: Number(res.inserted) || 0,
    updated: Number(res.updated) || 0,
  };
}

export function normalizeLinesSinceResponse(res) {
  if (!res || !res.ok) {
    return {
      ok: false,
      error: String((res && res.error) || "error"),
      sessionNo: String((res && res.sessionNo) || ""),
      afterSeq: Number(res && res.afterSeq) || 0,
      lastSeq: Number(res && res.lastSeq) || 0,
      lines: [],
    };
  }
  var lines = (Array.isArray(res.lines) ? res.lines : []).map(normalizeCountLine);
  var last = Number(res.lastSeq);
  if (!isFinite(last) || last < 0) last = maxCountLineSeq(lines);
  return {
    ok: true,
    sessionNo: String(res.sessionNo || ""),
    afterSeq: Number(res.afterSeq) || 0,
    lastSeq: last,
    lines: lines,
  };
}

export function maxCountLineSeq(lines) {
  var m = 0;
  (lines || []).forEach(function (l) {
    var s = Number(l && l.seq) || 0;
    if (s > m) m = s;
  });
  return m;
}

/**
 * Merge delta lines into local by eventId (server wins on conflict).
 * Keeps local-only lines (not yet flushed / no eventId match).
 * Advances lastSeq to max(local, delta.lastSeq, max seq in merged).
 */
export function applyCountDeltaPoll(state, rpcRes) {
  state = state || {};
  var local = Array.isArray(state.lines) ? state.lines : [];
  var prevSeq = Number(state.lastSeq) || 0;
  var norm = normalizeLinesSinceResponse(rpcRes);
  if (!norm.ok) {
    return {
      ok: false,
      error: norm.error,
      lines: local,
      lastSeq: prevSeq,
      changed: false,
      added: 0,
      scrollSafe: true,
    };
  }
  var incoming = norm.lines || [];
  if (!incoming.length) {
    var nextSeqIdle = Math.max(prevSeq, Number(norm.lastSeq) || 0);
    return {
      ok: true,
      lines: local,
      lastSeq: nextSeqIdle,
      changed: false,
      added: 0,
      scrollSafe: true,
    };
  }

  var byId = Object.create(null);
  var out = [];
  local.forEach(function (l) {
    if (!l) return;
    out.push(l);
    if (l.eventId) byId[String(l.eventId)] = out.length - 1;
  });

  var added = 0;
  incoming.forEach(function (l) {
    if (!l) return;
    var id = l.eventId ? String(l.eventId) : "";
    if (id && byId[id] != null) {
      // Prefer server copy (has seq) without duplicating
      out[byId[id]] = Object.assign({}, out[byId[id]], l);
      return;
    }
    out.push(l);
    if (id) byId[id] = out.length - 1;
    added++;
  });

  var nextSeq = Math.max(prevSeq, Number(norm.lastSeq) || 0, maxCountLineSeq(out));
  return {
    ok: true,
    lines: out,
    lastSeq: nextSeq,
    changed: added > 0,
    added: added,
    scrollSafe: true,
  };
}

/** Whether delta polling should run for the current UI state. */
export function shouldRunCountDeltaPoll(opts) {
  opts = opts || {};
  if (opts.countBackend !== "supabase") return false;
  if (opts.mode !== "count") return false;
  if (opts.view !== "work") return false;
  if (!opts.sessionNo) return false;
  if (opts.hidden) return false;
  if (opts.online === false) return false;
  return true;
}

export async function invokeCountRpc(client, rpc, args) {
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

export async function supabaseCountGet(client, params) {
  var mapped = countGetToRpc(params);
  if (!mapped) throw new Error("unknown count get api");
  var data = await invokeCountRpc(client, mapped.rpc, mapped.args);
  if (mapped.rpc === COUNT_RPC.list) return normalizeListSessionsResponse(data);
  return normalizeGetSessionResponse(data);
}

export async function supabaseCountPost(client, body) {
  var mapped = countPostToRpc(body);
  if (!mapped) throw new Error("unknown count post action");
  var data = await invokeCountRpc(client, mapped.rpc, mapped.args);
  return normalizeMutateSessionResponse(data);
}

export async function supabaseCountLinesSince(client, sessionNo, afterSeq) {
  var data = await invokeCountRpc(client, COUNT_RPC.linesSince, {
    p_session: String(sessionNo || ""),
    p_after_seq: Number(afterSeq) || 0,
  });
  return normalizeLinesSinceResponse(data);
}

var StockCountBackend = {
  VERSION: VERSION,
  COUNT_BACKEND_DEFAULT: COUNT_BACKEND_DEFAULT,
  COUNT_BACKEND_LS_KEY: COUNT_BACKEND_LS_KEY,
  COUNT_BACKEND_URL_PARAM: COUNT_BACKEND_URL_PARAM,
  COUNT_BACKEND_FORCE_PARAM: COUNT_BACKEND_FORCE_PARAM,
  COUNT_DELTA_POLL_MS: COUNT_DELTA_POLL_MS,
  COUNT_GET_APIS: COUNT_GET_APIS,
  COUNT_POST_ACTIONS: COUNT_POST_ACTIONS,
  COUNT_RPC: COUNT_RPC,
  COUNT_LIMITS: COUNT_LIMITS,
  COUNT_CACHE_APPSCRIPT: COUNT_CACHE_APPSCRIPT,
  COUNT_CACHE_SUPABASE: COUNT_CACHE_SUPABASE,
  countCacheKeys: countCacheKeys,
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
  stripCountSwitchParams: stripCountSwitchParams,
  resolveCountBackend: resolveCountBackend,
  countBackendBadgeText: countBackendBadgeText,
  combinedBackendBadgeText: combinedBackendBadgeText,
  countGetToRpc: countGetToRpc,
  countPostToRpc: countPostToRpc,
  normalizeListSessionsResponse: normalizeListSessionsResponse,
  normalizeGetSessionResponse: normalizeGetSessionResponse,
  normalizeMutateSessionResponse: normalizeMutateSessionResponse,
  normalizeLinesSinceResponse: normalizeLinesSinceResponse,
  maxCountLineSeq: maxCountLineSeq,
  applyCountDeltaPoll: applyCountDeltaPoll,
  shouldRunCountDeltaPoll: shouldRunCountDeltaPoll,
  invokeCountRpc: invokeCountRpc,
  supabaseCountGet: supabaseCountGet,
  supabaseCountPost: supabaseCountPost,
  supabaseCountLinesSince: supabaseCountLinesSince,
};

if (typeof globalThis !== "undefined") {
  globalThis.StockCountBackend = StockCountBackend;
}

export default StockCountBackend;
