import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  VERSION as CORE_VERSION,
  buildSmartSearchIndex,
  smartSearchApplySoh,
  smartSearch,
  smartSearchRankBySohMap,
  sohMapFromRows,
  countByType,
  rowTypeBucket,
  buildShadeMatchPlan,
  parseSearchQty,
  searchQueryOnly,
  packingLookupAction,
} from "../lib/catalog-core.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HTML = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const ROOT_HTML = fs.readFileSync(path.join(__dirname, "..", "..", "index.html"), "utf8");
const VERSION_JSON = JSON.parse(
  fs.readFileSync(path.join(__dirname, "..", "version.json"), "utf8"),
);

test("packing-smart-search: lockstep 20261229a", () => {
  assert.equal(VERSION_JSON.ver, "20261229a");
  assert.equal(CORE_VERSION, "20261229a");
  assert.match(HTML, /var APP_VER="20261229a";/);
  assert.match(ROOT_HTML, /var APP_VER="20261229a";/);
  const queryVers = [...HTML.matchAll(/lib\/[a-z0-9-]+\.mjs\?v=([0-9a-z]+)/g)].map((m) => m[1]);
  assert.ok(queryVers.length >= 15);
  for (const v of queryVers) assert.equal(v, "20261229a");
});

test("packing-smart-search: typos, out-of-order words, >12 results up to 30, type filter & *qty", () => {
  const catalog = [
    {
      sku: "VR001",
      brand: "VIKTOR&ROLF",
      desc: "SPICEBOMB EXTREME EDP 90ML",
      group: "Stock",
      barcode: "3614270659638",
    },
    {
      sku: "PR-OCEAN-1",
      brand: "PRADA",
      desc: "LUNA ROSSA OCEAN EDP 100ML",
      group: "Stock",
      barcode: "3614273892353",
    },
    {
      sku: "PR-OCEAN-TST",
      brand: "PRADA",
      desc: "LUNA ROSSA OCEAN EDP 100ML TESTER",
      group: "Tester",
      barcode: "3614273892999",
    },
  ];
  for (let i = 1; i <= 25; i++) {
    catalog.push({
      sku: "BY" + String(i).padStart(3, "0"),
      brand: "BYREDO",
      desc: "BYREDO BAL D AFRIQUE EDP " + i + "0ML",
      group: i % 5 === 0 ? "Tester" : "Stock",
      barcode: "73400328" + String(i).padStart(5, "0"),
    });
  }
  const idx = buildSmartSearchIndex(catalog, []);

  // Typo match
  const typoHits = smartSearch(idx, "spicebmb", { limit: 0, ignorePos: true });
  assert.equal(typoHits[0]?.sku, "VR001");

  // Out-of-order words
  const orderA = smartSearch(idx, "Prada edp ocean", { limit: 0, ignorePos: true });
  const orderB = smartSearch(idx, "ocean prada edp", { limit: 0, ignorePos: true });
  assert.deepEqual(
    orderA.map((h) => h.sku).sort(),
    ["PR-OCEAN-1", "PR-OCEAN-TST"],
  );
  assert.deepEqual(
    orderB.map((h) => h.sku).sort(),
    ["PR-OCEAN-1", "PR-OCEAN-TST"],
  );

  // >12 hits (up to 30) + unfiltered counts + type filter
  const allByredo = smartSearch(idx, "byredo", { limit: 0, ignorePos: true });
  assert.equal(allByredo.length, 25);
  assert.ok(allByredo.slice(0, 30).length > 12, "packing dropdown should show >12 hits up to 30");
  const counts = countByType(allByredo, rowTypeBucket);
  assert.equal(counts.ALL, 25);
  assert.equal(counts.STOCK, 20);
  assert.equal(counts.TESTER, 5);
  const testerOnly = allByredo.filter((h) => rowTypeBucket(h) === "TESTER");
  assert.equal(testerOnly.length, 5);

  // *6 / x6 parsing stays intact
  assert.deepEqual(parseSearchQty("prada ocean *6"), { query: "prada ocean", qty: 6 });
  assert.deepEqual(parseSearchQty("prada ocean x6"), { query: "prada ocean", qty: 6 });
  assert.equal(searchQueryOnly("prada ocean *6"), "prada ocean");
});

