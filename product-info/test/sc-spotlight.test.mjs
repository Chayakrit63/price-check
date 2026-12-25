import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  VERSION,
  stockCountBuildLastScan,
  stockCountSyncLastScanOnEdit,
  stockCountSyncLastScanOnVoid,
  stockCountFormatLastScanDelta,
} from "../lib/catalog-core.mjs";
import { stockCountLineKeyWithBatch } from "../lib/sc-batch.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const HTML = readFileSync(join(ROOT, "index.html"), "utf8");

test("sc-spotlight: CatalogCore VERSION lockstep 20261225a", () => {
  assert.equal(VERSION, "20261225a");
});

test("sc-spotlight: first scan (+1) and first key-in (+N)", () => {
  const s1 = stockCountBuildLastScan(
    { sku: "3111101", qty: 1, mode: "scan" },
    "3111101",
    0,
    { mode: "scan", now: 1000 }
  );
  assert.deepEqual(s1, {
    key: "3111101",
    sku: "3111101",
    prevQty: 0,
    delta: 1,
    newQty: 1,
    scannedAt: 1000,
    mode: "scan",
  });

  const k1 = stockCountBuildLastScan(
    { sku: "3111101", qty: 5, mode: "key" },
    "3111101",
    0,
    { mode: "key", now: 2000 }
  );
  assert.deepEqual(k1, {
    key: "3111101",
    sku: "3111101",
    prevQty: 0,
    delta: 5,
    newQty: 5,
    scannedAt: 2000,
    mode: "key",
  });
});

test("sc-spotlight: repeat scan and key-in delta on existing SKU", () => {
  const s2 = stockCountBuildLastScan(
    { sku: "3111101", qty: 1, mode: "scan" },
    "3111101",
    1,
    { mode: "scan", now: 3000 }
  );
  assert.deepEqual(s2, {
    key: "3111101",
    sku: "3111101",
    prevQty: 1,
    delta: 1,
    newQty: 2,
    scannedAt: 3000,
    mode: "scan",
  });

  const k2 = stockCountBuildLastScan(
    { sku: "3111101", qty: 5, mode: "key" },
    "3111101",
    3,
    { mode: "key", now: 4000 }
  );
  assert.deepEqual(k2, {
    key: "3111101",
    sku: "3111101",
    prevQty: 3,
    delta: 5,
    newQty: 8,
    scannedAt: 4000,
    mode: "key",
  });
});

test("sc-spotlight: delta formatting uses Unicode minus", () => {
  assert.equal(stockCountFormatLastScanDelta(1), "+1");
  assert.equal(stockCountFormatLastScanDelta(5), "+5");
  assert.equal(stockCountFormatLastScanDelta(-2), "\u22122");
  assert.equal(stockCountFormatLastScanDelta(0), "0");
  assert.equal(stockCountFormatLastScanDelta(NaN), "0");
});

test("sc-spotlight: NOT IN MASTER and batch/LOT keys", () => {
  const nim = stockCountBuildLastScan(
    { sku: "", barcode: "9999999999999", qty: 1, flag: "NOT IN MASTER" },
    "9999999999999",
    0,
    { mode: "scan", now: 5000 }
  );
  assert.deepEqual(nim, {
    key: "9999999999999",
    sku: "",
    prevQty: 0,
    delta: 1,
    newQty: 1,
    scannedAt: 5000,
    mode: "scan",
  });

  const lotA = stockCountBuildLastScan(
    { sku: "3111101", batch: "LOT26A", qty: 2 },
    "3111101::lot26a",
    1,
    { mode: "key", now: 6000 }
  );
  assert.equal(lotA.key, "3111101::LOT26A");
  assert.equal(lotA.sku, "3111101");
  assert.equal(lotA.prevQty, 1);
  assert.equal(lotA.delta, 2);
  assert.equal(lotA.newQty, 3);

  // Other batch edit/void must not affect lotA
  assert.equal(
    stockCountSyncLastScanOnEdit(lotA, "3111101::LOT26B", 4, 9, { now: 7000 }),
    lotA
  );
  assert.equal(stockCountSyncLastScanOnVoid(lotA, "3111101::LOT26B"), lotA);
  // Voiding matching batch clears it
  assert.equal(stockCountSyncLastScanOnVoid(lotA, "3111101::lot26a"), null);

  // Real ScBatch keys (\\x1e delimiter)
  const realKeyA = stockCountLineKeyWithBatch({ sku: "31160011", batch: "LOT26A" }, true);
  const realKeyB = stockCountLineKeyWithBatch({ sku: "31160011", batch: "LOT26B" }, true);
  const realNoBatch = stockCountLineKeyWithBatch({ sku: "3111101" }, true);
  assert.equal(realKeyA, "31160011\u001eLOT26A");
  assert.equal(realKeyB, "31160011\u001eLOT26B");
  assert.equal(realNoBatch, "3111101\u001e__NO_BATCH__");

  const builtA = stockCountBuildLastScan(
    { sku: "31160011", batch: "LOT26A", qty: 1 },
    realKeyA,
    0,
    { mode: "scan", now: 8000 }
  );
  assert.equal(builtA.key, realKeyA);
  assert.equal(stockCountSyncLastScanOnEdit(builtA, realKeyB, 2, 5, { now: 9000 }), builtA);
  assert.equal(stockCountSyncLastScanOnVoid(builtA, realKeyB), builtA);
  const editedA = stockCountSyncLastScanOnEdit(builtA, realKeyA, 1, 4, { now: 9500 });
  assert.equal(editedA.key, realKeyA);
  assert.equal(editedA.newQty, 4);
  assert.equal(stockCountSyncLastScanOnVoid(editedA, realKeyA), null);
  const builtNB = stockCountBuildLastScan(
    { sku: "3111101", qty: 1 },
    realNoBatch,
    0,
    { mode: "scan", now: 9600 }
  );
  assert.equal(builtNB.key, realNoBatch);
  assert.equal(stockCountSyncLastScanOnVoid(builtNB, realNoBatch), null);
});

