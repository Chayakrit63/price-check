import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  VERSION as CORE_VERSION,
  packingLineKey,
  applyPackingOps,
  packingShouldDeferServerBoxApply,
  packingSaveMetaMatch,
  packingSaveAlreadyApplied,
  packingBoxIsOpenStatus,
} from "../lib/catalog-core.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const HTML = readFileSync(join(ROOT, "index.html"), "utf8");

function extractFn(name, nextMarker) {
  const re = new RegExp(`function ${name}\\([\\s\\S]*?(?=${nextMarker})`);
  const m = HTML.match(re);
  assert.ok(m, `Expected function ${name} before ${nextMarker}`);
  return m[0];
}

test("packing-phase2-core: VERSION lockstep 20261226e", () => {
  assert.equal(CORE_VERSION, "20261226e");
  assert.match(HTML, /var APP_VER="20261226e";/);
});

test("C4 + H1: unconfirmed _sent ops defer pulls, error paths skip dirty pull, STALE_VERSION clears flush state first", () => {
  assert.equal(
    packingShouldDeferServerBoxApply({ hasUnconfirmedSentOps: true, source: "poll" }),
    true
  );
  assert.equal(
    packingShouldDeferServerBoxApply({ hasUnconfirmedSentOps: true, source: "realtime" }),
    true
  );
  assert.equal(
    packingShouldDeferServerBoxApply({ hasUnconfirmedSentOps: true, source: "flush" }),
    false
  );
  assert.equal(
    packingShouldDeferServerBoxApply({ hasUnconfirmedSentOps: true, source: "save" }),
    false
  );

  const flushFn = extractFn("pkFlushPackOps", "\\nfunction pkNormalizeServerBox");
  // Marks ops _sent locally, persists before POST, strips _sent on wire
  assert.match(flushFn, /var wireOps=ops\.map\([\s\S]*?delete c\._sent;/);
  assert.match(flushFn, /o\._sent=true;[\s\S]*?pkSaveOpsQueue\(\);[\s\S]*?ops:wireOps/);
  // Error and catch branches must NOT pull when pending ops remain
  assert.match(flushFn, /pkScheduleFlushBackoff\(boxNo\);\s*\n\s*pkUpdatePeerBanner\(\);\s*\n\s*if\(!pkPendingOpsCount\(boxNo\)\) pkFlushSupabaseSyncDirty\(\);/);
  assert.equal(
    (flushFn.match(/if\(!pkPendingOpsCount\(boxNo\)\) pkFlushSupabaseSyncDirty\(\);/g) || []).length,
    2
  );
  // Unknown API clears _sent flags
  assert.match(flushFn, /if\(pkPackAppendIsUnknown\(res\)\)\{\s*\n\s*pkClearSentFlags\(\);/);
  // H1: STALE_VERSION clears _sent and flush state BEFORE pkApplyServerBox
  const staleBlock = flushFn.match(/if\(res&&res\.error==="STALE_VERSION"\)\{[\s\S]*?throw PK_DELTA\.lastErr;/);
  assert.ok(staleBlock);
  const clearIdx = staleBlock[0].indexOf("pkClearFlushState();");
  const applyIdx = staleBlock[0].indexOf('pkApplyServerBox(curBox(), staleBox, true, "flush")');
  assert.ok(clearIdx > 0 && applyIdx > clearIdx, "pkClearFlushState must run before pkApplyServerBox on STALE_VERSION");
  assert.match(staleBlock[0], /pkClearSentFlags\(\);/);

  // pkFlushSupabaseSyncDirty guards pkSheetOpen and pkHasUnconfirmedSentOps
  const dirtyFn = extractFn("pkFlushSupabaseSyncDirty", "\\nfunction pkEnsureSupabaseRealtime");
  assert.match(dirtyFn, /if\(pkSaving\|\|PK_DELTA\.flushing\|\|pkSheetOpen\) return;/);
  assert.match(dirtyFn, /pkHasUnconfirmedSentOps\(cb\.boxNo\)/);
});

test("C5: Edited is closed; reopened boxes refuse delta enqueue/flush and warn without overwriting", () => {
  assert.equal(packingBoxIsOpenStatus("Edited"), false);
  assert.equal(packingBoxIsOpenStatus("edited"), false);
  assert.equal(packingBoxIsOpenStatus("Closed"), false);
  assert.equal(packingBoxIsOpenStatus("Open"), true);

  const enqueueFn = extractFn("pkEnqueueDelta", "\\n/\\*\\* Seed local excess");
  assert.match(enqueueFn, /if\(!b\|\|!b\.boxNo\|\|!line\|\|!deltaQty\|\|b\.reopened\) return null;/);

  const flushFn = extractFn("pkFlushPackOps", "\\nfunction pkNormalizeServerBox");
  assert.match(flushFn, /if\(draft&&draft\.reopened\) return Promise\.resolve\(null\);/);
  assert.doesNotMatch(flushFn, /draft\.reopened&&!opts\.force/);

  const doSaveFn = extractFn("pkDoSaveBox", "\\nfunction pkSaveBox");
  assert.match(doSaveFn, /var flushP=\(b\.boxNo&&!b\.reopened\)\?pkFlushPackOpsWithRetry\(b\.boxNo\):Promise\.resolve\(null\);/);
  assert.match(doSaveFn, /if\(!b\.reopened\)\{\s*\n\s*var still=pkPendingOpsCount\(b\.boxNo\);/);

  const applyFn = extractFn("pkApplyServerBox", "\\nfunction pkUpdatePeerBanner");
  assert.match(applyFn, /if\(b\.reopened&&src!=="save"&&!\(src==="edit"&&!b\.dirty\)\)\{/);
  assert.match(applyFn, /b\._reopenPeerWarn!==warnKey/);
});

test("H2: packingLineKey skips sku '-' / NIM and applyPackingOps accumulates duplicate baseLines", () => {
  assert.equal(packingLineKey({ sku: "-", ean: "8850001", flag: "NOT IN MASTER" }), "N:8850001");
  assert.equal(packingLineKey({ sku: "-", ean: "8850002" }), "N:8850002");
  assert.equal(packingLineKey({ k: "S:-", sku: "-", ean: "8850003" }), "N:8850003");
  assert.equal(packingLineKey({ sku: " A1 ", flag: "" }), "S:A1");

  // 2 NIM rows with sku:"-" and different EANs must stay separate; 2 rows normalizing to same key must sum
  const merged = applyPackingOps(
    [
      { sku: "-", ean: "8850001", desc: "NIM 1", flag: "NOT IN MASTER", boxSeq: 1, qty: 2 },
      { sku: "-", ean: "8850002", desc: "NIM 2", flag: "NOT IN MASTER", boxSeq: 1, qty: 4 },
      { sku: "A1", ean: "", desc: "Item A", boxSeq: 1, qty: 2 },
      { sku: " a1 ", ean: "999", desc: "", boxSeq: 1, qty: 3 },
    ],
    []
  );
  const byKey = Object.fromEntries(merged.lines.map((l) => [`${l.k}|${l.boxSeq}`, l.qty]));
  assert.deepEqual(byKey, {
    "N:8850001|1": 2,
    "N:8850002|1": 4,
    "S:A1|1": 5,
  });
  const a1 = merged.lines.find((l) => l.k === "S:A1");
  assert.equal(a1.ean, "999");
  assert.equal(a1.desc, "Item A");

  // pkAdd and pkPick trim sku
  const pkAddFn = extractFn("pkAdd", "\\nfunction pkAddUnknown");
  assert.match(pkAddFn, /var skuClean=String\(row\.sku\|\|""\)\.trim\(\);/);
  assert.match(pkAddFn, /var k="S:"\+skuClean\.toUpperCase\(\);/);
  assert.match(pkAddFn, /sku:skuClean,/);

  const pkPickFn = extractFn("pkPick", "\\nfunction pkUnknown");
  assert.match(pkPickFn, /var rSku=String\(r\.sku\|\|""\)\.trim\(\)\.toUpperCase\(\);/);
});

test("H3: defer on saving/sheetOpen, recompute boxCount in trySave, re-review on flushP peer changes", () => {
  assert.equal(packingShouldDeferServerBoxApply({ saving: true, source: "poll" }), true);
  assert.equal(packingShouldDeferServerBoxApply({ saving: true, source: "" }), true);
  assert.equal(packingShouldDeferServerBoxApply({ saving: true, source: "flush" }), false);
  assert.equal(packingShouldDeferServerBoxApply({ saving: true, source: "save" }), false);

  assert.equal(packingShouldDeferServerBoxApply({ sheetOpen: true, source: "poll" }), true);
  assert.equal(packingShouldDeferServerBoxApply({ sheetOpen: true, source: "flush" }), true);
  assert.equal(packingShouldDeferServerBoxApply({ sheetOpen: true, source: "edit" }), false);
  assert.equal(packingShouldDeferServerBoxApply({ sheetOpen: true, source: "save" }), false);

  const applyFn = extractFn("pkApplyServerBox", "\\nfunction pkUpdatePeerBanner");
  assert.match(applyFn, /saving: !!pkSaving/);
  assert.match(applyFn, /sheetOpen: !!pkSheetOpen/);
  assert.match(applyFn, /hasUnconfirmedSentOps: hasSent/);

  const doSaveFn = extractFn("pkDoSaveBox", "\\nfunction pkSaveBox");
  assert.match(doSaveFn, /var preFlushLines=\(b\.lines\|\|\[\]\)\.map/);
  assert.match(doSaveFn, /function trySave\(\)\{[\s\S]*?var n=boxCountOf\(b\);/);
  assert.match(doSaveFn, /pkApplyServerBox\(b, svBox, true, "save"\);/);
  assert.match(doSaveFn, /packingSaveLinesMatch\(preFlushLines, b\.lines\|\|\[\]\)/);
  assert.match(doSaveFn, /if\(needReReview\)\{[\s\S]*?pkConfirmSummary\(/);

  const closeSheetFn = extractFn("closeSheet", "\\nfunction pkPick");
  assert.match(closeSheetFn, /if\(resume\)\{\s*pkAfter\(\);\s*pkFlushSupabaseSyncDirty\(\);\s*\}/);
});

test("H4: pkApplyServerBox handles deleted/cancelled & open->closed transitions; pkEditBox & pkOpenView sync", () => {
  const applyFn = extractFn("pkApplyServerBox", "\\nfunction pkUpdatePeerBanner");
  assert.match(applyFn, /srvSt==="deleted"\|\|srvSt==="cancelled"\|\|srvSt==="canceled"/);
  assert.match(applyFn, /pkAbortBoxSync\(b\);/);
  assert.match(applyFn, /var transitionedToClosed=!b\.reopened&&isSrvClosed;/);
  assert.match(applyFn, /if\(transitionedToClosed\) b\.reopened=true;/);
  // Pending ops read BEFORE dropping ops on Open->Closed transition
  const pendIdx = applyFn.indexOf("var pendingRaw=keepPending?pkPendingOpsFor(b.boxNo):[];");
  const dropIdx = applyFn.indexOf("if(transitionedToClosed&&b.boxNo){\n    pkCancelFlushTimer(b.boxNo);\n    pkDropOpsForBox(b.boxNo);");
  assert.ok(pendIdx > 0 && dropIdx > pendIdx, "must read pendingRaw before dropping ops on Open->Closed");
  assert.match(applyFn, /if\(!b\.headerDirty\)\{[\s\S]*?if\(serverBox\[hk\]!==undefined\) b\[hk\]=serverBox\[hk\]\|\|"";/);

  const openViewFn = extractFn("pkOpenView", "\\nfunction kvRow");
  assert.match(openViewFn, /var vBox=pkNormalizeServerBox\(res\)\|\|\(res&&res\.box\)\|\|null;/);
  assert.match(openViewFn, /pkViewBox=normalizeDoc\(vBox\);/);

  const editBoxFn = extractFn("pkEditBox", "\\n/\\* ---------- label");
  assert.match(editBoxFn, /if\(!PK\.drafts\[d\.id\]\) return;/);
  assert.match(editBoxFn, /if\(bStRaw\) d\.status=bStRaw;/);
  assert.match(editBoxFn, /if\(bIsClosed\)\{[\s\S]*?d\.reopened=true;/);
  assert.match(editBoxFn, /if\(boxCountOf\(b\)>boxCountOf\(d\)\) d\.boxCount=boxCountOf\(b\);/);
  assert.match(editBoxFn, /if\(!d\.headerDirty\)\{/);
  assert.doesNotMatch(editBoxFn, /d\.rev=b\.rev/);
});

test("H5: packingSaveAlreadyApplied & packingSaveMetaMatch strict checks + 60-char NIM key parity", () => {
  const lines = [{ k: "S:A", sku: "A", qty: 5, boxSeq: 1 }];
  const baseLocal = {
    boxNo: "PK-1",
    rev: 5,
    from: "POS 3044",
    shipTo: "WH",
    refNo: "GRF-1",
    packedBy: "Ann",
    note: "note 1",
    boxCount: 2,
    lines,
  };
  const baseServer = {
    boxNo: "PK-1",
    status: "Closed",
    rev: 6,
    from: "pos 3044",
    shipTo: "wh",
    refNo: "GRF-1",
    packedBy: "Ann",
    note: "note 1",
    boxCount: 2,
    lines,
  };
  assert.equal(packingSaveMetaMatch(baseLocal, baseServer), true);
  for (const [k, v] of [
    ["refNo", "GRF-2"],
    ["packedBy", "Bob"],
    ["note", "changed"],
    ["boxCount", 3],
  ]) {
    assert.equal(
      packingSaveMetaMatch({ ...baseLocal, [k]: v }, baseServer),
      false,
      `meta mismatch expected for ${k}`
    );
  }

  // Open status must NEVER return true even with rev > expected
  assert.equal(
    packingSaveAlreadyApplied(baseLocal, { ...baseServer, status: "Open", rev: 9 }),
    false
  );
  // Draft / empty status must NEVER return true
  assert.equal(
    packingSaveAlreadyApplied(baseLocal, { ...baseServer, status: "" }),
    false
  );
  // Reopened box with same rev (no rev bump) must return false
  assert.equal(
    packingSaveAlreadyApplied({ ...baseLocal, reopened: true }, { ...baseServer, rev: 5 }),
    false
  );
  // Reopened box with missing rev must return false
  assert.equal(
    packingSaveAlreadyApplied({ ...baseLocal, reopened: true }, { ...baseServer, rev: undefined }),
    false
  );
  // Reopened box with rev bump and Edited status + matching meta/lines returns true
  assert.equal(
    packingSaveAlreadyApplied({ ...baseLocal, reopened: true }, { ...baseServer, status: "Edited", rev: 6 }),
    true
  );
  // Normal Open box now Closed with matching meta/lines returns true
  assert.equal(packingSaveAlreadyApplied(baseLocal, baseServer), true);

  // 75-char NIM code produces identical key after slicing to 60 chars
  const longCode = "QR-" + "1234567890".repeat(8); // 83 chars
  const ean60 = longCode.trim().slice(0, 60);
  const localKey = "N:" + ean60.replace(/\s+/g, "").toUpperCase();
  assert.equal(packingLineKey({ sku: "", ean: ean60, flag: "NOT IN MASTER" }), localKey);

  const addUnkFn = extractFn("pkAddUnknown", "\\n/\\* scanned");
  assert.match(addUnkFn, /var ean60=String\(code\|\|""\)\.trim\(\)\.slice\(0,60\);/);
  assert.match(addUnkFn, /var k="N:"\+\(norm\(ean60\)\|\|norm\(desc\)\)\.toUpperCase\(\);/);

  const scanFn = extractFn("pkScan", "\\n/\\* resume");
  assert.match(scanFn, /var nimCode60=String\(code\|\|""\)\.trim\(\)\.slice\(0,60\);/);
  assert.match(scanFn, /var nl=findLine\(b,"N:"\+norm\(nimCode60\)\.toUpperCase\(\)\);/);
});
