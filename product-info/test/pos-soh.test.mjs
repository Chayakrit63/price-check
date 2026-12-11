import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  POS_SOH_RPC,
  posSohCleanText,
  posSohCounterKey,
  posSohFilterReplaceRows,
  posSohNormalizeGetResponse,
} from "../lib/pos-soh.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const MIGRATION = readFileSync(
  join(ROOT, "supabase/migrations/20261211090000_packing_008_pos_soh.sql"),
  "utf8"
);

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

test("POS_SOH_RPC names match migration", () => {
  assert.equal(POS_SOH_RPC.get, "get_pos_soh");
  assert.equal(POS_SOH_RPC.list, "list_pos_soh");
  assert.equal(POS_SOH_RPC.replace, "replace_pos_soh");
  assert.equal(POS_SOH_RPC.delete, "delete_pos_soh");
  assert.match(MIGRATION, /create or replace function public\.get_pos_soh\(p_counter text\)/);
  assert.match(MIGRATION, /create or replace function public\.list_pos_soh\(\)/);
  assert.match(
    MIGRATION,
    /create or replace function public\.replace_pos_soh\(\s*p_counter text,\s*p_as_of text,\s*p_source_file text,\s*p_rows jsonb\s*\)/s
  );
  assert.match(MIGRATION, /create or replace function public\.delete_pos_soh\(p_counter text\)/);
});

test("migration 008: tables, indexes, RLS deny, security definer RPCs", () => {
  assert.match(MIGRATION, /create table if not exists public\.pos_soh_counters/);
  assert.match(MIGRATION, /create table if not exists public\.pos_soh/);
  assert.match(MIGRATION, /counter_key text primary key/);
  assert.match(MIGRATION, /references public\.pos_soh_counters \(counter_key\) on delete cascade/);
  assert.match(MIGRATION, /pos_soh_counter_sku_idx/);
  assert.match(MIGRATION, /pos_soh_counter_barcode_idx/);
  assert.match(MIGRATION, /enable row level security/);
  assert.match(MIGRATION, /using \(false\)/);
  assert.match(MIGRATION, /revoke all on table public\.pos_soh_counters from public, anon, authenticated/);
  assert.match(MIGRATION, /revoke all on table public\.pos_soh from public, anon, authenticated/);
  assert.equal((MIGRATION.match(/security definer/g) || []).length >= 4, true);
  assert.match(MIGRATION, /set search_path to ''/);
  assert.match(MIGRATION, /grant execute on function public\.get_pos_soh\(text\) to anon, authenticated/);
  assert.match(MIGRATION, /grant execute on function public\.list_pos_soh\(\) to anon, authenticated/);
  assert.match(
    MIGRATION,
    /grant execute on function public\.replace_pos_soh\(text, text, text, jsonb\) to anon, authenticated/
  );
  assert.match(MIGRATION, /grant execute on function public\.delete_pos_soh\(text\) to anon, authenticated/);
  // Apps Script response keys
  assert.match(MIGRATION, /'asOf'/);
  assert.match(MIGRATION, /'skuCount'/);
  assert.match(MIGRATION, /'importedAt'/);
  assert.match(MIGRATION, /'desc', s\.descr/);
  assert.match(MIGRATION, /DO NOT apply from the agent/);
});