test("sc-spotlight: edit sync (increase, decrease, zero clear, mismatch, case-insensitive)", () => {
  const base = {
    key: "3111101",
    sku: "3111101",
    prevQty: 2,
    delta: 3,
    newQty: 5,
    scannedAt: 1000,
    mode: "key",
  };

  const up = stockCountSyncLastScanOnEdit(base, "3111101", 5, 8, { now: 2000 });
  assert.deepEqual(up, {
    key: "3111101",
    sku: "3111101",
    prevQty: 5,
    delta: 3,
    newQty: 8,
    scannedAt: 2000,
    mode: "edit",
  });

  const down = stockCountSyncLastScanOnEdit(base, "3111101", 5, 2, { now: 3000 });
  assert.deepEqual(down, {
    key: "3111101",
    sku: "3111101",
    prevQty: 5,
    delta: -3,
    newQty: 2,
    scannedAt: 3000,
    mode: "edit",
  });

  assert.equal(
    stockCountSyncLastScanOnEdit(base, "3111101", 5, 0, { now: 4000 }),
    null
  );
  assert.equal(
    stockCountSyncLastScanOnEdit(base, "OTHER", 1, 9, { now: 5000 }),
    base
  );

  const lc = stockCountSyncLastScanOnEdit(
    { ...base, key: "abc123" },
    "ABC123",
    5,
    7,
    { now: 6000 }
  );
  assert.equal(lc.key, "ABC123");
  assert.equal(lc.newQty, 7);
});

test("sc-spotlight: void sync clears only matching key", () => {
  const base = {
    key: "T3720002",
    sku: "T3720002",
    prevQty: 0,
    delta: 1,
    newQty: 1,
    scannedAt: 1000,
    mode: "scan",
  };
  assert.equal(stockCountSyncLastScanOnVoid(base, "OTHER"), base);
  assert.equal(stockCountSyncLastScanOnVoid(base, "t3720002"), null);
  assert.equal(stockCountSyncLastScanOnVoid(null, "T3720002"), null);
});

test("sc-spotlight: invalid key returns null", () => {
  assert.equal(stockCountBuildLastScan({ qty: 1 }, "   ", 0), null);
});

