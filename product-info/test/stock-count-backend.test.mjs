import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  VERSION,
  COUNT_BACKEND_DEFAULT,
  COUNT_BACKEND_LS_KEY,
  COUNT_BACKEND_URL_PARAM,
  COUNT_BACKEND_FORCE_PARAM,
  COUNT_DELTA_POLL_MS,
  COUNT_GET_APIS,
  COUNT_POST_ACTIONS,
  COUNT_RPC,
  COUNT_LIMITS,
  COUNT_CACHE_APPSCRIPT,
  COUNT_CACHE_SUPABASE,
  countCacheKeys,
  isCountSessionNo,
  normalizeCountSessionNo,
  normalizeCountBackend,
  isCountGetApi,
  isCountPostAction,
  clampCountListLimit,
  validateNewSessionBody,
  validateAppendLines,
  validateReplaceSohRows,
  filterCountSohRows,
  normalizeCountSession,
  normalizeCountLine,
  stripCountSwitchParams,
  resolveCountBackend,
  countBackendBadgeText,
  combinedBackendBadgeText,
  countGetToRpc,
  countPostToRpc,
  normalizeListSessionsResponse,
  normalizeGetSessionResponse,
  normalizeMutateSessionResponse,
  normalizeLinesSinceResponse,
  maxCountLineSeq,
  applyCountDeltaPoll,
  shouldRunCountDeltaPoll,
  supabaseCountGet,
  supabaseCountPost,
  supabaseCountLinesSince,
} from "../lib/stock-count-backend.mjs";
import {
  setScCacheStoreNames,
  getScCacheStoreNames,
  writeSessionsListCache,
  readSessionsListCache,
} from "../lib/sc-cache.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const MIGRATION = readFileSync(
  join(ROOT, "supabase/migrations/20261211140000_packing_009_stock_count.sql"),
  "utf8"
);
const HTML = readFileSync(join(ROOT, "index.html"), "utf8");

function memStore(seed) {
  var map = Object.assign(Object.create(null), seed || {});
  return {
    getItem: function (k) {
      return Object.prototype.hasOwnProperty.call(map, k) ? map[k] : null;
    },
    setItem: function (k, v) {
      map[k] = String(v);
    },
    removeItem: function (k) {
      delete map[k];
    },
    _map: map,
  };
}

test("StockCountBackend VERSION lockstep 20261226a", () => {
  assert.equal(VERSION, "20261226a");
  assert.equal(COUNT_BACKEND_DEFAULT, "supabase");
  assert.equal(COUNT_BACKEND_LS_KEY, "pk_count_backend");
  assert.equal(COUNT_BACKEND_URL_PARAM, "count");
  assert.equal(COUNT_BACKEND_FORCE_PARAM, "backend");
  assert.equal(COUNT_DELTA_POLL_MS, 18000);
  assert.deepEqual(COUNT_GET_APIS, ["sessions", "session"]);
  assert.deepEqual(COUNT_POST_ACTIONS, [
    "newsess",
    "deletesess",
    "appendsclines",
    "replacescoh",
    "setsohgroup",
  ]);
});

test("isCountSessionNo / normalizeCountSessionNo match SC-YYMMDD-NNN+", () => {
  assert.equal(isCountSessionNo("SC-261211-001"), true);
  assert.equal(isCountSessionNo("sc-261211-0123"), true);
  assert.equal(isCountSessionNo("SC-261211-1"), false);
  assert.equal(normalizeCountSessionNo(" sc-261211-001 "), "SC-261211-001");
});

test("normalizeCountBackend aliases", () => {
  assert.equal(normalizeCountBackend("Supabase"), "supabase");
  assert.equal(normalizeCountBackend("gas"), "appscript");
  assert.equal(normalizeCountBackend("sheet"), "appscript");
  assert.equal(normalizeCountBackend("default"), null);
});

