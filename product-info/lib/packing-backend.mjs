/**
 * Packing backend adapter: Apps Script | Supabase RPCs + Realtime.
 * Rollback default: set PACK_BACKEND_DEFAULT back to "appscript" (one line).
 * Bump VERSION with APP_VER in index.html.
 */
export var VERSION = "20261207a";

/** One-line rollback target — change to "appscript" to undo the cutover. */
export var PACK_BACKEND_DEFAULT = "supabase";
export var PACK_BACKEND_LS_KEY = "pk_backend";
export var PACK_BACKEND_URL_PARAM = "backend";

/** Public project URL + publishable key only — never a secret / service_role key. */
export var SUPABASE_URL = "https://jvuelhfekapjvjroxeby.supabase.co";
export var SUPABASE_PUBLISHABLE_KEY =
  "sb_publishable_NBXwUoA-UXQXRRxvQTUXaw_V8A36SRI";

/** Pinned supabase-js v2 UMD (loaded only in supabase mode). */
export var SUPABASE_JS_CDN =
  "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.1/dist/umd/supabase.min.js";
export var SUPABASE_JS_CDN_FALLBACK =
  "https://unpkg.com/@supabase/supabase-js@2.49.1/dist/umd/supabase.min.js";

/** Slow fallback poll when Realtime drives box/totals refresh. */
export var PACKING_SUPABASE_FALLBACK_POLL_MS = 60000;
/** Debounce client-side totals refreshes after unfiltered boxes events. */
export var PACKING_TOTALS_DEBOUNCE_MS = 500;

/** Match pack_totals / DB: lower(btrim(from_counter)). */
export function normalizeCounterKey(s) {
  return String(s == null ? "" : s)
    .replace(/^\s+|\s+$/g, "")
    .toLowerCase();
}

/**
 * Whether a postgres_changes payload on public.boxes belongs to counter.
 * Compares lower/trim of from_counter on new/old row (Realtime filters are case-sensitive).
 */
export function totalsEventMatchesCounter(payload, counter) {
  var want = normalizeCounterKey(counter);
  if (!want) return false;
  var row =
    (payload && payload.new) ||
    (payload && payload.old) ||
    (payload && payload.record) ||
    null;
  if (!row) return false;
  var got = normalizeCounterKey(
    row.from_counter != null ? row.from_counter : row.fromCounter
  );
  return !!got && got === want;
}

export var PACKING_GET_APIS = ["counters", "boxes", "box", "packtotals", "export"];
export var PACKING_POST_ACTIONS = [
  "newbox",
  "savebox",
  "appendpackops",
  "cancelbox",
  "deletebox",
  "packpresence",
  "export",
];

