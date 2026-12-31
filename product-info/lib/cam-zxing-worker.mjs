/**
 * Web Worker: decode barcodes with zxing-wasm (reader build) for iOS / no BarcodeDetector.
 * Loaded only when CamScan falls back (Android keeps native BarcodeDetector).
 *
 * Prefers self-hosted vendor under product-info/vendor/zxing-wasm (GitHub Pages safe).
 * CDN fallback only if local import fails.
 *
 * Message in:  { id, warm?: true } | { id, width, height, buffer: ArrayBuffer (RGBA), formats?, rotate90? }
 * Message out: { id, text, format?, ok, error?, warm? }
 */
var ZXING_LOCAL =
  new URL("../vendor/zxing-wasm/es/reader/index.js", import.meta.url).href;
var ZXING_CDN =
  "https://cdn.jsdelivr.net/npm/zxing-wasm@3.1.8/dist/es/reader/index.js";
var WASM_LOCAL =
  new URL("../vendor/zxing-wasm/reader/zxing_reader.wasm", import.meta.url).href;
var WASM_CDN =
  "https://cdn.jsdelivr.net/npm/zxing-wasm@3.1.8/dist/reader/zxing_reader.wasm";

var prepareZXingModule = null;
var readBarcodes = null;
var ZXING_WASM_VERSION = "3.1.8";
var ready = null;
var loadPromise = null;

function loadZxingApi() {
  if (prepareZXingModule && readBarcodes) return Promise.resolve();
  if (loadPromise) return loadPromise;
  loadPromise = import(ZXING_LOCAL)
    .catch(function () {
      return import(ZXING_CDN);
    })
    .then(function (mod) {
      prepareZXingModule = mod.prepareZXingModule;
      readBarcodes = mod.readBarcodes;
      if (mod.ZXING_WASM_VERSION) ZXING_WASM_VERSION = mod.ZXING_WASM_VERSION;
    })
    .catch(function (err) {
      loadPromise = null;
      throw err;
    });
  return loadPromise;
}

function ensureWasm() {
  if (!ready) {
    ready = loadZxingApi().then(function () {
      return prepareZXingModule({
        overrides: {
          locateFile: function (path, prefix) {
            if (String(path).endsWith(".wasm")) {
              // Prefer local wasm; CDN only if local URL somehow missing
              return WASM_LOCAL || WASM_CDN;
            }
            return (prefix || "") + path;
          },
        },
      });
    });
  }
  return ready;
}

function rotateRgba90CW(src, w, h) {
  var out = new Uint8ClampedArray(src.length);
  for (var y = 0; y < h; y++) {
    for (var x = 0; x < w; x++) {
      var si = (y * w + x) * 4;
      var dx = h - 1 - y;
      var dy = x;
      var di = (dy * h + dx) * 4;
      out[di] = src[si];
      out[di + 1] = src[si + 1];
      out[di + 2] = src[si + 2];
      out[di + 3] = src[si + 3];
    }
  }
  return { data: out, width: h, height: w };
}

self.onmessage = function (ev) {
  var msg = ev.data || {};
  var id = msg.id;

  // Pre-warm: compile WASM without a real frame (iOS cold-start speed-up)
  if (msg.warm) {
    ensureWasm()
      .then(function () {
        self.postMessage({ id: id, text: "", ok: true, warm: true });
      })
      .catch(function (err) {
        self.postMessage({
          id: id,
          text: "",
          ok: false,
          warm: true,
          error: String((err && err.message) || err || "warm"),
        });
      });
    return;
  }

  var width = msg.width | 0;
  var height = msg.height | 0;
  var buffer = msg.buffer;
  var formats = msg.formats;
  var rotate90 = !!msg.rotate90;
  if (!buffer || !width || !height) {
    self.postMessage({ id: id, text: "", ok: false, error: "bad-frame" });
    return;
  }
  ensureWasm()
    .then(function () {
      var rgba = new Uint8ClampedArray(buffer);
      var w = width;
      var h = height;
      if (rotate90) {
        var rot = rotateRgba90CW(rgba, w, h);
        rgba = rot.data;
        w = rot.width;
        h = rot.height;
      }
      var imageData = new ImageData(rgba, w, h);
      return readBarcodes(imageData, {
        tryHarder: true,
        maxNumberOfSymbols: 1,
        formats: formats && formats.length
          ? formats
          : ["EAN13", "EAN8", "UPCA", "UPCE", "Code128"],
      });
    })
    .then(function (results) {
      var first = results && results.length && results[0] ? results[0] : null;
      var text = first && first.text ? String(first.text) : "";
      var format = first && first.format ? String(first.format) : "";
      self.postMessage({ id: id, text: text, format: format, ok: true });
    })
    .catch(function (err) {
      self.postMessage({
        id: id,
        text: "",
        ok: false,
        error: String((err && err.message) || err || "decode"),
      });
    });
};
