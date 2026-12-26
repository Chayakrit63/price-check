import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  VERSION as CORE_VERSION,
  packingUndoResult,
  packingDeleteEmptyBoxDeltas,
  applyPackingOps,
  packingSavePayloadFingerprint,
  packingInvalidateSaveId,
  packingResolveSaveId,
} from "../lib/catalog-core.mjs";
import {
  VERSION as WEDGE_VERSION,
  pkPackWedgeScanReady,
} from "../lib/sc-scan-wedge.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const HTML = readFileSync(join(ROOT, "index.html"), "utf8");

function extractFn(name, nextMarker) {
  const re = new RegExp(`function ${name}\\([\\s\\S]*?(?=${nextMarker})`);
  const m = HTML.match(re);
  assert.ok(m, `Expected function ${name} before ${nextMarker}`);
  return m[0];
}

test("packing-phase1-guards: VERSION lockstep 20261226d", () => {
  assert.equal(CORE_VERSION, "20261226d");
  assert.equal(WEDGE_VERSION, "20261226d");
  assert.match(HTML, /var APP_VER="20261226d";/);
});

test("C1: packingSavePayloadFingerprint is order-independent and detects all save payload changes", () => {
  const base = {
    boxNo: "PK-261226-001",
    from: "POS 3044",
    shipTo: "WH",
    refNo: "GRF-1",
    packedBy: "Ann",
    note: "ok",
    boxCount: 2,
    lines: [
      { k: "S:A", sku: "A", ean: "111", desc: "Item A", brand: "B1", flag: "", boxSeq: 1, qty: 2 },
      { k: "S:B", sku: "B", ean: "222", desc: "Item B", brand: "B2", flag: "", boxSeq: 2, qty: 3 },
    ],
  };
  const reordered = {
    ...base,
    lines: [base.lines[1], base.lines[0]],
  };
  const fpBase = packingSavePayloadFingerprint(base);
  assert.ok(fpBase.length > 0);
  assert.equal(packingSavePayloadFingerprint(reordered), fpBase);

  // Qty change
  assert.notEqual(
    packingSavePayloadFingerprint({
      ...base,
      lines: [{ ...base.lines[0], qty: 3 }, base.lines[1]],
    }),
    fpBase
  );
  // New line added
  assert.notEqual(
    packingSavePayloadFingerprint({
      ...base,
      lines: [
        ...base.lines,
        { k: "S:C", sku: "C", ean: "333", desc: "Item C", brand: "B1", flag: "", boxSeq: 1, qty: 1 },
      ],
    }),
    fpBase
  );
  // boxSeq change
  assert.notEqual(
    packingSavePayloadFingerprint({
      ...base,
      lines: [{ ...base.lines[0], boxSeq: 2 }, base.lines[1]],
    }),
    fpBase
  );
  // boxCount change
  assert.notEqual(packingSavePayloadFingerprint({ ...base, boxCount: 3 }), fpBase);
  // Header edits
  for (const field of ["from", "shipTo", "refNo", "packedBy", "note"]) {
    assert.notEqual(
      packingSavePayloadFingerprint({ ...base, [field]: `${base[field]}-changed` }),
      fpBase,
      `fingerprint must change when ${field} changes`
    );
  }
  assert.equal(packingSavePayloadFingerprint(null), "");
});

