/**
 * Regression: stop() while start() is pending must not throw
 * ("Cannot stop, scanner is not running or paused.") and must
 * cancel the in-flight start once it resolves.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createCamController,
  CamScan,
  isIosLikeUa,
  camStartResTier,
  html5QrcodeScriptCandidates,
  HTML5_QRCODE_LOCAL,
  HTML5_QRCODE_CDN,
  warmZxingWorker,
} from "../lib/cam-scan.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const REPO = join(ROOT, "..");
const PI_HTML = readFileSync(join(ROOT, "index.html"), "utf8");
const ROOT_HTML = readFileSync(join(REPO, "index.html"), "utf8");
const WORKER = readFileSync(join(ROOT, "lib/cam-zxing-worker.mjs"), "utf8");

test("CamScan VERSION stays 20261211n", () => {
  assert.equal(CamScan.VERSION, "20261211n");
});

test("isIosLikeUa detects iPhone / iPadOS desktop UA", () => {
  assert.equal(isIosLikeUa("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)", "iPhone", 5), true);
  assert.equal(isIosLikeUa("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", "MacIntel", 5), true);
  assert.equal(isIosLikeUa("Mozilla/5.0 (Linux; Android 14)", "Linux armv8l", 2), false);
  assert.equal(isIosLikeUa("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", "MacIntel", 0), false);
});

test("camStartResTier: iOS starts mid (1080p); Android starts hi (4K)", () => {
  assert.equal(camStartResTier(true), "mid");
  assert.equal(camStartResTier(false), "hi");
  assert.equal(CamScan.camStartResTier(true), "mid");
});

test("html5-qrcode script candidates: local vendor first, then CDN", () => {
  var c = html5QrcodeScriptCandidates();
  assert.equal(c.length, 3);
  assert.ok(c[0].includes("/vendor/html5-qrcode/html5-qrcode.min.js"));
  assert.equal(c[1], HTML5_QRCODE_CDN);
  assert.ok(HTML5_QRCODE_LOCAL.includes("vendor/html5-qrcode"));
  assert.match(PI_HTML, /src="vendor\/html5-qrcode\/html5-qrcode\.min\.js"/);
  assert.match(ROOT_HTML, /src="product-info\/vendor\/html5-qrcode\/html5-qrcode\.min\.js"/);
  assert.match(PI_HTML, /cdn\.jsdelivr\.net\/npm\/html5-qrcode@2\.3\.8/);
});

test("vendored html5-qrcode + zxing-wasm files exist and are non-empty (3.1.8 / 2.3.8)", () => {
  var files = [
    "vendor/html5-qrcode/html5-qrcode.min.js",
    "vendor/zxing-wasm/es/reader/index.js",
    "vendor/zxing-wasm/es/share.js",
    "vendor/zxing-wasm/reader/zxing_reader.wasm",
  ];
  files.forEach(function (rel) {
    var p = join(ROOT, rel);
    assert.equal(existsSync(p), true, rel);
    assert.ok(statSync(p).size > 1000, rel + " size");
  });
  assert.match(WORKER, /vendor\/zxing-wasm\/es\/reader\/index\.js/);
  assert.match(WORKER, /vendor\/zxing-wasm\/reader\/zxing_reader\.wasm/);
  assert.match(WORKER, /zxing-wasm@3\.1\.8/);
  assert.match(WORKER, /msg\.warm/);
  assert.match(WORKER, /import\(ZXING_LOCAL\)/);
});

test("warmZxingWorker never rejects (no Worker in Node)", async () => {
  // In Node there is no Worker — must resolve null, never throw
  var r = await warmZxingWorker({ force: true });
  assert.equal(r, null);
  var r2 = await CamScan.warmZxingWorker({ force: true });
  assert.equal(r2, null);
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
