import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  VERSION,
  CATALOG_BACKEND_DEFAULT,
  CATALOG_BACKEND_LS_KEY,
  CATALOG_RPC_GET,
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY,
  IM_SUPABASE_REVALIDATE_MS,
  normalizeCatalogBackend,
  stripCatalogSwitchParams,
  resolveCatalogBackend,
  catalogBackendBadgeText,
  extractCachedSupabaseVersion,
  shouldUseFreshImCache,
  normalizeCatalogResponse,
  fetchCatalogFromSupabase,
  fetchCatalogWithFallback,
} from "../lib/catalog-backend.mjs";
import { combinedBackendBadgeText } from "../lib/stock-count-backend.mjs";
import { catalogStampsEqual } from "../lib/sc-cache.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const HTML = readFileSync(join(ROOT, "index.html"), "utf8");
const ROOT_HTML = readFileSync(join(ROOT, "..", "index.html"), "utf8");
const MIGRATION = readFileSync(
  join(ROOT, "supabase", "migrations", "20261221000000_packing_013_item_master.sql"),
  "utf8"
);

function memStore(initial = {}) {
  const m = new Map(Object.entries(initial));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    dump: () => Object.fromEntries(m.entries()),
  };
}

test("CatalogBackend VERSION lockstep 20261225b + defaults", () => {
  assert.equal(VERSION, "20261225b");
  assert.equal(CATALOG_BACKEND_DEFAULT, "supabase");
  assert.equal(CATALOG_BACKEND_LS_KEY, "pk_catalog_backend");
  assert.equal(CATALOG_RPC_GET, "get_item_master");
  assert.match(SUPABASE_PUBLISHABLE_KEY, /^sb_publishable_/);
  assert.match(SUPABASE_URL, /^https:\/\/jvuelhfekapjvjroxeby\.supabase\.co$/);
});

test("normalizeCatalogBackend + stripCatalogSwitchParams", () => {
  assert.equal(normalizeCatalogBackend("supabase"), "supabase");
  assert.equal(normalizeCatalogBackend("appscript"), "appscript");
  assert.equal(normalizeCatalogBackend("appsscript"), "appscript");
  assert.equal(normalizeCatalogBackend("gas"), "appscript");
  assert.equal(normalizeCatalogBackend("sheet"), "appscript");
  assert.equal(normalizeCatalogBackend("unknown"), null);

  const a = stripCatalogSwitchParams("?catalog=appscript&v=1");
  assert.equal(a.changed, true);
  assert.equal(a.search, "?v=1");

  const b = stripCatalogSwitchParams("?backend=appscript&catalog=supabase&x=2");
  assert.equal(b.changed, true);
  assert.equal(b.search, "?x=2");

  const c = stripCatalogSwitchParams("?v=1");
  assert.equal(c.changed, false);
  assert.equal(c.search, "?v=1");
});

test("resolveCatalogBackend precedence", () => {
  const s1 = memStore();
  assert.deepEqual(resolveCatalogBackend({ search: "", ...s1 }), {
    mode: "supabase",
    fromUrl: false,
    persisted: false,
    cleared: false,
  });

  const s2 = memStore();
  const r2 = resolveCatalogBackend({ search: "?catalog=appscript", ...s2 });
  assert.equal(r2.mode, "appscript");
  assert.equal(r2.fromUrl, true);
  assert.equal(r2.persisted, true);
  assert.equal(s2.getItem(CATALOG_BACKEND_LS_KEY), "appscript");

  // Persisted value applies on next load without query string
  const r3 = resolveCatalogBackend({ search: "", ...s2 });
  assert.equal(r3.mode, "appscript");
  assert.equal(r3.persisted, true);

  // ?catalog=default clears override back to supabase
  const r4 = resolveCatalogBackend({ search: "?catalog=default", ...s2 });
  assert.equal(r4.mode, "supabase");
  assert.equal(r4.cleared, true);
  assert.equal(s2.getItem(CATALOG_BACKEND_LS_KEY), null);

  // ?backend=appscript forces Sheet even if stored supabase
  const s3 = memStore({ [CATALOG_BACKEND_LS_KEY]: "supabase" });
  const r5 = resolveCatalogBackend({ search: "?backend=appscript", ...s3 });
  assert.equal(r5.mode, "appscript");
  assert.equal(s3.getItem(CATALOG_BACKEND_LS_KEY), "appscript");
});