test("resolveCountBackend: default supabase; ?count=appscript rollback; ?count=default clears", () => {
  var mem = memStore();
  var a = resolveCountBackend({ search: "", getItem: mem.getItem, setItem: mem.setItem, removeItem: mem.removeItem });
  assert.equal(a.mode, "supabase");
  assert.equal(a.fromUrl, false);
  assert.equal(countBackendBadgeText(a.mode, a), "");
  assert.equal(countCacheKeys(a.mode).persistKey, COUNT_CACHE_SUPABASE.persistKey);

  var sheet = resolveCountBackend({
    search: "?count=appscript",
    getItem: mem.getItem,
    setItem: mem.setItem,
    removeItem: mem.removeItem,
  });
  assert.equal(sheet.mode, "appscript");
  assert.equal(sheet.fromUrl, true);
  assert.equal(sheet.persisted, true);
  assert.equal(mem.getItem(COUNT_BACKEND_LS_KEY), "appscript");
  assert.equal(countCacheKeys(sheet.mode).persistKey, COUNT_CACHE_APPSCRIPT.persistKey);

  var c = resolveCountBackend({
    search: "",
    getItem: mem.getItem,
    setItem: mem.setItem,
    removeItem: mem.removeItem,
  });
  assert.equal(c.mode, "appscript");
  assert.equal(c.persisted, true);

  var b = resolveCountBackend({
    search: "?count=supabase&v=1",
    getItem: mem.getItem,
    setItem: mem.setItem,
    removeItem: mem.removeItem,
  });
  assert.equal(b.mode, "supabase");
  assert.equal(b.fromUrl, true);
  assert.equal(mem.getItem(COUNT_BACKEND_LS_KEY), "supabase");

  var d = resolveCountBackend({
    search: "?count=default",
    getItem: mem.getItem,
    setItem: mem.setItem,
    removeItem: mem.removeItem,
  });
  assert.equal(d.mode, "supabase");
  assert.equal(d.cleared, true);
  assert.equal(mem.getItem(COUNT_BACKEND_LS_KEY), null);
});

test("resolveCountBackend: ?backend=appscript rollback; ?backend=supabase; ?backend=default clears", () => {
  var mem = memStore();
  var a = resolveCountBackend({
    search: "?backend=appscript",
    getItem: mem.getItem,
    setItem: mem.setItem,
    removeItem: mem.removeItem,
  });
  assert.equal(a.mode, "appscript");
  assert.equal(mem.getItem(COUNT_BACKEND_LS_KEY), "appscript");

  var toSb = resolveCountBackend({
    search: "?backend=supabase",
    getItem: mem.getItem,
    setItem: mem.setItem,
    removeItem: mem.removeItem,
  });
  assert.equal(toSb.mode, "supabase");
  assert.equal(mem.getItem(COUNT_BACKEND_LS_KEY), "supabase");

  mem.setItem(COUNT_BACKEND_LS_KEY, "appscript");
  var b = resolveCountBackend({
    search: "?backend=default",
    getItem: mem.getItem,
    setItem: mem.setItem,
    removeItem: mem.removeItem,
  });
  assert.equal(b.mode, "supabase");
  assert.equal(b.cleared, true);
  assert.equal(mem.getItem(COUNT_BACKEND_LS_KEY), null);
});

test("stripCountSwitchParams removes count= and backend= override", () => {
  var a = stripCountSwitchParams("?count=supabase&v=1");
  assert.equal(a.search, "?v=1");
  assert.equal(a.changed, true);
  var b = stripCountSwitchParams("?backend=appscript&count=appscript&x=1");
  assert.equal(b.search, "?x=1");
  assert.equal(b.changed, true);
  var c = stripCountSwitchParams("?v=1");
  assert.equal(c.changed, false);
});