test("packing-smart-search: SOH isolation (no Info SOH leak; active box SOH ranks stock first; no SOH keeps relevance)", () => {
  const catalog = [
    { sku: "PR001", brand: "PRADA", desc: "PRADA PARADOXE EDP 90ML", group: "Stock" },
    { sku: "PR002", brand: "PRADA", desc: "PRADA PARADOXE INTENSE EDP 90ML", group: "Stock" },
    { sku: "PR003", brand: "PRADA", desc: "PRADA PARADOXE VIRTUAL FLOWER 90ML", group: "Stock" },
    { sku: "PR004", brand: "PRADA", desc: "PRADA PARADOXE REFILL 100ML", group: "Stock" },
  ];
  // Info tab applies its own SOH (PR004 has huge stock, plus an Info-only SOH shell PR999)
  const infoSohRows = [
    { sku: "PR004", qty: 50, desc: "PRADA PARADOXE REFILL 100ML" },
    { sku: "PR999", qty: 12, desc: "PRADA PARADOXE INFO ONLY SHELL" },
  ];
  const idx = buildSmartSearchIndex(catalog, infoSohRows);

  // Confirm Info tab sees Info SOH + shell normally
  const infoHits = smartSearch(idx, "prada paradoxe", { limit: 30 });
  assert.equal(infoHits[0].sku, "PR004");
  assert.equal(infoHits[0].pos, 50);
  assert.ok(infoHits.some((h) => h.sku === "PR999"), "Info tab keeps SOH-only shell");

  // Packing search with ignorePos: true MUST ignore Info SOH and Info SOH shells
  const packRaw = smartSearch(idx, "prada paradoxe", { limit: 0, ignorePos: true });
  assert.ok(!packRaw.some((h) => h.sku === "PR999"), "Packing must NOT receive Info SOH-only shells");
  assert.deepEqual(
    packRaw.map((h) => h.sku),
    ["PR001", "PR002", "PR003", "PR004"],
    "Without Packing SOH, pure relevance/SKU order (PR004 must NOT jump to top from Info SOH)",
  );
  assert.ok(packRaw.every((h) => h.pos === null && h.hasPos === false));

  // No SOH map (null / {}) -> keeps exact relevance order
  const rankedNoSoh = smartSearchRankBySohMap(packRaw, null, "prada paradoxe");
  assert.deepEqual(
    rankedNoSoh.map((h) => h.sku),
    ["PR001", "PR002", "PR003", "PR004"],
  );
  const rankedEmptySoh = smartSearchRankBySohMap(packRaw, {}, "prada paradoxe");
  assert.deepEqual(
    rankedEmptySoh.map((h) => h.sku),
    ["PR001", "PR002", "PR003", "PR004"],
  );

  // Active box SOH: PR003 (qty 3), PR002 (qty 10), PR001 (qty -2), PR004 (missing)
  // Order must be: qty > 0 preserving relevance order (PR002 then PR003), then missing (PR004), then neg (PR001)
  const packSohMap = sohMapFromRows([
    { sku: "PR003", qty: 3 },
    { sku: "PR002", qty: 10 },
    { sku: "PR001", qty: -2 },
  ]);
  const rankedWithSoh = smartSearchRankBySohMap(packRaw, packSohMap, "prada paradoxe");
  assert.deepEqual(
    rankedWithSoh.map((h) => h.sku),
    ["PR002", "PR003", "PR004", "PR001"],
  );
  assert.equal(rankedWithSoh[0].stockTier, 0);
  assert.equal(rankedWithSoh[1].stockTier, 0);
  assert.equal(rankedWithSoh[2].stockTier, 1);
  assert.equal(rankedWithSoh[3].stockTier, 2);

  // Exact SKU stays pinned at top even if qty is missing while another row has stock
  const exactRaw = smartSearch(idx, "PR004", { limit: 0, ignorePos: true });
  const exactRanked = smartSearchRankBySohMap(exactRaw, packSohMap, "PR004");
  assert.equal(exactRanked[0].sku, "PR004");

  // Confirm shared SC.smartIndex Info SOH was NEVER mutated by Packing
  const infoHitsAfter = smartSearch(idx, "prada paradoxe", { limit: 30 });
  assert.equal(infoHitsAfter[0].sku, "PR004");
  assert.equal(infoHitsAfter[0].pos, 50);
  assert.ok(infoHitsAfter.some((h) => h.sku === "PR999"));
});