var CSV_COLS = [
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
 * @param {unknown} raw
 * @returns {"appscript"|"supabase"|null}
 */
export function normalizePackBackend(raw) {
  var s = String(raw == null ? "" : raw)
    .trim()
    .toLowerCase();
  if (s === "supabase") return "supabase";
  if (s === "appscript" || s === "appsscript" || s === "gas") return "appscript";
  return null;
}

/**
 * Resolve backend from URL + localStorage.
 * ?backend=appscript → persist emergency Sheet fallback
 * ?backend=supabase | ?backend=default → clear override (use PACK_BACKEND_DEFAULT)
 * else → localStorage override if set, else PACK_BACKEND_DEFAULT
 *
 * @param {{
 *   search?: string,
 *   getItem?: (k:string)=>string|null,
 *   setItem?: (k:string,v:string)=>void,
 *   removeItem?: (k:string)=>void,
 * }} [opts]
 * @returns {{ mode: "appscript"|"supabase", fromUrl: boolean, persisted: boolean }}
 */
export function resolvePackBackend(opts) {
  opts = opts || {};
  var search = opts.search != null ? String(opts.search) : "";
  if (search.charAt(0) === "?") search = search.slice(1);
  var params = new URLSearchParams(search);
  var fromUrlRaw = params.get(PACK_BACKEND_URL_PARAM);
  var rawLower = String(fromUrlRaw == null ? "" : fromUrlRaw)
    .trim()
    .toLowerCase();
  var fromUrl = normalizePackBackend(fromUrlRaw);

  var getItem = opts.getItem || function () { return null; };
  var setItem = opts.setItem || function () {};
  var removeItem = opts.removeItem || function () {};

  // Emergency per-phone Sheet fallback
  if (fromUrl === "appscript") {
    try { setItem(PACK_BACKEND_LS_KEY, "appscript"); } catch (e) {}
    return { mode: "appscript", fromUrl: true, persisted: true };
  }
  // Clear override → follow PACK_BACKEND_DEFAULT (pilot supabase keys also clear)
  if (fromUrl === "supabase" || rawLower === "default") {
    try { removeItem(PACK_BACKEND_LS_KEY); } catch (e) {}
    return { mode: PACK_BACKEND_DEFAULT, fromUrl: true, persisted: false };
  }

  var stored = null;
  try { stored = normalizePackBackend(getItem(PACK_BACKEND_LS_KEY)); } catch (e) {}
  if (stored) {
    return { mode: stored, fromUrl: false, persisted: true };
  }
  return { mode: PACK_BACKEND_DEFAULT, fromUrl: false, persisted: false };
}

/**
 * Badge only when a device is NOT on PACK_BACKEND_DEFAULT.
 * Default supabase → appscript shows "DB: Sheet (fallback)"; default appscript → supabase shows "DB: Supabase".
 */
export function packingBackendBadgeText(mode) {
  var m = normalizePackBackend(mode);
  if (!m) m = PACK_BACKEND_DEFAULT;
  if (m === PACK_BACKEND_DEFAULT) return "";
  if (m === "appscript") return "DB: Sheet (fallback)";
  if (m === "supabase") return "DB: Supabase";
  return "";
}

export function isPackingGetApi(api) {
  return PACKING_GET_APIS.indexOf(String(api || "").trim()) >= 0;
}

export function isPackingPostAction(action) {
  return PACKING_POST_ACTIONS.indexOf(String(action || "").trim()) >= 0;
}

/**
 * Map packing GET params → Supabase RPC (or special kind).
 * @returns {{ kind: "rpc"|"export"|"presence", rpc?: string, args?: object }|null}
 */
export function packingGetToRpc(params) {
  params = params || {};
  var api = String(params.api || "").trim();
  if (api === "counters") return { kind: "rpc", rpc: "list_counters", args: {} };
  if (api === "boxes") {
    var lim = Number(params.limit);
    if (!(lim > 0)) lim = 200;
    return {
      kind: "rpc",
      rpc: "list_boxes",
      args: { p_q: params.q == null ? "" : String(params.q), p_lim: lim },
    };
  }
  if (api === "box") {
    var no = params.no != null && String(params.no).trim()
      ? String(params.no).trim()
      : String(params.q || "").trim();
    return { kind: "rpc", rpc: "get_box", args: { p_no: no } };
  }
  if (api === "packtotals") {
    return {
      kind: "rpc",
      rpc: "pack_totals",
      args: {
        p_counter: String(params.counter != null ? params.counter : params.q || ""),
        p_exclude: String(params.exclude == null ? "" : params.exclude),
      },
    };
  }
  if (api === "export") return { kind: "export", nos: parseNosList(params.nos) };
  return null;
}

/**
 * Map packing POST body → Supabase RPC (or special kind).
 * @returns {{ kind: "rpc"|"export"|"presence", rpc?: string, args?: object }|null}
 */
export function packingPostToRpc(body) {
  body = body || {};
  var action = String(body.action || "").trim();
  if (action === "newbox") {
    var info = body.box || {};
    return {
      kind: "rpc",
      rpc: "new_box",
      args: {
        p_info: {
          shipTo: info.shipTo || "",
          from: info.from || "",
          refNo: info.refNo || "",
          packedBy: info.packedBy || "",
          note: info.note || "",
          boxOf: info.boxOf || "",
          clientId: info.clientId || info.id || "",
        },
      },
    };
  }
  if (action === "savebox") {
    var box = body.box || {};
    var expectedRev =
      body.expectedRev != null && body.expectedRev !== ""
        ? Number(body.expectedRev)
        : null;
    if (expectedRev != null && !isFinite(expectedRev)) expectedRev = null;
    return {
      kind: "rpc",
      rpc: "save_box",
      args: {
        p_box: {
          boxNo: box.boxNo || "",
          clientId: box.clientId || "",
          createdTs: box.createdTs || 0,
          shipTo: box.shipTo || "",
          from: box.from || "",
          refNo: box.refNo || "",
          packedBy: box.packedBy || "",
          note: box.note || "",
          boxCount: box.boxCount != null ? box.boxCount : 1,
          lines: (box.lines || []).map(function (l) {
            return {
              sku: l.sku || "",
              ean: l.ean || "",
              desc: l.desc || "",
              brand: l.brand || "",
              qty: Number(l.qty) || 0,
              flag: l.flag || "",
              boxSeq: l.boxSeq != null ? l.boxSeq : 1,
            };
          }),
        },
        p_expected_rev: expectedRev,
        p_device_id: String(body.deviceId || ""),
        p_save_id: String(body.saveId || ""),
      },
    };
  }
  if (action === "appendpackops") {
    return {
      kind: "rpc",
      rpc: "append_pack_ops",
      args: {
        p_box_no: String(body.boxNo || ""),
        p_device_id: String(body.deviceId || ""),
        p_label: String(body.label || ""),
        p_ops: Array.isArray(body.ops) ? body.ops : [],
      },
    };
  }
  if (action === "cancelbox") {
    return { kind: "rpc", rpc: "cancel_box", args: { p_box_no: String(body.boxNo || "") } };
  }
  if (action === "deletebox") {
    return {
      kind: "rpc",
      rpc: "soft_delete_box",
      args: {
        p_box_no: String(body.boxNo || ""),
        p_by: String(body.deletedBy || ""),
      },
    };
  }
  if (action === "packpresence") {
    return {
      kind: "presence",
      boxNo: String(body.boxNo || ""),
      deviceId: String(body.deviceId || ""),
      label: String(body.label || ""),
    };
  }
  if (action === "export") {
    return { kind: "export", nos: parseNosList(body.nos) };
  }
  return null;
}

function parseNosList(nos) {
  if (Array.isArray(nos)) {
    return nos.map(function (n) { return String(n || "").trim(); }).filter(Boolean);
  }
  var s = String(nos == null ? "" : nos).trim();
  if (!s) return [];
  return s.split(/[,\s]+/).map(function (n) { return n.trim(); }).filter(Boolean);
}

/**
 * Invoke an RPC; RPCs return the Apps Script JSON shape in `data`.
 * @param {{ rpc: (name:string, args?:object)=>Promise<{data:any, error:any}> }} client
 */
export async function invokePackingRpc(client, rpc, args) {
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
  // jsonb RPCs often land as the object itself; some drivers wrap once.
  var data = res ? res.data : null;
  if (typeof data === "string") {
    try { data = JSON.parse(data); } catch (e) {}
  }
  return data;
}

/**
 * Flatten get_box-shaped boxes into export {ok,cols,rows}.
 */
export function boxesToExportPayload(boxes) {
  var rows = [];
  (boxes || []).forEach(function (b) {
    if (!b || b.status === "Deleted") return;
    var items = Array.isArray(b.items) ? b.items : Array.isArray(b.lines) ? b.lines : [];
    var n = Math.max(1, Math.round(Number(b.boxCount) || 1) || 1);
    items.forEach(function (l, i) {
      var seq = Math.round(Number(l && (l.boxSeq != null ? l.boxSeq : l.box)) || 1) || 1;
      if (seq > n) n = seq;
      rows.push([
        b.boxNo || "",
        b.created || "",
        b.closed || "",
        b.shipTo || "",
        b.from || "",
        b.refNo || "",
        b.packedBy || "",
        b.status || "",
        seq + "/" + n,
        seq,
        l.line != null ? l.line : i + 1,
        l.sku || "",
        l.ean || "",
        l.desc || "",
        l.brand || "",
        l.qty != null ? l.qty : "",
        l.flag || "",
      ]);
    });
  });
  return { ok: true, cols: CSV_COLS.slice(), rows: rows };
}

/**
 * Build export via get_box RPCs (and list_boxes when nos empty).
 */
export async function supabaseExport(client, nos) {
  var list = Array.isArray(nos) ? nos.filter(Boolean) : [];
  if (!list.length) {
    var listed = await invokePackingRpc(client, "list_boxes", { p_q: "", p_lim: 1000 });
    list = ((listed && listed.boxes) || [])
      .map(function (b) { return b && b.boxNo; })
      .filter(Boolean);
  }
  var boxes = [];
  for (var i = 0; i < list.length; i++) {
    var res = await invokePackingRpc(client, "get_box", { p_no: list[i] });
    if (res && res.ok && res.box) boxes.push(res.box);
  }
  return boxesToExportPayload(boxes);
}

/**
 * Route a packing GET through Supabase (RPC / export).
 */
export async function supabasePackingGet(client, params) {
  var mapped = packingGetToRpc(params);
  if (!mapped) throw new Error("unsupported packing get");
  if (mapped.kind === "export") return supabaseExport(client, mapped.nos);
  return invokePackingRpc(client, mapped.rpc, mapped.args);
}

/**
 * Route a packing POST through Supabase.
 * packpresence is not an RPC — caller should use Realtime Presence; returns {ok,peers:[]}.
 */
export async function supabasePackingPost(client, body) {
  var mapped = packingPostToRpc(body);
  if (!mapped) throw new Error("unsupported packing post");
  if (mapped.kind === "presence") {
    return { ok: true, peers: [], skipped: true, reason: "realtime-presence" };
  }
  if (mapped.kind === "export") return supabaseExport(client, mapped.nos);
  return invokePackingRpc(client, mapped.rpc, mapped.args);
}

/**
 * Presence state → peers[] the UI already understands ({deviceId,label,lastSeen}).
 * Always stamps lastSeen=now: Realtime Presence already drops disconnected peers,
 * and packingActivePeers' 30s window would flicker idle-but-connected devices.
 */
export function presenceStateToPeers(state, nowMs) {
  var now = nowMs != null ? Number(nowMs) : Date.now();
  if (!(now > 0)) now = Date.now();
  var peers = [];
  var seen = Object.create(null);
  var st = state || {};
  Object.keys(st).forEach(function (key) {
    var arr = st[key];
    if (!Array.isArray(arr)) arr = arr ? [arr] : [];
    arr.forEach(function (p) {
      if (!p) return;
      var id = String(p.deviceId || p.device_id || key || "").trim();
      if (!id || seen[id]) return;
      seen[id] = 1;
      peers.push({
        deviceId: id,
        label: String(p.label || p.name || ""),
        lastSeen: now,
      });
    });
  });
  return peers;
}

/**
 * Create Realtime helpers bound to a supabase-js client.
 * Does not auto-subscribe — caller starts/stops with box/counter context.
 *
 * @param {any} client supabase-js client
 * @param {{
 *   onBoxChange?: (payload:any)=>void,
 *   onTotalsChange?: (payload:any)=>void,
 *   onPeers?: (peers:array)=>void,
 * }} [hooks]
 */
export function createPackingRealtime(client, hooks) {
  hooks = hooks || {};
  var boxChan = null;
  var totalsChan = null;
  var presenceChan = null;
  var curBoxNo = "";
  var curCounter = "";
  var totalsDebounceTimer = null;
  var totalsDebounceMs =
    hooks.totalsDebounceMs != null
      ? Number(hooks.totalsDebounceMs)
      : PACKING_TOTALS_DEBOUNCE_MS;
  if (!(totalsDebounceMs >= 0)) totalsDebounceMs = PACKING_TOTALS_DEBOUNCE_MS;

  function safeRemove(ch) {
    if (!ch || !client) return;
    try {
      if (typeof client.removeChannel === "function") client.removeChannel(ch);
      else if (typeof ch.unsubscribe === "function") ch.unsubscribe();
    } catch (e) {}
  }

  function clearTotalsDebounce() {
    if (totalsDebounceTimer) {
      clearTimeout(totalsDebounceTimer);
      totalsDebounceTimer = null;
    }
  }

  function stopBox() {
    safeRemove(boxChan);
    boxChan = null;
    curBoxNo = "";
  }

  function stopTotals() {
    clearTotalsDebounce();
    safeRemove(totalsChan);
    totalsChan = null;
    curCounter = "";
  }

  function stopPresence() {
    safeRemove(presenceChan);
    presenceChan = null;
  }

  function stopAll() {
    stopBox();
    stopTotals();
    stopPresence();
  }

  function startBox(boxNo) {
    boxNo = String(boxNo || "").trim();
    if (!client || !boxNo) return null;
    if (boxNo === curBoxNo && boxChan) return boxChan;
    stopBox();
    curBoxNo = boxNo;
    var name = "pk-box-" + boxNo;
    boxChan = client
      .channel(name)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "boxes",
          filter: "box_no=eq." + boxNo,
        },
        function (payload) {
          if (typeof hooks.onBoxChange === "function") hooks.onBoxChange(payload);
        }
      )
      .subscribe();
    return boxChan;
  }

  /**
   * Subscribe to all boxes changes (no case-sensitive from_counter filter).
   * Match counter client-side with lower/trim; debounce before onTotalsChange.
   */
  function startTotals(counter) {
    counter = String(counter || "").trim();
    if (!client || !counter) return null;
    if (counter === curCounter && totalsChan) return totalsChan;
    stopTotals();
    curCounter = counter;
    var counterKey = normalizeCounterKey(counter);
    var name = "pk-boxes-totals";
    totalsChan = client
      .channel(name)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "boxes",
        },
        function (payload) {
          if (!totalsEventMatchesCounter(payload, counterKey)) return;
          clearTotalsDebounce();
          var run = function () {
            totalsDebounceTimer = null;
            if (typeof hooks.onTotalsChange === "function") hooks.onTotalsChange(payload);
          };
          if (totalsDebounceMs <= 0) run();
          else totalsDebounceTimer = setTimeout(run, totalsDebounceMs);
        }
      )
      .subscribe();
    return totalsChan;
  }

  function startPresence(boxNo, meta) {
    boxNo = String(boxNo || "").trim();
    meta = meta || {};
    if (!client || !boxNo) return null;
    stopPresence();
    var channelName = "pk-presence-" + boxNo;
    presenceChan = client.channel(channelName, {
      config: { presence: { key: String(meta.deviceId || "anon") } },
    });
    presenceChan.on("presence", { event: "sync" }, function () {
      var state =
        typeof presenceChan.presenceState === "function"
          ? presenceChan.presenceState()
          : {};
      var peers = presenceStateToPeers(state);
      if (typeof hooks.onPeers === "function") hooks.onPeers(peers);
    });
    presenceChan.subscribe(function (status) {
      if (status === "SUBSCRIBED" && typeof presenceChan.track === "function") {
        presenceChan.track({
          deviceId: String(meta.deviceId || ""),
          label: String(meta.label || ""),
          lastSeen: Date.now(),
        });
      }
    });
    return presenceChan;
  }

  function trackPresence(meta) {
    if (!presenceChan || typeof presenceChan.track !== "function") return;
    meta = meta || {};
    try {
      presenceChan.track({
        deviceId: String(meta.deviceId || ""),
        label: String(meta.label || ""),
        lastSeen: Date.now(),
      });
    } catch (e) {}
  }

  return {
    startBox: startBox,
    startTotals: startTotals,
    startPresence: startPresence,
    trackPresence: trackPresence,
    stopBox: stopBox,
    stopTotals: stopTotals,
    stopPresence: stopPresence,
    stopAll: stopAll,
  };
}