test("combinedBackendBadgeText: default both supabase → empty (ver label visible)", () => {
  assert.equal(combinedBackendBadgeText("supabase", "supabase"), "");
  assert.equal(combinedBackendBadgeText("supabase", "appscript"), "Count · Sheet");
  assert.equal(combinedBackendBadgeText("appscript", "supabase"), "SOH · Sheet");
  assert.equal(combinedBackendBadgeText("appscript", "appscript"), "SOH · Sheet · Count · Sheet");
  assert.equal(countBackendBadgeText("supabase"), "");
  assert.equal(countBackendBadgeText("appscript", { persisted: true }), "Count · Sheet");
  // Default resolve → supabase caches (.sb.v1), not Apps Script .v1
  var empty = resolveCountBackend({
    search: "",
    getItem: function () {
      return null;
    },
    setItem: function () {},
    removeItem: function () {},
  });
  assert.equal(empty.mode, COUNT_BACKEND_DEFAULT);
  assert.equal(countCacheKeys(empty.mode).listStoreKey, COUNT_CACHE_SUPABASE.listStoreKey);
  assert.notEqual(countCacheKeys(empty.mode).listStoreKey, COUNT_CACHE_APPSCRIPT.listStoreKey);
});

test("countCacheKeys separate appscript vs supabase stores", () => {
  assert.equal(countCacheKeys("appscript").persistKey, COUNT_CACHE_APPSCRIPT.persistKey);
  assert.equal(countCacheKeys("supabase").listStoreKey, COUNT_CACHE_SUPABASE.listStoreKey);
  assert.notEqual(COUNT_CACHE_APPSCRIPT.sessionDbName, COUNT_CACHE_SUPABASE.sessionDbName);
  assert.notEqual(COUNT_CACHE_APPSCRIPT.tombstoneKey, COUNT_CACHE_SUPABASE.tombstoneKey);
});

test("ScCache setScCacheStoreNames isolates list caches by backend", () => {
  var storage = memStore();
  setScCacheStoreNames(COUNT_CACHE_APPSCRIPT);
  writeSessionsListCache(storage, "", 80, [{ sessionNo: "SC-GAS-001" }], 1);
  setScCacheStoreNames(COUNT_CACHE_SUPABASE);
  writeSessionsListCache(storage, "", 80, [{ sessionNo: "SC-SB-001" }], 2);
  var sb = readSessionsListCache(storage, "", 80);
  assert.equal(sb.sessions[0].sessionNo, "SC-SB-001");
  setScCacheStoreNames(COUNT_CACHE_APPSCRIPT);
  var gas = readSessionsListCache(storage, "", 80);
  assert.equal(gas.sessions[0].sessionNo, "SC-GAS-001");
  assert.deepEqual(getScCacheStoreNames().listStoreKey, COUNT_CACHE_APPSCRIPT.listStoreKey);
});

test("validate + filter helpers", () => {
  assert.equal(validateNewSessionBody({ counterCode: "001", countedBy: "Ann" }).ok, true);
  assert.equal(validateAppendLines([{ eventId: "e1" }]).ok, true);
  assert.equal(validateReplaceSohRows([]).ok, true);
  var filtered = filterCountSohRows([
    { sku: "", qty: 5 },
    { sku: "A", qty: 0 },
    { sku: "B", qty: 3, desc: " d " },
    { sku: "C", qty: -1 },
  ]);
  assert.equal(filtered.length, 2);
  assert.equal(filtered[0].sku, "B");
  assert.equal(clampCountListLimit(999), COUNT_LIMITS.listLimitMax);
});

test("countGetToRpc / countPostToRpc map every SC action", () => {
  assert.equal(countGetToRpc({ api: "sessions", q: "x", limit: 10 }).rpc, COUNT_RPC.list);
  assert.equal(countGetToRpc({ api: "session", no: "SC-1" }).rpc, COUNT_RPC.get);
  assert.equal(countPostToRpc({ action: "newsess", session: {} }).rpc, COUNT_RPC.newSession);
  assert.equal(countPostToRpc({ action: "deletesess", sessionNo: "SC-1" }).rpc, COUNT_RPC.deleteSession);
  assert.equal(
    countPostToRpc({ action: "appendsclines", sessionNo: "SC-1", lines: [] }).rpc,
    COUNT_RPC.appendLines
  );
  assert.equal(
    countPostToRpc({
      action: "replacescoh",
      sessionNo: "SC-1",
      rows: [{ sku: "S", qty: 1 }],
    }).rpc,
    COUNT_RPC.replaceSoh
  );
  assert.equal(
    countPostToRpc({ action: "setsohgroup", sessionNo: "SC-1", sku: "S" }).rpc,
    COUNT_RPC.setSohGroup
  );
  assert.equal(isCountGetApi("sessions"), true);
  assert.equal(isCountPostAction("appendsclines"), true);
});