test("packing-smart-search: shade abbreviations in smartSearch (lw20, lw 20, LW-20, prada foundation lw20, prada lw 20, mw40) + boundaries + exact SKU priority", () => {
  const catalog = [
    { sku: "PR101", brand: "PRADA", desc: "PRADA REVEAL SKIN OPTIMIZING FOUNDATION LIGHT WARM 20 30ML", group: "Stock" },
    { sku: "PR102", brand: "PRADA", desc: "PRADA REVEAL SKIN OPTIMIZING FOUNDATION LIGHT WARM 25 30ML", group: "Stock" },
    { sku: "PR103", brand: "PRADA", desc: "PRADA REVEAL SKIN OPTIMIZING FOUNDATION LIGHT COOL 20 30ML", group: "Stock" },
    { sku: "PR104", brand: "PRADA", desc: "PRADA REVEAL SKIN OPTIMIZING FOUNDATION LIGHT WARM 200 30ML", group: "Stock" },
    { sku: "PR105", brand: "PRADA", desc: "PRADA REVEAL SKIN OPTIMIZING FOUNDATION MEDIUM WARM 40 30ML", group: "Stock" },
    { sku: "PR106", brand: "PRADA", desc: "PRADA PARADOXE EDP 20ML", group: "Stock" },
    { sku: "PR107", brand: "PRADA", desc: "PRADA LIP BALM LW25", group: "Stock" },
    { sku: "LG790200", brand: "LANCOME", desc: "LANCOME GENIFIQUE SERUM 50ML", group: "Stock", barcode: "3614272623507" },
  ];
  const idx = buildSmartSearchIndex(catalog, []);

  // All LW 20 variants match LIGHT WARM 20 first, never LIGHT WARM 200 or 20ML
  for (const q of ["lw20", "lw 20", "LW-20", "prada foundation lw20", "prada lw 20"]) {
    const hits = smartSearch(idx, q, { limit: 30, ignorePos: true });
    assert.ok(hits.length >= 1, `expected hits for "${q}"`);
    assert.equal(hits[0].sku, "PR101", `LIGHT WARM 20 must rank #1 for "${q}"`);
    assert.ok(!hits.some((h) => h.sku === "PR104"), `"${q}" must not match LIGHT WARM 200`);
    assert.ok(!hits.some((h) => h.sku === "PR106"), `"${q}" must not match unrelated 20ML`);
    assert.ok(!hits.some((h) => h.sku === "PR103"), `"${q}" must not match LIGHT COOL 20`);
  }

  // MW40 matches MEDIUM WARM 40
  const mwHits = smartSearch(idx, "mw40", { limit: 30, ignorePos: true });
  assert.equal(mwHits[0]?.sku, "PR105");

  // Typo in product word + shade abbrev still works
  const typoShade = smartSearch(idx, "prada foundaton lw20", { limit: 30, ignorePos: true });
  assert.equal(typoShade[0]?.sku, "PR101");

  // Non-shade SKU LG790200 is NOT treated as shade abbrev and matches exact SKU
  assert.equal(buildShadeMatchPlan("LG790200").hasShade, false);
  const lgHits = smartSearch(idx, "LG790200", { limit: 30, ignorePos: true });
  assert.equal(lgHits[0]?.sku, "LG790200");
  assert.equal(lgHits[0]?.rank, 0);

  // Exact SKU "LW20" ALWAYS beats shade expansion "LIGHT WARM 20"
  const idxWithExact = buildSmartSearchIndex(
    catalog.concat([{ sku: "LW20", brand: "PRADA", desc: "EXACT SKU ITEM", group: "Stock" }]),
    [],
  );
  const exactWins = smartSearch(idxWithExact, "lw20", { limit: 30, ignorePos: true });
  assert.equal(exactWins[0]?.sku, "LW20");
  assert.equal(exactWins[0]?.rank, 0);
  assert.equal(exactWins[1]?.sku, "PR101");
});

