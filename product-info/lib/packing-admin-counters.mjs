/**
 * Admin counter manager — pure helpers (filter/sort/validation). Bump VERSION with APP_VER.
 */
export var VERSION = "20261220a";

export var PACKING_ADMIN_RPC = {
  verifyPin: "admin_verify_pin",
  listCounters: "admin_list_counters",
  upsertCounter: "admin_upsert_counter",
  deleteCounter: "admin_delete_counter",
};

export var PACKING_ADMIN_POST_ACTIONS = [
  "adminverifypin",
  "adminlistcounters",
  "adminupsertcounter",
  "admindeletecounter",
];

export var ADMIN_COUNTER_FILTERS = ["all", "pinned", "hidden"];

/**
 * @param {object} c
 * @returns {number}
 */
export function adminCounterUsageTotal(c) {
  var row = c || {};
  return (
    Math.max(0, Number(row.boxCount) || 0) +
    Math.max(0, Number(row.sessionCount) || 0) +
    Math.max(0, Number(row.sohCount) || 0)
  );
}

export function adminCounterInUse(c) {
  return adminCounterUsageTotal(c) > 0;
}

/**
 * @param {{ code?: unknown, name?: unknown }} fields
 * @returns {{ ok: boolean, code?: string, name?: string, error?: string }}
 */
export function validateAdminCounterFields(fields) {
  fields = fields || {};
  var code = String(fields.code == null ? "" : fields.code).trim();
  var name = String(fields.name == null ? "" : fields.name).trim();
  if (!name || !code) {
    return {
      ok: false,
      error: "ต้องระบุรหัสและชื่อเคาน์เตอร์ · Code and name required",
    };
  }
  return { ok: true, code: code, name: name };
}

/**
 * @param {string} filter - all | pinned | hidden
 * @param {string} query
 * @param {object[]} counters
 * @returns {object[]}
 */
export function filterAdminCounters(counters, filter, query) {
  var f = String(filter || "all").trim().toLowerCase();
  if (ADMIN_COUNTER_FILTERS.indexOf(f) < 0) f = "all";
  var q = String(query || "")
    .trim()
    .toLowerCase();
  var list = (counters || []).slice();
  if (f === "pinned") list = list.filter(function (c) { return !!c && c.pinned; });
  else if (f === "hidden") list = list.filter(function (c) { return !!c && c.hidden; });
  if (q) {
    list = list.filter(function (c) {
      if (!c) return false;
      var code = String(c.code || "").toLowerCase();
      var name = String(c.name || "").toLowerCase();
      return code.indexOf(q) >= 0 || name.indexOf(q) >= 0;
    });
  }
  return sortAdminCounters(list);
}

/**
 * Pinned first (pin_order), then name.
 * @param {object[]} counters
 * @returns {object[]}
 */
export function sortAdminCounters(counters) {
  return (counters || [])
    .slice()
    .sort(function (a, b) {
      var ap = a && a.pinned ? 0 : 1;
      var bp = b && b.pinned ? 0 : 1;
      if (ap !== bp) return ap - bp;
      var ao =
        a && a.pin_order != null && isFinite(Number(a.pin_order))
          ? Number(a.pin_order)
          : 999999;
      var bo =
        b && b.pin_order != null && isFinite(Number(b.pin_order))
          ? Number(b.pin_order)
          : 999999;
      if (ao !== bo) return ao - bo;
      var an = String((a && a.name) || "").toLowerCase();
      var bn = String((b && b.name) || "").toLowerCase();
      if (an < bn) return -1;
      if (an > bn) return 1;
      return 0;
    });
}

/**
 * @param {{ ok?: boolean, error?: string, inUse?: boolean }} res
 * @returns {string}
 */
export function adminCounterRpcErrorMessage(res) {
  if (!res || res.ok !== false) return "";
  if (res.error) return String(res.error);
  if (res.inUse) {
    return "เคาน์เตอร์นี้มีข้อมูลกล่อง/นับสต็อก/SOH อยู่ — แนะนำให้กดซ่อน (Hide) แทนการลบ";
  }
  return "ไม่สำเร็จ · Request failed";
}

var PackingAdminCounters = {
  VERSION: VERSION,
  PACKING_ADMIN_RPC: PACKING_ADMIN_RPC,
  PACKING_ADMIN_POST_ACTIONS: PACKING_ADMIN_POST_ACTIONS,
  ADMIN_COUNTER_FILTERS: ADMIN_COUNTER_FILTERS,
  adminCounterUsageTotal: adminCounterUsageTotal,
  adminCounterInUse: adminCounterInUse,
  validateAdminCounterFields: validateAdminCounterFields,
  filterAdminCounters: filterAdminCounters,
  sortAdminCounters: sortAdminCounters,
  adminCounterRpcErrorMessage: adminCounterRpcErrorMessage,
};

if (typeof globalThis !== "undefined") {
  globalThis.PackingAdminCounters = PackingAdminCounters;
}

export default PackingAdminCounters;