test("normalize responses preserve client field names", () => {
  var list = normalizeListSessionsResponse({
    ok: true,
    sessions: [{ session_no: "SC-261211-001", total_counted: 3 }],
  });
  assert.equal(list.sessions[0].sessionNo, "SC-261211-001");
  assert.equal(list.sessions[0].totalCounted, 3);

  var miss = normalizeGetSessionResponse({ ok: false, error: "not found" });
  assert.equal(miss.error, "not found");

  var hit = normalizeGetSessionResponse({
    ok: true,
    session: { sessionNo: "SC-261211-001" },
    soh: [{ sku: "S", descr: "d", grp: "STOCK", avg_cost: 1 }],
    lines: [{ event_id: "e1", user_name: "Ann", descr: "d", qty: 1, seq: 9 }],
  });
  assert.equal(hit.soh[0].desc, "d");
  assert.equal(hit.soh[0].group, "STOCK");
  assert.equal(hit.lines[0].eventId, "e1");
  assert.equal(hit.lines[0].user, "Ann");
  assert.equal(hit.lines[0].seq, 9);

  var mut = normalizeMutateSessionResponse({
    ok: true,
    inserted: 2,
    session: { sessionNo: "SC-261211-001", totalCounted: 5 },
  });
  assert.equal(mut.inserted, 2);
  assert.equal(mut.session.totalCounted, 5);
});

test("applyCountDeltaPoll: eventId dedupe, cursor advance, void/adjust, no dup totals", () => {
  var local = [
    { eventId: "e1", kind: "count", qty: 1, seq: 1, sku: "A" },
    { eventId: "local-only", kind: "count", qty: 2, sku: "B" },
  ];
  var idle = applyCountDeltaPoll(
    { lines: local, lastSeq: 1 },
    { ok: true, lastSeq: 1, lines: [] }
  );
  assert.equal(idle.changed, false);
  assert.equal(idle.lastSeq, 1);
  assert.equal(idle.lines.length, 2);

  var delta = applyCountDeltaPoll(
    { lines: local, lastSeq: 1 },
    {
      ok: true,
      lastSeq: 4,
      lines: [
        { eventId: "e1", kind: "count", qty: 1, seq: 1, sku: "A" }, // already local
        { eventId: "e2", kind: "count", qty: 3, seq: 2, sku: "C" },
        { eventId: "e3", kind: "void", qty: -1, seq: 3, refEventId: "e2", sku: "C" },
        { eventId: "e4", kind: "adjust", qty: 1, seq: 4, sku: "D" },
      ],
    }
  );
  assert.equal(delta.ok, true);
  assert.equal(delta.changed, true);
  assert.equal(delta.added, 3);
  assert.equal(delta.lastSeq, 4);
  assert.equal(delta.scrollSafe, true);
  var ids = delta.lines.map(function (l) {
    return l.eventId;
  });
  assert.deepEqual(ids.sort(), ["e1", "e2", "e3", "e4", "local-only"].sort());
  // eventId never duplicated
  assert.equal(ids.filter(function (id) { return id === "e1"; }).length, 1);
  var qtySum = delta.lines.reduce(function (s, l) {
    return s + (Number(l.qty) || 0);
  }, 0);
  assert.equal(qtySum, 1 + 2 + 3 + -1 + 1);

  var fail = applyCountDeltaPoll({ lines: local, lastSeq: 1 }, { ok: false, error: "not found" });
  assert.equal(fail.ok, false);
  assert.equal(fail.changed, false);
  assert.equal(fail.lines.length, 2);
});

