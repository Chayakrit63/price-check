/**
 * TDD regression tests for Camera Stability Fixes (Bugs #1 and #8):
 * - Bug #1: Stock Count camera freezes after closing Batch / Shared-EAN picker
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

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKTREE = path.resolve(__dirname, "../..");
const PI_HTML = fs.readFileSync(path.join(WORKTREE, "product-info/index.html"), "utf8");
const ROOT_HTML = fs.readFileSync(path.join(WORKTREE, "index.html"), "utf8");
const CAM_SCAN_SRC = fs.readFileSync(path.join(WORKTREE, "product-info/lib/cam-scan.mjs"), "utf8");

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