test("catalogBackendBadgeText + combinedBackendBadgeText with 5th arg", () => {
  assert.equal(catalogBackendBadgeText("supabase"), "");
  assert.equal(catalogBackendBadgeText("appscript"), "Catalog · Sheet");

  assert.equal(combinedBackendBadgeText("supabase", "supabase"), "");
  assert.equal(combinedBackendBadgeText("supabase", "supabase", {}, {}, "supabase"), "");
  assert.equal(combinedBackendBadgeText("supabase", "supabase", {}, {}, "appscript"), "Catalog · Sheet");
  assert.equal(
    combinedBackendBadgeText("appscript", "appscript", {}, {}, "appscript"),
    "SOH · Sheet · Count · Sheet · Catalog · Sheet"
  );
  assert.equal(
    combinedBackendBadgeText("appscript", "supabase", {}, {}, "appscript"),
    "SOH · Sheet · Catalog · Sheet"
  );
});

test("catalogStampsEqual supports notModified and numeric Supabase version", () => {
  const cachedSb = { source: "supabase", version: 3, count: 18211, updated: "21/12/2026 19:00", rows: [["A"]] };
  assert.equal(catalogStampsEqual(cachedSb, { notModified: true, version: 3, count: 18211 }), true);
  assert.equal(catalogStampsEqual({ rows: [] }, { notModified: true }), false);
  assert.equal(catalogStampsEqual(cachedSb, { source: "supabase", version: 3, count: 18211, updated: "other" }), true);
  assert.equal(catalogStampsEqual(cachedSb, { source: "supabase", version: 4, count: 18211, updated: "21/12/2026 19:00" }), false);
  assert.equal(catalogStampsEqual(cachedSb, { source: "supabase", version: 3, count: 18212 }), false);
  // Apps Script fallback behavior unchanged
  assert.equal(
    catalogStampsEqual({ updated: "21/12/2026 18:00", count: 10 }, { updated: "21/12/2026 18:00", count: 10 }),
    true
  );
  assert.equal(
    catalogStampsEqual({ updated: "21/12/2026 18:00", count: 10 }, { updated: "21/12/2026 18:01", count: 10 }),
    false
  );
});

test("extractCachedSupabaseVersion + normalizeCatalogResponse", () => {
  const sbCache = { source: "supabase", version: 5, count: 1, updated: "21/12/2026 19:00", rows: [["SKU1"]] };
  assert.equal(extractCachedSupabaseVersion(sbCache), 5);
  assert.equal(extractCachedSupabaseVersion({ source: "appscript", version: 5, rows: [["SKU1"]] }), null);
  assert.equal(extractCachedSupabaseVersion({ source: "supabase", version: 0, rows: [["SKU1"]] }), null);
  assert.equal(extractCachedSupabaseVersion({ source: "supabase", version: 5, rows: [] }), null);

  const nm = normalizeCatalogResponse({ ok: true, notModified: true, version: 5, count: 1, updated: "21/12/2026 19:05" }, sbCache);
  assert.equal(nm.notModified, true);
  assert.equal(nm.reusedCache, true);
  assert.deepEqual(nm.rows, [["SKU1"]]);

  assert.throws(() => normalizeCatalogResponse({ ok: true, notModified: true }, null), /notModified without cache/);
  assert.throws(() => normalizeCatalogResponse({ ok: true, notModified: false, rows: [] }), /empty catalog/);
  assert.throws(() => normalizeCatalogResponse({ ok: false, error: "item_master empty" }), /item_master empty/);
});

test("fetchCatalogFromSupabase sends expected PostgREST RPC request and headers", async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, init });
    return {
      ok: true,
      status: 200,
      json: async () => ({ ok: true, notModified: true, version: 2, count: 1, updated: "21/12/2026 19:00" }),
    };
  };
  const cached = { source: "supabase", version: 2, count: 1, updated: "21/12/2026 18:00", rows: [["SKU1"]] };
  const res = await fetchCatalogFromSupabase({ fetchFn: fakeFetch, ifVersion: 2, cached });
  assert.equal(res.notModified, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, SUPABASE_URL + "/rest/v1/rpc/get_item_master");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers.apikey, SUPABASE_PUBLISHABLE_KEY);
  assert.equal(calls[0].init.headers.Authorization, "Bearer " + SUPABASE_PUBLISHABLE_KEY);
  assert.equal(calls[0].init.body, JSON.stringify({ p_if_version: 2 }));

  const failFetch = async () => ({ ok: false, status: 500, json: async () => ({}) });
  await assert.rejects(() => fetchCatalogFromSupabase({ fetchFn: failFetch }), /http 500/);
});

