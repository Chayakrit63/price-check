/**
 * Item Master catalog backend adapter (Supabase RPC default + ?catalog=appscript rollback).
 * Direct PostgREST RPC fetch using the public publishable key only — no supabase-js CDN wait.
 * Bump VERSION with APP_VER in index.html.
 */
export var VERSION = "20261226g";

/** Default is Supabase; use ?catalog=appscript / ?backend=appscript to roll back to Sheet. */
export var CATALOG_BACKEND_DEFAULT = "supabase";
export var CATALOG_BACKEND_LS_KEY = "pk_catalog_backend";
export var CATALOG_BACKEND_URL_PARAM = "catalog";
/** Shared with SOH/Count: ?backend=appscript|supabase forces; ?backend=default clears. */
export var CATALOG_BACKEND_FORCE_PARAM = "backend";

export var CATALOG_RPC_GET = "get_item_master";
/** Public project URL + publishable key only — never a secret / service_role key. */
export var SUPABASE_URL = "https://jvuelhfekapjvjroxeby.supabase.co";
export var SUPABASE_PUBLISHABLE_KEY =
  "sb_publishable_NBXwUoA-UXQXRRxvQTUXaw_V8A36SRI";
export var CATALOG_FETCH_TIMEOUT_MS = 25000;
/** Short revalidation window for Supabase conditional Item Master checks (~95 B when unchanged). */
export var IM_SUPABASE_REVALIDATE_MS = 5 * 60 * 1000;

/**
 * @param {unknown} raw
 * @returns {"appscript"|"supabase"|null}
 */
