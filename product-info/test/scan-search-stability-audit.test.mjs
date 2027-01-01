/**
 * TDD regression tests for Scan & Search Stability Fixes (Bugs #1, #4, #5, #6, #8):
 * - Bug #1: Stock Count camera freezes after closing Batch / Shared-EAN picker
 * - Bug #4: USB keyboard-wedge Prestige sticker QR (+ single-digit date / non-date tail & 35ms/char burst window)
 * - Bug #5: Root searchManual & product-info pickSug clearing SUGS before use
 * - Bug #6: catalog-core skuNumericLoose two-way short-digit false matches
 * - Bug #8: Camera stays dead after returning from background when MediaStreamTrack ended
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

import * as ScBatchMod from "../lib/sc-batch.mjs";
import { createCamController } from "../lib/cam-scan.mjs";
import * as CatalogCore from "../lib/catalog-core.mjs";
const { searchCatalog, barcodeIndexKeys } = CatalogCore;
import * as CamBarcode from "../lib/cam-barcode.mjs";
import ScScanWedge, {
  SC_WEDGE_BURST_GAP_MS,
  SC_WEDGE_BURST_MAX_MS,
  scWedgeBurstInitial,
  scWedgeBurstHandleKey,
  scWedgeBurstCommitText,
  scWedgeTerminatorCommit,
  scDocWedgeHandleEvent,
} from "../lib/sc-scan-wedge.mjs";
import ScScanCode, { normalizeScanCode } from "../lib/sc-scan-code.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKTREE = path.resolve(__dirname, "../..");
const PI_HTML = fs.readFileSync(path.join(WORKTREE, "product-info/index.html"), "utf8");
const ROOT_HTML = fs.readFileSync(path.join(WORKTREE, "index.html"), "utf8");
const CAM_SCAN_SRC = fs.readFileSync(path.join(WORKTREE, "product-info/lib/cam-scan.mjs"), "utf8");
const WORKER_SRC = fs.readFileSync(path.join(WORKTREE, "product-info/lib/cam-zxing-worker.mjs"), "utf8");

function extractFunction(src, name) {
  const sig = "function " + name + "(";
  const start = src.indexOf(sig);
  assert.ok(start >= 0, `expected ${sig} in source`);
  const bodyStart = src.indexOf("{", start);
  let depth = 0;
  let inStr = null;
  let esc = false;
  for (let i = bodyStart; i < src.length; i++) {
    const ch = src[i];
    if (inStr) {
      if (esc) {
        esc = false;
      } else if (ch === "\\") {
        esc = true;
      } else if (ch === inStr) {
        inStr = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      inStr = ch;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`unterminated function ${name}`);
}

function tick() {
  return new Promise((r) => setImmediate(r));
}

/* ============================ BUG #1 ============================ */

test("Bug #1: ScBatch.stockCountShouldResumeCamAfterSheet guards Stock Count camera resume", () => {
  const fn = ScBatchMod.stockCountShouldResumeCamAfterSheet;
  assert.equal(typeof fn, "function", "stockCountShouldResumeCamAfterSheet must be exported from lib/sc-batch.mjs");

  const base = {
    mode: "count",
    scView: "work",
    scWork: "count",
    camUserOn: true,
    camOk: true,
    camPaused: true,
    scanning: false,
    starting: false,
    pkSheetOpen: false,
    hasStage: false,
  };

  assert.equal(fn(base), true, "resumes when camPaused in Stock Count work/count with no sheet/stage");
  assert.equal(fn({ ...base, hasStage: true }), false, "must NOT resume when SC.stage (key-qty) is open");
  assert.equal(fn({ ...base, camPaused: false }), false, "must NOT resume when camera was not paused");
  assert.equal(fn({ ...base, camUserOn: false }), false, "must NOT resume when user turned camera off");
  assert.equal(fn({ ...base, camOk: false }), false, "must NOT resume when camera never started");
  assert.equal(fn({ ...base, pkSheetOpen: true }), false, "must NOT resume while another sheet is open");
  assert.equal(fn({ ...base, scanning: true }), false, "must NOT resume when already scanning");
  assert.equal(fn({ ...base, starting: true }), false, "must NOT resume while starting");
  assert.equal(fn({ ...base, mode: "pack" }), false, "must NOT trigger in Packing mode");
  assert.equal(fn({ ...base, scView: "list" }), false, "must NOT trigger outside work view");
  assert.equal(fn({ ...base, scWork: "rec" }), false, "must NOT trigger in reconcile tab");
});