/**
 * Load pinned supabase-js UMD and createClient. Browser only.
 * @param {{ loadScript?: (src:string)=>Promise<void>, createClient?: Function }} [deps]
 */
export async function loadSupabaseClient(deps) {
  deps = deps || {};
  var url = SUPABASE_URL;
  var key = SUPABASE_PUBLISHABLE_KEY;
  if (typeof deps.createClient === "function") {
    return deps.createClient(url, key);
  }
  var g = typeof globalThis !== "undefined" ? globalThis : null;
  if (g && g.supabase && typeof g.supabase.createClient === "function") {
    return g.supabase.createClient(url, key);
  }
  var load = deps.loadScript;
  if (typeof load !== "function") {
    throw new Error("loadScript required to fetch supabase-js");
  }
  try {
    await load(SUPABASE_JS_CDN);
  } catch (e) {
    await load(SUPABASE_JS_CDN_FALLBACK);
  }
  if (!(g && g.supabase && typeof g.supabase.createClient === "function")) {
    throw new Error("supabase-js failed to load");
  }
  return g.supabase.createClient(url, key);
}

var PackingBackend = {
  VERSION: VERSION,
  PACK_BACKEND_DEFAULT: PACK_BACKEND_DEFAULT,
  PACK_BACKEND_LS_KEY: PACK_BACKEND_LS_KEY,
  PACK_BACKEND_URL_PARAM: PACK_BACKEND_URL_PARAM,
  SUPABASE_URL: SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY: SUPABASE_PUBLISHABLE_KEY,
  SUPABASE_JS_CDN: SUPABASE_JS_CDN,
  SUPABASE_JS_CDN_FALLBACK: SUPABASE_JS_CDN_FALLBACK,
  PACKING_SUPABASE_FALLBACK_POLL_MS: PACKING_SUPABASE_FALLBACK_POLL_MS,
  PACKING_TOTALS_DEBOUNCE_MS: PACKING_TOTALS_DEBOUNCE_MS,
  PACKING_GET_APIS: PACKING_GET_APIS,
  PACKING_POST_ACTIONS: PACKING_POST_ACTIONS,
  normalizePackBackend: normalizePackBackend,
  resolvePackBackend: resolvePackBackend,
  packingBackendBadgeText: packingBackendBadgeText,
  isPackingGetApi: isPackingGetApi,
  isPackingPostAction: isPackingPostAction,
  packingGetToRpc: packingGetToRpc,
  packingPostToRpc: packingPostToRpc,
  invokePackingRpc: invokePackingRpc,
  boxesToExportPayload: boxesToExportPayload,
  supabaseExport: supabaseExport,
  supabasePackingGet: supabasePackingGet,
  supabasePackingPost: supabasePackingPost,
  normalizeCounterKey: normalizeCounterKey,
  totalsEventMatchesCounter: totalsEventMatchesCounter,
  presenceStateToPeers: presenceStateToPeers,
  createPackingRealtime: createPackingRealtime,
  loadSupabaseClient: loadSupabaseClient,
};

if (typeof globalThis !== "undefined") {
  globalThis.PackingBackend = PackingBackend;
}

export default PackingBackend;
