/**
 * Packing tab: phone-level active counter (picker gate + Recent filter).
 * Pure helpers — no network / Supabase / camera. Bump VERSION with APP_VER.
 */
export var VERSION = "20261226g";

/** localStorage key for the phone's chosen packing counter. */
export var PK_ACTIVE_COUNTER_KEY = "productInfo.pk.activeCounter.v1";

/** Sentinel: HQ / review — show boxes from every counter. */
export var PK_ACTIVE_COUNTER_ALL = "__ALL__";

/**
 * Lower + trim counter / from label for comparison.
 * @param {unknown} s
 * @returns {string}
 */
export function normalizePackingCounterKey(s) {
  return String(s == null ? "" : s)
    .replace(/\s+/g, " ")
    .replace(/^\s+|\s+$/g, "")
    .toLowerCase();
}

/**
 * Extract a POS / counter code from a place label.
 * Supports "NAME : 001 …", leading "001 NAME", or bare "001".
 * @param {unknown} s
 * @returns {string} code lowercased, or ""
 */
export function extractPackingCounterCode(s) {
  var raw = String(s == null ? "" : s)
    .replace(/\s+/g, " ")
    .trim();
  if (!raw) return "";
  var colon = /\s*:\s*([\w.-]*\d[\w.-]*)/.exec(raw);
  if (colon && colon[1]) return String(colon[1]).toLowerCase();
  var lead = /^(\d{2,4})\b/.exec(raw);
  if (lead) return String(lead[1]).toLowerCase();
  if (/^[\w.-]{2,12}$/.test(raw) && /\d/.test(raw)) return raw.toLowerCase();
  return "";
}

/**
 * Whether a box `from` / `from_counter` belongs to the selected counter.
 * Matches full label (case-insensitive) or shared POS code.
 * @param {unknown} boxFrom
 * @param {unknown} selectedCounter - full place name / label (not __ALL__)
 * @returns {boolean}
 */
export function packingCounterMatches(boxFrom, selectedCounter) {
  var want = normalizePackingCounterKey(selectedCounter);
  if (!want || want === normalizePackingCounterKey(PK_ACTIVE_COUNTER_ALL)) return true;
  var got = normalizePackingCounterKey(boxFrom);
  if (!got) return false;
  if (got === want) return true;
  // One side may be a short code-only value
  if (got === extractPackingCounterCode(selectedCounter)) return true;
  if (want === extractPackingCounterCode(boxFrom)) return true;
  var wantCode = extractPackingCounterCode(selectedCounter);
  var gotCode = extractPackingCounterCode(boxFrom);
  if (wantCode && gotCode && wantCode === gotCode) return true;
  return false;
}

/**
 * Filter boxes by active counter. `__ALL__` / empty → passthrough.
 * Reads `from` or `from_counter` / `fromCounter` on each row.
 * @param {object[]} boxes
 * @param {string|null|undefined} activeCounter
 * @returns {object[]}
 */
export function filterBoxesByActiveCounter(boxes, activeCounter) {
  var key = String(activeCounter == null ? "" : activeCounter).trim();
  if (!key || key === PK_ACTIVE_COUNTER_ALL) return (boxes || []).slice();
  return (boxes || []).filter(function (b) {
    if (!b) return false;
    var from =
      b.from != null
        ? b.from
        : b.from_counter != null
          ? b.from_counter
          : b.fromCounter;
    return packingCounterMatches(from, key);
  });
}

/**
 * Read saved active counter from storage-like object.
 * Returns null when unset / invalid empty.
 * @param {{getItem?:function}|null|undefined} storage
 * @returns {string|null}
 */
export function readActiveCounter(storage) {
  if (!storage || typeof storage.getItem !== "function") return null;
  try {
    var v = String(storage.getItem(PK_ACTIVE_COUNTER_KEY) || "").trim();
    if (!v) return null;
    return v;
  } catch (e) {
    return null;
  }
}

/**
 * Persist active counter. Pass null/"" to clear.
 * @param {{setItem?:function,removeItem?:function}|null|undefined} storage
 * @param {string|null|undefined} value
 * @returns {string|null} stored value or null when cleared
 */
export function writeActiveCounter(storage, value) {
  if (!storage) return null;
  var v = value == null ? "" : String(value).trim();
  try {
    if (!v) {
      if (typeof storage.removeItem === "function") storage.removeItem(PK_ACTIVE_COUNTER_KEY);
      else if (typeof storage.setItem === "function") storage.setItem(PK_ACTIVE_COUNTER_KEY, "");
      return null;
    }
    if (typeof storage.setItem === "function") storage.setItem(PK_ACTIVE_COUNTER_KEY, v);
    return v;
  } catch (e) {
    return null;
  }
}

