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
