import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  VERSION,
  PACKING_SCAN_STAGE_MAX_HISTORY,
  PACKING_SCAN_DUP_WINDOW_MS,
  packingScanStageCreate,
  packingScanStageFormatGapSec,
  packingScanStageRecord,
  packingScanStageMarkUndone,
  packingScanStageActivePair,
  packingScanStageShiftBoxSeqAfterDelete,
} from "../lib/catalog-core.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const HTML = readFileSync(join(ROOT, "index.html"), "utf8");

test("pk-scan-stage: CatalogCore VERSION lockstep 20261226c", () => {
  assert.equal(VERSION, "20261226c");
  assert.equal(PACKING_SCAN_STAGE_MAX_HISTORY, 5);
  assert.equal(PACKING_SCAN_DUP_WINDOW_MS, 3000);
});

test("packingScanStageRecord: first scan, rapid dup streak (<=3s), >3s reset, cross-boxSeq isolation", () => {
  let stage = packingScanStageCreate("box-1");
  assert.deepEqual(packingScanStageActivePair(stage), {
    latest: null,
    previous: null,
  });

  // 1st scan
  let r1 = packingScanStageRecord(stage, {
    boxId: "box-1",
    scannedAt: 10000,
    key: "s:sku1",
    sku: "SKU1",
    ean: "8850000000001",
    brand: "BRAND",
    desc: "Item One",
    group: "Stock",
    prevQty: 0,
    delta: 1,
    newQty: 1,
    boxSeq: 1,
  });
  stage = r1.stage;
  assert.equal(r1.entry.seq, 1);
  assert.equal(r1.entry.key, "S:SKU1");
  assert.equal(r1.entry.isDup, false);
  assert.equal(r1.entry.dupCount, 1);
  assert.equal(r1.entry.dupGapMs, null);
  assert.equal(stage.flashSeq, 1);

  // 2nd rapid repeat within 3.0s (800ms) -> dup x2
  let r2 = packingScanStageRecord(stage, {
    boxId: "box-1",
    scannedAt: 10800,
    key: "S:SKU1",
    sku: "SKU1",
    prevQty: 1,
    delta: 1,
    newQty: 2,
    boxSeq: 1,
  });
  stage = r2.stage;
  assert.equal(r2.entry.seq, 2);
  assert.equal(r2.entry.isDup, true);
  assert.equal(r2.entry.dupCount, 2);
  assert.equal(r2.entry.dupGapMs, 800);
  assert.equal(stage.flashSeq, 2);

  // 3rd rapid repeat within 3.0s (exactly 3000ms boundary) -> dup x3
  let r3 = packingScanStageRecord(stage, {
    boxId: "box-1",
    scannedAt: 13800,
    key: "S:SKU1",
    sku: "SKU1",
    prevQty: 2,
    delta: 1,
    newQty: 3,
    boxSeq: 1,
  });
  stage = r3.stage;
  assert.equal(r3.entry.isDup, true);
  assert.equal(r3.entry.dupCount, 3);
  assert.equal(r3.entry.dupGapMs, 3000);

  // 4th repeat AFTER 3.0s (3001ms) -> NOT dup, streak resets
  let r4 = packingScanStageRecord(stage, {
    boxId: "box-1",
    scannedAt: 16801,
    key: "S:SKU1",
    sku: "SKU1",
    prevQty: 3,
    delta: 1,
    newQty: 4,
    boxSeq: 1,
  });
  stage = r4.stage;
  assert.equal(r4.entry.isDup, false);
  assert.equal(r4.entry.dupCount, 1);
  assert.equal(r4.entry.dupGapMs, null);

  // Same key within 3.0s in DIFFERENT boxSeq -> NOT dup
  let r5 = packingScanStageRecord(stage, {
    boxId: "box-1",
    scannedAt: 17200,
    key: "S:SKU1",
    sku: "SKU1",
    prevQty: 0,
    delta: 1,
    newQty: 1,
    boxSeq: 2,
  });
  stage = r5.stage;
  assert.equal(r5.entry.isDup, false);
  assert.equal(r5.entry.dupCount, 1);
  assert.equal(r5.entry.boxSeq, 2);

  // Different key resets streak
  let r6 = packingScanStageRecord(stage, {
    boxId: "box-1",
    scannedAt: 17500,
    key: "S:SKU2",
    sku: "SKU2",
    prevQty: 2,
    delta: 6,
    boxSeq: 2,
  });
  stage = r6.stage;
  assert.equal(r6.entry.isDup, false);
  assert.equal(r6.entry.prevQty, 2);
  assert.equal(r6.entry.delta, 6);
  assert.equal(r6.entry.newQty, 8);
  assert.equal(stage.history.length, 5);
  assert.deepEqual(
    stage.history.map((h) => h.seq),
    [6, 5, 4, 3, 2]
  );
});

