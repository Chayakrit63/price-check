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
  COUNT_GET_APIS,
  COUNT_POST_ACTIONS,
  COUNT_RPC,
  COUNT_LIMITS,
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
  countGetToRpc,
  countPostToRpc,
  normalizeListSessionsResponse,
  normalizeGetSessionResponse,
} from "../lib/stock-count-backend.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const MIGRATION = readFileSync(
  join(ROOT, "supabase/migrations/20261211140000_packing_009_stock_count.sql"),
  "utf8"
);
const HTML = readFileSync(join(ROOT, "index.html"), "utf8");
const PACKING_008 = readFileSync(
  join(ROOT, "supabase/migrations/20261211090000_packing_008_pos_soh.sql"),
  "utf8"
);

test("StockCountBackend VERSION + defaults (PR A — no ?count= wiring yet)", () => {
  assert.equal(typeof VERSION, "string");
  assert.ok(VERSION.length >= 4);
  assert.equal(COUNT_BACKEND_DEFAULT, "appscript");
  assert.equal(COUNT_BACKEND_LS_KEY, "pk_count_backend");
  assert.equal(COUNT_BACKEND_URL_PARAM, "count");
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
  assert.equal(isCountSessionNo("PK-261211-001"), false);
  assert.equal(normalizeCountSessionNo(" sc-261211-001 "), "SC-261211-001");
});

test("normalizeCountBackend aliases", () => {
  assert.equal(normalizeCountBackend("Supabase"), "supabase");
  assert.equal(normalizeCountBackend("gas"), "appscript");
  assert.equal(normalizeCountBackend("sheet"), "appscript");
  assert.equal(normalizeCountBackend("default"), null);
});

test("isCountGetApi / isCountPostAction cover client surface", () => {
  assert.equal(isCountGetApi("sessions"), true);
  assert.equal(isCountGetApi("session"), true);
  assert.equal(isCountGetApi("possoh"), false);
  assert.equal(isCountPostAction("newsess"), true);
  assert.equal(isCountPostAction("appendsclines"), true);
  assert.equal(isCountPostAction("replacepossoh"), false);
});

test("clampCountListLimit respects RPC bounds", () => {
  assert.equal(clampCountListLimit(undefined), COUNT_LIMITS.listLimitDefault);
  assert.equal(clampCountListLimit(0), COUNT_LIMITS.listLimitDefault);
  assert.equal(clampCountListLimit(999), COUNT_LIMITS.listLimitMax);
  assert.equal(clampCountListLimit(40), 40);
});

test("validateNewSessionBody mirrors new_session guards", () => {
  assert.equal(validateNewSessionBody({}).ok, false);
  assert.equal(validateNewSessionBody({ counterCode: "001" }).ok, false);
  assert.equal(
    validateNewSessionBody({ counterCode: "001", countedBy: "Ann" }).ok,
    true
  );
  assert.equal(
    validateNewSessionBody({
      counterName: "Prestige",
      countedBy: "Ann",
      clientId: "x".repeat(COUNT_LIMITS.clientId + 1),
    }).ok,
    false
  );
});

test("validateAppendLines requires eventId and caps batch", () => {
  assert.equal(validateAppendLines(null).ok, false);
  assert.equal(validateAppendLines([{ eventId: "e1" }]).ok, true);
  assert.equal(validateAppendLines([{}]).ok, false);
  var big = [];
  for (var i = 0; i < COUNT_LIMITS.appendLinesMax + 1; i++) {
    big.push({ eventId: "e" + i });
  }
  assert.equal(validateAppendLines(big).ok, false);
});

test("validateReplaceSohRows + filterCountSohRows skip empty SKU and qty=0", () => {
  assert.equal(validateReplaceSohRows(null).ok, false);
  assert.equal(validateReplaceSohRows([]).ok, true);
  var filtered = filterCountSohRows([
    { sku: "", qty: 5 },
    { sku: "A", qty: 0 },
    { sku: "B", barcode: "885", brand: "X", desc: " d ", qty: 3, avgCost: 1, value: 3, line: 2, group: "STOCK", groupOverride: "GWP" },
    { sku: "C", qty: -1 },
    { sku: "D", qty: "nope" },
  ]);
  assert.equal(filtered.length, 2);
  assert.deepEqual(filtered[0], {
    sku: "B",
    barcode: "885",
    brand: "X",
    desc: "d",
    qty: 3,
    avgCost: 1,
    value: 3,
    line: 2,
    group: "STOCK",
    groupOverride: "GWP",
  });
  assert.equal(filtered[1].sku, "C");
  assert.equal(filtered[1].qty, -1);
});