test("fetchCatalogWithFallback handles success, fallback, empty rows, and direct sheet mode", async () => {
  // Supabase success
  const okRes = await fetchCatalogWithFallback({
    mode: "supabase",
    cached: null,
    fetchSupabase: async () => ({ ok: true, notModified: false, version: 1, count: 1, updated: "u", rows: [["S1"]] }),
    fetchAppsScript: async () => {
      throw new Error("should not call sheet");
    },
  });
  assert.equal(okRes.source, "supabase");
  assert.equal(okRes.fallbackUsed, false);

  // Supabase error → falls back to Apps Script
  const fbRes = await fetchCatalogWithFallback({
    mode: "supabase",
    cached: null,
    fetchSupabase: async () => {
      throw new Error("supabase down");
    },
    fetchAppsScript: async () => ({ count: 1, updated: "u", rows: [["S2"]] }),
  });
  assert.equal(fbRes.source, "appscript");
  assert.equal(fbRes.fallbackUsed, true);
  assert.deepEqual(fbRes.rows, [["S2"]]);

  // Supabase empty rows → falls back to Apps Script
  const emptyFb = await fetchCatalogWithFallback({
    mode: "supabase",
    cached: null,
    fetchSupabase: async () => ({ ok: true, notModified: false, version: 1, count: 0, rows: [] }),
    fetchAppsScript: async () => ({ count: 1, updated: "u", rows: [["S3"]] }),
  });
  assert.equal(emptyFb.source, "appscript");
  assert.equal(emptyFb.fallbackUsed, true);

  // Direct appscript mode skips Supabase
  const sheetRes = await fetchCatalogWithFallback({
    mode: "appscript",
    cached: null,
    fetchSupabase: async () => {
      throw new Error("should not call supabase");
    },
    fetchAppsScript: async () => ({ count: 1, updated: "u", rows: [["S4"]] }),
  });
  assert.equal(sheetRes.source, "appscript");
  assert.equal(sheetRes.fallbackUsed, false);

  // Both fail → rejects (caller keeps existing cache)
  await assert.rejects(
    () =>
      fetchCatalogWithFallback({
        mode: "supabase",
        cached: null,
        fetchSupabase: async () => {
          throw new Error("sb err");
        },
        fetchAppsScript: async () => {
          throw new Error("sheet err");
        },
      }),
    /sheet err/
  );
});

test("shouldUseFreshImCache invalidates stale Apps Script cache immediately in Supabase mode", () => {
  const now = 1_000_000_000;
  const rows = [["SKU1"]];
  assert.equal(IM_SUPABASE_REVALIDATE_MS, 5 * 60 * 1000);

  // Apps Script or untagged cache MUST NOT be reused in Supabase mode even 1 second old
  assert.equal(shouldUseFreshImCache({ source: "appscript", savedAt: now - 1000, rows }, "supabase", now), false);
  assert.equal(shouldUseFreshImCache({ savedAt: now - 1000, rows }, "supabase", now), false);

  // Supabase cache fresh < 5 min, stale >= 5 min
  assert.equal(shouldUseFreshImCache({ source: "supabase", savedAt: now - 60_000, rows }, "supabase", now), true);
  assert.equal(shouldUseFreshImCache({ source: "supabase", savedAt: now - IM_SUPABASE_REVALIDATE_MS, rows }, "supabase", now), false);

  // Rollback to appscript invalidates Supabase cache immediately; honors 6h TTL for Sheet cache
  assert.equal(shouldUseFreshImCache({ source: "supabase", savedAt: now - 1000, rows }, "appscript", now), false);
  assert.equal(shouldUseFreshImCache({ source: "appscript", savedAt: now - 3 * 60 * 60 * 1000, rows }, "appscript", now), true);
  assert.equal(shouldUseFreshImCache({ source: "appscript", savedAt: now - 7 * 60 * 60 * 1000, rows }, "appscript", now), false);

  // Empty/invalid cache always false
  assert.equal(shouldUseFreshImCache({ source: "supabase", savedAt: now - 1000, rows: [] }, "supabase", now), false);
  assert.equal(shouldUseFreshImCache({ source: "supabase", savedAt: 0, rows }, "supabase", now), false);
});