test("packing-smart-search: index.html wires Packing smartSearch, no auto-Recent in Packing, explicit Recent button, and locked scan paths", () => {
  // 1. Explicit Recent toggle button exists inside #search-type-wrap
  assert.match(HTML, /id="search-type-wrap"[\s\S]{0,250}id="pk-recent-btn"/);
  assert.match(HTML, /function pkUpdateRecentBtn\(\)/);
  assert.match(HTML, /pkPackBoxActive\(\)&&searchTypeFilterRows\(pkRecentRows\(\)\)\.length>0/);

  // 2. Auto-Recent in runSuggest and #q focus is restricted to infoSearchActive() (never Packing)
  const runSugBlock = HTML.slice(
    HTML.indexOf("function runSuggest(){"),
    HTML.indexOf("function onQueryInput(){"),
  );
  assert.match(
    runSugBlock,
    /if\(q\.length<minLen\)\{if\(infoSearchActive\(\)&&document\.activeElement===\$\("q"\)\) showRecentSuggest\(\); else hideSug\(\);/,
  );
  assert.match(runSugBlock, /else if\(pkPackBoxActive\(\)&&window\.CatalogCore&&CatalogCore\.smartSearch\)\{/);
  assert.match(runSugBlock, /var pkPack=suggestPackSmart\(searchQ\);/);
  assert.match(runSugBlock, /sugIndex=SUGS\.length\?0:-1;\s*sugUserNav=false;/);

  const qFocusStart = HTML.indexOf('$("q").addEventListener("focus",function(){');
  const qFocusBlock = HTML.slice(qFocusStart, qFocusStart + 700);
  assert.match(qFocusBlock, /else if\(infoSearchActive\(\)\) showRecentSuggest\(\);\s*else hideSug\(\);/);

  // 3. Recent button prevents focus steal + toggles showRecentSuggest/hideSug + exempted from outside click
  const recentWiringStart = HTML.indexOf('if($("pk-recent-btn")){');
  const recentWiringBlock = HTML.slice(recentWiringStart, recentWiringStart + 900);
  assert.match(recentWiringBlock, /addEventListener\("mousedown",function\(e\)\{e\.preventDefault\(\);\}\)/);
  assert.match(recentWiringBlock, /sugIsRecent/);
  assert.match(recentWiringBlock, /showRecentSuggest\(\);/);
  assert.match(recentWiringBlock, /!\(rbtn&&rbtn\.contains\(e\.target\)\)/);

  // 4. suggestPackSmart uses ignorePos + smartSearchRankBySohMap + pkActiveSohMap and NEVER calls smartSearchApplySoh
  const packSmartBlock = HTML.slice(
    HTML.indexOf("function suggestPackSmart("),
    HTML.indexOf("function suggest(q){"),
  );
  assert.match(packSmartBlock, /ensureSmartIndex\(\{skipSoh:true\}\)/);
  assert.match(packSmartBlock, /ignorePos:true/);
  assert.match(packSmartBlock, /pkActiveSohMap\(\)/);
  assert.match(packSmartBlock, /CatalogCore\.smartSearchRankBySohMap/);
  assert.doesNotMatch(packSmartBlock, /smartSearchApplySoh/);

  // 5. pkScan locks camera & USB scan paths: uses lookup() -> packingLookupAction -> pkAdd/pkPick/pkUnknown,
  //    and typed fallback uses suggestLegacy(code), NEVER suggest(code) or suggestPackSmart()
  const pkScanBlock = HTML.slice(
    HTML.indexOf("function pkScan(text,typed){"),
    HTML.indexOf("function pkAfter(){"),
  );
  assert.match(pkScanBlock, /var allHits=lookup\(code\);/);
  assert.match(pkScanBlock, /if\(typed\)\{\s*var s=suggestLegacy\(code\);/);
  assert.doesNotMatch(pkScanBlock, /suggestPackSmart/);
  assert.doesNotMatch(pkScanBlock, /var s=suggest\(code\);/);
  assert.match(pkScanBlock, /pkUnknown\(code\);/);

  // 6. Camera/USB lookup action sanity
  assert.equal(packingLookupAction(1), "add");
  assert.equal(packingLookupAction(2), "pick");
  assert.equal(packingLookupAction(0), "miss");
});
