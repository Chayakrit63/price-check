import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  VERSION,
  PACKING_ADMIN_RPC,
  validateAdminCounterFields,
  filterAdminCounters,
  sortAdminCounters,
  adminCounterInUse,
  adminCounterUsageTotal,
  adminCounterRpcErrorMessage,
} from "../lib/packing-admin-counters.mjs";
import {
  packingPostToRpc,
  PACKING_ADMIN_RPC_NAMES,
  isPackingPostAction,
} from "../lib/packing-backend.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const MIGRATION = readFileSync(
  join(ROOT, "supabase/migrations/20261213160000_packing_010_admin_counters.sql"),
  "utf8"
);
const HTML = readFileSync(join(ROOT, "index.html"), "utf8");

test("packing-admin-counters VERSION 20261214e", () => {
  assert.equal(VERSION, "20261214e");
});

test("validateAdminCounterFields requires code and name", () => {
  assert.equal(validateAdminCounterFields({ code: "", name: "A" }).ok, false);
  assert.equal(validateAdminCounterFields({ code: "054", name: "" }).ok, false);
  var ok = validateAdminCounterFields({ code: " 054 ", name: " Kilian " });
  assert.equal(ok.ok, true);
  assert.equal(ok.code, "054");
  assert.equal(ok.name, "Kilian");
});

test("filterAdminCounters: pinned, hidden, search", () => {
  var rows = [
    { id: 1, code: "001", name: "Alpha", pinned: true, pin_order: 2, hidden: false },
    { id: 2, code: "054", name: "Beta Pop-up", pinned: true, pin_order: 1, hidden: false },
    { id: 3, code: "099", name: "Hidden Place", pinned: false, hidden: true },
  ];
  var pinned = filterAdminCounters(rows, "pinned", "");
  assert.equal(pinned.length, 2);
  assert.equal(pinned[0].code, "054");
  var hidden = filterAdminCounters(rows, "hidden", "");
  assert.equal(hidden.length, 1);
  assert.equal(hidden[0].code, "099");
  var search = filterAdminCounters(rows, "all", "pop");
  assert.equal(search.length, 1);
  assert.equal(search[0].code, "054");
});

test("sortAdminCounters: pin_order then name", () => {
  var s = sortAdminCounters([
    { name: "Z", pinned: false },
    { name: "B", pinned: true, pin_order: 2 },
    { name: "A", pinned: true, pin_order: 1 },
  ]);
  assert.deepEqual(
    s.map((c) => c.name),
    ["A", "B", "Z"]
  );
});

test("usage helpers and RPC error message", () => {
  var c = { boxCount: 1, sessionCount: 0, sohCount: 2 };
  assert.equal(adminCounterUsageTotal(c), 3);
  assert.equal(adminCounterInUse(c), true);
  assert.match(
    adminCounterRpcErrorMessage({ ok: false, inUse: true }),
    /ซ่อน/
  );
});

test("packingPostToRpc admin counter mappings", () => {
  assert.equal(isPackingPostAction("adminverifypin"), true);
  assert.equal(isPackingPostAction("adminlistcounters"), true);
  assert.deepEqual(packingPostToRpc({ action: "adminverifypin", pin: "secret" }), {
    kind: "rpc",
    rpc: "admin_verify_pin",
    args: { p_pin: "secret" },
  });
  assert.deepEqual(packingPostToRpc({ action: "adminlistcounters", pin: "p" }), {
    kind: "rpc",
    rpc: "admin_list_counters",
    args: { p_pin: "p" },
  });
  var up = packingPostToRpc({
    action: "adminupsertcounter",
    pin: "p",
    id: 5,
    code: "054",
    name: "Kilian",
    pinned: true,
    pinOrder: 3,
    hidden: false,
  });
  assert.equal(up.rpc, "admin_upsert_counter");
  assert.equal(up.args.p_id, 5);
  assert.equal(up.args.p_code, "054");
  assert.equal(up.args.p_pin_order, 3);
  assert.deepEqual(packingPostToRpc({ action: "admindeletecounter", pin: "p", id: 9 }), {
    kind: "rpc",
    rpc: "admin_delete_counter",
    args: { p_pin: "p", p_id: 9 },
  });
  assert.deepEqual(PACKING_ADMIN_RPC_NAMES.adminverifypin, PACKING_ADMIN_RPC.verifyPin);
});

test("admin counters migration sanity", () => {
  assert.match(MIGRATION, /create table if not exists public\.app_admin_secrets/);
  assert.match(MIGRATION, /alter table public\.app_admin_secrets enable row level security/);
  assert.match(
    MIGRATION,
    /revoke all on table public\.app_admin_secrets from public, anon, authenticated/
  );
  assert.match(
    MIGRATION,
    /revoke all on function public\.set_admin_pin\(text\) from public, anon, authenticated/
  );
  assert.match(
    MIGRATION,
    /revoke all on function public\._verify_admin_pin\(text\) from public, anon, authenticated/
  );
  assert.match(MIGRATION, /security definer/i);
  assert.match(MIGRATION, /set search_path = ''/);
  assert.match(MIGRATION, /function public\._verify_admin_pin/);
  assert.match(MIGRATION, /extensions\.crypt\(v_pin, v_hash\) is distinct from v_hash/i);
  assert.match(MIGRATION, /function public\._admin_counter_box_count/);
  assert.match(
    MIGRATION,
    /lower\(btrim\(b\.from_counter\)\) = lower\(btrim\(p_code\)\)/
  );
  assert.match(MIGRATION, /lock table public\.counters in exclusive mode/i);
  assert.match(MIGRATION, /v_old\.code, v_old\.name/);
  assert.match(
    MIGRATION,
    /เปลี่ยนรหัสหรือชื่อไม่ได้ \(ยังปักหมุด ลำดับ หรือซ่อนได้\)/
  );
  assert.match(MIGRATION, /function public\.admin_delete_counter/);
  assert.match(MIGRATION, /public\.boxes/);
  assert.match(MIGRATION, /public\.count_sessions/);
  assert.match(MIGRATION, /public\.pos_soh_counters/);
  assert.match(MIGRATION, /Admin passcode not configured/);
  assert.match(MIGRATION, /function public\.set_admin_pin/);
  assert.doesNotMatch(MIGRATION, /policy.*counters.*insert/i);
  assert.doesNotMatch(MIGRATION, /on public\.counters\s+for insert/i);
});

test("index.html wires admin UI (no PIN in localStorage)", () => {
  assert.match(HTML, /id="pk-ctr-admin-open"/);
  assert.match(HTML, /จัดการเคาน์เตอร์ \(Admin\)/);
  assert.match(HTML, /pkAdminPinMem=null/);
  assert.match(HTML, /action:"adminverifypin"/);
  assert.match(HTML, /pkLoadCounters\(true\)/);
  assert.match(HTML, /pkAdminBusy/);
  assert.match(HTML, /pk-admin-identity-lock/);
  assert.match(HTML, /pkAdminClearPinInput/);
  assert.match(HTML, /openSheet\("ลบเคาน์เตอร์ · Delete counter", String\(c\.name/);
  assert.match(HTML, /lib\/packing-admin-counters\.mjs\?v=20261214e/);
  assert.doesNotMatch(HTML, /localStorage\.(setItem|getItem)\([^)]*pkAdminPin/i);
  assert.doesNotMatch(HTML, /sessionStorage\.(setItem|getItem)\([^)]*[Aa]dminPin/i);
});