test("packingScanStageRecord: NOT IN MASTER + box switch reset", () => {
  let stage = packingScanStageCreate("box-1");
  let r1 = packingScanStageRecord(stage, {
    boxId: "box-1",
    scannedAt: 1000,
    key: "N:9990001112223",
    sku: "",
    ean: "9990001112223",
    desc: "Sample Item",
    group: "NOT IN MASTER",
    prevQty: 0,
    delta: 1,
    newQty: 1,
    boxSeq: 1,
    notInMaster: true,
  });
  stage = r1.stage;
  assert.equal(r1.entry.notInMaster, true);
  assert.equal(r1.entry.sku, "");
  assert.equal(r1.entry.group, "NOT IN MASTER");

  // Different boxId resets cleanly to seq 1
  let r2 = packingScanStageRecord(stage, {
    boxId: "box-2",
    scannedAt: 1200,
    key: "N:9990001112223",
    ean: "9990001112223",
    desc: "Sample Item",
    group: "NOT IN MASTER",
    prevQty: 0,
    delta: 1,
    newQty: 1,
    boxSeq: 1,
    notInMaster: true,
  });
  assert.equal(r2.stage.boxId, "box-2");
  assert.equal(r2.stage.seq, 1);
  assert.equal(r2.stage.history.length, 1);
  assert.equal(r2.entry.isDup, false);
});

test("packingScanStageMarkUndone: promotes previous, keeps rail item, avoids false dup after undo", () => {
  let stage = packingScanStageCreate("box-1");
  stage = packingScanStageRecord(stage, {
    boxId: "box-1",
    scannedAt: 1000,
    key: "S:A",
    sku: "A",
    prevQty: 0,
    delta: 1,
    newQty: 1,
    boxSeq: 1,
  }).stage;
  stage = packingScanStageRecord(stage, {
    boxId: "box-1",
    scannedAt: 2000,
    key: "S:B",
    sku: "B",
    prevQty: 0,
    delta: 2,
    newQty: 2,
    boxSeq: 1,
  }).stage;
  const flashBeforeUndo = stage.flashSeq;

  const undone = packingScanStageMarkUndone(stage, { seq: 2 });
  assert.equal(undone.flashSeq, flashBeforeUndo);
  assert.equal(undone.history.length, 2);
  assert.equal(undone.history[0].undone, true);
  assert.equal(undone.history[1].undone, false);
  // Input stage not mutated
  assert.equal(stage.history[0].undone, false);

  const pair = packingScanStageActivePair(undone);
  assert.equal(pair.latest.seq, 1);
  assert.equal(pair.previous, null);

  // Scanning B again right after undoing B compares against active A -> NOT a false dup
  const rescanB = packingScanStageRecord(undone, {
    boxId: "box-1",
    scannedAt: 2500,
    key: "S:B",
    sku: "B",
    prevQty: 0,
    delta: 1,
    newQty: 1,
    boxSeq: 1,
  });
  assert.equal(rescanB.entry.isDup, false);
  assert.equal(rescanB.entry.dupCount, 1);

  // Single-item undo leaves empty active pair
  let single = packingScanStageCreate("box-s");
  single = packingScanStageRecord(single, {
    boxId: "box-s",
    scannedAt: 5000,
    key: "S:ONLY",
    sku: "ONLY",
    prevQty: 0,
    delta: 1,
    newQty: 1,
    boxSeq: 1,
  }).stage;
  single = packingScanStageMarkUndone(single, { key: "S:ONLY", boxSeq: 1 });
  assert.deepEqual(packingScanStageActivePair(single), {
    latest: null,
    previous: null,
  });
});

