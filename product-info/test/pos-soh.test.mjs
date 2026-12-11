import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  VERSION,
  SOH_BACKEND_DEFAULT,
  SOH_BACKEND_LS_KEY,
  POS_SOH_RPC,
  posSohCleanText,
  posSohCounterKey,
  posSohFilterReplaceRows,
  posSohNormalizeGetResponse,
  posSohNormalizeListResponse,
  posSohNormalizeReplaceResponse,
  posSohNormalizeDeleteResponse,
  normalizeSohBackend,
  stripSohSwitchParams,
  resolveSohBackend,
  sohBackendBadgeText,
  isSohGetApi,
  isSohPostAction,
  sohGetToRpc,
  sohPostToRpc,
  supabaseSohGet,
  supabaseSohPost,
} from "../lib/pos-soh.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const MIGRATION = readFileSync(
  join(ROOT, "supabase/migrations/20261211090000_packing_008_pos_soh.sql"),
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

test("PosSoh VERSION lockstep placeholder (bumped with APP_VER)", () => {
  assert.equal(typeof VERSION, "string");
  assert.ok(VERSION.length >= 4);
  assert.equal(VERSION, "20261211k");
  assert.equal(SOH_BACKEND_DEFAULT, "supabase");
});

test("sohBackendBadgeText: empty on default Supabase; Sheet on appscript override", () => {
  assert.equal(sohBackendBadgeText("supabase"), "");
  assert.equal(sohBackendBadgeText("supabase", { persisted: true }), "");
  assert.equal(sohBackendBadgeText("appscript"), "SOH · Sheet");
  assert.equal(sohBackendBadgeText("appscript", { fromUrl: true }), "SOH · Sheet");
});

test("posSohCounterKey / cleanText match Apps Script normalization", () => {
  assert.equal(posSohCounterKey("  PRESTIGE PRODUCTS : 001 "), "prestige products : 001");
  assert.equal(posSohCounterKey(""), "");
  assert.equal(posSohCleanText("'001234"), "001234");
  assert.equal(posSohCleanText("\u2018001234"), "001234");
  assert.equal(posSohCleanText("  abc  "), "abc");
});

test("posSohFilterReplaceRows skips empty SKU and qty=0 like replacePosSoh", () => {
  var r = posSohFilterReplaceRows([
    { sku: "", barcode: "1", desc: "x", qty: 5 },
    { sku: "SKU-A", barcode: "885", desc: "A", qty: 0 },
    { sku: "SKU-B", barcode: "'8852", desc: " B ", qty: 3 },
    { sku: "SKU-C", qty: -2 },
    { sku: "SKU-D", qty: "nope" },
    { sku: "'SKU-E", barcode: null, desc: null, qty: 1.5 },
  ]);
  assert.equal(r.skuCount, 3);
  assert.equal(r.pcs, 3 + -2 + 1.5);
  assert.deepEqual(r.rows, [
    { sku: "SKU-B", barcode: "8852", desc: "B", qty: 3 },
    { sku: "SKU-C", barcode: "", desc: "", qty: -2 },
    { sku: "SKU-E", barcode: "", desc: "", qty: 1.5 },
  ]);
});

test("posSohNormalizeGetResponse keeps possoh field names", () => {
  var n = posSohNormalizeGetResponse(
    {
      ok: true,
      counter: "PRESTIGE PRODUCTS : 001",
      asOf: "2026-12-01",
      rows: [{ sku: "A", barcode: "1", desc: "d", qty: 2 }],
      skuCount: 1,
      pcs: 2,
    },
    "ignored"
  );
  assert.equal(n.ok, true);
  assert.equal(n.counter, "PRESTIGE PRODUCTS : 001");
  assert.equal(n.asOf, "2026-12-01");
  assert.equal(n.rows[0].desc, "d");
  assert.equal(n.skuCount, 1);
  assert.equal(n.pcs, 2);
});

test("normalizeSohBackend + stripSohSwitchParams", () => {
  assert.equal(normalizeSohBackend("Supabase"), "supabase");
  assert.equal(normalizeSohBackend("gas"), "appscript");
  assert.equal(normalizeSohBackend("default"), null);
  var a = stripSohSwitchParams("?soh=supabase&v=1");
  assert.equal(a.search, "?v=1");
  assert.equal(a.changed, true);
  var b = stripSohSwitchParams("?backend=appscript&soh=appscript&x=1");
  assert.equal(b.search, "?x=1");
  assert.equal(b.changed, true);
  var c = stripSohSwitchParams("?v=1");
  assert.equal(c.changed, false);
});