test("migration SQL enforces RLS, monotonic version sequence, public read RPC only, service_role write RPCs only", () => {
  assert.match(MIGRATION, /create sequence if not exists public\.item_master_version_seq/);
  assert.match(MIGRATION, /no cycle;/);
  assert.match(
    MIGRATION,
    /revoke all on sequence public\.item_master_version_seq from public, anon, authenticated;/
  );
  assert.match(MIGRATION, /create or replace function pk_internal\.item_master_next_version\(\)/);
  assert.match(
    MIGRATION,
    /revoke all on function pk_internal\.item_master_next_version\(\) from public, anon, authenticated;/
  );
  assert.match(MIGRATION, /alter table public\.item_master_meta enable row level security;/);
  assert.match(MIGRATION, /alter table public\.item_master enable row level security;/);
  assert.match(MIGRATION, /revoke all on table public\.item_master_meta from public, anon, authenticated;/);
  assert.match(MIGRATION, /revoke all on table public\.item_master from public, anon, authenticated;/);
  assert.match(MIGRATION, /using \(false\)[\s\S]*with check \(false\)/);
  assert.match(
    MIGRATION,
    /grant execute on function public\.get_item_master\(bigint\) to anon, authenticated, service_role;/
  );
  assert.doesNotMatch(MIGRATION, /p_bump_version/);
  assert.match(
    MIGRATION,
    /revoke all on function public\.upsert_item_master_batch\(jsonb, text\) from public, anon, authenticated;/
  );
  assert.match(
    MIGRATION,
    /grant execute on function public\.upsert_item_master_batch\(jsonb, text\) to service_role;/
  );
  assert.match(
    MIGRATION,
    /revoke all on function public\.delete_item_master_skus\(text\[\], text\) from public, anon, authenticated;/
  );
  assert.match(
    MIGRATION,
    /grant execute on function public\.delete_item_master_skus\(text\[\], text\) to service_role;/
  );
  const seqCalls = MIGRATION.match(/pk_internal\.item_master_next_version\(\)/g) || [];
  assert.ok(seqCalls.length >= 2, "both upsert and delete must call item_master_next_version()");
  const metaLocks = MIGRATION.match(/from public\.item_master_meta m\s+where m\.id = 1\s+for update;/g) || [];
  assert.equal(metaLocks.length, 2, "both upsert and delete must lock item_master_meta row FOR UPDATE");
});

test("HTML wiring in both product-info/index.html and root index.html + zero secret leaks", () => {
  assert.match(HTML, /lib\/catalog-backend\.mjs\?v=20261225b/);
  assert.match(HTML, /CATALOG_BACKEND_DEFAULT="supabase"/);
  assert.match(HTML, /resolveCatalogBackend/);
  assert.match(HTML, /stripCatalogSwitchParams/);
  assert.match(HTML, /pkIsCatalogSupabase/);
  assert.match(HTML, /fetchCatalogSupabase/);
  assert.match(HTML, /fetchCatalogAppsScript/);
  assert.match(HTML, /fetchCatalogWithFallback/);
  assert.match(HTML, /Catalog · Sheet/);

  assert.match(ROOT_HTML, /product-info\/lib\/catalog-backend\.mjs\?v=20261225b/);
  assert.match(ROOT_HTML, /CATALOG_BACKEND_DEFAULT="supabase"/);
  assert.match(ROOT_HTML, /IM_SB_REVALIDATE_MS=5\*60\*1000/);
  assert.match(ROOT_HTML, /shouldUseFreshImCache/);
  assert.match(ROOT_HTML, /fetchItemMasterSupabase/);
  assert.match(ROOT_HTML, /fetchItemMasterAppsScript/);
  assert.match(ROOT_HTML, /fetchItemMaster\(true\)/);
  // Root Price List API URL must remain unchanged (Google Apps Script)
  assert.match(ROOT_HTML, /var API="https:\/\/script\.google\.com\/macros\/s\//);

  // Never leak sb_secret_ keys anywhere in client code
  assert.doesNotMatch(HTML, /sb_secret_/);
  assert.doesNotMatch(ROOT_HTML, /sb_secret_/);
  assert.doesNotMatch(
    readFileSync(join(ROOT, "lib", "catalog-backend.mjs"), "utf8"),
    /sb_secret_/
  );
});