test("packingScanStageFormatGapSec & packingScanStageShiftBoxSeqAfterDelete", () => {
  assert.equal(packingScanStageFormatGapSec(0), "0.0");
  assert.equal(packingScanStageFormatGapSec(40), "0.1");
  assert.equal(packingScanStageFormatGapSec(820), "0.8");
  assert.equal(packingScanStageFormatGapSec(1540), "1.5");
  assert.equal(packingScanStageFormatGapSec(-5), "");
  assert.equal(packingScanStageFormatGapSec(NaN), "");

  let stage = packingScanStageCreate("box-m");
  stage = packingScanStageRecord(stage, {
    boxId: "box-m",
    scannedAt: 1000,
    key: "S:A",
    boxSeq: 1,
  }).stage;
  stage = packingScanStageRecord(stage, {
    boxId: "box-m",
    scannedAt: 2000,
    key: "S:B",
    boxSeq: 3,
  }).stage;
  const shifted = packingScanStageShiftBoxSeqAfterDelete(stage, 2);
  assert.equal(shifted.history[0].boxSeq, 2);
  assert.equal(shifted.history[1].boxSeq, 1);
  assert.equal(stage.history[0].boxSeq, 3);
});

test("index.html: Packing Laptop Scan Focus Stage structure, guards, and invariants", () => {
  // Unique static IDs
  assert.equal((HTML.match(/id="h-cam-tog"/g) || []).length, 1);
  assert.equal((HTML.match(/id="pk-scan-stage"/g) || []).length, 1);

  // Mobile-hidden defaults + desktop-only scoping
  assert.match(HTML, /\.pk-cam-tog-btn\{display:none\}/);
  assert.match(HTML, /\.pk-scan-stage\{display:none\}/);
  assert.match(
    HTML,
    /@media \(min-width:900px\)\{[\s\S]*?body\.mode-pack\.pk-box-open:not\(\.pk-cam-open\) #cam,\s*body\.mode-pack\.pk-box-open:not\(\.pk-cam-open\) #under-cam\{display:none!important\}/
  );
  assert.match(
    HTML,
    /body\.mode-pack\.pk-box-open #pk-soh-last\{display:none!important\}/
  );
  assert.match(
    HTML,
    /body\.mode-pack\.pk-box-open #pk-scan-stage\{\s*display:grid;/
  );

  // Dark mode + reduced motion + Stock Count camera untouched
  assert.match(HTML, /html\[data-theme="dark"\] \.pk-hero\{/);
  assert.match(HTML, /html\[data-theme="dark"\] \.pk-rail\{/);
  assert.match(
    HTML,
    /@media \(prefers-reduced-motion:\s*reduce\)\{[\s\S]*?\.pk-hero\.flash-ok/
  );
  assert.match(
    HTML,
    /#sc-scan-slot \.cam,body\.mode-count #sc-scan-slot \.cam\{margin:0;height:204px\}/
  );

  // Camera guards on all activation hooks
  const camWantedFn = HTML.match(/function camWanted\([\s\S]*?\n\}/);
  assert.ok(camWantedFn);
  assert.match(camWantedFn[0], /pkLaptopCamHidden\(\)/);

  const pkAfterFn = HTML.match(/function pkAfter\([\s\S]*?\n\}/);
  assert.ok(pkAfterFn);
  assert.match(pkAfterFn[0], /if\(pkLaptopCamHidden\(\)\) return;/);

  assert.match(
    HTML,
    /if\(MODE==="info"\|\|\(PKVIEW==="box"&&!pkLaptopCamHidden\(\)\)/
  );
  assert.match(HTML, /visibilitychange[\s\S]{0,360}!pkLaptopCamHidden\(\)/);
  assert.match(
    HTML,
    /function setCamUserOn\(on\)\{[\s\S]{0,360}!pkLaptopCamHidden\(\)/
  );

  // Snackbar UI auto-hide preserves pkUndo; explicit hide clears pkUndo
  const sbHideUiFn = HTML.match(/function pkHideSnackbarUi\([\s\S]*?\n\}/);
  const sbHideFn = HTML.match(/function pkHideSnackbar\([\s\S]*?\n\}/);
  const sbShowFn = HTML.match(/function pkShowSnackbar\([\s\S]*?\n\}/);
  assert.ok(sbHideUiFn && sbHideFn && sbShowFn);
  assert.doesNotMatch(sbHideUiFn[0], /pkUndo=/);
  assert.match(sbHideFn[0], /pkUndo=null;/);
  assert.match(sbShowFn[0], /setTimeout\(pkHideSnackbarUi,5000\)/);

  // All 3 add paths record into Scan Focus Stage and pass dup flag
  const pkAddFn = HTML.match(/function pkAdd\([\s\S]*?\nfunction pkAddUnknown/);
  const pkAddUnkFn = HTML.match(/function pkAddUnknown\([\s\S]*?\n\/\* scanned/);
  const pkScanFn = HTML.match(/function pkScan\([\s\S]*?\n\/\* resume/);
  assert.ok(pkAddFn && pkAddUnkFn && pkScanFn);
  assert.match(pkAddFn[0], /pkRecordScanStage\(/);
  assert.match(pkAddFn[0], /dup:camDup\|\|stageDup/);
  assert.match(pkAddUnkFn[0], /pkRecordScanStage\(/);
  assert.match(pkAddUnkFn[0], /dup:stageDup/);
  assert.match(pkScanFn[0], /pkRecordScanStage\(/);
  assert.match(pkScanFn[0], /dup:stageDupNl/);

  // Undo clears pkUndo BEFORE pkRenderBox so promoted item never shows stale undo button
  const undoFn = HTML.match(/function pkUndoLastAdd\([\s\S]*?\nfunction pkUpdateBoxBanner/);
  assert.ok(undoFn);
  assert.match(undoFn[0], /packingScanStageMarkUndone/);
  const hideIdx = undoFn[0].indexOf("pkHideSnackbar();");
  const renderIdx = undoFn[0].indexOf("pkRenderBox();");
  assert.ok(hideIdx > 0 && renderIdx > hideIdx);

  // In-memory only + peer sync isolation
  const persistFn = HTML.match(/function pkPersist\([\s\S]*?\n\}/);
  assert.ok(persistFn);
  assert.doesNotMatch(persistFn[0], /PK_SCAN_STAGE|pkLaptopCamOpen/);
  assert.doesNotMatch(HTML, /localStorage\.setItem\([^)]*PK_SCAN_STAGE/);

  const applyServerFn = HTML.match(/function pkApplyServerBox\([\s\S]*?\nfunction pkUpdatePeerBanner/);
  assert.ok(applyServerFn);
  assert.doesNotMatch(applyServerFn[0], /pkRecordScanStage|PK_SCAN_STAGE/);

  // Single-render flash safety: pkRenderBox delegates to pkRenderSohUi (never double-renders stage)
  const renderBoxFn = HTML.match(/function pkRenderBox\(\)\{[^\n]+\}/);
  const renderSohUiFn = HTML.match(/function pkRenderSohUi\(\)\{[\s\S]*?\n\}/);
  assert.ok(renderBoxFn && renderSohUiFn);
  assert.match(renderBoxFn[0], /pkRenderSohUi\(\)/);
  assert.doesNotMatch(renderBoxFn[0], /pkRenderScanStage\(/);
  assert.match(renderSohUiFn[0], /pkRenderScanStage\(\)/);

  // Undo guard checks addedQty match and live line existence
  const canUndoFn = HTML.match(/function pkCanUndoLatest\([\s\S]*?\n\}/);
  assert.ok(canUndoFn);
  assert.match(canUndoFn[0], /Number\(pkUndo\.addedQty\)===Number\(latest\.delta\)/);
  assert.match(canUndoFn[0], /findLine\(b,\s*latest\.key,\s*latest\.boxSeq\)/);
});