test("resolveSohBackend: default supabase; ?soh=appscript rollback; ?soh=default clears to supabase", () => {
  var mem = memStore();
  var d = resolveSohBackend({ search: "", ...mem });
  assert.equal(d.mode, "supabase");
  assert.equal(d.persisted, false);
  assert.equal(sohBackendBadgeText(d.mode, d), "");

  var sheet = resolveSohBackend({ search: "?soh=appscript", ...mem });
  assert.equal(sheet.mode, "appscript");
  assert.equal(sheet.fromUrl, true);
  assert.equal(sheet.persisted, true);
  assert.equal(mem.getItem(SOH_BACKEND_LS_KEY), "appscript");
  assert.equal(sohBackendBadgeText(sheet.mode, sheet), "SOH · Sheet");

  // Persist survives without URL
  var again = resolveSohBackend({ search: "", ...mem });
  assert.equal(again.mode, "appscript");
  assert.equal(again.persisted, true);

  var pilot = resolveSohBackend({ search: "?soh=supabase&v=9", ...mem });
  assert.equal(pilot.mode, "supabase");
  assert.equal(pilot.fromUrl, true);
  assert.equal(mem.getItem(SOH_BACKEND_LS_KEY), "supabase");
  assert.equal(sohBackendBadgeText(pilot.mode, pilot), "");

  var cleared = resolveSohBackend({ search: "?soh=default", ...mem });
  assert.equal(cleared.mode, "supabase");
  assert.equal(cleared.cleared, true);
  assert.equal(mem.getItem(SOH_BACKEND_LS_KEY), null);
  assert.equal(sohBackendBadgeText(cleared.mode, cleared), "");
});

test("resolveSohBackend: ?backend=appscript rollback; ?backend=supabase; ?backend=default clears", () => {
  var mem = memStore();
  var forced = resolveSohBackend({ search: "?backend=appscript", ...mem });
  assert.equal(forced.mode, "appscript");
  assert.equal(forced.fromUrl, true);
  assert.equal(mem.getItem(SOH_BACKEND_LS_KEY), "appscript");
  assert.equal(sohBackendBadgeText(forced.mode, forced), "SOH · Sheet");

  var toSb = resolveSohBackend({ search: "?backend=supabase", ...mem });
  assert.equal(toSb.mode, "supabase");
  assert.equal(mem.getItem(SOH_BACKEND_LS_KEY), "supabase");

  mem.setItem(SOH_BACKEND_LS_KEY, "appscript");
  var cleared = resolveSohBackend({ search: "?backend=default", ...mem });
  assert.equal(cleared.mode, "supabase");
  assert.equal(cleared.cleared, true);
  assert.equal(mem.getItem(SOH_BACKEND_LS_KEY), null);
});

test("sohGetToRpc / sohPostToRpc map Apps Script names → RPCs", () => {
  assert.equal(isSohGetApi("possoh"), true);
  assert.equal(isSohGetApi("possohlist"), true);
  assert.equal(isSohGetApi("boxes"), false);
  assert.equal(isSohPostAction("replacepossoh"), true);
  assert.equal(isSohPostAction("deletepossoh"), true);
  assert.equal(isSohPostAction("savebox"), false);

  assert.deepEqual(sohGetToRpc({ api: "possoh", counter: "PRESTIGE" }), {
    kind: "rpc",
    rpc: "get_pos_soh",
    args: { p_counter: "PRESTIGE" },
    counter: "PRESTIGE",
  });
  assert.deepEqual(sohGetToRpc({ api: "possohlist" }), {
    kind: "rpc",
    rpc: "list_pos_soh",
    args: {},
  });

  var rep = sohPostToRpc({
    action: "replacepossoh",
    counter: "C1",
    asOf: "2026-12-11",
    sourceFile: "x.xls",
    rows: [
      { sku: "A", barcode: "1", desc: "d", qty: 2 },
      { sku: "", qty: 9 },
      { sku: "B", qty: 0 },
    ],
  });
  assert.equal(rep.rpc, "replace_pos_soh");
  assert.equal(rep.args.p_counter, "C1");
  assert.equal(rep.args.p_as_of, "2026-12-11");
  assert.equal(rep.args.p_source_file, "x.xls");
  assert.deepEqual(rep.args.p_rows, [{ sku: "A", barcode: "1", desc: "d", qty: 2 }]);

  assert.deepEqual(sohPostToRpc({ action: "deletepossoh", counter: "C1" }), {
    kind: "rpc",
    rpc: "delete_pos_soh",
    args: { p_counter: "C1" },
    counter: "C1",
  });
});