/** Clear saved active counter. */
export function clearActiveCounter(storage) {
  return writeActiveCounter(storage, null);
}

/**
 * Gate: show counter picker when entering Packing home.
 * Skip when a draft is open, deep-link targets a box, or a counter is already saved
 * (unless forceChange).
 * @param {{
 *   savedCounter?: string|null,
 *   hasOpenDraft?: boolean,
 *   deepLinkBox?: string|null,
 *   forceChange?: boolean
 * }} opts
 * @returns {boolean}
 */
export function shouldShowCounterPicker(opts) {
  opts = opts || {};
  if (opts.forceChange) return true;
  if (opts.hasOpenDraft) return false;
  var deep = String(opts.deepLinkBox == null ? "" : opts.deepLinkBox).trim();
  if (deep) return false;
  var saved = String(opts.savedCounter == null ? "" : opts.savedCounter).trim();
  return !saved;
}

/**
 * Compact label for the active-counter bar.
 * @param {string|null|undefined} activeCounter
 * @returns {string}
 */
export function activeCounterBarLabel(activeCounter) {
  var v = String(activeCounter == null ? "" : activeCounter).trim();
  if (!v || v === PK_ACTIVE_COUNTER_ALL) return "ทุกเคาน์เตอร์ · All counters";
  return "เคาน์เตอร์ · " + v;
}

/**
 * Value to prefill `f-from` when opening New list. Empty when ALL / unset.
 * @param {string|null|undefined} activeCounter
 * @returns {string}
 */
export function activeCounterForNewForm(activeCounter) {
  var v = String(activeCounter == null ? "" : activeCounter).trim();
  if (!v || v === PK_ACTIVE_COUNTER_ALL) return "";
  return v;
}

/**
 * Whether a counter seed is open (not hidden/closed) and matches pickOpenPlaceSeed’s pick.
 * @param {string} candidate
 * @param {unknown} hiddenCounters
 * @param {string[]} availableCounters
 * @param {function(string, unknown, string[]): string} [pickOpenPlaceSeed]
 * @returns {string} accepted counter or ""
 */
function acceptCounterCheckSeedCandidate(
  candidate,
  hiddenCounters,
  availableCounters,
  pickOpenPlaceSeed
) {
  var c = String(candidate == null ? "" : candidate).trim();
  if (!c) return "";
  if (typeof pickOpenPlaceSeed === "function") {
    var picked = String(pickOpenPlaceSeed(c, hiddenCounters, availableCounters) || "").trim();
    if (picked && picked.toLowerCase() === c.toLowerCase()) return picked;
    return "";
  }
  return c;
}

/**
 * Initial counter for Counter check opened from Packing Home.
 * Priority: explicit active counter → filter counter → box from → first available.
 * @param {{
 *   activeCounter?: string|null,
 *   filterCounter?: string|null,
 *   boxFrom?: string|null,
 *   hiddenCounters?: unknown,
 *   availableCounters?: string[],
 *   pickOpenPlaceSeed?: function(string, unknown, string[]): string
 * }} opts
 * @returns {string}
 */
export function resolveCounterCheckSeed(opts) {
  opts = opts || {};
  var hidden = opts.hiddenCounters;
  var available = opts.availableCounters || [];
  var pick = opts.pickOpenPlaceSeed;

  var fromActive = acceptCounterCheckSeedCandidate(
    activeCounterForNewForm(opts.activeCounter),
    hidden,
    available,
    pick
  );
  if (fromActive) return fromActive;

  var fromFilter = acceptCounterCheckSeedCandidate(
    opts.filterCounter,
    hidden,
    available,
    pick
  );
  if (fromFilter) return fromFilter;

  var fromBox = acceptCounterCheckSeedCandidate(opts.boxFrom, hidden, available, pick);
  if (fromBox) return fromBox;

  if (typeof pick === "function") {
    return String(pick("", hidden, available) || "").trim();
  }
  return available.length ? String(available[0]).trim() : "";
}

/**
 * Open (not Closed/Cancelled/Deleted) — same spirit as packingBoxIsOpenStatus.
 * @param {unknown} status
 * @returns {boolean}
 */