test("C1: packingResolveSaveId reuses identical payload / legacy drafts and mints new id after mutation", () => {
  const box = {
    boxNo: "PK-1",
    from: "POS 3044",
    shipTo: "WH",
    refNo: "",
    packedBy: "Ann",
    note: "",
    boxCount: 1,
    lines: [{ k: "S:A", sku: "A", ean: "111", desc: "Item A", brand: "", flag: "", boxSeq: 1, qty: 5 }],
  };

  // First save attempt mints saveId + fingerprint
  const r1 = packingResolveSaveId(box, 1000, "r1");
  assert.equal(r1.saveId, "sv-1000-r1");
  assert.equal(r1.reused, false);
  box.saveId = r1.saveId;
  box.saveIdFp = r1.fingerprint;

  // Retry after timeout with identical payload reuses saveId (idempotency preserved)
  const r2 = packingResolveSaveId(box, 2000, "r2");
  assert.equal(r2.saveId, "sv-1000-r1");
  assert.equal(r2.reused, true);

  // Legacy draft with saveId but no saveIdFp reuses saveId
  const legacy = { ...box };
  delete legacy.saveIdFp;
  const rLegacy = packingResolveSaveId(legacy, 3000, "r3");
  assert.equal(rLegacy.saveId, "sv-1000-r1");
  assert.equal(rLegacy.reused, true);

  // Edited payload WITHOUT manual invalidation still mints a fresh saveId
  const edited = {
    ...box,
    lines: [
      { k: "S:A", sku: "A", ean: "111", desc: "Item A", brand: "", flag: "", boxSeq: 1, qty: 7 },
      { k: "S:B", sku: "B", ean: "222", desc: "Item B", brand: "", flag: "", boxSeq: 1, qty: 3 },
    ],
  };
  const r3 = packingResolveSaveId(edited, 4000, "r4");
  assert.equal(r3.saveId, "sv-4000-r4");
  assert.equal(r3.reused, false);
  assert.notEqual(r3.fingerprint, r1.fingerprint);

  // Explicit invalidation clears both saveId and saveIdFp
  packingInvalidateSaveId(box);
  assert.equal("saveId" in box, false);
  assert.equal("saveIdFp" in box, false);
  const r4 = packingResolveSaveId(box, 5000, "r5");
  assert.equal(r4.saveId, "sv-5000-r5");
  assert.equal(r4.reused, false);
});