test("maxCountLineSeq + shouldRunCountDeltaPoll gates", () => {
  assert.equal(maxCountLineSeq([{ seq: 2 }, { seq: 9 }, { seq: 4 }]), 9);
  assert.equal(
    shouldRunCountDeltaPoll({
      countBackend: "supabase",
      mode: "count",
      view: "work",
      sessionNo: "SC-1",
      hidden: false,
      online: true,
    }),
    true
  );
  assert.equal(
    shouldRunCountDeltaPoll({
      countBackend: "appscript",
      mode: "count",
      view: "work",
      sessionNo: "SC-1",
    }),
    false
  );
  assert.equal(
    shouldRunCountDeltaPoll({
      countBackend: "supabase",
      mode: "count",
      view: "work",
      sessionNo: "SC-1",
      hidden: true,
    }),
    false
  );
  assert.equal(
    shouldRunCountDeltaPoll({
      countBackend: "supabase",
      mode: "pack",
      view: "work",
      sessionNo: "SC-1",
    }),
    false
  );
});

test("supabaseCountGet / Post / LinesSince RPC adapters + errors", async () => {
  var calls = [];
  var client = {
    rpc: async function (name, args) {
      calls.push({ name: name, args: args });
      if (name === "list_sessions") {
        return { data: { ok: true, sessions: [{ sessionNo: "SC-261211-001", totalCounted: 2 }] }, error: null };
      }
      if (name === "get_session") {
        return {
          data: {
            ok: true,
            session: { sessionNo: args.p_no },
            soh: [{ sku: "S1", desc: "d", qty: 1 }],
            lines: [{ eventId: "e1", qty: 1, seq: 1 }],
          },
          error: null,
        };
      }
      if (name === "new_session") {
        return { data: { ok: true, session: { sessionNo: "SC-261211-002", clientId: "sc-1" } }, error: null };
      }
      if (name === "delete_session") {
        return { data: { ok: true, sessionNo: args.p_no }, error: null };
      }
      if (name === "append_count_lines") {
        return {
          data: { ok: true, inserted: 1, session: { sessionNo: args.p_session_no, totalCounted: 4 } },
          error: null,
        };
      }
      if (name === "replace_count_soh") {
        return {
          data: { ok: true, session: { sessionNo: args.p_session_no, sohRows: 1 } },
          error: null,
        };
      }
      if (name === "set_soh_group") {
        return { data: { ok: true, updated: 1 }, error: null };
      }
      if (name === "count_lines_since") {
        return {
          data: {
            ok: true,
            sessionNo: args.p_session,
            afterSeq: args.p_after_seq,
            lastSeq: 5,
            lines: [{ eventId: "e9", seq: 5, qty: 1, kind: "count" }],
          },
          error: null,
        };
      }
      return { data: null, error: { message: "unknown" } };
    },
  };

  var list = await supabaseCountGet(client, { api: "sessions", q: "", limit: 80 });
  assert.equal(list.sessions[0].sessionNo, "SC-261211-001");
  assert.equal(calls[0].name, "list_sessions");

  var one = await supabaseCountGet(client, { api: "session", no: "SC-261211-001" });
  assert.equal(one.ok, true);
  assert.equal(one.lines[0].eventId, "e1");

  var news = await supabaseCountPost(client, {
    action: "newsess",
    session: { counterCode: "001", countedBy: "Ann", clientId: "sc-1" },
  });
  assert.equal(news.session.sessionNo, "SC-261211-002");

  var del = await supabaseCountPost(client, {
    action: "deletesess",
    sessionNo: "SC-261211-001",
    deletedBy: "Ann",
  });
  assert.equal(del.ok, true);

  var ap = await supabaseCountPost(client, {
    action: "appendsclines",
    sessionNo: "SC-261211-001",
    lines: [{ eventId: "e2", qty: 1 }],
  });
  assert.equal(ap.inserted, 1);
  assert.equal(ap.session.totalCounted, 4);

  var soh = await supabaseCountPost(client, {
    action: "replacescoh",
    sessionNo: "SC-261211-001",
    sohFile: "f.xls",
    rows: [{ sku: "S1", qty: 2 }],
  });
  assert.equal(soh.session.sohRows, 1);

  var grp = await supabaseCountPost(client, {
    action: "setsohgroup",
    sessionNo: "SC-261211-001",
    sku: "S1",
    groupOverride: "GWP",
  });
  assert.equal(grp.updated, 1);

  var since = await supabaseCountLinesSince(client, "SC-261211-001", 3);
  assert.equal(since.lastSeq, 5);
  assert.equal(since.lines[0].eventId, "e9");
  assert.equal(calls[calls.length - 1].name, "count_lines_since");
  assert.equal(calls[calls.length - 1].args.p_after_seq, 3);

  var errClient = {
    rpc: async function () {
      return { data: null, error: { message: "boom" } };
    },
  };
  await assert.rejects(() => supabaseCountGet(errClient, { api: "session", no: "SC-1" }), /boom/);
});