test("normalizeCountSession / normalizeCountLine map snake_case + client fields", () => {
  var s = normalizeCountSession({
    session_no: "SC-261211-001",
    counter_code: "001",
    counter_name: "Prestige",
    count_date: "11/12/2026",
    counted_by: "Ann",
    status: "Open",
    client_id: "sc-1",
    soh_as_of: "11/12/2026",
    soh_file: "soh.xls",
    soh_rows: 10,
    soh_qty: 100,
    brands: "A, B",
    count_brands: "A",
    line_count: 5,
    total_counted: 12,
    createdAt: "11/12/2026 10:00:00",
    updatedAt: "11/12/2026 11:00:00",
  });
  assert.equal(s.sessionNo, "SC-261211-001");
  assert.equal(s.counterCode, "001");
  assert.equal(s.totalCounted, 12);
  assert.equal(s.sohRows, 10);
  assert.equal(s.created, "11/12/2026 10:00:00");

  var line = normalizeCountLine({
    seq: 9,
    event_id: "e1",
    kind: "void",
    ref_event_id: "e0",
    user_name: "Ann",
    descr: "Item",
    qty: -1,
    flag: "NOT IN MASTER",
  });
  assert.equal(line.eventId, "e1");
  assert.equal(line.user, "Ann");
  assert.equal(line.desc, "Item");
  assert.equal(line.refEventId, "e0");
  assert.equal(line.qty, -1);
});

test("countGetToRpc maps sessions/session", () => {
  var list = countGetToRpc({ api: "sessions", q: "prestige", limit: 999 });
  assert.equal(list.rpc, COUNT_RPC.list);
  assert.equal(list.args.p_q, "prestige");
  assert.equal(list.args.p_limit, COUNT_LIMITS.listLimitMax);

  var one = countGetToRpc({ api: "session", no: "SC-261211-001" });
  assert.equal(one.rpc, COUNT_RPC.get);
  assert.equal(one.args.p_no, "SC-261211-001");

  assert.equal(countGetToRpc({ api: "possoh" }), null);
});

test("countPostToRpc maps every SC POST action 1:1", () => {
  var news = countPostToRpc({
    action: "newsess",
    session: { counterCode: "001", countedBy: "Ann", clientId: "sc-1" },
  });
  assert.equal(news.rpc, COUNT_RPC.newSession);
  assert.equal(news.args.p_session.clientId, "sc-1");

  var del = countPostToRpc({
    action: "deletesess",
    sessionNo: "SC-261211-001",
    deletedBy: "Ann",
  });
  assert.equal(del.rpc, COUNT_RPC.deleteSession);
  assert.equal(del.args.p_no, "SC-261211-001");
  assert.equal(del.args.p_deleted_by, "Ann");

  var ap = countPostToRpc({
    action: "appendsclines",
    sessionNo: "SC-261211-001",
    lines: [{ eventId: "e1", kind: "count", qty: 1 }],
  });
  assert.equal(ap.rpc, COUNT_RPC.appendLines);
  assert.equal(ap.args.p_lines.length, 1);

  var soh = countPostToRpc({
    action: "replacescoh",
    sessionNo: "SC-261211-001",
    sohFile: "f.xls",
    sohAsOf: "11/12/2026",
    brands: ["A"],
    countBrands: ["A"],
    rows: [
      { sku: "S1", qty: 2, desc: "x" },
      { sku: "", qty: 9 },
      { sku: "S0", qty: 0 },
    ],
  });
  assert.equal(soh.rpc, COUNT_RPC.replaceSoh);
  assert.equal(soh.args.p_rows.length, 1);
  assert.equal(soh.args.p_rows[0].sku, "S1");
  assert.deepEqual(soh.args.p_brands, ["A"]);

  var grp = countPostToRpc({
    action: "setsohgroup",
    sessionNo: "SC-261211-001",
    sku: "S1",
    groupOverride: "GWP",
  });
  assert.equal(grp.rpc, COUNT_RPC.setSohGroup);
  assert.equal(grp.args.p_group_override, "GWP");

  assert.equal(countPostToRpc({ action: "noop" }), null);
});

test("normalizeListSessionsResponse / normalizeGetSessionResponse", () => {
  var list = normalizeListSessionsResponse({
    ok: true,
    sessions: [{ sessionNo: "SC-261211-001", totalCounted: 3 }],
  });
  assert.equal(list.ok, true);
  assert.equal(list.sessions[0].sessionNo, "SC-261211-001");

  var miss = normalizeGetSessionResponse({ ok: false, error: "not found" });
  assert.equal(miss.ok, false);
  assert.equal(miss.error, "not found");
  assert.equal(miss.session, null);
  assert.deepEqual(miss.soh, []);
  assert.deepEqual(miss.lines, []);

  var hit = normalizeGetSessionResponse({
    ok: true,
    session: { sessionNo: "SC-261211-001", counterCode: "001" },
    soh: [
      {
        sku: "S1",
        descr: "Item",
        avg_cost: 1.5,
        grp: "STOCK",
        group_override: "",
        qty: 2,
        line: 1,
      },
    ],
    lines: [
      {
        seq: 1,
        event_id: "e1",
        user_name: "Ann",
        descr: "Item",
        qty: 1,
        kind: "count",
      },
    ],
  });
  assert.equal(hit.ok, true);
  assert.equal(hit.soh[0].desc, "Item");
  assert.equal(hit.soh[0].avgCost, 1.5);
  assert.equal(hit.soh[0].group, "STOCK");
  assert.equal(hit.lines[0].eventId, "e1");
  assert.equal(hit.lines[0].user, "Ann");
});