test("C1: index.html invalidates saveId across all mutation sites, peer merge, and resolves after flushP", () => {
  const sites = [
    ["pkUndoLastAdd", "\\nfunction pkUpdateBoxBanner"],
    ["pkFormSubmit", "\\nfunction pkReserve"],
    ["pkHeroAdjust", "\\nfunction pkJumpToStageLine"],
    ["pkAddBox", "\\nfunction pkDeleteEmptyBox"],
    ["pkDeleteEmptyBox", "\\nfunction pkMoveLine"],
    ["pkMoveLine", "\\nfunction pkRenderLines"],
    ["pkLineEvent", "\\nfunction matchedEan"],
    ["pkAdd", "\\nfunction pkAddUnknown"],
    ["pkAddUnknown", "\\n/\\* scanned"],
    ["pkScan", "\\n/\\* resume"],
  ];
  for (const [name, next] of sites) {
    assert.match(extractFn(name, next), /pkInvalidateSaveId\(/, `${name} must invalidate saveId`);
  }

  const applyServerFn = extractFn("pkApplyServerBox", "\\nfunction pkUpdatePeerBanner");
  assert.match(applyServerFn, /var prevSaveFp=b\.saveId\?pkSavePayloadFingerprint\(b\):"";/);
  assert.match(applyServerFn, /if\(b\.saveId&&pkSavePayloadFingerprint\(b\)!==prevSaveFp\) pkInvalidateSaveId\(b\);/);

  const doSaveFn = extractFn("pkDoSaveBox", "\\nfunction pkSaveBox");
  assert.match(doSaveFn, /function ensureSaveIdForBox\(\)/);
  assert.match(doSaveFn, /packingResolveSaveId\(b\)/);
  assert.match(doSaveFn, /ensureSaveIdForBox\(\);\s*\n\s*return trySave\(\);/);
  assert.match(doSaveFn, /function finishOk\(res\)\{\s*\n\s*pkInvalidateSaveId\(b\);/);
});

test("C2 + M1: pkPackWedgeScanReady rejects saving:true and index.html locks mutations & modal scans", () => {
  assert.equal(
    pkPackWedgeScanReady({
      mode: "pack",
      pkView: "box",
      hasCurBox: true,
      sheetOpen: false,
      modalOpen: false,
      saving: true,
    }),
    false
  );
  assert.equal(
    pkPackWedgeScanReady({
      mode: "pack",
      pkView: "box",
      hasCurBox: true,
      sheetOpen: false,
      modalOpen: false,
      saving: false,
    }),
    true
  );

  const guarded = [
    ["pkScan", "\\n/\\* resume"],
    ["pkAdd", "\\nfunction pkAddUnknown"],
    ["pkAddUnknown", "\\n/\\* scanned"],
    ["pkLineEvent", "\\nfunction matchedEan"],
    ["pkHeroAdjust", "\\nfunction pkJumpToStageLine"],
    ["pkUndoLastAdd", "\\nfunction pkUpdateBoxBanner"],
    ["pkMoveLine", "\\nfunction pkRenderLines"],
    ["pkAddBox", "\\nfunction pkDeleteEmptyBox"],
    ["pkDeleteEmptyBox", "\\nfunction pkMoveLine"],
    ["pkDiscard", "\\n\\}\\s*\\n/\\* ---------- view|\\n\\n/\\* ---------- view"],
    ["pkBackToMain", "\\nfunction pkEnterBoxHist"],
    ["pkNewForm", "\\nfunction pkHeader"],
  ];
  for (const [name, next] of guarded) {
    const fn =
      name === "pkDiscard"
        ? extractFn("pkDiscard", "\\n/\\* ---------- view")
        : extractFn(name, next);
    assert.match(fn, /pkGuardNotSaving\(\)/, `${name} must guard pkSaving`);
  }

  // Wedge and camera guards
  const wedgeReadyFn = extractFn("pkPackWedgeScanReady", "\\nfunction scUpdateScanHint");
  assert.match(wedgeReadyFn, /saving:!!pkSaving/);
  assert.match(wedgeReadyFn, /&&!pkSaving/);

  const camFn = extractFn("onScanFromCam", "\\nfunction onScan\\(");
  assert.match(camFn, /if\(MODE==="pack"&&pkGuardNotSaving\(\)\) return;/);

  // pkLineEvent restores DOM .qi / .ln-mv values when blocked during save
  const lineEvFn = extractFn("pkLineEvent", "\\nfunction matchedEan");
  assert.match(lineEvFn, /t0\.classList\.contains\("qi"\)/);
  assert.match(lineEvFn, /t0\.value=l0\.qty;/);
  assert.match(lineEvFn, /t0\.classList\.contains\("ln-mv"\)/);

  // M1: openSheet blurs #q for Packing too, and searchManual blocks open sheet/modal and pkSaving
  const openSheetFn = extractFn("openSheet", "\\nfunction closeSheet");
  assert.match(openSheetFn, /if\(\(MODE==="count"&&SC\.view==="work"\)\|\|MODE==="pack"\)/);

  const searchManualFn = extractFn("searchManual", "\\nfunction ");
  assert.match(searchManualFn, /if\(MODE==="pack"\)\{/);
  assert.match(searchManualFn, /if\(pkGuardNotSaving\(\)\)/);
  assert.match(searchManualFn, /if\(pkSheetOpen\|\|pkAnyModalOpen\(\)\)/);
});

test("C6: pkDeleteDraft discards reopened edit drafts locally without calling deletebox or dropLocalBox", () => {
  const fn = extractFn("pkDeleteDraft", "\\nfunction pkRefreshList");
  assert.match(fn, /var isReopened=!!b\.reopened;/);
  assert.match(fn, /ข้อมูลเดิมในระบบจะไม่เปลี่ยน/);
  assert.match(fn, /if\(b\.boxNo&&!isReopened\) dropLocalBox\(b\.boxNo\);/);
  assert.match(fn, /if\(isReopened\)\{\s*\n\s*done\(\);\s*\n\s*return;\s*\n\s*\}\s*\n\s*if\(b\.boxNo\)\{/);
});

test("C7: packingUndoResult subtracts addedQty even with created=true; pkUndoLastAdd & pkMoveLine wired", () => {
  assert.deepEqual(packingUndoResult(6, 1, true), { remove: false, nextQty: 5 });
  assert.deepEqual(packingUndoResult(1, 1, true), { remove: true, nextQty: 0 });
  assert.deepEqual(packingUndoResult(2, 5, true), { remove: true, nextQty: 0 });
  assert.deepEqual(packingUndoResult(5, 2, false), { remove: false, nextQty: 3 });

  const undoFn = extractFn("pkUndoLastAdd", "\\nfunction pkUpdateBoxBanner");
  assert.doesNotMatch(undoFn, /res\.remove\|\|u\.created/);
  assert.doesNotMatch(undoFn, /!!u\.created/);
  assert.match(undoFn, /if\(res\.remove\)\{/);

  const moveFn = extractFn("pkMoveLine", "\\nfunction pkRenderLines");
  assert.match(moveFn, /pkClearUndoIfMatching\(b\.id,\s*snap\.k,\s*from\);/);
  assert.match(moveFn, /pkClearUndoIfMatching\(b\.id,\s*snap\.k,\s*to\);/);
});

test("C3: packingDeleteEmptyBoxDeltas shifts unsorted boxes in ascending order and conserves qty on server", () => {
  // Server has Box 1 empty, Box 2: A=2, Box 3: A=5 + NOT IN MASTER=1 (passed unsorted)
  const serverLines = [
    { k: "S:A", sku: "A", ean: "111", desc: "Item A", brand: "B", flag: "", boxSeq: 3, qty: 5 },
    { k: "N:999", sku: "", ean: "999", desc: "Unknown", brand: "", flag: "NOT IN MASTER", boxSeq: 3, qty: 1 },
    { k: "S:A", sku: "A", ean: "111", desc: "Item A", brand: "B", flag: "", boxSeq: 2, qty: 2 },
    { k: "S:Z", sku: "Z", ean: "000", desc: "Zero", brand: "", flag: "", boxSeq: 2, qty: 0 },
  ];

  const shifts = packingDeleteEmptyBoxDeltas(serverLines, 1);
  // 3 positive lines above box 1 -> 6 ops (3 pairs), ascending by original boxSeq
  assert.equal(shifts.length, 6);
  assert.deepEqual(
    shifts.map((s) => [s.line.k, s.line.boxSeq, s.deltaQty]),
    [
      ["S:A", 2, -2],
      ["S:A", 1, 2],
      ["S:A", 3, -5],
      ["S:A", 2, 5],
      ["N:999", 3, -1],
      ["N:999", 2, 1],
    ]
  );

  // Round-trip through applyPackingOps: server matches shifted local state exactly
  const ops = shifts.map((s, i) => ({
    opId: "op-" + i,
    ...s.line,
    lineKey: s.line.k,
    deltaQty: s.deltaQty,
  }));
  const afterDelete = applyPackingOps(serverLines, ops);
  const byKey = Object.fromEntries(
    afterDelete.lines.map((l) => [`${l.k}|${l.boxSeq}`, l.qty])
  );
  assert.deepEqual(byKey, {
    "S:A|1": 2,
    "S:A|2": 5,
    "N:999|2": 1,
  });

  // Subsequent delete of A=5 in shifted Box 2 leaves ONLY Box 1 A=2 and Box 2 NIM=1
  const afterRemove = applyPackingOps(afterDelete.lines, [
    { opId: "op-del", k: "S:A", lineKey: "S:A", sku: "A", boxSeq: 2, deltaQty: -5 },
  ]);
  const byKeyAfter = Object.fromEntries(
    afterRemove.lines.map((l) => [`${l.k}|${l.boxSeq}`, l.qty])
  );
  assert.deepEqual(byKeyAfter, {
    "S:A|1": 2,
    "N:999|2": 1,
  });

  // Deleting middle empty box 2 keeps box 1 untouched and shifts box 3 -> box 2
  const midLines = [
    { k: "S:X", sku: "X", boxSeq: 1, qty: 4 },
    { k: "S:Y", sku: "Y", boxSeq: 3, qty: 7 },
  ];
  const midShifts = packingDeleteEmptyBoxDeltas(midLines, 2);
  assert.deepEqual(
    midShifts.map((s) => [s.line.k, s.line.boxSeq, s.deltaQty]),
    [
      ["S:Y", 3, -7],
      ["S:Y", 2, 7],
    ]
  );

  // index.html wiring
  const delEmptyFn = extractFn("pkDeleteEmptyBox", "\\nfunction pkMoveLine");
  assert.match(delEmptyFn, /packingDeleteEmptyBoxDeltas\(b\.lines\|\|\[\],\s*k\)/);
  assert.match(delEmptyFn, /shifts\.forEach\(function\(s\)\{\s*pkEnqueueDelta\(b,\s*s\.line,\s*s\.deltaQty\);\s*\}\);/);
  assert.match(delEmptyFn, /if\(pkUndo&&pkUndo\.boxId===b\.id&&\(Number\(pkUndo\.boxSeq\)\|\|1\)>=k\) pkHideSnackbar\(\);/);
  assert.match(delEmptyFn, /b\.headerDirty=true;/);
  assert.match(delEmptyFn, /pkInvalidateSaveId\(b\);/);
});