test("COUNT_RPC names match migration + HTML wires ?count=", () => {
  var rpcs = Object.values(COUNT_RPC);
  for (var i = 0; i < rpcs.length; i++) {
    assert.match(MIGRATION, new RegExp("create or replace function public\\." + rpcs[i] + "\\("));
  }
  assert.match(HTML, /lib\/stock-count-backend\.mjs\?v=20261226a/);
  assert.match(HTML, /lib\/sc-batch\.mjs\?v=20261226a/);
  assert.match(HTML, /COUNT_BACKEND/);
  assert.match(HTML, /resolveCountBackend/);
  assert.match(HTML, /pkIsCountSupabase/);
  assert.match(HTML, /supabaseCountGet/);
  assert.match(HTML, /supabaseCountPost/);
  assert.match(HTML, /supabaseCountLinesSince|scDeltaPollTick|SC_DELTA/);
  assert.match(HTML, /combinedBackendBadgeText/);
  assert.match(HTML, /id="app-ver-label"/);
  assert.doesNotMatch(
    HTML,
    /else if\(SOH_BACKEND==="supabase"&&COUNT_BACKEND==="supabase"\)\{\s*txt="SOH \+ Count · Supabase"/
  );
  assert.match(HTML, /COUNT_BACKEND_DEFAULT="supabase"/);
  assert.match(HTML, /SOH_BACKEND_DEFAULT="supabase"/);
  assert.match(HTML, /scFetchSessionProgress[\s\S]*pkIsCountSupabase/);
  assert.match(HTML, /setScCacheStoreNames/);
  assert.match(HTML, /productInfo\.count\.sb\.v1/);
  assert.match(HTML, /scStopDeltaPoll/);
  assert.match(HTML, /scrollY/);
  assert.equal(normalizeCountLine({ event_id: "x", descr: "d" }).desc, "d");
  assert.equal(normalizeCountSession({ session_no: "SC-261211-001" }).sessionNo, "SC-261211-001");
});

test("HTML: history.replaceState strips soh/count/backend only after both modules ready", () => {
  // Regression: first sync resolveFeatureBackends() must NOT strip ?soh=supabase
  // (or ?count= / ?backend=) before deferred type=module scripts load.
  assert.match(HTML, /function resolveFeatureBackends\(/);
  assert.match(HTML, /var sohReady=!!\(PS&&PS\.resolveSohBackend\)/);
  assert.match(HTML, /var countReady=!!\(CB&&CB\.resolveCountBackend\)/);
  assert.match(HTML, /if\(!\(sohReady&&countReady\)\) return;/);
  // replaceState for switch cleanup sits after the both-ready guard
  var fn = HTML.match(
    /function resolveFeatureBackends\(\)\{[\s\S]*?\n  \}/
  );
  assert.ok(fn && fn[0], "resolveFeatureBackends body found");
  var body = fn[0];
  var guardAt = body.indexOf("if(!(sohReady&&countReady)) return;");
  var replaceAt = body.indexOf("history.replaceState");
  assert.ok(guardAt >= 0, "both-ready guard present");
  assert.ok(replaceAt > guardAt, "replaceState only after both-ready guard");
  assert.match(body, /waitFeatureMods|sohReady&&countReady/);
  // waitFeatureMods still re-resolves once both modules load
  assert.match(HTML, /function waitFeatureMods\(\)\{[\s\S]*sohOk&&countOk[\s\S]*resolveFeatureBackends\(\)/);
});