test("HTML still uses Apps Script SC actions (PR A — no front-end switch)", () => {
  assert.match(HTML, /action:"newsess"/);
  assert.match(HTML, /action:"deletesess"/);
  assert.match(HTML, /action:"appendsclines"/);
  assert.match(HTML, /action:"replacescoh"/);
  assert.match(HTML, /action:"setsohgroup"/);
  assert.match(HTML, /api:"sessions"/);
  assert.match(HTML, /api:"session"/);
  assert.doesNotMatch(HTML, /stock-count-backend\.mjs/);
  assert.doesNotMatch(HTML, /COUNT_BACKEND/);
  assert.doesNotMatch(HTML, /\?count=/);
});

test("migration 009 follows packing_008 conventions + required schema", () => {
  assert.match(PACKING_008, /security definer/i);
  assert.match(PACKING_008, /set search_path to ''/);

  assert.match(MIGRATION, /create table if not exists public\.count_sessions/);
  assert.match(MIGRATION, /create table if not exists public\.count_soh/);
  assert.match(MIGRATION, /create table if not exists public\.count_lines/);
  assert.match(MIGRATION, /create table if not exists public\.sc_day_seq/);
  assert.match(MIGRATION, /count_sessions_client_id_uidx/);
  assert.match(MIGRATION, /count_sessions_created_at_idx/);
  assert.match(MIGRATION, /count_soh_session_sku_idx/);
  assert.match(MIGRATION, /count_lines_session_seq_idx/);
  assert.match(MIGRATION, /event_id text not null/);
  assert.match(MIGRATION, /kind text not null default 'count'/);
  assert.match(MIGRATION, /enable row level security/);
  assert.match(MIGRATION, /using \(false\) with check \(false\)/);
  assert.match(MIGRATION, /revoke all on table public\.count_sessions from public, anon, authenticated/);
  assert.match(MIGRATION, /revoke all on table public\.count_lines from public, anon, authenticated/);
  assert.match(MIGRATION, /pk_internal\.next_sc_session_no/);
  assert.match(MIGRATION, /pk_internal\.fmt_bkk/);
  assert.match(MIGRATION, /set search_path to ''/);
  assert.match(MIGRATION, /security definer/i);
  assert.match(MIGRATION, /on conflict \(event_id\) do nothing/);
  assert.match(MIGRATION, /SC-' \|\| d \|\| '-' \|\| lpad/);
});

test("COUNT_RPC names match migration grants to anon", () => {
  assert.equal(COUNT_RPC.list, "list_sessions");
  assert.equal(COUNT_RPC.get, "get_session");
  assert.equal(COUNT_RPC.getLines, "get_session_lines");
  assert.equal(COUNT_RPC.linesSince, "count_lines_since");
  assert.equal(COUNT_RPC.newSession, "new_session");
  assert.equal(COUNT_RPC.deleteSession, "delete_session");
  assert.equal(COUNT_RPC.appendLines, "append_count_lines");
  assert.equal(COUNT_RPC.replaceSoh, "replace_count_soh");
  assert.equal(COUNT_RPC.setSohGroup, "set_soh_group");

  var rpcs = [
    "list_sessions",
    "get_session",
    "get_session_lines",
    "count_lines_since",
    "new_session",
    "delete_session",
    "append_count_lines",
    "replace_count_soh",
    "set_soh_group",
  ];
  for (var i = 0; i < rpcs.length; i++) {
    var name = rpcs[i];
    assert.match(
      MIGRATION,
      new RegExp("create or replace function public\\." + name + "\\(")
    );
    assert.match(
      MIGRATION,
      new RegExp(
        "grant execute on function public\\." + name + "[^;]* to anon, authenticated"
      )
    );
  }
});

test("migration JSON field names match client contract", () => {
  assert.match(MIGRATION, /'sessionNo'/);
  assert.match(MIGRATION, /'counterCode'/);
  assert.match(MIGRATION, /'totalCounted'/);
  assert.match(MIGRATION, /'sohRows'/);
  assert.match(MIGRATION, /'eventId'/);
  assert.match(MIGRATION, /'refEventId'/);
  assert.match(MIGRATION, /'user', r\.user_name/);
  assert.match(MIGRATION, /'desc', r\.descr/);
  assert.match(MIGRATION, /'group', r\.grp/);
  assert.match(MIGRATION, /'groupOverride'/);
  assert.match(MIGRATION, /'avgCost'/);
  assert.match(MIGRATION, /error', 'not found'/);
});
