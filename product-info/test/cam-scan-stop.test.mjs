/**
 * Regression: stop() while start() is pending must not throw
 * ("Cannot stop, scanner is not running or paused.") and must
 * cancel the in-flight start once it resolves.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createCamController, CamScan, isIosLikeUa } from "../lib/cam-scan.mjs";

test("CamScan VERSION stays 20261211a", () => {
  assert.equal(CamScan.VERSION, "20261211a");
});

test("isIosLikeUa detects iPhone / iPadOS desktop UA", () => {
  assert.equal(isIosLikeUa("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)", "iPhone", 5), true);
  assert.equal(isIosLikeUa("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", "MacIntel", 5), true);
  assert.equal(isIosLikeUa("Mozilla/5.0 (Linux; Android 14)", "Linux armv8l", 2), false);
  assert.equal(isIosLikeUa("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", "MacIntel", 0), false);
});

function installDom() {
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
    querySelector() {
      return null;
    },
  };
  globalThis.window = globalThis;
  return nodes;
}

function installMockHtml5Qrcode() {
  /** @type {{ instances: object[], pendingStarts: Function[] }} */
  const state = { instances: [], pendingStarts: [] };

  function Html5Qrcode() {
    const inst = {
      running: false,
      startCalls: 0,
      stopCalls: 0,
      cleared: false,
      _startResolve: null,
      start() {
        inst.startCalls++;
        return new Promise(function (resolve) {
          inst._startResolve = function () {
            inst.running = true;
            resolve();
          };
          state.pendingStarts.push(inst._startResolve);
        });
      },
      stop() {
        inst.stopCalls++;
        if (!inst.running) {
          throw "Cannot stop, scanner is not running or paused.";
        }
        inst.running = false;
        return Promise.resolve();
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
  Html5Qrcode.getCameras = function () {
    return Promise.resolve([]);
  };
  Html5Qrcode.SupportedFormats = {};
  globalThis.Html5Qrcode = Html5Qrcode;
  globalThis.window.Html5Qrcode = Html5Qrcode;
  return state;
}

function tick() {
  return new Promise(function (r) {
    setImmediate(r);
  });
}

test("stop while start pending: never throws; cancels once start resolves", async () => {
  installDom();
  const mock = installMockHtml5Qrcode();
  let live = 0;
  let err = 0;
  const cam = createCamController({
    readerId: "reader",
    fileReaderId: "file-reader",
    getMode: function () {
      return "info";
    },
    isEnabled: function () {
      return true;
    },
    onHit: function () {},
    onLive: function () {
      live++;
    },
    onError: function () {
      err++;
    },
  });

  cam.start();
  // Let ensureLib → getCameras → Html5Qrcode.start() park on pending promise
  for (var i = 0; i < 10 && mock.pendingStarts.length === 0; i++) await tick();
  assert.ok(mock.pendingStarts.length >= 1, "start() should be waiting on Html5Qrcode.start");
  assert.equal(cam.getState().starting, true);

  let stopErr = null;
  try {
    await cam.stop();
  } catch (e) {
    stopErr = e;
  }
  assert.equal(stopErr, null, "stop() must not throw when scanner is not running");
  assert.equal(cam.getState().starting, false);
  assert.equal(cam.getState().scanning, false);

  // Resolve the in-flight Html5Qrcode.start — controller must tear it down (not go live)
  const pending = mock.pendingStarts.slice();
  pending.forEach(function (fn) {
    try {
      fn();
    } catch (e) {}
  });
  for (var j = 0; j < 15; j++) await tick();

  assert.equal(cam.getState().scanning, false);
  assert.equal(cam.getState().starting, false);
  assert.equal(live, 0, "cancelled start must not go live");
  assert.equal(err, 0, "cancel is not a camera error");
  const last = mock.instances[mock.instances.length - 1];
  assert.ok(last.stopCalls >= 1, "leftover scanner must be stopped after start resolves");
  assert.equal(last.running, false);
});

test("stop before scanner exists: resolves cleanly", async () => {
  installDom();
  installMockHtml5Qrcode();
  const cam = createCamController({
    readerId: "reader",
    onHit: function () {},
    isEnabled: function () {
      return true;
    },
  });
  await assert.doesNotReject(function () {
    return cam.stop();
  });
  assert.equal(cam.getState().scanning, false);
});

test("stop during start before Html5Qrcode.start: no uncaught throw", async () => {
  installDom();
  let getCamerasGate;
  const gate = new Promise(function (resolve) {
    getCamerasGate = resolve;
  });
  function Html5Qrcode() {
    return {
      running: false,
      start() {
        this.running = true;
        return Promise.resolve();
      },
      stop() {
        if (!this.running) throw "Cannot stop, scanner is not running or paused.";
        this.running = false;
        return Promise.resolve();
      },
      clear() {},
    };
  }
  Html5Qrcode.getCameras = function () {
    return gate.then(function () {
      return [];
    });
  };
  globalThis.Html5Qrcode = Html5Qrcode;
  globalThis.window.Html5Qrcode = Html5Qrcode;

  const cam = createCamController({
    readerId: "reader",
    onHit: function () {},
    isEnabled: function () {
      return true;
    },
    onLive: function () {},
  });
  cam.start();
  await tick();
  await assert.doesNotReject(function () {
    return cam.stop();
  });
  getCamerasGate();
  for (var i = 0; i < 10; i++) await tick();
  assert.equal(cam.getState().scanning, false);
  assert.equal(cam.getState().starting, false);
});