test("supabaseSohGet/Post adapter with mock client", async () => {
  var calls = [];
  var client = {
    rpc: async function (name, args) {
      calls.push({ name: name, args: args });
      if (name === "get_pos_soh") {
        return {
          data: {
            ok: true,
            counter: args.p_counter,
            asOf: "as",
            rows: [{ sku: "S1", barcode: "B1", desc: "D", qty: 3 }],
            skuCount: 1,
            pcs: 3,
          },
          error: null,
        };
      }
      if (name === "list_pos_soh") {
        return {
          data: {
            ok: true,
            counters: [{ counter: "C", asOf: "a", skuCount: 1, pcs: 3 }],
          },
          error: null,
        };
      }
      if (name === "replace_pos_soh") {
        return {
          data: {
            ok: true,
            counter: args.p_counter,
            asOf: args.p_as_of,
            skuCount: 1,
            pcs: 2,
            importedAt: "2026-12-11 12:00:00",
          },
          error: null,
        };
      }
      if (name === "delete_pos_soh") {
        return { data: { ok: true, counter: args.p_counter, deleted: 4 }, error: null };
      }
      return { data: null, error: { message: "unknown" } };
    },
  };

  var g = await supabaseSohGet(client, { api: "possoh", counter: "CTR" });
  assert.equal(g.ok, true);
  assert.equal(g.counter, "CTR");
  assert.equal(g.rows[0].sku, "S1");
  assert.equal(calls[0].name, "get_pos_soh");

  var list = await supabaseSohGet(client, { api: "possohlist" });
  assert.equal(list.counters.length, 1);
  assert.equal(list.counters[0].pcs, 3);

  var rep = await supabaseSohPost(client, {
    action: "replacepossoh",
    counter: "CTR",
    asOf: "as",
    sourceFile: "f.xls",
    rows: [{ sku: "S1", qty: 2 }],
  });
  assert.equal(rep.skuCount, 1);
  assert.equal(rep.importedAt, "2026-12-11 12:00:00");
  assert.equal(calls[2].args.p_rows[0].sku, "S1");

  var del = await supabaseSohPost(client, { action: "deletepossoh", counter: "CTR" });
  assert.equal(del.deleted, 4);
  assert.equal(posSohNormalizeListResponse({ ok: true, counters: [] }).counters.length, 0);
  assert.equal(posSohNormalizeReplaceResponse({ ok: false, error: "x" }).error, "x");
  assert.equal(posSohNormalizeDeleteResponse({ ok: true, deleted: 0 }).deleted, 0);
});

test("POS_SOH_RPC names match migration + index wires ?soh=", () => {
  assert.equal(POS_SOH_RPC.get, "get_pos_soh");
  assert.match(MIGRATION, /create or replace function public\.get_pos_soh\(p_counter text\)/);
  assert.match(MIGRATION, /create or replace function public\.list_pos_soh\(\)/);
  assert.match(MIGRATION, /replace_pos_soh/);
  assert.match(MIGRATION, /delete_pos_soh/);
  assert.match(HTML, /lib\/pos-soh\.mjs\?v=20261211k/);
  assert.match(HTML, /function pkIsSohSupabase\(/);
  assert.match(HTML, /resolveSohBackend/);
  assert.match(HTML, /PosSoh\.supabaseSohGet/);
  assert.match(HTML, /PosSoh\.supabaseSohPost/);
  assert.match(HTML, /SOH_BACKEND/);
  assert.match(HTML, /SOH_BACKEND_DEFAULT="supabase"/);
  assert.match(HTML, /COUNT_BACKEND_DEFAULT="supabase"/);
});