export function normalizeCatalogBackend(raw) {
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
 * Strip catalog= / one-shot backend= override params from the query string (keep other params).
 * @returns {{ search: string, changed: boolean }}
 */
export function stripCatalogSwitchParams(search) {
  var params = parseSearchParams(search);
  var changed = false;
  if (params.has(CATALOG_BACKEND_URL_PARAM)) {
    params.delete(CATALOG_BACKEND_URL_PARAM);
    changed = true;
  }
  var b = String(params.get(CATALOG_BACKEND_FORCE_PARAM) || "")
    .trim()
    .toLowerCase();
  if (
    b === "appscript" ||
    b === "appsscript" ||
    b === "gas" ||
    b === "sheet" ||
    b === "default" ||
    b === "supabase"
  ) {
    params.delete(CATALOG_BACKEND_FORCE_PARAM);
    changed = true;
  }
  var next = params.toString();
  return { search: next ? "?" + next : "", changed: changed };
}

/**
 * Resolve Item Master catalog backend.
 * Precedence (mirrors resolveSohBackend / resolveCountBackend):
 *   1) ?backend=default or ?catalog=default → clear stored override → CATALOG_BACKEND_DEFAULT (supabase)
 *   2) ?backend=appscript|supabase → force that mode (persist)
 *   3) ?catalog=supabase|appscript → that mode (persist)
 *   4) localStorage override (pk_catalog_backend)
 *   5) CATALOG_BACKEND_DEFAULT (supabase)
 *
 * @returns {{ mode: "appscript"|"supabase", fromUrl: boolean, persisted: boolean, cleared: boolean }}
 */
export function resolveCatalogBackend(opts) {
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
  var catRaw = String(params.get(CATALOG_BACKEND_URL_PARAM) || "")
    .trim()
    .toLowerCase();
  var backendRaw = String(params.get(CATALOG_BACKEND_FORCE_PARAM) || "")
    .trim()
    .toLowerCase();
  var catNorm = normalizeCatalogBackend(catRaw);
  var backendNorm = normalizeCatalogBackend(backendRaw);

  var cleared = false;
  if (catRaw === "default" || backendRaw === "default") {
    try {
      removeItem(CATALOG_BACKEND_LS_KEY);
    } catch (e) {}
    cleared = true;
  }

  var mode = CATALOG_BACKEND_DEFAULT;
  var fromUrl = false;
  var persisted = false;

  if (backendNorm === "appscript" || backendNorm === "supabase") {
    mode = backendNorm;
    fromUrl = true;
    try {
      setItem(CATALOG_BACKEND_LS_KEY, mode);
      persisted = true;
    } catch (e2) {}
  } else if (catNorm) {
    mode = catNorm;
    fromUrl = true;
    try {
      setItem(CATALOG_BACKEND_LS_KEY, mode);
      persisted = true;
    } catch (e3) {}
  } else if (!cleared) {
    var stored = normalizeCatalogBackend(getItem(CATALOG_BACKEND_LS_KEY));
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
 * Badge text for Catalog backend. Empty on default Supabase; Sheet override shows Catalog · Sheet.
 */
export function catalogBackendBadgeText(mode, meta) {
  meta = meta || {};
  if (mode === "appscript") return "Catalog · Sheet";
  return "";
}

/**
 * Return cached Supabase catalog version only when cache is from Supabase and has non-empty rows.
 * @returns {number|null}
 */
export function extractCachedSupabaseVersion(cached) {
  if (!cached || cached.source !== "supabase") return null;
  var v = Number(cached.version);
  if (!isFinite(v) || v <= 0) return null;
  if (!Array.isArray(cached.rows) || !cached.rows.length) return null;
  return Math.floor(v);
}

/**
 * Validate and normalize get_item_master RPC JSON response.
 * Handles both full payload (notModified: false) and conditional reuse (notModified: true).
 */
export function normalizeCatalogResponse(res, cached) {
  if (!res || typeof res !== "object") {
    throw new Error("bad catalog");
  }
  if (res.ok === false) {
    throw new Error(res.error ? String(res.error) : "bad catalog");
  }
  if (res.notModified === true) {
    if (!cached || !Array.isArray(cached.rows) || !cached.rows.length) {
      throw new Error("notModified without cache");
    }
    return {
      ok: true,
      notModified: true,
      reusedCache: true,
      source: "supabase",
      version: Number(res.version) || Number(cached.version) || 0,
      count: Number(res.count) || cached.rows.length,
      updated: String(res.updated || cached.updated || ""),
      rows: cached.rows,
    };
  }
  if (!Array.isArray(res.rows) || !res.rows.length) {
    throw new Error("empty catalog");
  }
  var out = {
    ok: true,
    notModified: false,
    reusedCache: false,
    source: "supabase",
    version: Number(res.version) || 0,
    count: Number(res.count) || res.rows.length,
    updated: String(res.updated || ""),
    rows: res.rows,
  };
  if (Array.isArray(res.cols)) out.cols = res.cols;
  return out;
}

/**
 * Fetch Item Master from Supabase PostgREST RPC get_item_master(p_if_version).
 * Uses public publishable key only.
 */
export async function fetchCatalogFromSupabase(opts) {
  opts = opts || {};
  var fetchFn =
    opts.fetchFn || (typeof fetch === "function" ? fetch : null);
  if (!fetchFn) throw new Error("fetch unavailable");
  var baseUrl = String(opts.url || SUPABASE_URL).replace(/\/+$/, "");
  var key = String(opts.key || SUPABASE_PUBLISHABLE_KEY);
  var timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : CATALOG_FETCH_TIMEOUT_MS;
  var ifVer = Number(opts.ifVersion);
  var bodyObj = isFinite(ifVer) && ifVer > 0 ? { p_if_version: Math.floor(ifVer) } : {};

  var controller =
    typeof AbortController === "function" ? new AbortController() : null;
  var timer = null;
  if (controller) {
    timer = setTimeout(function () {
      try {
        controller.abort();
      } catch (e) {}
    }, timeoutMs);
  }
  try {
    var resp = await fetchFn(baseUrl + "/rest/v1/rpc/" + CATALOG_RPC_GET, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: key,
        Authorization: "Bearer " + key,
      },
      cache: "no-store",
      body: JSON.stringify(bodyObj),
      signal: controller ? controller.signal : undefined,
    });
    if (!resp || !resp.ok) {
      throw new Error("http " + (resp ? resp.status : "error"));
    }
    var data = await resp.json();
    if (typeof data === "string") {
      data = JSON.parse(data);
    }
    return normalizeCatalogResponse(data, opts.cached);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function normalizeAppsScriptResult(data, fallbackUsed) {
  if (!data || typeof data !== "object") {
    throw new Error("bad catalog");
  }
  if (data.error && !(Array.isArray(data.rows) && data.rows.length)) {
    throw new Error(String(data.error));
  }
  if (!Array.isArray(data.rows) || !data.rows.length) {
    throw new Error("empty catalog");
  }
  return Object.assign({}, data, {
    source: "appscript",
    version: 0,
    notModified: false,
    fallbackUsed: !!fallbackUsed,
  });
}

/**
 * Fetch catalog according to mode with safe fallback:
 *   - "appscript": calls fetchAppsScript directly.
 *   - "supabase": tries fetchSupabase(ifVersion, cached); on error/empty falls back to fetchAppsScript.
 *   - If both fail, rejects so caller preserves existing cached catalog/index.
 */
export async function fetchCatalogWithFallback(opts) {
  opts = opts || {};
  var mode = normalizeCatalogBackend(opts.mode) || CATALOG_BACKEND_DEFAULT;
  var cached = opts.cached || null;
  var fetchSupabase = opts.fetchSupabase;
  var fetchAppsScript = opts.fetchAppsScript;

  if (mode === "appscript") {
    if (typeof fetchAppsScript !== "function") {
      throw new Error("fetchAppsScript missing");
    }
    var sheetData = await fetchAppsScript();
    return normalizeAppsScriptResult(sheetData, false);
  }

  var ifVersion = extractCachedSupabaseVersion(cached);
  var sbErr = null;
  if (typeof fetchSupabase === "function") {
    try {
      var sbData = await fetchSupabase(ifVersion, cached);
      return Object.assign({}, normalizeCatalogResponse(sbData, cached), {
        fallbackUsed: false,
      });
    } catch (e) {
      sbErr = e;
    }
  } else {
    sbErr = new Error("fetchSupabase missing");
  }

  if (typeof fetchAppsScript === "function") {
    var fallbackData = await fetchAppsScript();
    return normalizeAppsScriptResult(fallbackData, true);
  }
  throw sbErr || new Error("catalog fetch failed");
}

/**
 * Determine whether root Price Check's cached Item Master (IM_STORE) may skip fetching.
 *   - In "supabase" mode: NEVER reuse an Apps Script / untagged cache for 6 hours — force
 *     immediate revalidation; for a Supabase cache, revalidate after supabaseTtlMs (default 5 min)
 *     using conditional get_item_master(p_if_version) (~95 B when unchanged).
 *   - In "appscript" mode: immediately bypass a Supabase cache when rolled back; otherwise honor
 *     appscriptTtlMs (default 6 hours).
 */
export function shouldUseFreshImCache(cached, mode, now, opts) {
  opts = opts || {};
  if (!cached || !Array.isArray(cached.rows) || !cached.rows.length) return false;
  var appscriptTtlMs =
    Number(opts.appscriptTtlMs) > 0 ? Number(opts.appscriptTtlMs) : 6 * 60 * 60 * 1000;
  var supabaseTtlMs =
    Number(opts.supabaseTtlMs) > 0 ? Number(opts.supabaseTtlMs) : IM_SUPABASE_REVALIDATE_MS;
  var m = normalizeCatalogBackend(mode) || CATALOG_BACKEND_DEFAULT;
  var savedAt = Number(cached.savedAt);
  if (!isFinite(savedAt) || savedAt <= 0) return false;
  var age = Number(now) - savedAt;
  if (age < 0) return false;
  if (m === "supabase") {
    if (cached.source !== "supabase") return false;
    return age < supabaseTtlMs;
  }
  if (cached.source === "supabase") return false;
  return age < appscriptTtlMs;
}

var CatalogBackend = {
  VERSION: VERSION,
  CATALOG_BACKEND_DEFAULT: CATALOG_BACKEND_DEFAULT,
  CATALOG_BACKEND_LS_KEY: CATALOG_BACKEND_LS_KEY,
  CATALOG_BACKEND_URL_PARAM: CATALOG_BACKEND_URL_PARAM,
  CATALOG_BACKEND_FORCE_PARAM: CATALOG_BACKEND_FORCE_PARAM,
  CATALOG_RPC_GET: CATALOG_RPC_GET,
  SUPABASE_URL: SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY: SUPABASE_PUBLISHABLE_KEY,
  CATALOG_FETCH_TIMEOUT_MS: CATALOG_FETCH_TIMEOUT_MS,
  IM_SUPABASE_REVALIDATE_MS: IM_SUPABASE_REVALIDATE_MS,
  normalizeCatalogBackend: normalizeCatalogBackend,
  stripCatalogSwitchParams: stripCatalogSwitchParams,
  resolveCatalogBackend: resolveCatalogBackend,
  catalogBackendBadgeText: catalogBackendBadgeText,
  extractCachedSupabaseVersion: extractCachedSupabaseVersion,
  shouldUseFreshImCache: shouldUseFreshImCache,
  normalizeCatalogResponse: normalizeCatalogResponse,
  fetchCatalogFromSupabase: fetchCatalogFromSupabase,
  fetchCatalogWithFallback: fetchCatalogWithFallback,
};

if (typeof globalThis !== "undefined") {
  globalThis.CatalogBackend = CatalogBackend;
}

export default CatalogBackend;