test("sc-spotlight: index.html wiring, persistence isolation, CSS, and camera preservation", () => {
  // In-memory state only — never persisted or loaded from localStorage
  assert.match(HTML, /lastScanSku:"",lastScan:null/);
  const persistFn = HTML.match(/function scPersist\([\s\S]*?\n\}/);
  const loadFn = HTML.match(/function scLoadStore\([\s\S]*?\n\}/);
  assert.ok(persistFn && loadFn);
  assert.doesNotMatch(persistFn[0], /lastScan/);
  assert.doesNotMatch(loadFn[0], /lastScan/);

  // scCommitCountRec checks key-mode early return BEFORE reading prevQty, then sets lastScan BEFORE scQueueLines
  const commitFn = HTML.match(/function scCommitCountRec\([\s\S]*?\n\}/);
  assert.ok(commitFn);
  const keyRetIdx = commitFn[0].indexOf('if(SC.mode==="key")');
  const prevIdx = commitFn[0].indexOf("var prevQty=scCountedOf(lineKey)");
  const setIdx = commitFn[0].indexOf("SC.lastScan=scBuildLastScan(");
  const queueIdx = commitFn[0].indexOf("scQueueLines([rec])");
  assert.ok(keyRetIdx > 0 && prevIdx > keyRetIdx && setIdx > prevIdx && queueIdx > setIdx);

  // scRenderStage commit reads prevQty and sets SC.lastScan BEFORE scQueueLines
  const stageFn = HTML.match(/function scRenderStage\([\s\S]*?\nfunction scLineHtml/);
  assert.ok(stageFn);
  const stPrev = stageFn[0].indexOf("var prevQty=scCountedOf(lineKey)");
  const stSet = stageFn[0].indexOf('SC.lastScan=scBuildLastScan(rec, lineKey, prevQty, {mode:"key"})');
  const stQueue = stageFn[0].indexOf("scQueueLines([rec])");
  assert.ok(stPrev > 0 && stSet > stPrev && stQueue > stSet);

  // scEditSku / scVoidSku sync SC.lastScan
  const editFn = HTML.match(/function scEditSku\([\s\S]*?\nfunction scVoidSku/);
  const voidFn = HTML.match(/function scVoidSku\([\s\S]*?\nfunction scRecountMs/);
  assert.ok(editFn && voidFn);
  assert.match(editFn[0], /scSyncLastScanOnEdit\(key,\s*n\.qty,\s*qty/);
  assert.match(voidFn[0], /scSyncLastScanOnVoid\(key\)/);

  // Remote sync isolation: SC.lastScan=null appears ONLY inside if(sessionChanged) in scSetSession
  const setSessFn = HTML.match(/function scSetSession\([\s\S]*?\nfunction scCountedOf/);
  assert.ok(setSessFn);
  assert.match(
    setSessFn[0],
    /if\(sessionChanged\)\{[\s\S]*?SC\.lastScan=null;[\s\S]*?\}/
  );
  const deltaFn = HTML.match(/function scDeltaPollTick\([\s\S]*?\n\/\*\* Set active session/);
  assert.ok(deltaFn);
  assert.doesNotMatch(deltaFn[0], /SC\.lastScan/);

  // Check mode switch clears SC.lastScan and hides #sc-spotlight
  assert.match(HTML, /if\(next==="check"\)\{[\s\S]*?SC\.lastScan=null;/);
  assert.match(HTML, /if\(spot&&checking\)\{\s*show\(spot,\s*false\);\s*spot\.innerHTML="";\s*\}/);

  // Batch check toggle clears SC.lastScan
  assert.match(HTML, /SC\.lastScan=null;\s*\n\s*scRebuildCountedMap\(\);/);

  // Action buttons wired to existing scEditSku / scOpenLineActionSheet (no new Undo button)
  const clickFn = HTML.match(/function scSpotlightClick\([\s\S]*?\n\}/);
  assert.ok(clickFn);
  assert.match(clickFn[0], /scEditSku\(sku\)/);
  assert.match(clickFn[0], /scOpenLineActionSheet\(sku\)/);
  assert.doesNotMatch(HTML, /sc-spot-undo/i);

  // Filtered-out note & DOM container
  assert.match(HTML, /id="sc-spotlight" class="sc-spotlight hidden"/);
  assert.match(HTML, /ซ่อนโดยตัวกรอง/);

  // DOM: below status banner, above location row
  assert.match(
    HTML,
    /id="sc-mode-banner"[\s\S]*?id="sc-spotlight"[\s\S]*?id="sc-loc-wrap"/
  );

  // CSS: hidden below 900px, Option A grid card, dark mode, reduced motion
  assert.match(HTML, /\.sc-spotlight\{display:none\}/);
  assert.match(HTML, /@media \(min-width:900px\)\{[\s\S]*?\.sc-spotlight\{display:block/);
  assert.match(HTML, /\.sc-spot-card\{display:grid;grid-template-columns:1fr auto/);
  assert.match(HTML, /\.sc-spot-card::before\{content:"";position:absolute;left:0/);
  assert.match(HTML, /html\[data-theme="dark"\] \.sc-spot-card\{/);
  assert.match(HTML, /@media \(prefers-reduced-motion:\s*reduce\)\{[\s\S]*?\.sc-spot-card\.is-flash/);

  // Camera-off box kept completely AS-IS
  assert.match(HTML, /#sc-scan-slot \.cam,body\.mode-count #sc-scan-slot \.cam\{margin:0;height:204px\}/);
});