export function packingRecentIsOpenStatus(status) {
  var st = String(status == null ? "" : status)
    .trim()
    .toLowerCase();
  if (!st) return true;
  if (
    st === "closed" ||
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
 * Bangkok calendar YMD for ms (fallback: UTC date slice).
 * @param {number} ms
 * @returns {string} YYYY-MM-DD
 */
export function packingActiveCounterYmd(ms) {
  ms = Number(ms);
  if (!isFinite(ms)) return "";
  try {
    var parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Bangkok",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date(ms));
    var y = "",
      m = "",
      d = "";
    parts.forEach(function (p) {
      if (p.type === "year") y = p.value;
      if (p.type === "month") m = p.value;
      if (p.type === "day") d = p.value;
    });
    if (y && m && d) return y + "-" + m + "-" + d;
  } catch (e) {}
  try {
    return new Date(ms).toISOString().slice(0, 10);
  } catch (e2) {
    return "";
  }
}

function boxCreatedMs(box) {
  if (!box) return 0;
  var ts = Number(box.createdTs);
  if (isFinite(ts) && ts > 0) return ts;
  var closed = Number(box.closedTs);
  if (isFinite(closed) && closed > 0) return closed;
  return 0;
}

/**
 * Sort Recent boxes: Open first, then Today's boxes, then newer createdTs.
 * Stable for equal keys. Does not mutate input.
 * @param {object[]} boxes
 * @param {{nowMs?:number,boxCreatedMs?:function}} [opts]
 * @returns {object[]}
 */
export function sortPackingRecentPriority(boxes, opts) {
  opts = opts || {};
  var nowMs = opts.nowMs != null ? Number(opts.nowMs) : Date.now();
  var todayYmd = packingActiveCounterYmd(nowMs);
  var msOf =
    typeof opts.boxCreatedMs === "function"
      ? opts.boxCreatedMs
      : boxCreatedMs;
  var rows = (boxes || []).map(function (b, i) {
    return { b: b, i: i };
  });
  rows.sort(function (a, b) {
    var aOpen = packingRecentIsOpenStatus(a.b && a.b.status) ? 0 : 1;
    var bOpen = packingRecentIsOpenStatus(b.b && b.b.status) ? 0 : 1;
    if (aOpen !== bOpen) return aOpen - bOpen;
    var aMs = msOf(a.b) || 0;
    var bMs = msOf(b.b) || 0;
    var aToday = todayYmd && packingActiveCounterYmd(aMs) === todayYmd ? 0 : 1;
    var bToday = todayYmd && packingActiveCounterYmd(bMs) === todayYmd ? 0 : 1;
    if (aToday !== bToday) return aToday - bToday;
    if (aMs !== bMs) return bMs - aMs;
    return a.i - b.i;
  });
  return rows.map(function (r) {
    return r.b;
  });
}

/**
 * Filter picker rows by query (code / name / label), preserving input order.
 * @param {{value?:string,label?:string,code?:string,name?:string}|string}[] items
 * @param {string} [query]
 * @returns {object[]}
 */
export function filterActiveCounterPickerItems(items, query) {
  var q = String(query || "")
    .trim()
    .toLowerCase();
  var out = [];
  var seen = {};
  (items || []).forEach(function (it) {
    var value, label, code, name;
    if (typeof it === "string") {
      value = String(it).trim();
      label = value;
      code = extractPackingCounterCode(value);
      name = value;
    } else if (it && typeof it === "object") {
      value = String(it.value != null ? it.value : it.name || it.label || "").trim();
      name = String(it.name != null ? it.name : value).trim();
      code = String(it.code || extractPackingCounterCode(value) || "").trim();
      label = String(it.label || (code ? code + " · " + name : name || value)).trim();
    } else return;
    if (!value) return;
    var key = value.toLowerCase();
    if (seen[key]) return;
    seen[key] = 1;
    var hay = (code + " " + name + " " + label + " " + value).toLowerCase();
    if (q && hay.indexOf(q) < 0) return;
    out.push({ value: value, label: label || value, code: code, name: name });
  });
  return out;
}

if (typeof window !== "undefined") {
  window.PackingActiveCounter = {
    VERSION: VERSION,
    PK_ACTIVE_COUNTER_KEY: PK_ACTIVE_COUNTER_KEY,
    PK_ACTIVE_COUNTER_ALL: PK_ACTIVE_COUNTER_ALL,
    normalizePackingCounterKey: normalizePackingCounterKey,
    extractPackingCounterCode: extractPackingCounterCode,
    packingCounterMatches: packingCounterMatches,
    filterBoxesByActiveCounter: filterBoxesByActiveCounter,
    readActiveCounter: readActiveCounter,
    writeActiveCounter: writeActiveCounter,
    clearActiveCounter: clearActiveCounter,
    shouldShowCounterPicker: shouldShowCounterPicker,
    activeCounterBarLabel: activeCounterBarLabel,
    activeCounterForNewForm: activeCounterForNewForm,
    resolveCounterCheckSeed: resolveCounterCheckSeed,
    packingRecentIsOpenStatus: packingRecentIsOpenStatus,
    packingActiveCounterYmd: packingActiveCounterYmd,
    sortPackingRecentPriority: sortPackingRecentPriority,
    filterActiveCounterPickerItems: filterActiveCounterPickerItems,
  };
}