test("Bug #1: closeSheet resumes camera across cancel / scPick / finishPick / backdrop, skips key-qty SC.stage, and keeps Packing pkAfter intact", async () => {
  const pkAfterSrc = extractFunction(PI_HTML, "pkAfter");
  const closeSheetSrc = extractFunction(PI_HTML, "closeSheet");
  assert.ok(/function scAfter\s*\(/.test(PI_HTML), "product-info/index.html must define scAfter()");
  const scAfterSrc = extractFunction(PI_HTML, "scAfter");

  // Packing pkAfter must keep its original MODE !== "pack" guard intact
  assert.match(pkAfterSrc, /if\(MODE!=="pack"\|\|PKVIEW!=="box"/, "pkAfter behavior must remain unchanged");

  function makeHarness(init) {
    const timers = [];
    const calls = { resumeCam: 0, flushDirty: 0, unlockScan: 0, refocus: 0 };
    const els = {
      sheet: { classList: { contains: () => false, remove: () => {}, toggle: () => {} } },
      "sh-x": { classList: { add: () => {} } },
      "sh-cancel": { textContent: "" },
      "sh-body": { innerHTML: "" },
      q: {},
    };
    const sandbox = {
      MODE: init.mode || "count",
      PKVIEW: init.pkView || "home",
      SC: { view: init.scView || "work", work: init.scWork || "count", stage: init.stage || null },
      pkSheetOpen: true,
      scanning: false,
      starting: false,
      camOk: true,
      camUserOn: init.camUserOn !== undefined ? init.camUserOn : true,
      camPaused: init.camPaused !== undefined ? init.camPaused : true,
      scScanLock: true,
      pkResumeAt: 0,
      document: { activeElement: null },
      window: { ScBatch: ScBatchMod.default },
      $: (id) => els[id] || null,
      show: () => {},
      scWedgeBufReset: () => {},
      scBatchPickerTeardown: () => {},
      scUnlockScan: () => { calls.unlockScan++; },
      refocusScScanInput: () => { calls.refocus++; },
      pkFlushSupabaseSyncDirty: () => { calls.flushDirty++; },
      pkLaptopCamHidden: () => false,
      syncCamState: () => {},
      resumeCam: () => { calls.resumeCam++; sandbox.scanning = true; sandbox.camPaused = false; },
      setTimeout: (fn, ms) => {
        const entry = { fn, ms, cleared: false };
        timers.push(entry);
        return entry;
      },
      clearTimeout: (id) => {
        if (id && typeof id === "object") id.cleared = true;
      },
      Date,
    };
    vm.createContext(sandbox);
    vm.runInContext(`${pkAfterSrc}\n${scAfterSrc}\n${closeSheetSrc}`, sandbox);
    return {
      sandbox,
      calls,
      flushTimers: () => {
        for (const t of timers) {
          if (!t.cleared) t.fn();
        }
      },
    };
  }

  // 1) closeSheet(false) — scBatchPickerCancel / scPick / finishPick (scan mode)
  {
    const h = makeHarness({ mode: "count", camPaused: true, stage: null });
    h.sandbox.closeSheet(false);
    h.flushTimers();
    assert.equal(h.calls.resumeCam, 1, "closeSheet(false) in count scan mode must resume camera");
  }

  // 2) closeSheet(true) — #sh-cancel / #sh-x / backdrop click
  {
    const h = makeHarness({ mode: "count", camPaused: true, stage: null });
    h.sandbox.closeSheet(true);
    h.flushTimers();
    assert.equal(h.calls.resumeCam, 1, "closeSheet(true) in count mode must resume camera");
  }

  // 3) finishPick in key-qty mode: closeSheet(false) runs immediately before SC.stage is set synchronously
  {
    const h = makeHarness({ mode: "count", camPaused: true, stage: null });
    h.sandbox.closeSheet(false);
    h.sandbox.SC.stage = { sku: "LE883300", qty: 1 }; // set synchronously by done(batch) -> scCommitCountRec
    h.flushTimers();
    assert.equal(h.calls.resumeCam, 0, "must NOT resume camera while SC.stage (key-qty) is open");
  }

  // 4) Packing mode unchanged: closeSheet(true) resumes via pkAfter, closeSheet(false) does not
  {
    const hTrue = makeHarness({ mode: "pack", pkView: "box", camPaused: true });
    hTrue.sandbox.closeSheet(true);
    hTrue.flushTimers();
    assert.equal(hTrue.calls.resumeCam, 1, "Packing closeSheet(true) still resumes via pkAfter");

    const hFalse = makeHarness({ mode: "pack", pkView: "box", camPaused: true });
    hFalse.sandbox.closeSheet(false);
    hFalse.flushTimers();
    assert.equal(hFalse.calls.resumeCam, 0, "Packing closeSheet(false) still does not auto-resume");
  }
});

/* ============================ BUG #8 ============================ */

function installCamDom(videoTrackProvider) {
  const nodes = {
    reader: { innerHTML: "" },
    "file-reader": { innerHTML: "" },
  };
  globalThis.document = {
    getElementById(id) {
      return nodes[id] || null;
    },
    createElement() {
      return { src: "", onload: null, onerror: null, style: {} };
    },
    head: { appendChild() {} },
    querySelector(sel) {
      if (sel === "#reader video") {
        return videoTrackProvider();
      }
      return null;
    },
  };
  globalThis.window = globalThis;
  return nodes;
}

function installMockScanner() {
  const state = { instances: [], pendingStarts: [] };
  function Html5Qrcode() {
    const inst = {
      running: false,
      paused: false,
      startCalls: 0,
      stopCalls: 0,
      pauseCalls: 0,
      resumeCalls: 0,
      cleared: false,
      start() {
        inst.startCalls++;
        inst.running = true;
        inst.paused = false;
        return Promise.resolve();
      },
      stop() {
        inst.stopCalls++;
        if (!inst.running) throw "Cannot stop, scanner is not running or paused.";
        inst.running = false;
        inst.paused = false;
        return Promise.resolve();
      },
      pause() {
        inst.pauseCalls++;
        inst.paused = true;
      },
      resume() {
        inst.resumeCalls++;
        inst.paused = false;
      },
      clear() {
        inst.cleared = true;
      },
      getRunningTrackCapabilities() {
        return {};
      },
      getRunningTrackSettings() {
        return {};
      },
    };
    state.instances.push(inst);
    return inst;
  }
  Html5Qrcode.getCameras = () => Promise.resolve([]);
  Html5Qrcode.SupportedFormats = {};
  globalThis.Html5Qrcode = Html5Qrcode;
  globalThis.window.Html5Qrcode = Html5Qrcode;
  return state;
}

test("Bug #8: visible + ended track restarts camera once (no duplicate restart); live track does not restart", async () => {
  let trackState = "live";
  let hasVideo = true;
  installCamDom(() =>
    hasVideo
      ? {
          readyState: 4,
          srcObject: {
            getVideoTracks: () => (trackState ? [{ readyState: trackState }] : []),
          },
        }
      : null
  );
  const mock = installMockScanner();
  const cam = createCamController({
    readerId: "reader",
    fileReaderId: "file-reader",
    getMode: () => "count",
    isEnabled: () => true,
    onHit: () => {},
    onLive: () => {},
    onError: () => {},
  });

  try {
    assert.equal(typeof cam.recoverOnVisible, "function", "cam controller must expose recoverOnVisible()");

    cam.start();
    for (let i = 0; i < 15; i++) await tick();
    assert.equal(cam.getState().scanning, true);
    assert.equal(mock.instances.length, 1);

    // Case A: visible with healthy live track -> MUST NOT restart
    const restartedLive = cam.recoverOnVisible();
    for (let i = 0; i < 10; i++) await tick();
    assert.equal(restartedLive, false, "live track must not restart");
    assert.equal(mock.instances.length, 1);
    assert.equal(mock.instances[0].stopCalls, 0);

    // Case B: OS killed track (readyState === "ended") -> stop + start exactly once, no duplicate on immediate second call
    trackState = "ended";
    const r1 = cam.recoverOnVisible();
    const r2 = cam.recoverOnVisible(); // back-to-back call while restarting/starting must be ignored
    assert.equal(r1, true, "ended track must trigger single restart");
    assert.equal(r2, false, "back-to-back recoverOnVisible must not trigger duplicate restart");

    // Simulate new stream coming back live on restart
    trackState = "live";
    for (let i = 0; i < 20; i++) await tick();
    assert.equal(mock.instances[0].stopCalls, 1, "old instance stopped exactly once");
    assert.equal(mock.instances.length, 2, "exactly one fresh scanner started");
    assert.equal(cam.getState().scanning, true);

    // Case C: missing video element / no tracks -> also recovers cleanly once
    hasVideo = false;
    const r3 = cam.recoverOnVisible();
    assert.equal(r3, true, "missing video track must trigger single restart");
    hasVideo = true;
    for (let i = 0; i < 20; i++) await tick();
    assert.equal(mock.instances[1].stopCalls, 1);
    assert.equal(mock.instances.length, 3);
    assert.equal(cam.getState().scanning, true);
  } finally {
    await cam.stop();
  }
});

test("Bug #8: recoverOnVisible does not interrupt an in-flight start()", async () => {
  installCamDom(() => null);
  let resolveStart;
  const instances = [];
  function Html5Qrcode() {
    const inst = {
      running: false,
      stopCalls: 0,
      start() {
        return new Promise((r) => {
          resolveStart = () => {
            inst.running = true;
            r();
          };
        });
      },
      stop() {
        inst.stopCalls++;
        inst.running = false;
        return Promise.resolve();
      },
      clear() {},
      getRunningTrackCapabilities() { return {}; },
      getRunningTrackSettings() { return {}; },
    };
    instances.push(inst);
    return inst;
  }
  Html5Qrcode.getCameras = () => Promise.resolve([]);
  Html5Qrcode.SupportedFormats = {};
  globalThis.Html5Qrcode = Html5Qrcode;
  globalThis.window.Html5Qrcode = Html5Qrcode;

  const cam = createCamController({
    readerId: "reader",
    fileReaderId: "file-reader",
    getMode: () => "info",
    isEnabled: () => true,
    onHit: () => {},
    onLive: () => {},
    onError: () => {},
  });

  try {
    assert.equal(typeof cam.recoverOnVisible, "function");
    cam.start();
    for (let i = 0; i < 10 && !resolveStart; i++) await tick();
    assert.equal(cam.getState().starting, true);
    assert.equal(cam.recoverOnVisible(), false, "must not restart while start() is already in flight");
    assert.equal(instances.length, 1);
    assert.equal(instances[0].stopCalls, 0);
    resolveStart();
    for (let i = 0; i < 10; i++) await tick();
    assert.equal(cam.getState().scanning, true);
  } finally {
    await cam.stop();
  }
});

test("Bug #8: paused camera resume() restarts when track ended, and resumes directly when track live", async () => {
  let trackState = "live";
  installCamDom(() => ({
    readyState: 4,
    srcObject: {
      getVideoTracks: () => [{ readyState: trackState }],
    },
  }));
  const mock = installMockScanner();
  const cam = createCamController({
    readerId: "reader",
    fileReaderId: "file-reader",
    getMode: () => "count",
    isEnabled: () => true,
    onHit: () => {},
    onLive: () => {},
    onError: () => {},
  });

  try {
    cam.start();
    for (let i = 0; i < 15; i++) await tick();
    assert.equal(mock.instances.length, 1);

    // Live pause -> resume uses scanner.resume() directly (fast path, no cold restart)
    cam.pause();
    cam.resume();
    assert.equal(mock.instances[0].resumeCalls, 1);
    assert.equal(mock.instances.length, 1);

    // Pause -> track dies in background -> resume must stop + start fresh instead of scanner.resume() on dead track
    cam.pause();
    trackState = "ended";
    cam.resume();
    trackState = "live";
    for (let i = 0; i < 20; i++) await tick();
    assert.equal(mock.instances[0].resumeCalls, 1, "must not call scanner.resume() on ended track");
    assert.equal(mock.instances[0].stopCalls, 1, "must stop dead scanner instance");
    assert.equal(mock.instances.length, 2, "must start fresh scanner instance");
    assert.equal(cam.getState().scanning, true);
  } finally {
    await cam.stop();
  }
});

test("Bug #8: visibilitychange in both HTML files recovers dead track on visible without touching hidden or loopTick", () => {
  const piVis = PI_HTML.match(/document\.addEventListener\("visibilitychange",function\(\)\{[\s\S]*?\}\);/)?.[0] || "";
  const rootVis = ROOT_HTML.match(/document\.addEventListener\("visibilitychange",function\(\)\{[\s\S]*?\}\);/)?.[0] || "";

  assert.match(piVis, /if\(document\.visibilityState!=="visible"\) return;/, "product-info must keep hidden early-return");
  assert.match(rootVis, /if\(document\.visibilityState!=="visible"\) return;/, "root index.html must keep hidden early-return");
  assert.match(piVis, /recoverOnVisible/, "product-info visibilitychange must recover dead track when visible");
  assert.match(rootVis, /recoverOnVisible/, "root index.html visibilitychange must recover dead track when visible");
  assert.match(piVis, /!decoding/, "product-info visibilitychange must not interrupt file-input photo decoding");
  assert.match(rootVis, /!decoding/, "root index.html visibilitychange must not interrupt file-input photo decoding");

  const loopTickSrc = extractFunction(CAM_SCAN_SRC, "loopTick");
  assert.doesNotMatch(loopTickSrc, /restartOnce|recoverOnVisible|\bstart\(/, "loopTick must NOT contain any restart loop");
});

/* =================== MANAGER REVIEW FIX TESTS =================== */

test("Review #1: every SC.stage=null path (mode switch & batch-check toggle) resumes paused camera via scAfter()", () => {
  const scAfterSrc = extractFunction(PI_HTML, "scAfter");
  const clearStageSrc = extractFunction(PI_HTML, "scClearStageOnModeChange");

  // 1) Exhaustive audit: every `SC.stage=null` assignment in product-info/index.html must schedule scAfter()
  const stageNullRe = /SC\.stage\s*=\s*null;/g;
  const matches = [];
  let m;
  while ((m = stageNullRe.exec(PI_HTML))) {
    matches.push({ idx: m.index, snippet: PI_HTML.slice(m.index, m.index + 420) });
  }
  assert.equal(matches.length, 4, "expected exactly 4 SC.stage=null sites in product-info/index.html");
  for (const site of matches) {
    assert.match(site.snippet, /scAfter\(\)/, `SC.stage=null block must call scAfter(): ${site.snippet.slice(0, 120)}`);
  }

  // 2) Execute extracted scClearStageOnModeChange() -> switching Scan/Key/Check after batch pick resumes camera
  const timers = [];
  let resumeCalls = 0;
  const sandbox = {
    MODE: "count",
    SC: { view: "work", work: "count", stage: { sku: "LE883300", qty: 1 } },
    camUserOn: true,
    camOk: true,
    camPaused: true,
    scanning: false,
    starting: false,
    pkSheetOpen: false,
    window: { ScBatch: ScBatchMod.default },
    $: () => ({}),
    show: () => {},
    scUnlockScan: () => {},
    syncCamState: () => {},
    resumeCam: () => {
      resumeCalls++;
      sandbox.scanning = true;
      sandbox.camPaused = false;
    },
    setTimeout: (fn, ms) => {
      const e = { fn, ms, cleared: false };
      timers.push(e);
      return e;
    },
    clearTimeout: (id) => {
      if (id && typeof id === "object") id.cleared = true;
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(`${scAfterSrc}\n${clearStageSrc}`, sandbox);
  sandbox.scClearStageOnModeChange();
  assert.equal(sandbox.SC.stage, null);
  for (const t of timers) if (!t.cleared) t.fn();
  assert.equal(resumeCalls, 1, "scClearStageOnModeChange must resume paused camera in count/work mode");

  // 3) Execute extracted scRenderBatchCheckUi() -> toggling batch-check ON while SC.stage open hides stage without crashing and resumes camera
  const batchUiSrc = extractFunction(PI_HTML, "scRenderBatchCheckUi");
  const timers2 = [];
  let resumeCalls2 = 0;
  let stageHidden = false;
  let changeHandler = null;
  const wrapEl = { classList: { toggle: () => {} } };
  const inpEl = {
    checked: false,
    _scBound: false,
    addEventListener: (ev, fn) => {
      if (ev === "change") changeHandler = fn;
    },
    blur: () => {},
  };
  const stgEl = { id: "sc-stage" };
  const sb2 = {
    MODE: "count",
    SC: {
      view: "work",
      work: "count",
      stage: { sku: "LE883300", qty: 1 },
      sess: { soh: [{ sku: "LE883300", batch: "LOT1" }], lines: [] },
      lastScan: { key: "LE883300" },
    },
    camUserOn: true,
    camOk: true,
    camPaused: true,
    scanning: false,
    starting: false,
    pkSheetOpen: false,
    window: { ScBatch: ScBatchMod.default },
    $: (id) => (id === "sc-batch-check-wrap" ? wrapEl : id === "sc-batch-check" ? inpEl : id === "sc-stage" ? stgEl : null),
    show: (el, on) => {
      if (el === stgEl && on === false) stageHidden = true;
    },
    scSessionHasBatchData: () => true,
    scBatchCheckEnabled: () => false,
    scSaveBatchCheckEnabled: () => {},
    scBatchPickerSheetIsActive: () => false,
    scBatchPickerCancel: () => {},
    scUnlockScan: () => {},
    scRebuildCountedMap: () => {},
    scRenderCount: () => {},
    scRenderRec: () => {},
    scRenderOver: () => {},
    scRenderFilt: () => {},
    refocusScScanInput: () => {},
    toast: () => {},
    syncCamState: () => {},
    resumeCam: () => {
      resumeCalls2++;
      sb2.scanning = true;
      sb2.camPaused = false;
    },
    setTimeout: (fn, ms) => {
      const e = { fn, ms, cleared: false };
      timers2.push(e);
      return e;
    },
    clearTimeout: (id) => {
      if (id && typeof id === "object") id.cleared = true;
    },
  };
  vm.createContext(sb2);
  vm.runInContext(`${scAfterSrc}\n${batchUiSrc}`, sb2);
  sb2.scRenderBatchCheckUi();
  assert.equal(typeof changeHandler, "function", "batch-check change handler must be bound");
  inpEl.checked = true;
  changeHandler();
  assert.equal(sb2.SC.stage, null, "batch-check toggle must clear SC.stage");
  assert.equal(stageHidden, true, "batch-check toggle must call global show(stg, false) without shadowing crash");
  for (const t of timers2) if (!t.cleared) t.fn();
  assert.equal(resumeCalls2, 1, "batch-check toggle closing SC.stage must resume paused camera");
});

test("Review #2: start() interjected during pending stop() in restartOnce() never leaves restarting stuck true", async () => {
  let trackState = "live";
  installCamDom(() => ({
    readyState: 4,
    srcObject: {
      getVideoTracks: () => [{ readyState: trackState }],
    },
  }));

  let resolvePendingStop = null;
  let holdNextStop = false;
  const instances = [];
  function Html5Qrcode() {
    const inst = {
      running: false,
      startCalls: 0,
      stopCalls: 0,
      cleared: false,
      start() {
        inst.startCalls++;
        inst.running = true;
        return Promise.resolve();
      },
      stop() {
        inst.stopCalls++;
        inst.running = false;
        if (holdNextStop) {
          holdNextStop = false;
          return new Promise((r) => {
            resolvePendingStop = r;
          });
        }
        return Promise.resolve();
      },
      clear() {
        inst.cleared = true;
      },
      getRunningTrackCapabilities() { return {}; },
      getRunningTrackSettings() { return {}; },
    };
    instances.push(inst);
    return inst;
  }
  Html5Qrcode.getCameras = () => Promise.resolve([]);
  Html5Qrcode.SupportedFormats = {};
  globalThis.Html5Qrcode = Html5Qrcode;
  globalThis.window.Html5Qrcode = Html5Qrcode;

  const cam = createCamController({
    readerId: "reader",
    fileReaderId: "file-reader",
    getMode: () => "count",
    isEnabled: () => true,
    onHit: () => {},
    onLive: () => {},
    onError: () => {},
  });

  try {
    cam.start();
    for (let i = 0; i < 15; i++) await tick();
    assert.equal(cam.getState().scanning, true);
    assert.equal(instances.length, 1);

    // Scenario A: pending stop() during recoverOnVisible + start() interjected before stop() resolves
    holdNextStop = true;
    trackState = "ended";
    assert.equal(cam.recoverOnVisible(), true);
    await tick();
    assert.ok(resolvePendingStop, "stop() should be pending");
    assert.equal(cam.getState().starting, true, "restarting reports starting=true while stop pending");

    // Interject start() while stop() is still pending
    trackState = "live";
    cam.start();
    for (let i = 0; i < 10; i++) await tick();

    // Now resolve the pending stop()
    resolvePendingStop();
    resolvePendingStop = null;
    for (let i = 0; i < 20; i++) await tick();

    assert.equal(cam.getState().starting, false, "starting/restarting must NOT stay stuck true");
    assert.equal(cam.getState().scanning, true, "camera must end up scanning");
    const activeA = instances.filter((i) => i.running);
    assert.equal(activeA.length, 1, "must have exactly 1 active scanner instance");
    assert.equal(instances.length, 2, "must not double-create scanner instances");

    // Verify recoverOnVisible still works afterwards (proving restarting is truly false)
    // Scenario B: pending stop() -> explicit stop() + start() (toggle off/on) -> old stop resolves
    holdNextStop = true;
    trackState = "ended";
    assert.equal(cam.recoverOnVisible(), true, "subsequent recoverOnVisible must still work");
    await tick();
    assert.ok(resolvePendingStop, "second stop() should be pending");
    const resolveOldStop = resolvePendingStop;
    resolvePendingStop = null;

    cam.stop();
    trackState = "live";
    cam.start();
    for (let i = 0; i < 15; i++) await tick();
    resolveOldStop();
    for (let i = 0; i < 20; i++) await tick();

    assert.equal(cam.getState().starting, false, "starting/restarting must be false after stop()+start()+oldStop");
    assert.equal(cam.getState().scanning, true, "camera must stay scanning after old stop resolves");
    const activeB = instances.filter((i) => i.running);
    assert.equal(activeB.length, 1, "must still have exactly 1 active scanner instance");
  } finally {
    await cam.stop();
  }
});

test("Review #3: resume() while already scanning with live track is a no-op (no cold restart); pause->resume still fast-resumes", async () => {
  let trackState = "live";
  installCamDom(() => ({
    readyState: 4,
    srcObject: {
      getVideoTracks: () => [{ readyState: trackState }],
    },
  }));
  const mock = installMockScanner();
  const cam = createCamController({
    readerId: "reader",
    fileReaderId: "file-reader",
    getMode: () => "count",
    isEnabled: () => true,
    onHit: () => {},
    onLive: () => {},
    onError: () => {},
  });

  try {
    cam.start();
    for (let i = 0; i < 15; i++) await tick();
    assert.equal(cam.getState().scanning, true);
    assert.equal(mock.instances.length, 1);

    // Call resume() while ALREADY scanning with a live track -> must NOT stop or create new instance
    cam.resume();
    for (let i = 0; i < 15; i++) await tick();
    assert.equal(mock.instances[0].stopCalls, 0, "resume() while scanning + live track must NOT call stop()");
    assert.equal(mock.instances.length, 1, "resume() while scanning + live track must NOT create new scanner instance");
    assert.equal(cam.getState().scanning, true);

    // Normal pause -> resume still uses scanner.resume() once without cold restart
    cam.pause();
    cam.resume();
    for (let i = 0; i < 10; i++) await tick();
    assert.equal(mock.instances[0].resumeCalls, 1, "pause -> resume must use scanner.resume() once");
    assert.equal(mock.instances[0].stopCalls, 0);
    assert.equal(mock.instances.length, 1);
    assert.equal(cam.getState().scanning, true);
  } finally {
    await cam.stop();
  }
});

/* ====================== BUG #5 & BUG #6 ====================== */

test("Bug #5a: Root index.html searchManual picks fresh suggestion on Enter, prevents stale SUGS race, guards 8+ digit barcodes & Item-Master-only SKUs", () => {
  const normSrc = extractFunction(ROOT_HTML, "norm");
  const hideSugSrc = extractFunction(ROOT_HTML, "hideSug");
  const runSuggestSrc = extractFunction(ROOT_HTML, "runSuggest");
  const searchManualSrc = extractFunction(ROOT_HTML, "searchManual");

  const r0 = { sku: "LE883300", name: "PRADA PARADOXE EDP 90ML", barcode: "3614273667562" };
  const r1 = { sku: "LE883301", name: "PRADA LUNA ROSSA 100ML", barcode: "8435137700011" };
  const rDior = { sku: "D10001", name: "DIOR SAUVAGE EDP 100ML", barcode: "3348901368247" };
  const rTester = { sku: "T-EXT0029", name: "NISHANE HACIVAT TESTER", barcode: "8681008055364" };

  function makeRootHarness(opts = {}) {
    const shown = [];
    const resolved = [];
    const logged = [];
    let stopped = 0;
    const qEl = {
      value: opts.q || "",
      focused: false,
      attrs: {},
      focus() { this.focused = true; },
      setAttribute(k, v) { this.attrs[k] = v; },
    };
    const sugEl = { innerHTML: "<div>old</div>", visible: true };
    const defaultSuggest = (q) => {
      const ql = String(q || "").toLowerCase();
      if (ql.includes("prada")) return [{ row: r0 }, { row: r1 }];
      if (ql.includes("dior")) return [{ row: rDior }];
      if (ql === "ext0029") return [{ row: rTester }];
      return [];
    };
    const sb = {
      SUGS: (opts.sugs || []).slice(),
      sugQuery: opts.sugQuery !== undefined ? opts.sugQuery : (opts.sugs && opts.sugs.length ? (opts.q || "") : ""),
      sugIndex: opts.sugIndex !== undefined ? opts.sugIndex : 0,
      sugTimer: opts.sugTimer || null,
      document: { activeElement: qEl },
      $: (id) => (id === "q" ? qEl : id === "sug" ? sugEl : null),
      show: (el, on) => { if (el) el.visible = !!on; },
      setTyping: () => {},
      clearTimeout: () => {},
      renderSug: () => {},
      suggest: opts.suggest || defaultSuggest,
      lookup: opts.lookup || (() => null),
      lookupItemMaster: opts.lookupItemMaster || (() => null),
      showResult: (row, q) => { shown.push({ row, q }); },
      resolveAndShow: (q) => { resolved.push(q); },
      logScan: (q, sku) => { logged.push({ q, sku }); },
      stopCam: () => { stopped++; },
    };
    vm.createContext(sb);
    vm.runInContext(`${normSrc}\n${hideSugSrc}\n${runSuggestSrc}\n${searchManualSrc}`, sb);
    return { sb, qEl, shown, resolved, logged, getStopped: () => stopped };
  }

  // 1) Partial name + runSuggest + Enter -> uses SUGS[0] (captured BEFORE hideSug clears SUGS)
  {
    const h = makeRootHarness({ q: "prada" });
    h.sb.runSuggest();
    h.sb.searchManual();
    assert.equal(h.shown.length, 1, "partial name + Enter must show top suggestion");
    assert.equal(h.shown[0].row.sku, "LE883300");
    assert.equal(h.shown[0].q, "prada");
    assert.equal(h.resolved.length, 0, "must not fall through to resolveAndShow when top suggestion matched");
    assert.equal(h.sb.SUGS.length, 0, "hideSug must still clear SUGS");
  }

  // 2) ArrowDown highlight (sugIndex = 1) + Enter -> uses highlighted suggestion; sugIndex = -1 -> falls back to SUGS[0]
  {
    const h = makeRootHarness({ q: "prada", sugs: [{ row: r0 }, { row: r1 }], sugQuery: "prada", sugIndex: 1 });
    h.sb.searchManual();
    assert.equal(h.shown.length, 1);
    assert.equal(h.shown[0].row.sku, "LE883301");
  }
  {
    const h = makeRootHarness({ q: "prada", sugs: [{ row: r0 }, { row: r1 }], sugQuery: "prada", sugIndex: -1 });
    h.sb.searchManual();
    assert.equal(h.shown.length, 1);
    assert.equal(h.shown[0].row.sku, "LE883300");
  }

  // 3) Stale SUGS race (Critical): typed "prada" (>120ms), edited to "L999999" / "dior" / "p" and hit Enter BEFORE 120ms debounce
  {
    const h = makeRootHarness({ q: "prada" });
    h.sb.runSuggest(); // populates SUGS=[r0, r1], sugQuery="prada"
    h.qEl.value = "L999999";
    h.sb.sugTimer = 99;
    h.sb.searchManual();
    assert.equal(h.shown.length, 0, "stale SUGS from 'prada' must NEVER show wrong product for missing 'L999999'");
    assert.deepEqual(h.resolved, ["L999999"]);
  }
  {
    const h = makeRootHarness({ q: "prada" });
    h.sb.runSuggest();
    h.qEl.value = "dior";
    h.sb.sugTimer = 99;
    h.sb.searchManual();
    assert.equal(h.shown.length, 1, "editing to 'dior' + Enter before debounce must recompute fresh suggestion");
    assert.equal(h.shown[0].row.sku, "D10001");
  }
  {
    const h = makeRootHarness({ q: "prada" });
    h.sb.runSuggest();
    h.qEl.value = "p";
    h.sb.sugTimer = 99;
    h.sb.searchManual();
    assert.equal(h.shown.length, 0, "backspacing to 1 char 'p' must NOT pick stale 'prada' suggestion");
    assert.deepEqual(h.resolved, ["p"]);
  }

  // 4) Fast-type Enter from empty SUGS (before 120ms debounce fires) -> synchronously finds top suggestion
  {
    const h = makeRootHarness({ q: "prada", sugs: [], sugQuery: "", sugTimer: 42 });
    h.sb.searchManual();
    assert.equal(h.shown.length, 1, "fast-type Enter before 120ms debounce must still find top suggestion");
    assert.equal(h.shown[0].row.sku, "LE883300");
  }

  // 5) Missing 8 / 13 / 14 / 15+ digit barcodes -> must NOT pick suggestion; must call resolveAndShow
  for (const missingBc of ["8850000000001", "12345678", "12345678901234", "0123456789012345"]) {
    const h = makeRootHarness({ q: missingBc, sugs: [{ row: r0 }], sugQuery: missingBc, sugIndex: 0 });
    h.sb.searchManual();
    assert.equal(h.shown.length, 0, `missing barcode ${missingBc} must NOT pick suggestion`);
    assert.deepEqual(h.resolved, [missingBc], `missing barcode ${missingBc} must go to resolveAndShow`);
  }

  // 6) Exact Item-Master-only SKU (EXT0029) must NOT be shadowed by PriceList partial match (T-EXT0029)
  {
    const h = makeRootHarness({
      q: "EXT0029",
      sugs: [{ row: rTester }],
      sugQuery: "EXT0029",
      lookupItemMaster: (code) => (code === "EXT0029" ? { sku: "EXT0029", notOnPriceList: true } : null),
    });
    h.sb.searchManual();
    assert.equal(h.shown.length, 0, "Item-Master-only SKU must route to resolveAndShow instead of showing Tester sale price");
    assert.deepEqual(h.resolved, ["EXT0029"]);
  }

  // 7) Exact 13-digit barcode hit via lookup() -> still shows exact hit directly
  {
    const h = makeRootHarness({
      q: "3614273667562",
      sugs: [{ row: r1 }],
      sugQuery: "3614273667562",
      lookup: (code) => (code === "3614273667562" ? r0 : null),
    });
    h.sb.searchManual();
    assert.equal(h.shown.length, 1);
    assert.equal(h.shown[0].row.sku, "LE883300");
    assert.equal(h.resolved.length, 0);
  }
});

test("Bug #5b: product-info pickSug snapshots search SUGS before hideSug, ignores sugIsRecent, and leaves Packing untouched", () => {
  const hideSugSrc = extractFunction(PI_HTML, "hideSug");
  const pickSugSrc = extractFunction(PI_HTML, "pickSug");

  const r0 = { sku: "LE883300", desc: "PRADA PARADOXE EDP 90ML" };
  const r1 = { sku: "LE883301", desc: "PRADA LUNA ROSSA 100ML" };

  function makePiHarness(opts = {}) {
    const remembered = [];
    let clearedList = 0;
    const shown = [];
    const pkAdded = [];
    let pkAfterCalls = 0;
    let pkRefocusCalls = 0;
    const qEl = {
      value: opts.q !== undefined ? opts.q : "prada",
      attrs: {},
      setAttribute(k, v) { this.attrs[k] = v; },
    };
    const sugEl = { innerHTML: "<div>old</div>", visible: true };
    const sb = {
      MODE: opts.mode || "info",
      PKVIEW: opts.pkView || "home",
      SUGS: (opts.sugs || []).slice(),
      sugIndex: 0,
      sugIsRecent: !!opts.sugIsRecent,
      LASTLIST: opts.lastList || null,
      document: { activeElement: qEl },
      $: (id) => (id === "q" ? qEl : id === "sug" ? sugEl : null),
      show: (el, on) => { if (el) el.visible = !!on; },
      setTyping: () => {},
      pkUpdateRecentBtn: () => {},
      parsePkSearchQty: (raw) => ({ query: raw, qty: 1 }),
      searchQueryText: (raw) => String(raw || "").trim(),
      searchTypeGet: () => "ALL",
      curBox: () => (opts.hasBox ? { id: "B1" } : null),
      pkAdd: (row, raw, qty, meta) => { pkAdded.push({ row, raw, qty, meta }); return true; },
      pkAfter: () => { pkAfterCalls++; },
      refocusPackScanInput: () => { pkRefocusCalls++; },
      rememberInfoList: (rows, q, cat) => { remembered.push({ rows, q, cat }); },
      clearInfoList: () => { clearedList++; },
      showResult: (row, q, fromList) => { shown.push({ row, q, fromList }); },
      logScan: () => {},
      stopCam: () => {},
    };
    vm.createContext(sb);
    vm.runInContext(`${hideSugSrc}\n${pickSugSrc}`, sb);
    return { sb, remembered, getClearedList: () => clearedList, shown, pkAdded, getPkAfter: () => pkAfterCalls, getPkRefocus: () => pkRefocusCalls };
  }

  // 1) Info tab: pickSug with 2 search suggestions snapshots listRows BEFORE hideSug -> rememberInfoList + fromList=true
  {
    const h = makePiHarness({ mode: "info", q: "prada", sugs: [{ row: r0 }, { row: r1 }] });
    h.sb.pickSug(r0);
    assert.equal(h.sb.SUGS.length, 0, "hideSug must still clear SUGS");
    assert.equal(h.remembered.length, 1, "rememberInfoList must be called with snapshotted SUGS");
    assert.deepEqual(h.remembered[0].rows.map((r) => r.sku), ["LE883300", "LE883301"]);
    assert.equal(h.remembered[0].q, "prada");
    assert.equal(h.shown.length, 1);
    assert.equal(h.shown[0].fromList, true, "showResult must receive fromList=true so back-to-list button shows");
    assert.equal(h.getClearedList(), 0);
  }

  // 2) Info tab: pickSug from Recently Viewed dropdown (sugIsRecent = true) must NOT snapshot unrelated recents into LASTLIST
  {
    const h = makePiHarness({
      mode: "info",
      q: "",
      sugs: [{ row: r0 }, { row: r1 }],
      sugIsRecent: true,
      lastList: { hits: [r0, r1] },
    });
    h.sb.pickSug(r0);
    assert.equal(h.remembered.length, 0, "recent dropdown pick must NOT remember recents as multi-SKU match list");
    assert.equal(h.getClearedList(), 1, "recent dropdown pick must clear stale LASTLIST");
    assert.equal(h.shown[0].fromList, false, "recent dropdown pick must NOT show Back-to-list button");
  }

  // 3) Info tab: single search hit (SUGS.length === 1) clears LASTLIST and sets fromList=false
  {
    const h = makePiHarness({ mode: "info", q: "paradoxe", sugs: [{ row: r0 }] });
    h.sb.pickSug(r0);
    assert.equal(h.remembered.length, 0);
    assert.equal(h.getClearedList(), 1);
    assert.equal(h.shown[0].fromList, false);
  }

  // 4) Packing tab (box open): early return untouched
  {
    const h = makePiHarness({ mode: "pack", pkView: "box", hasBox: true, q: "prada", sugs: [{ row: r0 }, { row: r1 }] });
    h.sb.pickSug(r0);
    assert.equal(h.pkAdded.length, 1);
    assert.equal(h.pkAdded[0].row.sku, "LE883300");
    assert.equal(h.getPkAfter(), 1);
    assert.equal(h.getPkRefocus(), 1);
    assert.equal(h.remembered.length, 0);
    assert.equal(h.shown.length, 0);
  }
});

test("Bug #6: searchCatalog / skuNumericLoose rejects unrelated short-digit SKUs for LE88300 while keeping ext29, 000002, suffixes, whitespace, and exact SKU/EAN", () => {
  const rows = [
    {
      sku: "EXT0029",
      brand: "NISHANE",
      line: "HACIVAT",
      desc: "NISHANE HACIVAT EXTRAIT DE PARFUM 100ML",
      group: "STOCK",
      av: "Active",
      eans: ["8681008055180"],
      codesU: ["EXT0029"],
      hay: "ext0029 8681008055180 nishane hacivat extrait de parfum 100ml",
    },
    {
      sku: "T-EXT0029",
      brand: "NISHANE",
      line: "HACIVAT",
      desc: "NISHANE HACIVAT TESTER 100ML",
      group: "TESTER",
      av: "Active",
      eans: ["8681008055364"],
      codesU: ["T-EXT0029"],
      hay: "t-ext0029 8681008055364 nishane hacivat tester 100ml",
    },
    {
      sku: "LE883300",
      brand: "PRADA",
      line: "BEAUTY",
      desc: "PRADA PARADOXE EDP 90ML",
      group: "STOCK",
      av: "Active",
      eans: ["3614273667562"],
      codesU: ["LE883300"],
      hay: "le883300 3614273667562 prada paradoxe edp 90ml",
    },
    {
      sku: "PEX8",
      brand: "PRADA",
      line: "GWP",
      desc: "PRADA MINI POUCH",
      group: "GWP",
      av: "Active",
      eans: [],
      codesU: ["PEX8"],
      hay: "pex8 prada mini pouch",
    },
    {
      sku: "HC3T",
      brand: "CREED",
      line: "TESTER",
      desc: "CREED VIAL SAMPLE",
      group: "TESTER",
      av: "Active",
      eans: [],
      codesU: ["HC3T"],
      hay: "hc3t creed vial sample",
    },
    {
      sku: "000300",
      brand: "BYREDO",
      line: "OTH",
      desc: "BYREDO PAPER BAG",
      group: "OTH",
      av: "Active",
      eans: [],
      codesU: ["000300"],
      hay: "000300 byredo paper bag",
    },
    {
      sku: "LE8",
      brand: "PRADA",
      line: "GWP",
      desc: "PRADA CARD MINI",
      group: "GWP",
      av: "Active",
      eans: [],
      codesU: ["LE8"],
      hay: "le8 prada card mini",
    },
    {
      sku: "000002",
      brand: "BYREDO",
      line: "OTH",
      desc: "BYREDO BLOTTER",
      group: "OTH",
      av: "Active",
      eans: [],
      codesU: ["000002"],
      hay: "000002 byredo blotter",
    },
    {
      sku: "PEX2",
      brand: "PRADA",
      line: "GWP",
      desc: "PRADA STICKER",
      group: "GWP",
      av: "Active",
      eans: [],
      codesU: ["PEX2"],
      hay: "pex2 prada sticker",
    },
    {
      sku: "3111601-TRG",
      brand: "SMN",
      line: "EDP",
      desc: "SMN TRIGGER SPRAY",
      group: "STOCK",
      av: "Active",
      eans: [],
      codesU: ["3111601-TRG"],
      hay: "3111601-trg smn trigger spray",
    },
    {
      sku: "1107552F",
      brand: "PRADA",
      line: "STOCK",
      desc: "PRADA BOTTLE F",
      group: "STOCK",
      av: "Active",
      eans: [],
      codesU: ["1107552F"],
      hay: "1107552f prada bottle f",
    },
    {
      sku: " EXT0099 ",
      brand: "NISHANE",
      line: "ANI",
      desc: "NISHANE ANI 100ML",
      group: "STOCK",
      av: "Active",
      eans: [],
      codesU: [" EXT0099 "],
      hay: "ext0099 nishane ani 100ml",
    },
  ];

  // 1) LE88300 must NOT pull unrelated SKUs (PEX8, HC3T, 000300, LE8)
  const leMiss = searchCatalog(rows, "LE88300", { limit: 12 }).hits.map((h) => h.row.sku);
  assert.ok(!leMiss.includes("PEX8"), `LE88300 must not match PEX8 (got ${JSON.stringify(leMiss)})`);
  assert.ok(!leMiss.includes("HC3T"), `LE88300 must not match HC3T (got ${JSON.stringify(leMiss)})`);
  assert.ok(!leMiss.includes("000300"), `LE88300 must not match 000300 (got ${JSON.stringify(leMiss)})`);
  assert.ok(!leMiss.includes("LE8"), `LE88300 must not match short-digit LE8 (got ${JSON.stringify(leMiss)})`);

  // 2) Missing 13-digit barcode must NOT pull unrelated short-digit SKUs (PEX8, PEX2, LE8)
  const bcMiss = searchCatalog(rows, "8850000000001", { limit: 12 }).hits.map((h) => h.row.sku);
  assert.deepEqual(bcMiss, [], `missing 13-digit barcode must return [] (got ${JSON.stringify(bcMiss)})`);

  // 3) ext29 still finds EXT0029 first AND also matches T-EXT0029 (T- tester prefix)
  const extRes = searchCatalog(rows, "ext29", { limit: 12 });
  assert.ok(extRes.hits.length >= 2, "ext29 must match EXT0029 and T-EXT0029");
  assert.equal(extRes.hits[0].row.sku, "EXT0029");
  assert.ok(extRes.hits.some((h) => h.row.sku === "T-EXT0029"), "ext29 must also find T-EXT0029");

  // 4) Trailing suffix matching & mismatch rejection + padded whitespace SKU
  assert.ok(searchCatalog(rows, "03111601-TRG", { limit: 12 }).hits.some((h) => h.row.sku === "3111601-TRG"));
  assert.ok(!searchCatalog(rows, "03111601-TST", { limit: 12 }).hits.some((h) => h.row.sku === "3111601-TRG"));
  assert.ok(searchCatalog(rows, "01107552F", { limit: 12 }).hits.some((h) => h.row.sku === "1107552F"));
  assert.ok(!searchCatalog(rows, "01107552G", { limit: 12 }).hits.some((h) => h.row.sku === "1107552F"));
  assert.ok(searchCatalog(rows, "ext99", { limit: 12 }).hits.some((h) => h.row.sku === " EXT0099 "), "whitespace-padded SKU must still match ext99");

  // 5) 000002 matches 000002 directly at rank 0 and must not drag in PEX2
  const z2Res = searchCatalog(rows, "000002", { limit: 12 });
  assert.ok(z2Res.hits.length >= 1, "000002 must match exact");
  assert.equal(z2Res.hits[0].row.sku, "000002");
  assert.equal(z2Res.hits[0].rank, 0);
  assert.ok(!z2Res.hits.some((h) => h.row.sku === "PEX2"), "000002 must not match PEX2");

  // 6) Exact SKU and exact EAN remain unchanged (rank 0)
  const exSku = searchCatalog(rows, "LE883300", { limit: 12 });
  assert.equal(exSku.hits[0].row.sku, "LE883300");
  assert.equal(exSku.hits[0].rank, 0);
  const exEan = searchCatalog(rows, "3614273667562", { limit: 12 });
  assert.equal(exEan.hits[0].row.sku, "LE883300");
  assert.equal(exEan.hits[0].rank, 0);
});

/* ================= PR #121 MANAGER REVIEW FIXES ================= */

test("PR #121 Review #1: Root index.html searchManual skips topSug for SKU-shaped query while IM.loaded=false (prevents showing Tester price), while keeping partial-name Enter working", () => {
  const normSrc = extractFunction(ROOT_HTML, "norm");
  const hideSugSrc = extractFunction(ROOT_HTML, "hideSug");
  const runSuggestSrc = extractFunction(ROOT_HTML, "runSuggest");
  const searchManualSrc = extractFunction(ROOT_HTML, "searchManual");

  const rParadoxe = { sku: "LE883300", name: "PRADA PARADOXE EDP 90ML", barcode: "3614273667562" };
  const rTester = { sku: "T-EXT0029", name: "NISHANE HACIVAT TESTER", barcode: "8681008055364" };
  const rExact = { sku: "EXT0029", name: "NISHANE HACIVAT STOCK", barcode: "8681008055180" };

  function makeHarness(opts = {}) {
    const shown = [];
    const resolved = [];
    const qEl = {
      value: opts.q || "",
      focus() {},
      setAttribute() {},
    };
    const sugEl = { innerHTML: "", visible: true };
    const sb = {
      IM: { loaded: !!opts.imLoaded },
      SUGS: (opts.sugs || []).slice(),
      sugQuery: opts.sugQuery !== undefined ? opts.sugQuery : (opts.sugs && opts.sugs.length ? (opts.q || "") : ""),
      sugIndex: opts.sugIndex !== undefined ? opts.sugIndex : 0,
      sugTimer: null,
      document: { activeElement: qEl },
      $: (id) => (id === "q" ? qEl : id === "sug" ? sugEl : null),
      show: (el, on) => { if (el) el.visible = !!on; },
      setTyping: () => {},
      clearTimeout: () => {},
      renderSug: () => {},
      suggest: opts.suggest || ((q) => {
        const ql = String(q || "").toLowerCase();
        if (ql === "ext0029") return [{ row: rTester }];
        if (ql === "740246") return [{ row: rParadoxe }];
        if (ql.includes("paradoxe") || ql.includes("prada")) return [{ row: rParadoxe }];
        return [];
      }),
      lookup: opts.lookup || (() => null),
      lookupItemMaster: opts.lookupItemMaster || ((code) => {
        if (!sb.IM.loaded) return null;
        return code === "EXT0029" ? { sku: "EXT0029", notOnPriceList: true } : null;
      }),
      showResult: (row, q) => { shown.push({ row, q }); },
      resolveAndShow: (q) => { resolved.push(q); },
      logScan: () => {},
      stopCam: () => {},
    };
    vm.createContext(sb);
    vm.runInContext(`${normSrc}\n${hideSugSrc}\n${runSuggestSrc}\n${searchManualSrc}`, sb);
    return { sb, shown, resolved };
  }

  // 1) IM.loaded=false + SKU-shaped "EXT0029" + Enter -> MUST NOT showResult T-EXT0029; MUST call resolveAndShow
  {
    const h = makeHarness({ q: "EXT0029", imLoaded: false, sugs: [{ row: rTester }], sugQuery: "EXT0029" });
    h.sb.searchManual();
    assert.equal(h.shown.length, 0, "IM.loaded=false + EXT0029 must NOT pick Tester suggestion T-EXT0029");
    assert.deepEqual(h.resolved, ["EXT0029"], "IM.loaded=false + EXT0029 must route to resolveAndShow for IM retry");
  }

  // 2) IM.loaded=false + short numeric SKU "740246" (6 digits, not caught by /^\d{8,}$/) -> MUST skip topSug & call resolveAndShow
  {
    const h = makeHarness({ q: "740246", imLoaded: false, sugs: [{ row: rParadoxe }], sugQuery: "740246" });
    h.sb.searchManual();
    assert.equal(h.shown.length, 0, "IM.loaded=false + 6-digit numeric SKU must NOT pick suggestion");
    assert.deepEqual(h.resolved, ["740246"]);
  }

  // 3) IM.loaded=false + exact PriceList SKU hit via lookup() -> still shows exact hit immediately
  {
    const h = makeHarness({ q: "EXT0029", imLoaded: false, lookup: (c) => (c === "EXT0029" ? rExact : null) });
    h.sb.searchManual();
    assert.equal(h.shown.length, 1);
    assert.equal(h.shown[0].row.sku, "EXT0029");
    assert.equal(h.resolved.length, 0);
  }

  // 4) IM.loaded=false + partial product name ("paradoxe") and multi-word with size ("prada 90ml") -> STILL pick SUGS[0]
  {
    const h = makeHarness({ q: "paradoxe", imLoaded: false, sugs: [{ row: rParadoxe }], sugQuery: "paradoxe" });
    h.sb.searchManual();
    assert.equal(h.shown.length, 1, "partial product name + Enter must still pick SUGS[0] even when IM.loaded=false");
    assert.equal(h.shown[0].row.sku, "LE883300");
    assert.equal(h.resolved.length, 0);
  }
  {
    const h = makeHarness({ q: "prada 90ml", imLoaded: false, sugs: [{ row: rParadoxe }], sugQuery: "prada 90ml" });
    h.sb.searchManual();
    assert.equal(h.shown.length, 1, "multi-word query with space + Enter must still pick SUGS[0] when IM.loaded=false");
    assert.equal(h.shown[0].row.sku, "LE883300");
  }

  // 5) IM.loaded=true + EXT0029 (exists in Item Master) -> still skips Tester suggestion and calls resolveAndShow
  {
    const h = makeHarness({ q: "EXT0029", imLoaded: true, sugs: [{ row: rTester }], sugQuery: "EXT0029" });
    h.sb.searchManual();
    assert.equal(h.shown.length, 0);
    assert.deepEqual(h.resolved, ["EXT0029"]);
  }
});

test("PR #121 Review #2: Root index.html #q keydown Enter ignores IME composition (isComposing / keyCode 229)", () => {
  const anchor = '$("q").addEventListener("keydown",';
  const start = ROOT_HTML.indexOf(anchor);
  assert.ok(start >= 0, 'expected $("q").addEventListener("keydown", ...) in root index.html');
  const bodyStart = ROOT_HTML.indexOf("{", start);
  let depth = 0, end = -1;
  for (let i = bodyStart; i < ROOT_HTML.length; i++) {
    if (ROOT_HTML[i] === "{") depth++;
    else if (ROOT_HTML[i] === "}") {
      depth--;
      if (depth === 0) { end = ROOT_HTML.indexOf(");", i); break; }
    }
  }
  assert.ok(end > start, "expected closing }); for #q keydown listener");
  const listenerSrc = ROOT_HTML.slice(start, end + 2);

  let keydownHandler = null;
  let searchManualCalls = 0;
  const qEl = {
    value: "พราด้า",
    addEventListener(ev, fn) {
      if (ev === "keydown") keydownHandler = fn;
    },
  };
  const sugEl = { classList: { contains: () => true }, querySelector: () => null };
  const sb = {
    SUGS: [],
    sugIndex: -1,
    $: (id) => (id === "q" ? qEl : id === "sug" ? sugEl : null),
    hideSug: () => {},
    runSuggest: () => {},
    renderSug: () => {},
    searchManual: () => { searchManualCalls++; },
  };
  vm.createContext(sb);
  vm.runInContext(listenerSrc, sb);
  assert.equal(typeof keydownHandler, "function", "keydown handler must be attached to #q");

  // 1) IME composing Enter (e.isComposing === true) -> must NOT preventDefault or call searchManual
  let prevented1 = false;
  keydownHandler({ key: "Enter", isComposing: true, keyCode: 13, preventDefault: () => { prevented1 = true; } });
  assert.equal(searchManualCalls, 0, "Enter during isComposing must NOT trigger searchManual");
  assert.equal(prevented1, false, "Enter during isComposing must NOT call preventDefault");

  // 2) Legacy IME Enter (keyCode === 229) -> must NOT preventDefault or call searchManual
  let prevented2 = false;
  keydownHandler({ key: "Enter", isComposing: false, keyCode: 229, preventDefault: () => { prevented2 = true; } });
  assert.equal(searchManualCalls, 0, "Enter with keyCode 229 must NOT trigger searchManual");
  assert.equal(prevented2, false, "Enter with keyCode 229 must NOT call preventDefault");

  // 3) Normal Enter (not composing) -> calls preventDefault and searchManual
  let prevented3 = false;
  keydownHandler({ key: "Enter", isComposing: false, keyCode: 13, preventDefault: () => { prevented3 = true; } });
  assert.equal(searchManualCalls, 1, "normal Enter must call searchManual");
  assert.equal(prevented3, true, "normal Enter must call preventDefault");
});

/* ============================ BUG #4 ============================ */

function feedWedge(payload, { startMs = 10000, stepMs = 15, terminator = "Enter", withShift = false } = {}) {
  let state = scWedgeBurstInitial();
  let t = startMs;
  for (let i = 0; i < payload.length; i++) {
    const ch = payload[i];
    if (i > 0) t += stepMs;
    if (withShift && (ch === "+" || (ch >= "A" && ch <= "Z"))) {
      state = scWedgeBurstHandleKey(state, "Shift", t).state;
    }
    state = scWedgeBurstHandleKey(state, ch, t).state;
  }
  t += stepMs;
  const term = scWedgeTerminatorCommit(state, terminator, t);
  return { state, term, endMs: t };
}

function feedDocWedge(payload, { target = "count", startMs = 20000, stepMs = 15, terminator = "Enter", withShift = false } = {}) {
  const buf = scWedgeBurstInitial();
  let t = startMs;
  const mid = [];
  for (let i = 0; i < payload.length; i++) {
    const ch = payload[i];
    if (i > 0) t += stepMs;
    if (withShift && (ch === "+" || (ch >= "A" && ch <= "Z"))) {
      mid.push(scDocWedgeHandleEvent(buf, { key: "Shift", nowMs: t }, { target, editableFocused: false }));
    }
    mid.push(scDocWedgeHandleEvent(buf, { key: ch, nowMs: t }, { target, editableFocused: false }));
  }
  t += stepMs;
  const end = scDocWedgeHandleEvent(buf, { key: terminator, nowMs: t }, { target, editableFocused: false });
  return { buf, mid, end, endMs: t };
}

test("Bug #4: USB wedge trims Prestige QR at '+' so single-digit dates & non-date tails never corrupt SKU", () => {
  const cases = [
    ["LG790200+ 01/May/2026", "LG790200"],
    ["LG790201+ 5/May/2026", "LG790201"],
    ["1110042+ 5/Nov/2025", "1110042"],
    ["LG790200+ LOT99", "LG790200"],
    ["LG790200+01/May/2026", "LG790200"],
    ["LG790200 + 5/May/2026", "LG790200"],
    ["LG790200+ LOT+ 01/May/2026", "LG790200"],
    ["3111601-TRG+ 5/May/2026", "3111601-TRG"],
  ];

  for (const [payload, expectedSku] of cases) {
    // 1) Direct wedge buffer + Enter (with real Shift keydown before uppercase & '+')
    const rEnter = feedWedge(payload, { stepMs: 15, terminator: "Enter", withShift: true });
    assert.equal(rEnter.term.commit, true, `${payload} Enter must commit`);
    assert.equal(rEnter.term.text, expectedSku, `${payload} Enter committed text must equal ${expectedSku}`);
    assert.equal(normalizeScanCode(rEnter.term.text), expectedSku, `${payload} normalizeScanCode must equal ${expectedSku}`);

    // 2) Direct wedge buffer + Tab
    const rTab = feedWedge(payload, { stepMs: 15, terminator: "Tab", withShift: true });
    assert.equal(rTab.term.commit, true, `${payload} Tab must commit`);
    assert.equal(rTab.term.text, expectedSku, `${payload} Tab committed text must equal ${expectedSku}`);

    // 3) Document capture wedge in BOTH Stock Count and Packing
    for (const target of ["count", "pack"]) {
      const doc = feedDocWedge(payload, { target, stepMs: 15, terminator: "Enter", withShift: true });
      assert.equal(doc.end.action, "commit", `${target} ${payload} must commit`);
      assert.equal(doc.end.text, expectedSku, `${target} ${payload} committed text must equal ${expectedSku}`);
    }
  }

  // Interruption safety: a '+' burst without Enter followed by a gap > SC_WEDGE_BURST_GAP_MS
  // must NOT leave stale plusLen that truncates the next EAN-13 scan
  let s = scWedgeBurstInitial();
  let t = 30000;
  for (const ch of "LG790201+ 5/May") {
    s = scWedgeBurstHandleKey(s, ch, t).state;
    t += 12;
  }
  t += SC_WEDGE_BURST_GAP_MS + 50;
  for (const ch of "8055596189310") {
    s = scWedgeBurstHandleKey(s, ch, t).state;
    t += 12;
  }
  const nextCommit = scWedgeTerminatorCommit(s, "Enter", t + 12);
  assert.equal(nextCommit.commit, true);
  assert.equal(nextCommit.text, "8055596189310", "next scan after gap must not be truncated by previous '+'");
});

test("Bug #4: Slow USB scanner (35ms/char) commits Prestige QR cleanly while keeping 80ms human-typing guard", () => {
  assert.equal(SC_WEDGE_BURST_GAP_MS, 80, "SC_WEDGE_BURST_GAP_MS must stay 80ms to separate human typing");
  assert.ok(SC_WEDGE_BURST_MAX_MS >= 850, `SC_WEDGE_BURST_MAX_MS (${SC_WEDGE_BURST_MAX_MS}) must fit 21-24 char QR @ 35ms/char`);

  const slowCases = [
    ["LG790200+ 01/May/2026", "LG790200"],
    ["LG790201+ 5/May/2026", "LG790201"],
    ["1110042+ 5/Nov/2025", "1110042"],
    ["LG790200+ LOT99", "LG790200"],
    ["3111601-TRG+ 01/May/2026", "3111601-TRG"],
  ];

  for (const [payload, expectedSku] of slowCases) {
    for (const target of ["count", "pack"]) {
      const doc = feedDocWedge(payload, { target, stepMs: 35, terminator: "Enter", withShift: true });
      assert.equal(doc.end.action, "commit", `35ms/char ${target} ${payload} must commit (elapsed ${doc.endMs - 20000}ms)`);
      assert.equal(doc.end.text, expectedSku, `35ms/char ${target} ${payload} must extract ${expectedSku}`);
    }
  }

  // Exceeding SC_WEDGE_BURST_MAX_MS must still reject commit
  const s = feedWedge("LG790200", { startMs: 1000, stepMs: 15 }).state;
  assert.equal(scWedgeBurstCommitText(s, 1000 + SC_WEDGE_BURST_MAX_MS + 1), "", "burst past MAX_MS must not commit");
});

test("Bug #4: Unchanged normal EAN-13, SKU, hyphenated SKU, leading-zero SKU, human typing (>80ms), and Thai noise", () => {
  // Normal scans unchanged
  const normals = ["8055596189310", "LG790200", "3111601-TRG", "000002"];
  for (const code of normals) {
    for (const target of ["count", "pack"]) {
      const doc = feedDocWedge(code, { target, stepMs: 15, terminator: "Enter" });
      assert.equal(doc.end.action, "commit", `${target} ${code} must commit`);
      assert.equal(doc.end.text, code, `${target} ${code} must stay verbatim`);
    }
  }

  // Human typing (>80ms gap between keys) must NOT commit as wedge burst
  for (const target of ["count", "pack"]) {
    const human = feedDocWedge("LG790200", { target, stepMs: 95, terminator: "Enter" });
    assert.equal(human.end.action, "noop", `human typing (95ms/key) in ${target} must NOT commit as wedge burst`);
  }

  // Thai keyboard layout noise mid-burst must STILL be rejected (never commit corrupted SKU/year)
  let sThai = scWedgeBurstInitial();
  let t = 50000;
  for (const ch of [..."RA152230+ 10/", "\u0e01", "\u0e02", "\u0e14", ..."/2026"]) {
    sThai = scWedgeBurstHandleKey(sThai, ch, t).state;
    t += 8;
  }
  assert.equal(scWedgeTerminatorCommit(sThai, "Enter", t + 8).commit, false, "Thai-layout noise must stay rejected");
});

test("Bug #4: Packing #q-focused USB burst (Enter & Tab) strips Prestige QR '+' tail without breaking manual *qty or slow human search", () => {
  // Extract exact #q keydown listener from product-info/index.html
  const anchor = '$("q").addEventListener("keydown",function(e){';
  const start = PI_HTML.indexOf(anchor);
  assert.ok(start >= 0, 'expected $("q").addEventListener("keydown", ...) in product-info/index.html');
  const bodyStart = PI_HTML.indexOf("{", start);
  let depth = 0, end = -1;
  for (let i = bodyStart; i < PI_HTML.length; i++) {
    if (PI_HTML[i] === "{") depth++;
    else if (PI_HTML[i] === "}") {
      depth--;
      if (depth === 0) { end = PI_HTML.indexOf(");", i); break; }
    }
  }
  assert.ok(end > start, "expected closing }); for product-info #q keydown listener");
  const listenerSrc = PI_HTML.slice(start, end + 2);

  function makePackQHarness() {
    let keydownHandler = null;
    let fakeNow = 100000;
    const pkScanCalls = [];
    const searchManualCalls = [];
    const qEl = {
      value: "",
      addEventListener(ev, fn) {
        if (ev === "keydown") keydownHandler = fn;
      },
    };
    const sugEl = { classList: { contains: () => true }, querySelector: () => null };
    const sb = {
      SUGS: [],
      sugIndex: -1,
      sugTimer: null,
      sugUserNav: false,
      sugIsRecent: false,
      pkEnterLockUntil: 0,
      pkEnterLockQueue: [],
      scEnterLockUntil: 0,
      scEnterLockQueue: [],
      scWedgeBuf: scWedgeBurstInitial(),
      window: { ScScanWedge },
      Date: { now: () => fakeNow },
      $: (id) => (id === "q" ? qEl : id === "sug" ? sugEl : null),
      hideSug: () => {},
      runSuggest: () => {},
      renderSug: () => {},
      renderRecentSug: () => {},
      infoSearchActive: () => false,
      scCountWedgeScanReady: () => false,
      pkPackWedgeScanReady: () => true,
      pkPackBoxActive: () => true,
      pkAnyModalOpen: () => false,
      keepScanFocusPreferred: () => true,
      refocusPackScanInput: () => {},
      scRejectCountScanWhileSheet: () => false,
      scWedgeBufEnsure: () => sb.scWedgeBuf,
      scWedgeBufReset: () => { ScScanWedge.scWedgeBurstReset(sb.scWedgeBuf); },
      pkScan: (code, typed) => { pkScanCalls.push({ code, typed }); },
      scScan: () => {},
      searchManual: () => {
        const val = qEl.value.trim();
        searchManualCalls.push(val);
        qEl.value = "";
        pkScanCalls.push({ code: val, typed: true });
      },
      pkDrainEnterLockQueue: () => {},
      scDrainEnterLockQueue: () => {},
      clearTimeout: () => {},
      setTimeout: () => {},
    };
    vm.createContext(sb);
    vm.runInContext(listenerSrc, sb);
    assert.equal(typeof keydownHandler, "function");

    function typeIntoQ(text, stepMs, terminator = "Enter", opts = {}) {
      qEl.value = "";
      fakeNow += opts.gapBeforeMs !== undefined ? opts.gapBeforeMs : 500;
      for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        fakeNow += stepMs;
        if (ch === "+" || (ch >= "A" && ch <= "Z")) {
          keydownHandler({
            key: "Shift",
            keyCode: 16,
            shiftKey: true,
            isComposing: false,
            ctrlKey: false,
            metaKey: false,
            altKey: false,
            preventDefault: () => {},
            stopPropagation: () => {},
          });
        }
        let prevented = false;
        keydownHandler({
          key: ch,
          keyCode: ch.charCodeAt(0),
          shiftKey: ch === "+" || (ch >= "A" && ch <= "Z"),
          isComposing: false,
          ctrlKey: false,
          metaKey: false,
          altKey: false,
          preventDefault: () => { prevented = true; },
          stopPropagation: () => {},
        });
        if (!prevented) qEl.value += ch;
      }
      fakeNow += stepMs;
      keydownHandler({
        key: terminator,
        keyCode: terminator === "Enter" ? 13 : 9,
        isComposing: false,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        preventDefault: () => {},
        stopPropagation: () => {},
      });
    }

    return { typeIntoQ, pkScanCalls, searchManualCalls, qEl, sb };
  }

  // 1) Fast (15ms) & slow (35ms) USB Prestige QR + Enter into focused #q -> clean SKU (no '+ ...' tail!)
  for (const stepMs of [15, 35]) {
    for (const [payload, expected] of [
      ["LG790200+ 01/May/2026", "LG790200"],
      ["LG790201+ 5/May/2026", "LG790201"],
      ["1110042+ 5/Nov/2025", "1110042"],
      ["LG790200+ LOT99", "LG790200"],
      ["LG790200+ BOX5", "LG790200"],
      ["NEW9999+ 5/May/2026", "NEW9999"],
    ]) {
      const h = makePackQHarness();
      h.typeIntoQ(payload, stepMs, "Enter");
      assert.equal(h.pkScanCalls.length, 1, `Packing #q Enter ${stepMs}ms ${payload} must invoke pkScan once`);
      assert.equal(h.pkScanCalls[0].code, expected, `Packing #q Enter ${stepMs}ms ${payload} must strip '+' tail to ${expected}`);
    }
  }

  // 2) USB Prestige QR + Tab into focused #q -> clean SKU
  {
    const h = makePackQHarness();
    h.typeIntoQ("LG790200+ LOT99", 15, "Tab");
    assert.equal(h.pkScanCalls.length, 1);
    assert.equal(h.pkScanCalls[0].code, "LG790200", "Packing #q Tab must strip '+' tail to LG790200");
  }

  // 3) Rapid back-to-back Packing #q scans hitting pkEnterLockUntil must enqueue clean trimmed SKU (Enter & Tab)
  {
    const h = makePackQHarness();
    h.typeIntoQ("LG790200+ 01/May/2026", 5, "Enter");
    // Second scan finishes within 120ms pkEnterLockUntil window -> queued in pkEnterLockQueue
    h.typeIntoQ("LG790201+ 5/May/2026", 2, "Enter", { gapBeforeMs: 20 });
    assert.equal(h.pkScanCalls.length, 1);
    assert.equal(h.pkScanCalls[0].code, "LG790200");
    assert.deepEqual(h.sb.pkEnterLockQueue, ["LG790201"], "rapid locked Enter scan must enqueue trimmed SKU");

    const hTab = makePackQHarness();
    hTab.typeIntoQ("LG790200+ 01/May/2026", 5, "Tab");
    hTab.typeIntoQ("1110042+ 5/Nov/2025", 2, "Tab", { gapBeforeMs: 20 });
    assert.equal(hTab.pkScanCalls.length, 1);
    assert.equal(hTab.pkScanCalls[0].code, "LG790200");
    assert.deepEqual(hTab.sb.pkEnterLockQueue, ["1110042"], "rapid locked Tab scan must enqueue trimmed SKU");
  }

  // 4) Normal SKU, manual *qty, and slow human search with '+' remain completely untouched
  {
    const h = makePackQHarness();
    h.typeIntoQ("8055596189310", 15, "Enter");
    h.typeIntoQ("LG790200*5", 110, "Enter");
    h.typeIntoQ("SPF50+ PA+++", 110, "Enter");
    assert.deepEqual(
      h.pkScanCalls.map((c) => c.code),
      ["8055596189310", "LG790200*5", "SPF50+ PA+++"],
      "normal barcode, manual *qty, and slow human search must remain untouched"
    );
  }
});

test("Bug #4 Review #1 & #2: 4-7 digit numeric SKUs with post-'+' punctuation commit cleanly; pre-'+' noise & <4-char truncated heads reject", () => {
  // Finding #1: post-'+' punctuation (':', '.', '#') must NOT reject valid 4-7 digit numeric SKUs
  const numericWithTailPunct = [
    ["1110042+ MFG: 20/Nov/2025", "1110042"],
    ["1110042+ MFG. 20/Nov/2025", "1110042"],
    ["1110042+ 20.Nov.2025", "1110042"],
    ["1110042+ LOT#99", "1110042"],
    ["000002+ MFG: 01/May/2026", "000002"],
  ];
  for (const [payload, expected] of numericWithTailPunct) {
    const r = feedWedge(payload, { stepMs: 15, terminator: "Enter", withShift: true });
    assert.equal(r.term.commit, true, `${payload} must commit despite post-'+' punctuation`);
    assert.equal(r.term.text, expected, `${payload} must commit ${expected}`);
  }

  // Pre-'+' noise on numeric SKU must STILL be rejected, and Thai-layout month noise must STILL be rejected
  const noisyRejects = [
    "1\u0e01110042+ 01/May/2026",
    "1110042+ 10/\u0e01\u0e02\u0e14/2026",
    "RA152230+ 10/\u0e01\u0e02\u0e14/2026",
  ];
  for (const payload of noisyRejects) {
    const r = feedWedge(payload, { stepMs: 10, terminator: "Enter" });
    assert.equal(r.term.commit, false, `noisy burst ${payload} must be rejected`);
  }

  // Finding #2: late mid-burst landing with < SC_WEDGE_BURST_MIN_LEN (4) chars before '+' must NOT commit
  for (const shortPayload of ["0+ 01/May/2026", "00+ 01/May/2026", "200+ 01/May/2026"]) {
    const r = feedWedge(shortPayload, { stepMs: 12, terminator: "Enter" });
    assert.equal(r.term.commit, false, `short head ${shortPayload} (< 4 chars) must NOT commit`);
    assert.equal(r.term.text, "", `short head ${shortPayload} must return empty text`);
  }

  // Exact boundary: 4-char head before '+' MUST commit
  const boundary4 = feedWedge("1107+ 01/May/2026", { stepMs: 12, terminator: "Enter" });
  assert.equal(boundary4.term.commit, true, "4-char head before '+' must commit");
  assert.equal(boundary4.term.text, "1107");
});

/* ============================ BUG #2 ============================ */

function makeScResolveHarness({ catalogRows = [], sohRows = [], withCatalogCore = true } = {}) {
  const fns = [
    "unpack",
    "norm",
    "gtinOf",
    "addKey",
    "addCode",
    "buildIndex",
    "variants",
    "findExact",
    "skuToken",
    "candidates",
    "lookup",
    "scStripTick",
    "scScanCode",
    "scKey",
    "scEans",
    "scFindSoh",
    "scResolve",
  ];
  const extracted = fns.map((name) => extractFunction(PI_HTML, name));
  if (/function scBarcodeKeys\s*\(/.test(PI_HTML)) {
    extracted.push(extractFunction(PI_HTML, "scBarcodeKeys"));
  }
  const sohIndex = withCatalogCore ? CatalogCore.buildSohLookupIndex(sohRows) : null;
  const sb = {
    INDEX: {},
    BYSKU: Object.create(null),
    CATALOG: [],
    META: { count: 0, updated: "" },
    SC: {
      sess: { soh: sohRows },
      sohIndex,
    },
    window: {
      CatalogCore: withCatalogCore ? CatalogCore : null,
      ScScanCode,
    },
    CatalogCore: withCatalogCore ? CatalogCore : null,
    ScScanCode,
    scSohRowForPicker: () => null,
    URL,
  };
  vm.createContext(sb);
  vm.runInContext(extracted.join("\n"), sb);
  sb.buildIndex({ rows: catalogRows });
  return sb;
}

test("Bug #2: scResolve matches 12<->13 digit UPC-A (and 11/14 digit leading-zero forms) across SOH and Master while guarding <8-digit SKUs", () => {
  const catalogRows = [
    ["SKU-SOH12", "BRAND", "", "SOH 12-DIGIT ITEM", "STOCK", "EDP", "Active", "042100005264", "", ""],
    ["SKU-CAT12", "BRAND", "", "CAT 12-DIGIT ITEM", "STOCK", "EDP", "Active", "719346012345", "", ""],
    ["SKU-SOH13", "BRAND", "", "SOH 13-DIGIT ITEM", "STOCK", "EDP", "Active", "0888066001234", "", ""],
    ["SKU-CAT13", "BRAND", "", "CAT 13-DIGIT ITEM", "STOCK", "EDP", "Active", "0654321098765", "", ""],
    ["SKU-SHARED-A", "BRAND", "", "SHARED UPC STOCK", "STOCK", "EDP", "Active", "012345678905", "", ""],
    ["SKU-SHARED-B", "BRAND", "", "SHARED UPC TESTER", "TESTER", "EDP", "Active", "0012345678905", "", ""],
    ["000002", "BRAND", "", "SHORT ZERO SKU", "GWP", "GWP", "Active", "0000002", "", ""],
  ];
  const sohRows = [
    { sku: "SKU-SOH12", barcode: "042100005264", desc: "SOH 12-DIGIT ITEM", qty: 3 },
    { sku: "SKU-SOH13", barcode: "0888066001234", desc: "SOH 13-DIGIT ITEM", qty: 2 },
    { sku: "SKU-SOH11", barcode: "42100005269", desc: "EXCEL ZERO DROPPED 11-DIGIT", qty: 1 },
  ];
  const sb = makeScResolveHarness({ catalogRows, sohRows });

  // 1) Camera emits 13-digit UPC-A with leading '0' ("0042100005264") -> matches 12-digit SOH ("042100005264")
  const r1 = sb.scResolve("0042100005264");
  assert.equal(r1.cands.length, 1, "13-digit scan must match 12-digit SOH barcode");
  assert.equal(r1.cands[0].sku, "SKU-SOH12");
  assert.equal(r1.cands[0].from, "soh-ean");

  // 2) Camera emits 13-digit ("0719346012345") -> matches 12-digit Master catalog ("719346012345")
  const r2 = sb.scResolve("0719346012345");
  assert.equal(r2.cands.length, 1, "13-digit scan must match 12-digit Master catalog barcode");
  assert.equal(r2.cands[0].sku, "SKU-CAT12");
  assert.equal(r2.cands[0].from, "ean");

  // 3) Reverse: 12-digit scan ("888066001234") -> matches 13-digit SOH ("0888066001234")
  const r3 = sb.scResolve("888066001234");
  assert.equal(r3.cands.length, 1, "12-digit scan must match 13-digit SOH barcode");
  assert.equal(r3.cands[0].sku, "SKU-SOH13");
  assert.equal(r3.cands[0].from, "soh-ean");

  // 4) Reverse: 12-digit scan ("654321098765") -> matches 13-digit Master catalog ("0654321098765")
  const r4 = sb.scResolve("654321098765");
  assert.equal(r4.cands.length, 1, "12-digit scan must match 13-digit Master catalog barcode");
  assert.equal(r4.cands[0].sku, "SKU-CAT13");
  assert.equal(r4.cands[0].from, "ean");

  // 5) 13-digit scan ("0042100005269") -> matches Excel zero-dropped 11-digit SOH ("42100005269")
  const r5 = sb.scResolve("0042100005269");
  assert.equal(r5.cands.length, 1, "13-digit scan must match 11-digit zero-dropped SOH barcode");
  assert.equal(r5.cands[0].sku, "SKU-SOH11");
  assert.equal(r5.cands[0].from, "soh-ean");

  // 6) Shared UPC-A where one row has 12-digit and another has 13-digit -> BOTH candidates returned
  const r6 = sb.scResolve("0012345678905");
  assert.deepEqual(
    Array.from(r6.cands, (c) => c.sku).sort(),
    ["SKU-SHARED-A", "SKU-SHARED-B"],
    "shared 12/13-digit UPC-A must return both candidates for picker"
  );

  // 7) Short leading-zero code (<8 digits after zero strip) must NOT falsely cross-match via barcodeIndexKeys
  assert.deepEqual(barcodeIndexKeys("000002"), ["000002"]);
  const r7 = sb.scResolve("000002");
  assert.equal(r7.cands.length, 1);
  assert.equal(r7.cands[0].sku, "000002");
  assert.equal(r7.cands[0].from, "sku", "000002 must match SKU, NOT cross-match 7-digit EAN 0000002");
});

test("Bug #2: scResolve preserves strict priority order: soh-ean -> ean -> soh (SKU) -> sku", () => {
  const catalogRows = [
    ["CAT-ONLY-EAN", "BRAND", "", "CAT EAN ITEM", "STOCK", "EDP", "Active", "0042100005264", "", ""],
    ["CAT-EAN-ONLY", "BRAND", "", "CAT EAN 2", "STOCK", "EDP", "Active", "719346012345", "", ""],
    ["SKU-IN-BOTH", "BRAND", "", "BOTH ITEM", "STOCK", "EDP", "Active", "", "", ""],
    ["T-SKU-IN-BOTH", "BRAND", "", "BOTH TESTER", "TESTER", "EDP", "Active", "", "", ""],
    ["CAT-SKU-ONLY", "BRAND", "", "CAT SKU", "STOCK", "EDP", "Active", "", "", ""],
  ];
  const sohRows = [
    { sku: "SOH-WIN-EAN", barcode: "042100005264", desc: "SOH EAN WINNER", qty: 5 },
    { sku: "SKU-IN-BOTH", barcode: "", desc: "SOH SKU", qty: 4 },
    { sku: "T-SKU-IN-BOTH", barcode: "", desc: "SOH TESTER SKU", qty: 1 },
  ];
  const sb = makeScResolveHarness({ catalogRows, sohRows });

  // Priority 1: soh-ean beats catalog ean (even across 12<->13 digit forms)
  const p1 = sb.scResolve("0042100005264");
  assert.equal(p1.cands.length, 1);
  assert.equal(p1.cands[0].sku, "SOH-WIN-EAN");
  assert.equal(p1.cands[0].from, "soh-ean");

  // Priority 2: ean (catalog) when not in soh-ean
  const p2 = sb.scResolve("0719346012345");
  assert.equal(p2.cands.length, 1);
  assert.equal(p2.cands[0].sku, "CAT-EAN-ONLY");
  assert.equal(p2.cands[0].from, "ean");

  // Priority 3: soh (SKU + T- tester pair) beats catalog sku for the same SKU
  const p3 = sb.scResolve("SKU-IN-BOTH");
  const bySku3 = Object.fromEntries(p3.cands.map((c) => [c.sku, c.from]));
  assert.equal(bySku3["SKU-IN-BOTH"], "soh");
  assert.equal(bySku3["T-SKU-IN-BOTH"], "soh");

  // Priority 4: sku (catalog only)
  const p4 = sb.scResolve("CAT-SKU-ONLY");
  assert.equal(p4.cands.length, 1);
  assert.equal(p4.cands[0].sku, "CAT-SKU-ONLY");
  assert.equal(p4.cands[0].from, "sku");
});

/* ============================ BUG #3 ============================ */

test("Bug #3a: normalizeBarcode accepts 4-7 digit numeric SKUs ONLY for code_128/code128/qr_code and keeps rejecting empty/other formats", () => {
  const { normalizeBarcode } = CamBarcode;

  // 4-7 digits + code_128 / code128 / Code128 / qr_code / QRCode -> ok: true
  for (const code of ["1234", "12345", "000002", "1110042"]) {
    for (const fmt of ["code_128", "code128", "Code128", "qr_code", "QRCode"]) {
      const r = normalizeBarcode(code, { format: fmt });
      assert.equal(r.ok, true, `${code} with format ${fmt} must be accepted`);
      assert.equal(r.text, code, `${code} with format ${fmt} must keep verbatim text`);
    }
  }

  // 4-7 digits + empty or retail/other format -> STILL rejected (partial)
  for (const code of ["1234", "12345", "000002", "1110042"]) {
    for (const fmt of [undefined, "", "ean_13", "EAN13", "ean_8", "upc_a", "upc_e"]) {
      const r = normalizeBarcode(code, fmt === undefined ? undefined : { format: fmt });
      assert.equal(r.ok, false, `${code} with format ${JSON.stringify(fmt)} must stay rejected`);
      assert.equal(r.reason, "partial");
    }
  }

  // < 4 digits still rejected even with code_128 / qr_code
  for (const fmt of ["code_128", "qr_code"]) {
    const r = normalizeBarcode("123", { format: fmt });
    assert.equal(r.ok, false, `3-digit code with ${fmt} must stay rejected`);
    assert.equal(r.reason, "short");
  }
});

test("Bug #3b: normalizeBarcode 8-digit UPC-E skips expansion ONLY for ean_8/qr_code/code_128 and keeps expanding when format is empty or upc_e", () => {
  const { normalizeBarcode, gtinChecksumOk } = CamBarcode;

  // Verify test fixtures pass GTIN checksum and start with 0/1 (trigger expandUpce when format unknown)
  assert.equal(gtinChecksumOk("10000083"), true);
  assert.equal(gtinChecksumOk("01234565"), true);

  // Format empty / unknown -> MUST STILL expand UPC-E (explicit user requirement)
  const empty1 = normalizeBarcode("10000083");
  assert.equal(empty1.ok, true);
  assert.equal(empty1.kind, "upce");
  assert.equal(empty1.text, "0100000000083");

  const empty2 = normalizeBarcode("01234565", { format: "" });
  assert.equal(empty2.ok, true);
  assert.equal(empty2.kind, "upce");
  assert.equal(empty2.text, "0012345000065");

  // Explicit upc_e / UPCE -> MUST expand UPC-E
  for (const fmt of ["upc_e", "UPCE", "UPC-E"]) {
    const upce = normalizeBarcode("01234565", { format: fmt });
    assert.equal(upce.ok, true);
    assert.equal(upce.kind, "upce");
    assert.equal(upce.text, "0012345000065");
  }

  // Explicit ean_8 / EAN-8 / EAN8 -> MUST NOT expand UPC-E
  for (const fmt of ["ean_8", "EAN-8", "EAN8"]) {
    const e1 = normalizeBarcode("10000083", { format: fmt });
    assert.equal(e1.ok, true);
    assert.equal(e1.text, "10000083", `10000083 with ${fmt} must NOT expand UPC-E`);
    assert.equal(e1.kind, "ean8");

    const e2 = normalizeBarcode("01234565", { format: fmt });
    assert.equal(e2.ok, true);
    assert.equal(e2.text, "01234565", `01234565 with ${fmt} must NOT expand UPC-E`);
    assert.equal(e2.kind, "ean8");
  }

  // Explicit code_128 / Code128 / qr_code / QRCode -> MUST NOT expand UPC-E
  for (const fmt of ["code_128", "code128", "Code128", "qr_code", "QRCode"]) {
    const r = normalizeBarcode("10000083", { format: fmt });
    assert.equal(r.ok, true);
    assert.equal(r.text, "10000083", `10000083 with ${fmt} must NOT expand UPC-E`);
    assert.equal(r.kind, "code128");
  }
});

test("Bug #3c: normalizeBarcodeFormat maps zxing format names to native snake_case keys", () => {
  assert.equal(typeof CamBarcode.normalizeBarcodeFormat, "function", "normalizeBarcodeFormat must be exported from cam-barcode.mjs");
  const fn = CamBarcode.normalizeBarcodeFormat;
  assert.equal(fn("Code128"), "code_128");
  assert.equal(fn("code128"), "code_128");
  assert.equal(fn("code_128"), "code_128");
  assert.equal(fn("EAN-8"), "ean_8");
  assert.equal(fn("EAN8"), "ean_8");
  assert.equal(fn("ean_8"), "ean_8");
  assert.equal(fn("EAN-13"), "ean_13");
  assert.equal(fn("EAN13"), "ean_13");
  assert.equal(fn("UPC-A"), "upc_a");
  assert.equal(fn("UPCA"), "upc_a");
  assert.equal(fn("UPC-E"), "upc_e");
  assert.equal(fn("UPCE"), "upc_e");
  assert.equal(fn("QRCode"), "qr_code");
  assert.equal(fn("QRCodeModel2"), "qr_code");
  assert.equal(fn("qr_code"), "qr_code");
  assert.equal(fn("DataMatrix"), "data_matrix");
  assert.equal(fn(""), "");
  assert.equal(fn(null), "");
});

test("Bug #3d: cam-zxing-worker posts results[0].format and cam-scan wasm path forwards normalized format to considerText", async () => {
  // 1) Execute cam-zxing-worker.mjs onmessage directly in VM with mocked readBarcodes
  const posted = [];
  let mockResults = [{ text: "1110042", format: "Code128" }];
  const workerSelf = {
    onmessage: null,
    postMessage(msg) {
      posted.push(msg);
    },
  };
  // Strip import.meta.url references & inject mocked loadZxingApi/readBarcodes
  const patchedWorker = WORKER_SRC
    .replace(/import\.meta\.url/g, '"file:///mock/product-info/lib/cam-zxing-worker.mjs"')
    .replace(
      "var prepareZXingModule = null;\nvar readBarcodes = null;",
      "var prepareZXingModule = function(){ return Promise.resolve(); };\nvar readBarcodes = function(){ return Promise.resolve(__getMockResults()); };"
    );
  const wCtx = {
    self: workerSelf,
    URL,
    Uint8ClampedArray,
    ImageData: function ImageData(data, w, h) {
      this.data = data;
      this.width = w;
      this.height = h;
    },
    __getMockResults: () => mockResults,
  };
  vm.createContext(wCtx);
  vm.runInContext(patchedWorker, wCtx);
  assert.equal(typeof workerSelf.onmessage, "function");

  const frameBuf = new Uint8ClampedArray(16).buffer;
  workerSelf.onmessage({ data: { id: 1, width: 2, height: 2, buffer: frameBuf, formats: ["Code128"] } });
  for (let i = 0; i < 10 && posted.length < 1; i++) await tick();
  assert.equal(posted.length, 1);
  assert.equal(posted[0].id, 1);
  assert.equal(posted[0].ok, true);
  assert.equal(posted[0].text, "1110042");
  assert.equal(posted[0].format, "Code128", "worker must include results[0].format in postMessage");

  mockResults = [{ text: "10000083", format: "EAN8" }];
  workerSelf.onmessage({ data: { id: 2, width: 2, height: 2, buffer: new Uint8ClampedArray(16).buffer, formats: ["EAN8"] } });
  for (let i = 0; i < 10 && posted.length < 2; i++) await tick();
  assert.equal(posted[1].text, "10000083");
  assert.equal(posted[1].format, "EAN8", "worker must include EAN8 format in postMessage");

  // 2) Verify cam-scan.mjs wasm path preserves worker format through decodeWithZxingWorker -> decodeRoiWithWasm -> loopTick -> considerText
  assert.doesNotMatch(
    CAM_SCAN_SRC,
    /decodeRoiWithWasm\(v\)\.then\(function \(text\) \{\s*return \{ text: text \|\| "", format: "" \};/,
    "cam-scan.mjs wasm path must NOT discard format to empty string"
  );

  // Execute live createCamController wasm path with a mocked Worker (no BarcodeDetector -> wasm fallback)
  const prevWorker = globalThis.Worker;
  const prevBarcodeDetector = globalThis.BarcodeDetector;
  let workerReplyQueue = [
    { text: "1110042", format: "Code128" },
    { text: "1110042", format: "Code128" }, // 2nd hit for wasm Code128 consensus (need=2)
    { text: "10000083", format: "EAN8" },   // 1 hit for checksum-valid EAN8 (need=1), must NOT expand UPC-E
    { text: "12345", format: "" },          // empty format 5-digit -> must be rejected
    { text: "12345", format: "" },
  ];
  class MockWorker {
    constructor() {
      this._listeners = [];
    }
    addEventListener(type, fn) {
      if (type === "message") this._listeners.push(fn);
    }
    removeEventListener(type, fn) {
      this._listeners = this._listeners.filter((f) => f !== fn);
    }
    postMessage(msg) {
      if (msg.warm) {
        queueMicrotask(() => this._emit({ id: msg.id, text: "", format: "", ok: true, warm: true }));
        return;
      }
      const next = workerReplyQueue.length ? workerReplyQueue.shift() : { text: "", format: "" };
      queueMicrotask(() => this._emit({ id: msg.id, text: next.text, format: next.format, ok: true }));
    }
    _emit(data) {
      for (const fn of this._listeners.slice()) fn({ data });
    }
  }

  const hits = [];
  const fakeCanvas = {
    width: 100,
    height: 50,
    getContext() {
      return {
        drawImage() {},
        getImageData(x, y, w, h) {
          return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
        },
      };
    },
  };
  const nodes = { reader: { innerHTML: "" }, "file-reader": { innerHTML: "" } };
  globalThis.document = {
    getElementById(id) {
      return nodes[id] || null;
    },
    createElement(tag) {
      if (tag === "canvas") return fakeCanvas;
      return { src: "", onload: null, onerror: null, style: {} };
    },
    head: { appendChild() {} },
    querySelector(sel) {
      if (sel === "#reader video") {
        return {
          readyState: 4,
          videoWidth: 640,
          videoHeight: 480,
          srcObject: { getVideoTracks: () => [{ readyState: "live" }] },
        };
      }
      return null;
    },
  };
  globalThis.window = globalThis;
  delete globalThis.BarcodeDetector;
  globalThis.Worker = MockWorker;
  installMockScanner();

  const cam = createCamController({
    readerId: "reader",
    fileReaderId: "file-reader",
    getMode: () => "count",
    isEnabled: () => true,
    onHit: (text, meta) => hits.push({ text, meta }),
    onLive: () => {},
    onError: () => {},
  });

  try {
    cam.start();
    // Wait long enough for 5 loop ticks (~100ms each) to process all queued worker replies
    for (let i = 0; i < 80 && hits.length < 2; i++) {
      await new Promise((r) => setTimeout(r, 15));
    }
    // Give extra ticks to confirm "12345" with empty format is rejected (never emits 3rd hit)
    await new Promise((r) => setTimeout(r, 250));
    assert.equal(hits.length, 2, `expected 2 hits (1110042 Code128 + 10000083 EAN8), got ${JSON.stringify(hits)}`);
    assert.equal(hits[0].text, "1110042");
    assert.equal(hits[0].meta.format, "code_128");
    assert.equal(hits[1].text, "10000083", "wasm EAN8 10000083 must NOT expand UPC-E to 0100000000083");
    assert.equal(hits[1].meta.format, "ean_8");
  } finally {
    await cam.stop();
    if (prevWorker === undefined) delete globalThis.Worker;
    else globalThis.Worker = prevWorker;
    if (prevBarcodeDetector !== undefined) globalThis.BarcodeDetector = prevBarcodeDetector;
  }
});

// =============================================================================
// Bug #7: Scan while !catLoaded must NOT record NIM / Not Found, must warn,
//         must clear scan locks & dup guards, and must NOT block SOH hits.
// =============================================================================
const CAT_LOADING_WARN_MSG =
  "กำลังโหลดรายการสินค้า… สแกนใหม่อีกครั้ง · Catalog loading, please rescan";

function extractOptionalHelper(html, fnName) {
  try {
    return extractFunction(html, fnName);
  } catch (_) {
    return "";
  }
}

function extractCatLoadingMsgVar(html) {
  const m = html.match(/var\s+CAT_LOADING_SCAN_MSG\s*=\s*[^;]+;/);
  return m ? m[0] : "";
}

test("Bug #7a: Packing pkScan + onScanFromCam blocks NIM/picker when !catLoaded, clears dup guard, and allows immediate rescan after catalog loads", () => {
  const helpersSrc = [
    extractCatLoadingMsgVar(PI_HTML),
    extractOptionalHelper(PI_HTML, "resetScanGuardsForCatLoading"),
    extractOptionalHelper(PI_HTML, "warnCatalogLoadingRescan"),
    extractFunction(PI_HTML, "applyDecoded"),
    extractFunction(PI_HTML, "onScanFromCam"),
    extractFunction(PI_HTML, "pkScan"),
  ].filter(Boolean).join("\n");

  const catalogRow = { sku: "LE883300", eans: ["3614273667562"], desc: "PRADA PARADOXE", group: "STOCK" };

  function makePackHarness({ catLoaded = false, existingNim = false } = {}) {
    const box = {
      id: "B1",
      lines: existingNim ? [{ k: "N:3614273667562", ean: "3614273667562", desc: "OLD NIM", qty: 1 }] : [],
    };
    const toasts = [];
    const added = [];
    const unknowns = [];
    const picks = [];
    const feedbacks = [];
    let persistCalls = 0;
    let deltaCalls = 0;
    let pkAfterCalls = 0;
    let refocusCalls = 0;

    const sb = {
      window: {},
      MODE: "pack",
      PKVIEW: "box",
      SC: { view: "home", work: "count", mode: "scan", sess: null },
      catLoaded,
      pkSheetOpen: false,
      lastKey: "",
      lastAt: 0,
      pkResumeAt: Date.now(),
      scScanLock: false,
      scLastScan: "",
      scLastAt: 0,
      Date,
      norm: (s) => String(s || "").trim().replace(/\s+/g, ""),
      scScanCode: (s) => String(s || "").trim(),
      scCur: () => null,
      scIsDup: () => false,
      scCountSheetBlocksScan: () => false,
      scRejectCountScanWhileSheet: () => false,
      pkGuardNotSaving: () => false,
      syncCamState: () => {},
      vibrate: () => {},
      beep: () => {},
      parseScScan: () => null,
      parsePackScan: () => null,
      curBox: () => box,
      parsePkSearchQty: (raw) => ({ query: String(raw || "").trim(), qty: 1 }),
      lookup: (code) => (sb.catLoaded && String(code) === "3614273667562" ? [catalogRow] : null),
      searchTypeFilterRows: (rows) => rows || [],
      pkScanTypeBlocked: () => {},
      pkAdd: (row, code, qty) => {
        added.push({ sku: row.sku, code, qty });
        box.lines.push({ k: "S:" + row.sku, sku: row.sku, qty });
        return true;
      },
      pkPick: (rows, code, msg, allowUnknown, qty) => {
        picks.push({ rows, code, allowUnknown, qty });
      },
      findLine: (b, k) => b.lines.find((l) => l.k === k) || null,
      pkConfirmBigQty: () => true,
      pkMarkTouched: () => {},
      pkRecordScanStage: () => null,
      boxSeqOf: () => 1,
      pkInvalidateSaveId: () => {},
      pkPersist: () => { persistCalls++; },
      pkEnqueueDelta: () => { deltaCalls++; },
      pkRenderBox: () => {},
      pkScrollScanStageIntoView: () => {},
      pkAfterAddFeedback: () => {},
      pkAfter: () => {
        pkAfterCalls++;
        sb.pkResumeAt = Date.now();
      },
      refocusPackScanInput: () => { refocusCalls++; },
      suggestLegacy: () => [{ row: catalogRow }],
      pkFeedback: (kind) => { feedbacks.push(kind); },
      pkUnknown: (code) => { unknowns.push(code); },
      toast: (msg, kind) => { toasts.push({ msg, kind }); },
      showHits: () => {},
      logScan: () => {},
    };
    sb.window = sb;
    vm.createContext(sb);
    vm.runInContext(helpersSrc, sb);
    return {
      sb,
      box,
      toasts,
      added,
      unknowns,
      picks,
      feedbacks,
      getPersist: () => persistCalls,
      getDelta: () => deltaCalls,
      getPkAfter: () => pkAfterCalls,
      getRefocus: () => refocusCalls,
    };
  }

  // 1) Camera scan while !catLoaded -> no NIM, no picker, warn toast, lastKey cleared, pkAfter called
  {
    const h = makePackHarness({ catLoaded: false });
    h.sb.onScanFromCam("3614273667562", { src: "native" });
    assert.equal(h.box.lines.length, 0, "must NOT add any line to box while !catLoaded");
    assert.equal(h.unknowns.length, 0, "must NOT open pkUnknown while !catLoaded");
    assert.equal(h.picks.length, 0, "must NOT open pkPick while !catLoaded");
    assert.equal(h.getPersist(), 0);
    assert.equal(h.getDelta(), 0);
    assert.equal(h.getPkAfter(), 1, "must schedule pkAfter so paused camera resumes");
    assert.equal(h.sb.lastKey, "", "must clear lastKey so immediate rescan is not blocked by 1800ms dup guard");
    assert.deepEqual(h.toasts, [{ msg: CAT_LOADING_WARN_MSG, kind: "warn" }]);

    // 2) Immediately after catalog finishes loading, rescanning the EXACT same code via camera must work
    h.sb.catLoaded = true;
    h.sb.onScanFromCam("3614273667562", { src: "native" });
    assert.equal(h.added.length, 1, "rescan of same barcode after catLoaded=true must succeed immediately");
    assert.equal(h.added[0].sku, "LE883300");
  }

  // 3) USB/typed scan while !catLoaded (even if box already has an N: line) -> must NOT increment NIM or open suggestLegacy picker
  {
    const h = makePackHarness({ catLoaded: false, existingNim: true });
    h.sb.pkScan("3614273667562", true);
    assert.equal(h.box.lines[0].qty, 1, "must NOT increment existing NIM line while !catLoaded");
    assert.equal(h.picks.length, 0, "must NOT call suggestLegacy -> pkPick while !catLoaded");
    assert.equal(h.unknowns.length, 0);
    assert.equal(h.getPersist(), 0);
    assert.deepEqual(h.toasts, [{ msg: CAT_LOADING_WARN_MSG, kind: "warn" }]);
  }

  // 4) Regression: catLoaded=true + unknown code -> existing pkUnknown behavior unchanged
  {
    const h = makePackHarness({ catLoaded: true });
    h.sb.pkScan("9999999999999", false);
    assert.deepEqual(h.unknowns, ["9999999999999"], "catLoaded=true miss must still open pkUnknown");
    assert.equal(h.toasts.length, 0);
  }
});

test("Bug #7b: Stock Count scScan blocks NIM count when !catLoaded, unlocks scScanLock/scIsDup for rescan, and STILL counts SOH hits", () => {
  const helpersSrc = [
    extractCatLoadingMsgVar(PI_HTML),
    extractOptionalHelper(PI_HTML, "resetScanGuardsForCatLoading"),
    extractOptionalHelper(PI_HTML, "warnCatalogLoadingRescan"),
    extractFunction(PI_HTML, "scScanCode"),
    extractFunction(PI_HTML, "scKey"),
    extractFunction(PI_HTML, "scIsDup"),
    extractFunction(PI_HTML, "scMarkAccepted"),
    extractFunction(PI_HTML, "scUnlockScan"),
    extractFunction(PI_HTML, "scEans"),
    extractFunction(PI_HTML, "scBarcodeKeys"),
    extractFunction(PI_HTML, "scResolve"),
    extractFunction(PI_HTML, "applyDecoded"),
    extractFunction(PI_HTML, "onScanFromCam"),
    extractFunction(PI_HTML, "scScan"),
  ].filter(Boolean).join("\n");

  const sohRow = { sku: "SOH-001", barcode: "3360374507206", desc: "IN SOH ITEM", brand: "CACHAREL", qty: 5 };
  const catOnlyRow = { sku: "CAT-999", eans: ["8850000123456"], desc: "CATALOG ONLY ITEM", brand: "PRADA" };

  function makeCountHarness({ catLoaded = false } = {}) {
    const accepted = [];
    const toasts = [];
    let refocusCalls = 0;

    const sb = {
      window: {},
      CatalogCore,
      MODE: "count",
      PKVIEW: "home",
      SC: {
        view: "work",
        work: "count",
        mode: "scan",
        eanMem: {},
        sess: { id: "S1", soh: [sohRow] },
      },
      INDEX: {},
      catLoaded,
      pkSheetOpen: false,
      lastKey: "",
      lastAt: 0,
      pkResumeAt: 0,
      scScanLock: false,
      scLastScan: "",
      scLastAt: 0,
      Date,
      norm: (s) => String(s || "").trim().replace(/\s+/g, ""),
      scStripTick: (s) => String(s == null ? "" : s).replace(/^['\u2018\u2019]+/, "").trim(),
      scCur: () => sb.SC.sess,
      scWork: () => {},
      scSohRowForPicker: (sku) => (sku === "SOH-001" ? sohRow : null),
      scFindSoh: (sku) => (sku === "SOH-001" ? sohRow : null),
      scCountSheetBlocksScan: () => false,
      scRejectCountScanWhileSheet: () => false,
      pkGuardNotSaving: () => false,
      syncCamState: () => {},
      vibrate: () => {},
      beep: () => {},
      parseScScan: () => null,
      parsePackScan: () => null,
      lookup: (code) => (sb.catLoaded && String(code) === "8850000123456" ? [catOnlyRow] : null),
      scCheckScan: () => {},
      scPick: () => {},
      scPersist: () => {},
      scAccept: (c, raw, opt) => {
        accepted.push({ sku: c.sku, barcode: c.barcode, raw, flag: opt && opt.flag });
        sb.scMarkAccepted(raw);
      },
      refocusScScanInput: () => { refocusCalls++; },
      toast: (msg, kind) => { toasts.push({ msg, kind }); },
    };
    sb.window = sb;
    vm.createContext(sb);
    vm.runInContext(helpersSrc, sb);
    return { sb, accepted, toasts, getRefocus: () => refocusCalls };
  }

  // 1) !catLoaded + catalog-only barcode (not in SOH) via camera -> NOT counted, lock & dup cleared, warn toast
  {
    const h = makeCountHarness({ catLoaded: false });
    h.sb.onScanFromCam("8850000123456", { src: "native" });
    assert.equal(h.accepted.length, 0, "must NOT call scAccept / count NIM while !catLoaded");
    assert.equal(h.sb.scScanLock, false, "scScanLock must be released");
    assert.equal(h.sb.scIsDup("8850000123456"), false, "scIsDup must NOT block rescan of same code");
    assert.equal(h.sb.lastKey, "", "lastKey must be cleared");
    assert.deepEqual(h.toasts, [{ msg: CAT_LOADING_WARN_MSG, kind: "warn" }]);

    // 2) Immediately after catLoaded=true, rescanning same code via camera succeeds
    h.sb.catLoaded = true;
    h.sb.onScanFromCam("8850000123456", { src: "native" });
    assert.equal(h.accepted.length, 1, "rescan after catLoaded=true must count immediately");
    assert.equal(h.accepted[0].sku, "CAT-999");
    assert.equal(h.accepted[0].flag, "");
  }

  // 3) !catLoaded + barcode present in SOH -> MUST still count normally (not blocked!)
  {
    const h = makeCountHarness({ catLoaded: false });
    h.sb.onScanFromCam("3360374507206", { src: "native" });
    assert.equal(h.accepted.length, 1, "SOH hit must still count while !catLoaded");
    assert.equal(h.accepted[0].sku, "SOH-001");
    assert.equal(h.accepted[0].flag, "");
    assert.equal(h.toasts.length, 0, "SOH hit must NOT show catalog-loading warning");
  }

  // 4) Regression: catLoaded=true + unknown barcode -> still counts as NOT IN MASTER
  {
    const h = makeCountHarness({ catLoaded: true });
    h.sb.scScan("9999999999999", true);
    assert.equal(h.accepted.length, 1);
    assert.equal(h.accepted[0].flag, "NOT IN MASTER");
    assert.equal(h.accepted[0].barcode, "9999999999999");
  }
});

test("Bug #7c: Stock Count Check mode scCheckScan warns when !catLoaded + miss, allows SOH hits, and allows rescan after load", () => {
  const helpersSrc = [
    extractCatLoadingMsgVar(PI_HTML),
    extractOptionalHelper(PI_HTML, "resetScanGuardsForCatLoading"),
    extractOptionalHelper(PI_HTML, "warnCatalogLoadingRescan"),
    extractFunction(PI_HTML, "scScanCode"),
    extractFunction(PI_HTML, "scKey"),
    extractFunction(PI_HTML, "scIsDup"),
    extractFunction(PI_HTML, "scMarkAccepted"),
    extractFunction(PI_HTML, "scUnlockScan"),
    extractFunction(PI_HTML, "scEans"),
    extractFunction(PI_HTML, "scBarcodeKeys"),
    extractFunction(PI_HTML, "scResolve"),
    extractFunction(PI_HTML, "scCheckScan"),
  ].filter(Boolean).join("\n");

  const sohRow = { sku: "SOH-001", barcode: "3360374507206", desc: "IN SOH ITEM", brand: "CACHAREL", qty: 5 };
  const catOnlyRow = { sku: "CAT-999", eans: ["8850000123456"], desc: "CATALOG ONLY ITEM", brand: "PRADA" };

  function makeCheckHarness({ catLoaded = false } = {}) {
    const shown = [];
    const toasts = [];
    const sb = {
      window: {},
      CatalogCore,
      SC: { view: "work", work: "count", mode: "check", sess: { id: "S1", soh: [sohRow] } },
      INDEX: {},
      catLoaded,
      lastKey: "",
      lastAt: 0,
      scScanLock: false,
      scLastScan: "",
      scLastAt: 0,
      Date,
      scStripTick: (s) => String(s == null ? "" : s).replace(/^['\u2018\u2019]+/, "").trim(),
      scWork: () => {},
      scCheckSohContext: () => ({ ready: true, loading: false, needSoh: false }),
      scCheckLookupFromCand: (c, raw) => ({
        sku: c.sku || "",
        barcode: c.barcode || raw,
        inSoh: c.sku === "SOH-001",
        flag: c.sku ? "" : "NOT IN MASTER",
        status: { status: c.sku ? "ok" : "missing", text: c.sku ? "OK" : "ไม่มีในระบบ" },
      }),
      scCheckShow: (hit) => { shown.push(hit); },
      scPick: () => {},
      scSohRowForPicker: (sku) => (sku === "SOH-001" ? sohRow : null),
      scFindSoh: (sku) => (sku === "SOH-001" ? sohRow : null),
      lookup: (code) => (sb.catLoaded && String(code) === "8850000123456" ? [catOnlyRow] : null),
      vibrate: () => {},
      beep: () => {},
      refocusScScanInput: () => {},
      toast: (msg, kind) => { toasts.push({ msg, kind }); },
    };
    sb.window = sb;
    vm.createContext(sb);
    vm.runInContext(helpersSrc, sb);
    return { sb, shown, toasts };
  }

  // 1) !catLoaded + miss -> must NOT show "ไม่มีในระบบ", must unlock + warn
  {
    const h = makeCheckHarness({ catLoaded: false });
    h.sb.scCheckScan("8850000123456", false);
    assert.equal(h.shown.length, 0, "must NOT show not-in-master check card while !catLoaded");
    assert.equal(h.sb.scScanLock, false);
    assert.equal(h.sb.scIsDup("8850000123456"), false);
    assert.deepEqual(h.toasts, [{ msg: CAT_LOADING_WARN_MSG, kind: "warn" }]);

    // Rescan same code immediately after catLoaded=true -> shows hit
    h.sb.catLoaded = true;
    h.sb.scCheckScan("8850000123456", false);
    assert.equal(h.shown.length, 1);
    assert.equal(h.shown[0].sku, "CAT-999");
  }

  // 2) !catLoaded + SOH hit -> still shows SOH result
  {
    const h = makeCheckHarness({ catLoaded: false });
    h.sb.scCheckScan("3360374507206", false);
    assert.equal(h.shown.length, 1);
    assert.equal(h.shown[0].sku, "SOH-001");
  }

  // 3) Regression: catLoaded=true + unknown -> still shows NIM check card
  {
    const h = makeCheckHarness({ catLoaded: true });
    h.sb.scCheckScan("9999999999999", true);
    assert.equal(h.shown.length, 1);
    assert.equal(h.shown[0].flag, "NOT IN MASTER");
  }
});

test("Bug #7d: Product Info infoApplyScan + searchManual warns when !catLoaded + miss instead of showNotFound, resumes paused cam, and keeps catLoaded=true unchanged", () => {
  const helpersSrc = [
    extractCatLoadingMsgVar(PI_HTML),
    extractOptionalHelper(PI_HTML, "resetScanGuardsForCatLoading"),
    extractOptionalHelper(PI_HTML, "warnCatalogLoadingRescan"),
    extractFunction(PI_HTML, "applyDecoded"),
    extractFunction(PI_HTML, "onScanFromCam"),
    extractFunction(PI_HTML, "infoApplyScan"),
    extractFunction(PI_HTML, "searchManual"),
  ].filter(Boolean).join("\n");

  const catalogRow = { sku: "LE883300", eans: ["3614273667562"], desc: "PRADA PARADOXE" };

  function makeInfoHarness({ catLoaded = false, q = "3614273667562", camPaused = true } = {}) {
    const notFound = [];
    const shownHits = [];
    const shownResults = [];
    const logs = [];
    const toasts = [];
    let resumeCamCalls = 0;
    let stopCamCalls = 0;
    const qEl = { value: q, focus() {}, blur() {} };

    const sb = {
      window: {},
      MODE: "info",
      PKVIEW: "home",
      SC: { view: "home", work: "count", mode: "scan", sess: null },
      SUGS: [],
      sugTimer: null,
      sugIndex: -1,
      sugUserNav: false,
      catLoaded,
      pkSheetOpen: false,
      camUserOn: true,
      camOk: true,
      camPaused,
      lastKey: "",
      lastAt: 0,
      pkResumeAt: 0,
      scScanLock: false,
      scLastScan: "",
      scLastAt: 0,
      Date,
      $: (id) => (id === "q" ? qEl : null),
      norm: (s) => String(s || "").trim().replace(/\s+/g, ""),
      searchQueryText: (s) => String(s || "").trim(),
      lookup: (code) => (sb.catLoaded && String(code) === "3614273667562" ? [catalogRow] : null),
      infoResolveHits: (code) => {
        const hits = sb.lookup(code);
        return hits && hits.length ? { hits, code } : null;
      },
      infoScanTypeBlocked: () => {},
      suggestInfoSmart: () => ({ hits: [] }),
      ensureSmartIndex: () => null,
      hideSug: () => {},
      pkResolveTypedBoxEnter: () => null,
      scRejectCountScanWhileSheet: () => false,
      scCountSheetBlocksScan: () => false,
      scCur: () => null,
      scIsDup: () => false,
      scScanCode: (s) => String(s || "").trim(),
      pkGuardNotSaving: () => false,
      syncCamState: () => {},
      vibrate: () => {},
      beep: () => {},
      parseScScan: () => null,
      parsePackScan: () => null,
      curBox: () => null,
      showNotFound: (code) => { notFound.push(code); },
      showHits: (hits, code) => { shownHits.push({ hits, code }); },
      showResult: (row, code) => { shownResults.push({ row, code }); },
      logScan: (code, skus) => { logs.push({ code, skus }); },
      resumeCam: () => { resumeCamCalls++; sb.camPaused = false; },
      stopCam: () => { stopCamCalls++; },
      toast: (msg, kind) => { toasts.push({ msg, kind }); },
    };
    sb.window = sb;
    vm.createContext(sb);
    vm.runInContext(helpersSrc, sb);
    return {
      sb,
      notFound,
      shownHits,
      shownResults,
      logs,
      toasts,
      getResumeCam: () => resumeCamCalls,
      getStopCam: () => stopCamCalls,
    };
  }

  // 1) Camera scan via onScanFromCam -> infoApplyScan while !catLoaded
  {
    const h = makeInfoHarness({ catLoaded: false, camPaused: true });
    h.sb.onScanFromCam("3614273667562", { src: "native" });
    assert.equal(h.notFound.length, 0, "infoApplyScan must NOT call showNotFound while !catLoaded");
    assert.equal(h.logs.length, 0, "must NOT log empty scan while !catLoaded");
    assert.equal(h.sb.lastKey, "", "must clear lastKey");
    assert.equal(h.getResumeCam(), 1, "must resume paused camera so viewfinder does not freeze");
    assert.deepEqual(h.toasts, [{ msg: CAT_LOADING_WARN_MSG, kind: "warn" }]);

    // Rescan same code after catLoaded=true -> shows hit
    h.sb.catLoaded = true;
    h.sb.onScanFromCam("3614273667562", { src: "native" });
    assert.equal(h.shownHits.length, 1);
    assert.equal(h.shownHits[0].hits[0].sku, "LE883300");
  }

  // 2) USB/Enter via searchManual on Info tab while !catLoaded
  {
    const h = makeInfoHarness({ catLoaded: false, q: "3614273667562" });
    h.sb.searchManual();
    assert.equal(h.notFound.length, 0, "searchManual(info) must NOT call showNotFound while !catLoaded");
    assert.equal(h.getStopCam(), 0, "must NOT stop camera when aborting due to !catLoaded");
    assert.deepEqual(h.toasts, [{ msg: CAT_LOADING_WARN_MSG, kind: "warn" }]);
  }

  // 3) Regression: catLoaded=true + miss -> showNotFound called normally
  {
    const h = makeInfoHarness({ catLoaded: true, q: "9999999999999" });
    h.sb.infoApplyScan("9999999999999");
    assert.deepEqual(h.notFound, ["9999999999999"]);
    assert.equal(h.toasts.length, 0);
  }
});




