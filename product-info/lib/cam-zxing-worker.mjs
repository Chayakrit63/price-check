/**
 * Web Worker: decode barcodes with zxing-wasm (reader build) for iOS / no BarcodeDetector.
 * Loaded only when CamScan falls back (Android keeps native BarcodeDetector).
 *
 * Message in:  { id, width, height, buffer: ArrayBuffer (RGBA), formats?: string[], rotate90?: boolean }
 * Message out: { id, text, ok, error? }
 */
import {
  prepareZXingModule,
  readBarcodes,
  ZXING_WASM_VERSION,
} from "https://cdn.jsdelivr.net/npm/zxing-wasm@3.1.8/dist/es/reader/index.js";

var WASM_URL =
  "https://cdn.jsdelivr.net/npm/zxing-wasm@" +
  (ZXING_WASM_VERSION || "3.1.8") +
  "/dist/reader/zxing_reader.wasm";

var ready = null;
function ensureWasm() {
  if (!ready) {
    ready = Promise.resolve(
      prepareZXingModule({
        overrides: {
          locateFile: function (path, prefix) {
            if (String(path).endsWith(".wasm")) return WASM_URL;
            return (prefix || "") + path;
          },
        },
      })
    );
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
      var text =
        results && results.length && results[0] && results[0].text
          ? String(results[0].text)
          : "";
      self.postMessage({ id: id, text: text, ok: true });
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
