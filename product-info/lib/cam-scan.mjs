/**
 * Shared live camera barcode scanner for Price Check + Item Master.
 * Sets window.CamScan when loaded as a browser module.
 *
 * Prefers native BarcodeDetector (Android/Chrome). When missing (iOS WebKit),
 * keeps html5-qrcode for the camera stream and decodes via zxing-wasm in a
 * Web Worker (full-res center ROI + optional 90° pass).
 */
import {
  normalizeBarcode,
  normalizeBarcodeFormat,
  barcodeConsensusPush,
  barcodeFormatsForMode,
  stripBarcodeRaw,
  gtinChecksumOk,
  expandUpce,
  zxingFormatsForKeys,
  consensusNeedForDecode,
  preferRearCameraId,
  orderedRearCameras,
  DIGITAL_ZOOM_STEPS,
  nextDigitalZoom,
  CAM_BARCODE,
} from "./cam-barcode.mjs";

/** Self-hosted first (GitHub Pages), then CDN / unpkg fallback. */
export var HTML5_QRCODE_LOCAL = new URL(
  "../vendor/html5-qrcode/html5-qrcode.min.js",
  import.meta.url
).href;
export var HTML5_QRCODE_CDN =
  "https://cdn.jsdelivr.net/npm/html5-qrcode@2.3.8/html5-qrcode.min.js";
export var HTML5_QRCODE_CDN_FALLBACK =
  "https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js";
var LIB_LOCAL = HTML5_QRCODE_LOCAL;
var LIB_CDN = HTML5_QRCODE_CDN;
var LIB_FALLBACK = HTML5_QRCODE_CDN_FALLBACK;
var ZXING_WORKER_URL = new URL("./cam-zxing-worker.mjs", import.meta.url).href;

var nativeTried = false;
var nativeDet = null;
var libPromise = null;
var zxingWorker = null;
var zxingWorkerReady = null;
var zxingReqId = 0;
var zxingWarmPromise = null;

/** iOS starts at 1080p (mid); Android keeps 4K→1080p→720p ladder. */
export function camStartResTier(iosLike) {
  return iosLike ? "mid" : "hi";
}

export function isIosLikeUa(ua, platform, maxTouchPoints) {
  ua = String(ua == null ? (typeof navigator !== "undefined" ? navigator.userAgent : "") : ua);
  platform = String(
    platform == null
      ? typeof navigator !== "undefined"
        ? navigator.platform || ""
        : ""
      : platform
  );
  var mtp =
    maxTouchPoints != null
      ? Number(maxTouchPoints)
      : typeof navigator !== "undefined"
        ? Number(navigator.maxTouchPoints) || 0
        : 0;
  if (/iPad|iPhone|iPod/i.test(ua)) return true;
  // iPadOS desktop UA
  if (platform === "MacIntel" && mtp > 1) return true;
  return false;
}

function isIosLike() {
  return isIosLikeUa();
}

function ensureZxingWorker() {
  if (typeof Worker === "undefined") return Promise.resolve(null);
  if (zxingWorker) return Promise.resolve(zxingWorker);
  if (zxingWorkerReady) return zxingWorkerReady;
  zxingWorkerReady = new Promise(function (resolve) {
    try {
      var w = new Worker(ZXING_WORKER_URL, { type: "module" });
      w.onerror = function () {
        zxingWorker = null;
        zxingWorkerReady = null;
        resolve(null);
      };
      zxingWorker = w;
      resolve(w);
    } catch (e) {
      zxingWorker = null;
      zxingWorkerReady = null;
      resolve(null);
    }
  });
  return zxingWorkerReady;
}

/**
 * iOS-only: spawn worker + compile WASM before the first camera frame.
 * Safe to call repeatedly; never rejects (no unhandled rejections).
 */
export function warmZxingWorker(opts) {
  opts = opts || {};
  var force = !!opts.force;
  if (!force && !isIosLike()) return Promise.resolve(null);
  if (zxingWarmPromise) return zxingWarmPromise;
  zxingWarmPromise = ensureZxingWorker()
    .then(function (w) {
      if (!w) return null;
      var id = ++zxingReqId;
      return new Promise(function (resolve) {
        var settled = false;
        function finish(val) {
          if (settled) return;
          settled = true;
          try {
            w.removeEventListener("message", onMsg);
          } catch (e) {}
          resolve(val);
        }
        function onMsg(ev) {
          var d = ev.data || {};
          if (d.id !== id) return;
          finish(w);
        }
        w.addEventListener("message", onMsg);
        try {
          w.postMessage({ id: id, warm: true });
        } catch (e2) {
          finish(w);
          return;
        }
        setTimeout(function () {
          finish(w);
        }, 8000);
      });
    })
    .catch(function () {
      return null;
    });
  return zxingWarmPromise;
}

function decodeWithZxingWorker(imageData, formats, rotate90) {
  return ensureZxingWorker().then(function (w) {
    if (!w || !imageData) return { text: "", format: "" };
    var id = ++zxingReqId;
    return new Promise(function (resolve) {
      function onMsg(ev) {
        var d = ev.data || {};
        if (d.id !== id) return;
        w.removeEventListener("message", onMsg);
        resolve({
          text: d.text ? String(d.text) : "",
          format: normalizeBarcodeFormat(d.format),
        });
      }
      w.addEventListener("message", onMsg);
      try {
        var buf = imageData.data.buffer.slice(
          imageData.data.byteOffset,
          imageData.data.byteOffset + imageData.data.byteLength
        );
        w.postMessage(
          {
            id: id,
            width: imageData.width,
            height: imageData.height,
            buffer: buf,
            formats: formats || zxingFormatsForKeys(barcodeFormatsForMode("retail")),
            rotate90: !!rotate90,
          },
          [buf]
        );
      } catch (e) {
        w.removeEventListener("message", onMsg);
        resolve({ text: "", format: "" });
      }
    });
  });
}

function loadScriptOnce(src) {
  return new Promise(function (resolve, reject) {
    var s = document.createElement("script");
    s.src = src;
    s.onload = function () {
      resolve(true);
    };
    s.onerror = function () {
      reject(new Error("script " + src));
    };
    document.head.appendChild(s);
  });
}

function ensureLib() {
  if (typeof window !== "undefined" && window.Html5Qrcode) {
    return Promise.resolve(window.Html5Qrcode);
  }
  if (libPromise) return libPromise;
  libPromise = loadScriptOnce(LIB_LOCAL)
    .catch(function () {
      return loadScriptOnce(LIB_CDN);
    })
    .catch(function () {
      return loadScriptOnce(LIB_FALLBACK);
    })
    .then(function () {
      if (typeof window !== "undefined" && window.Html5Qrcode) return window.Html5Qrcode;
      throw new Error("lib");
    })
    .catch(function (err) {
      libPromise = null;
      throw err;
    });
  return libPromise;
}

/** Exported for tests: ordered html5-qrcode script candidates (local → CDN → unpkg). */
export function html5QrcodeScriptCandidates() {
  return [LIB_LOCAL, LIB_CDN, LIB_FALLBACK];
}

function mapHtml5Formats(keys) {
  var F = typeof window !== "undefined" ? window.Html5QrcodeSupportedFormats : null;
  if (!F) return undefined;
  var map = {
    ean_13: F.EAN_13,
    ean_8: F.EAN_8,
    upc_a: F.UPC_A,
    upc_e: F.UPC_E,
    code_128: F.CODE_128,
    qr_code: F.QR_CODE,
    data_matrix: F.DATA_MATRIX,
  };
  var out = [];
  (keys || []).forEach(function (k) {
    if (map[k] != null) out.push(map[k]);
  });
  return out.length ? out : undefined;
}

function getNativeDetector(formatKeys) {
  if (nativeTried) return Promise.resolve(nativeDet);
  nativeTried = true;
  if (typeof window === "undefined" || !("BarcodeDetector" in window)) {
    return Promise.resolve(null);
  }
  var want = formatKeys || barcodeFormatsForMode("retail");
  var mk = function (list) {
    try {
      nativeDet = new window.BarcodeDetector({ formats: list });
    } catch (e) {
      nativeDet = null;
    }
    return nativeDet;
  };
  try {
    if (window.BarcodeDetector.getSupportedFormats) {
      return window.BarcodeDetector.getSupportedFormats()
        .then(function (sup) {
          var list = want.filter(function (f) {
            return sup.indexOf(f) >= 0;
          });
          return list.length ? mk(list) : null;
        })
        .catch(function () {
          return mk(want);
        });
    }
  } catch (e) {}
  return Promise.resolve(mk(want));
}

function rearList(cams) {
  return orderedRearCameras(cams);
}

/**
 * @param {object} opts
 * @param {string} opts.readerId
 * @param {string} [opts.fileReaderId]
 * @param {string} [opts.camKey]
 * @param {() => string} [opts.getMode] - 'oneshot'|'info'|'pack'|'count'
 * @param {(text:string, meta:object) => void} opts.onHit
 * @param {(text:string) => boolean} [opts.shouldAccept] - return false to ignore (dup)
 * @param {() => boolean} [opts.isBlocked]
 * @param {() => boolean} [opts.isEnabled] - camUserOn
 * @param {(err:string) => void} [opts.onError]
 * @param {(s:object) => void} [opts.onLive]
 * @param {HTMLElement|string} [opts.camEl] - for tap-to-focus
 */
export function createCamController(opts) {
  opts = opts || {};
  var readerId = opts.readerId || "reader";
  var fileReaderId = opts.fileReaderId || "file-reader";
  var camKey = opts.camKey || "priceCheck.camId.v1";
  var getMode = opts.getMode || function () {
    return "oneshot";
  };

  var scanner = null;
  var scanning = false;
  var starting = false;
  var restarting = false;
  var restartEpoch = 0;
  var camOk = false;
  var camPaused = false;
  var torchOn = false;
  var rearCams = [];
  var curCamId = "";
  var zoomCaps = null;
  var zoomDefault = 1;
  var zoomCur = 1;
  var digitalZoom = false; // CSS scale when hardware zoom missing (iOS)
  var focusTimer = 0;
  var loopHandle = 0;
  var loopBusy = false;
  var loopCanvas = null;
  var useRvfc = false;
  var consensusState = null;
  var libScanMuted = false; // true when native or wasm worker owns decode
  var usingWasmFallback = false;
  // Bumped on every public stop() and each new start() — cancels in-flight start.
  var startEpoch = 0;
  // Settles when the latest start() chain finishes (ok or fail); stop() awaits it.
  var startTail = null;
  var iosLike = isIosLike();

  function mode() {
    return String(getMode() || "oneshot").toLowerCase();
  }
  function formatKeys() {
    var m = mode();
    if (m === "pack") return barcodeFormatsForMode("pack");
    if (m === "all") return barcodeFormatsForMode("all");
    return barcodeFormatsForMode("retail");
  }
  function isSquareRoi() {
    return mode() === "count";
  }
  function hitIsContinuous() {
    return mode() === "count";
  }
  function consensusNeed(src, kind) {
    return consensusNeedForDecode(src, kind, {
      nativeNeed: opts.nativeConsensus,
      retailNeed: opts.retailConsensus,
      otherNeed: opts.zxingConsensus,
    });
  }
  function enabled() {
    if (typeof opts.isEnabled === "function") return !!opts.isEnabled();
    return true;
  }
  function blocked() {
    return typeof opts.isBlocked === "function" && !!opts.isBlocked();
  }

  function $(id) {
    return typeof id === "string" ? document.getElementById(id) : id;
  }

  function trackCaps() {
    try {
      return (scanner && scanner.getRunningTrackCapabilities && scanner.getRunningTrackCapabilities()) || {};
    } catch (e) {
      return {};
    }
  }
  function trackSettings() {
    try {
      return (scanner && scanner.getRunningTrackSettings && scanner.getRunningTrackSettings()) || {};
    } catch (e) {
      return {};
    }
  }
  function applyC(c) {
    try {
      if (!scanner || !scanner.applyVideoConstraints) return Promise.reject(new Error("na"));
      return Promise.resolve(scanner.applyVideoConstraints({ advanced: [c] }));
    } catch (e) {
      return Promise.reject(e);
    }
  }
  function hasMode(caps, m) {
    return !!(caps && caps.focusMode && caps.focusMode.indexOf && caps.focusMode.indexOf(m) >= 0);
  }
  function applyContinuousFocus() {
    var caps = trackCaps();
    if (hasMode(caps, "continuous")) return applyC({ focusMode: "continuous" }).catch(function () {});
    return Promise.resolve();
  }

  function saveCam(id) {
    try {
      if (id) localStorage.setItem(camKey, id);
      else localStorage.removeItem(camKey);
    } catch (e) {}
  }
  function clearSavedCam() {
    try {
      localStorage.removeItem(camKey);
    } catch (e) {}
  }
  function pickRear(cams) {
    rearCams = rearList(cams);
    if (!rearCams.length) return null;
    var saved = "";
    try {
      saved = localStorage.getItem(camKey) || "";
    } catch (e) {}
    return preferRearCameraId(rearCams, saved) || preferRearCameraId(cams, saved);
  }

  function camVideo() {
    return document.querySelector("#" + readerId + " video");
  }

  function hasLiveVideoTrack() {
    var v = camVideo();
    var s = v && v.srcObject;
    var tracks = s && typeof s.getVideoTracks === "function" ? s.getVideoTracks() : null;
    if (!tracks || !tracks.length) return false;
    for (var i = 0; i < tracks.length; i++) {
      if (tracks[i] && tracks[i].readyState === "live") return true;
    }
    return false;
  }

  function applyDigitalZoomCss(z) {
    var v = camVideo();
    var holder = $(readerId);
    if (holder) {
      if (!holder.style) holder.style = {};
      holder.style.overflow = "hidden";
    }
    if (!v) return;
    if (!v.style) v.style = {};
    z = Number(z) || 1;
    if (z > 1.01) {
      v.style.transform = "scale(" + z + ")";
      v.style.transformOrigin = "center center";
    } else {
      v.style.transform = "";
      v.style.transformOrigin = "";
    }
  }

  /**
   * Center ROI from the full video frame.
   * Wasm fallback: no 1280 downscale. Digital zoom crops a tighter center region.
   */
  function bandCanvas(v, optsBand) {
    optsBand = optsBand || {};
    var vw = v.videoWidth,
      vh = v.videoHeight,
      cw = v.clientWidth || vw,
      ch = v.clientHeight || vh;
    if (!vw || !vh) return null;
    var sc = Math.max(cw / vw, ch / vh);
    var visW = cw / sc,
      visH = ch / sc;
    var sw, sh;
    if (isSquareRoi()) {
      var side = Math.min(vw, vh) * 0.85;
      sw = side;
      sh = side;
    } else {
      sw = visW * 0.94;
      sh = Math.min(vh, visH * 0.6);
    }
    var digZ = digitalZoom ? Math.max(1, Number(zoomCur) || 1) : 1;
    if (digZ > 1.01) {
      sw = sw / digZ;
      sh = sh / digZ;
    }
    var sx = (vw - sw) / 2,
      sy = (vh - sh) / 2;
    // Native path may still downscale; wasm/fallback keeps full ROI resolution
    var downscale = optsBand.downscale !== false && !usingWasmFallback && !!nativeDet;
    var k = downscale ? Math.min(1, 1280 / sw) : 1;
    var c = loopCanvas || (loopCanvas = document.createElement("canvas"));
    c.width = Math.max(1, Math.round(sw * k));
    c.height = Math.max(1, Math.round(sh * k));
    var ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(v, sx, sy, sw, sh, 0, 0, c.width, c.height);
    return c;
  }

  function emitHit(text, meta) {
    if (!text || blocked()) return;
    if (typeof opts.shouldAccept === "function" && !opts.shouldAccept(text)) return;
    if (!hitIsContinuous()) {
      scanning = false;
      stopLoop();
      pause();
    }
    if (typeof opts.onHit === "function") opts.onHit(text, meta || {});
  }

  function considerText(raw, src, format) {
    if (!scanning || blocked()) return;
    var fmt = normalizeBarcodeFormat(format);
    var peek = normalizeBarcode(raw, { format: fmt });
    var need = consensusNeed(src, peek && peek.kind);
    var res = barcodeConsensusPush(consensusState, raw, {
      need: need,
      windowMs: Number(opts.consensusWindowMs) || 450,
      format: fmt,
    });
    consensusState = res.state || consensusState;
    if (res.rejected) return;
    if (!res.accept) return;
    consensusState = { text: "", times: [] };
    window.__lastSrc = src;
    emitHit(res.text, { src: src, kind: res.kind, hits: res.hits, format: fmt });
  }

  function stopLoop() {
    if (loopHandle) {
      clearTimeout(loopHandle);
      loopHandle = 0;
    }
    useRvfc = false;
  }

  function scheduleLoop(ms) {
    if (!scanning) return;
    if (loopHandle) clearTimeout(loopHandle);
    loopHandle = setTimeout(loopTick, ms == null ? 100 : ms);
  }

  function decodeRoiWithWasm(v) {
    var c = bandCanvas(v, { downscale: false });
    if (!c) return Promise.resolve({ text: "", format: "" });
    var ctx = c.getContext("2d", { willReadFrequently: true });
    var img = ctx.getImageData(0, 0, c.width, c.height);
    var formats = zxingFormatsForKeys(formatKeys());
    return decodeWithZxingWorker(img, formats, false).then(function (hit) {
      if (hit && hit.text) return hit;
      // Second pass: 90° CW rotation of the same ROI
      var img2 = ctx.getImageData(0, 0, c.width, c.height);
      return decodeWithZxingWorker(img2, formats, true);
    });
  }

  function loopTick() {
    loopHandle = 0;
    if (!scanning || !scanner) return;
    var v = camVideo();
    if (loopBusy || !v || v.readyState < 2) {
      scheduleLoop(100);
      return;
    }
    loopBusy = true;
    var p;
    var srcTag = "loop";
    if (nativeDet) {
      srcTag = "native";
      // Prefer full video frame; fall back to ROI canvas
      p = nativeDet.detect(v).then(function (r) {
        if (r && r.length) return { text: r[0].rawValue, format: r[0].format || "" };
        var c = bandCanvas(v);
        return c
          ? nativeDet.detect(c).then(function (r2) {
              return r2 && r2.length
                ? { text: r2[0].rawValue, format: r2[0].format || "" }
                : { text: "", format: "" };
            })
          : { text: "", format: "" };
      });
    } else if (usingWasmFallback) {
      srcTag = "wasm";
      p = decodeRoiWithWasm(v).then(function (hit) {
        return {
          text: (hit && hit.text) || "",
          format: normalizeBarcodeFormat(hit && hit.format),
        };
      });
    } else {
      var c = bandCanvas(v);
      p =
        c && scanner.qrcode && scanner.qrcode.decodeAsync
          ? scanner.qrcode.decodeAsync(c).then(function (res) {
              return { text: (res && res.text) || "", format: "" };
            })
          : Promise.resolve({ text: "", format: "" });
    }
    Promise.resolve(p)
      .catch(function () {
        return { text: "", format: "" };
      })
      .then(function (hit) {
        loopBusy = false;
        var text = hit && typeof hit === "object" ? hit.text : hit;
        var format = hit && typeof hit === "object" ? hit.format : "";
        if (text && scanning) {
          considerText(text, srcTag, format);
          if (scanning) scheduleLoop(nativeDet ? 80 : 100);
          return;
        }
        if (scanning) scheduleLoop(nativeDet ? 100 : 100);
      });
  }

  function startLoop() {
    stopLoop();
    consensusState = { text: "", times: [] };
    getNativeDetector(formatKeys()).then(function (det) {
      if (!scanning) return;
      if (det) {
        usingWasmFallback = false;
        libScanMuted = true;
      } else {
        // iOS / no BarcodeDetector → mute html5-qrcode JS decode; use wasm worker
        usingWasmFallback = true;
        libScanMuted = true;
        ensureZxingWorker();
      }
      var v = camVideo();
      // Prefer requestVideoFrameCallback cadence when native path owns decode
      if (det && v && typeof v.requestVideoFrameCallback === "function") {
        useRvfc = true;
        var pending = false;
        var onFrame = function () {
          if (!scanning || !useRvfc) return;
          if (pending) {
            v.requestVideoFrameCallback(onFrame);
            return;
          }
          pending = true;
          var p;
          if (nativeDet) {
            p = nativeDet.detect(v).then(function (r) {
              if (r && r.length) return { text: r[0].rawValue, format: r[0].format || "" };
              var c = bandCanvas(v);
              return c
                ? nativeDet.detect(c).then(function (r2) {
                    return r2 && r2.length
                      ? { text: r2[0].rawValue, format: r2[0].format || "" }
                      : { text: "", format: "" };
                  })
                : { text: "", format: "" };
            });
          } else {
            p = Promise.resolve({ text: "", format: "" });
          }
          Promise.resolve(p)
            .catch(function () {
              return { text: "", format: "" };
            })
            .then(function (hit) {
              pending = false;
              var text = hit && typeof hit === "object" ? hit.text : hit;
              var format = hit && typeof hit === "object" ? hit.format : "";
              if (text && scanning) considerText(text, "native", format);
              if (scanning && useRvfc) v.requestVideoFrameCallback(onFrame);
            });
        };
        v.requestVideoFrameCallback(onFrame);
      } else {
        scheduleLoop(nativeDet ? 80 : 100);
      }
    });
  }

  function setupTorchUi() {
    try {
      var caps = trackCaps();
      if (caps && caps.torch && typeof opts.onTorchAvailable === "function") opts.onTorchAvailable(true);
    } catch (e) {}
  }

  function setupZoom() {
    var caps = trackCaps();
    zoomCaps = caps && caps.zoom && typeof caps.zoom.max === "number" ? caps.zoom : null;
    if (!zoomCaps || zoomCaps.max <= 1.05) {
      zoomCaps = null;
      // Digital CSS zoom when hardware zoom is missing — always on iOS
      digitalZoom = true;
      zoomDefault = 1.5;
      zoomCur = 1;
      applyDigitalZoomCss(1);
      if (typeof opts.onZoomAvailable === "function") opts.onZoomAvailable(true, zoomCur);
      return Promise.resolve();
    }
    digitalZoom = false;
    var lo = Math.max(1, zoomCaps.min || 1);
    zoomDefault = Math.min(zoomCaps.max, Math.max(lo, 1.8));
    zoomCur = zoomDefault;
    if (typeof opts.onZoomAvailable === "function") opts.onZoomAvailable(true, zoomCur);
    return applyC({ zoom: zoomCur }).catch(function () {
      // Hardware zoom failed → digital fallback (common on iOS)
      zoomCaps = null;
      digitalZoom = true;
      zoomDefault = 1.5;
      zoomCur = 1;
      applyDigitalZoomCss(1);
      if (typeof opts.onZoomAvailable === "function") opts.onZoomAvailable(true, zoomCur);
    });
  }

  function tuneCam() {
    return applyContinuousFocus()
      .then(setupZoom)
      .then(function () {
        var st = trackSettings();
        if (st && st.deviceId) curCamId = st.deviceId;
        if (typeof opts.onCams === "function") opts.onCams(rearCams, curCamId);
      })
      .catch(function () {
        if (typeof opts.onCams === "function") opts.onCams(rearCams, curCamId);
      });
  }

  /** @param {string|null} id @param {"hi"|"mid"|"lo"} [tier] */
  function camConfig(id, tier) {
    // Prefer 4K when available; fall back to 1920 then 1280
    var t = tier === true ? "lo" : tier === false || !tier ? "hi" : tier;
    var wIdeal = t === "lo" ? 1280 : t === "mid" ? 1920 : 3840;
    var hIdeal = t === "lo" ? 720 : t === "mid" ? 1080 : 2160;
    var vc = {
      width: { ideal: wIdeal },
      height: { ideal: hIdeal },
      frameRate: { ideal: nativeDet ? 24 : 15 },
    };
    if (id) {
      vc.deviceId = { exact: id };
    } else {
      vc.facingMode = { ideal: "environment" };
    }
    return {
      fps: libScanMuted || nativeDet || usingWasmFallback ? 2 : 12, // starve lib when we own decode
      qrbox: function (w, h) {
        if (isSquareRoi()) {
          var s = Math.max(180, Math.floor(Math.min(w, h) * 0.72));
          return { width: s, height: s };
        }
        return {
          width: Math.max(200, Math.floor(w * 0.9)),
          height: Math.max(90, Math.floor(h * 0.45)),
        };
      },
      experimentalFeatures: { useBarCodeDetectorIfSupported: false }, // we drive native/wasm ourselves
      rememberLastUsedCamera: false, // we manage saved cam + clear on fail
      videoConstraints: vc,
    };
  }

  function onLibScan(text) {
    if (!scanning || libScanMuted) return; // avoid double-decode when native path is active
    considerText(text, "lib");
  }

  function emitIosHint() {
    if (!iosLike) return;
    if (typeof opts.onHint === "function") {
      opts.onHint(
        "ถอยห่าง 20–25 ซม. แล้วใช้ซูม · Move back 20–25 cm, then use zoom"
      );
    }
  }

  function camLive() {
    setupTorchUi();
    tuneCam();
    emitIosHint();
    if (scanning) startLoop();
    if (typeof opts.onLive === "function") opts.onLive({ scanning: scanning, camOk: camOk });
  }

  /** Safe stop+clear: html5-qrcode can throw sync when not running / start still pending. */
  function clearScannerInstance(s) {
    if (!s) return Promise.resolve();
    return Promise.resolve()
      .then(function () {
        try {
          var r = s.stop && s.stop();
          return r && typeof r.then === "function" ? r : undefined;
        } catch (e) {
          return undefined;
        }
      })
      .then(function () {
        try {
          if (s.clear) s.clear();
        } catch (e) {}
      })
      .catch(function () {});
  }

  function stop() {
    stopLoop();
    camPaused = false;
    torchOn = false;
    digitalZoom = false;
    zoomCur = 1;
    applyDigitalZoomCss(1);
    usingWasmFallback = false;
    startEpoch++; // cancel any in-flight start()
    var epoch = startEpoch;
    scanning = false;
    starting = false;
    restarting = false;
    restartEpoch++;
    var s = scanner;
    scanner = null;
    var clearP = clearScannerInstance(s);
    var tail = startTail;
    // Do not await startTail here — Html5Qrcode.start may hang on permission.
    // In-flight start self-clears when it resolves (epoch mismatch); this is a backup.
    if (tail) {
      Promise.resolve(tail)
        .catch(function () {})
        .then(function () {
          if (startEpoch !== epoch) return;
          if (!scanner) return;
          var left = scanner;
          scanner = null;
          return clearScannerInstance(left);
        });
    }
    return clearP;
  }

  function pause() {
    stopLoop();
    scanning = false;
    try {
      if (scanner && scanner.pause) {
        scanner.pause(true);
        camPaused = true;
        return;
      }
    } catch (e) {}
    camPaused = false;
    stop();
  }

  function restartOnce() {
    if (!enabled() || starting || restarting) return false;
    var clearP = stop();
    restarting = true;
    var myRestart = ++restartEpoch;
    var stopEpoch = startEpoch;
    Promise.resolve(clearP)
      .catch(function () {})
      .then(function () {
        if (restartEpoch === myRestart) restarting = false;
        if (startEpoch !== stopEpoch) return;
        if (!enabled() || starting || scanning) return;
        start();
      });
    return true;
  }

  function recoverOnVisible() {
    if (!enabled() || starting || restarting) return false;
    if (hasLiveVideoTrack()) {
      if (camPaused) resume();
      return false;
    }
    if (scanning || camPaused || camOk) {
      return restartOnce();
    }
    return false;
  }

  function resume() {
    if (!enabled()) {
      if (typeof opts.onDisabled === "function") opts.onDisabled();
      return;
    }
    if (scanning && !camPaused && hasLiveVideoTrack()) return;
    if (camPaused && scanner && scanner.resume && hasLiveVideoTrack()) {
      try {
        scanner.resume();
        scanning = true;
        camPaused = false;
        camOk = true;
        camLive();
        return;
      } catch (e) {}
    }
    if (starting || restarting) return;
    if (scanner) {
      restartOnce();
      return;
    }
    start();
  }

  function start() {
    if (!enabled()) {
      if (typeof opts.onDisabled === "function") opts.onDisabled();
      return;
    }
    if (starting || scanning || restarting) return;
    var myId = ++startEpoch;
    starting = true;
    camPaused = false;
    if (typeof opts.onStarting === "function") opts.onStarting();
    var chain = ensureLib()
      .then(function () {
        if (myId !== startEpoch) return Promise.reject({ name: "CamCancelled" });
        return getNativeDetector(formatKeys());
      })
      .then(function (det) {
        if (myId !== startEpoch) return Promise.reject({ name: "CamCancelled" });
        libScanMuted = !!det;
        usingWasmFallback = !det;
        if (usingWasmFallback) ensureZxingWorker();
        // Clear previous instance without bumping startEpoch (would cancel ourselves).
        var prev = scanner;
        scanner = null;
        return clearScannerInstance(prev);
      })
      .then(function () {
        if (myId !== startEpoch) return Promise.reject({ name: "CamCancelled" });
        if (!enabled()) {
          starting = false;
          if (typeof opts.onDisabled === "function") opts.onDisabled();
          return Promise.reject({ name: "CamOff" });
        }
        starting = true;
        var holder = $(readerId);
        if (holder) holder.innerHTML = "";
        var Html5Qrcode = window.Html5Qrcode;
        var inst = new Html5Qrcode(readerId, {
          formatsToSupport: mapHtml5Formats(formatKeys()),
          verbose: false,
          experimentalFeatures: { useBarCodeDetectorIfSupported: false },
        });
        scanner = inst;
        function tryCfg(id, tier) {
          curCamId = id || "";
          var src = id ? id : { facingMode: { ideal: "environment" } };
          return inst.start(src, camConfig(id, tier), onLibScan, function () {});
        }
        function tryResLadder(id) {
          // iOS: 1080p → 720p (faster / cooler). Android: 4K → 1080p → 720p.
          var startTier = iosLike ? ["mid", "lo"] : ["hi", "mid", "lo"];
          function step(i) {
            if (i >= startTier.length) return Promise.reject(new Error("cam-res"));
            return tryCfg(id, startTier[i]).catch(function () {
              return step(i + 1);
            });
          }
          return step(0);
        }
        return Html5Qrcode.getCameras()
          .catch(function () {
            return [];
          })
          .then(function (cams) {
            if (myId !== startEpoch) return Promise.reject({ name: "CamCancelled", inst: inst });
            var id = pickRear(cams);
            if (!id) return tryResLadder(null);
            return tryResLadder(id).catch(function () {
              // Saved/preferred device failed — clear and retry facingMode environment
              clearSavedCam();
              return tryResLadder(null);
            });
          })
          .then(function () {
            if (curCamId) saveCam(curCamId);
            return { inst: inst };
          });
      })
      .then(function (res) {
        var inst = res && res.inst;
        if (myId !== startEpoch) {
          // start() resolved after stop — tear down this instance (scanner may already be null)
          if (scanner === inst) scanner = null;
          scanning = false;
          starting = false;
          return clearScannerInstance(inst).then(function () {
            return Promise.reject({ name: "CamCancelled" });
          });
        }
        starting = false;
        scanning = true;
        camOk = true;
        camLive();
      })
      .catch(function (err) {
        starting = false;
        scanning = false;
        var orphan = err && err.inst;
        if (orphan && scanner === orphan) scanner = null;
        if (orphan) clearScannerInstance(orphan);
        if (err && err.name === "CamCancelled") return;
        if (!enabled() || (err && err.name === "CamOff")) {
          camOk = false;
          if (typeof opts.onDisabled === "function") opts.onDisabled();
          return;
        }
        camOk = false;
        clearSavedCam();
        var msg = String((err && (err.message || err.name)) || err || "");
        var low = msg.toLowerCase();
        var text =
          "เปิดกล้องไม่ได้ ใช้ปุ่มถ่ายรูปได้เลย / Camera failed — use the photo button.";
        if (/notallowed|permission|denied/i.test(low)) {
          text =
            "ไม่ได้รับสิทธิ์ใช้กล้อง · Camera permission denied. ใช้ปุ่มถ่ายรูป หรืออนุญาตกล้องแล้วกดเปิดกล้องอีกครั้ง";
        }
        var s = scanner;
        scanner = null;
        clearScannerInstance(s).then(function () {
          if (myId !== startEpoch) return;
          if (typeof opts.onError === "function") opts.onError(text);
        });
      });
    startTail = Promise.resolve(chain).then(
      function () {},
      function () {}
    );
  }

  function toggleTorch() {
    if (!scanner || !scanning) return;
    var next = !torchOn;
    Promise.resolve(scanner.applyVideoConstraints({ advanced: [{ torch: next }] }))
      .then(function () {
        torchOn = next;
        if (typeof opts.onTorch === "function") opts.onTorch(torchOn);
      })
      .catch(function () {});
  }

  function toggleZoom() {
    if (!scanner || !scanning) return;
    if (digitalZoom || !zoomCaps) {
      digitalZoom = true;
      var nextD = nextDigitalZoom(zoomCur, DIGITAL_ZOOM_STEPS);
      zoomCur = nextD;
      applyDigitalZoomCss(zoomCur);
      if (typeof opts.onZoom === "function") opts.onZoom(zoomCur);
      return;
    }
    var lo = Math.max(1, zoomCaps.min || 1);
    var next = zoomCur > lo + 0.05 ? lo : Math.min(zoomCaps.max, Math.max(zoomDefault, 2));
    applyC({ zoom: next })
      .then(function () {
        zoomCur = next;
        if (typeof opts.onZoom === "function") opts.onZoom(zoomCur);
        refocus();
      })
      .catch(function () {
        // Fall back to digital zoom if hardware zoom rejects
        digitalZoom = true;
        zoomCaps = null;
        zoomCur = nextDigitalZoom(1, DIGITAL_ZOOM_STEPS);
        applyDigitalZoomCss(zoomCur);
        if (typeof opts.onZoomAvailable === "function") opts.onZoomAvailable(true, zoomCur);
        if (typeof opts.onZoom === "function") opts.onZoom(zoomCur);
      });
  }

  function refocus(x, y) {
    var caps = trackCaps();
    var c = {};
    var sup = {};
    try {
      sup = navigator.mediaDevices.getSupportedConstraints() || {};
    } catch (e) {}
    if (typeof x === "number" && sup.pointsOfInterest) c.pointsOfInterest = [{ x: x, y: y }];
    if (hasMode(caps, "single-shot")) c.focusMode = "single-shot";
    else if (hasMode(caps, "continuous")) c.focusMode = "continuous";
    if (!c.focusMode && !c.pointsOfInterest) return;
    clearTimeout(focusTimer);
    applyC(c)
      .catch(function () {
        if (c.pointsOfInterest) {
          delete c.pointsOfInterest;
          if (c.focusMode) return applyC(c);
        }
      })
      .catch(function () {})
      .then(function () {
        if (c.focusMode === "single-shot" && hasMode(caps, "continuous")) {
          focusTimer = setTimeout(function () {
            if (scanning) applyContinuousFocus();
          }, 1200);
        }
      });
  }

  function onCamTap(ev) {
    if (!scanner || !scanning) return;
    var cam =
      typeof opts.camEl === "string"
        ? document.getElementById(opts.camEl)
        : opts.camEl || document.getElementById("cam");
    if (!cam) return;
    var r = cam.getBoundingClientRect();
    var t = (ev.touches && ev.touches[0]) || ev;
    var px = t.clientX - r.left,
      py = t.clientY - r.top;
    if (typeof opts.onFocusRing === "function") opts.onFocusRing(px, py);
    refocus(Math.min(1, Math.max(0, px / r.width)), Math.min(1, Math.max(0, py / r.height)));
  }

  function switchCam() {
    if (!rearCams.length || starting) return;
    var idx = -1;
    for (var i = 0; i < rearCams.length; i++) if (rearCams[i].id === curCamId) idx = i;
    var next = rearCams[(idx + 1) % rearCams.length];
    if (!next) return;
    saveCam(next.id);
    stop().then(function () {
      start();
    });
  }

  function loadImage(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error("image"));
      };
      img.src = url;
    });
  }
  function canvasToFile(canvas, name) {
    return new Promise(function (resolve, reject) {
      function toFile(blob) {
        if (!blob) {
          reject(new Error("blob"));
          return;
        }
        try {
          resolve(new File([blob], name || "scan.jpg", { type: "image/jpeg" }));
        } catch (e) {
          resolve(blob);
        }
      }
      if (canvas.toBlob) canvas.toBlob(toFile, "image/jpeg", 0.92);
      else {
        var data = canvas.toDataURL("image/jpeg", 0.92);
        var m = data.split(",");
        var b = atob(m[1] || "");
        var arr = new Uint8Array(b.length);
        for (var i = 0; i < b.length; i++) arr[i] = b.charCodeAt(i);
        toFile(new Blob([arr], { type: "image/jpeg" }));
      }
    });
  }
  function drawToFile(img, sx, sy, sw, sh, dw, dh, rotate90, name) {
    var c = document.createElement("canvas");
    if (rotate90) {
      c.width = dh;
      c.height = dw;
    } else {
      c.width = dw;
      c.height = dh;
    }
    var ctx = c.getContext("2d");
    if (rotate90) {
      ctx.translate(dh, 0);
      ctx.rotate(Math.PI / 2);
    }
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh);
    return canvasToFile(c, name);
  }
  function downscaleFile(file, maxSide) {
    return loadImage(file).then(function (img) {
      var w = img.naturalWidth || img.width,
        h = img.naturalHeight || img.height;
      var long = Math.max(w, h) || 1;
      if (long <= maxSide) return file;
      var scale = maxSide / long;
      var dw = Math.max(1, Math.round(w * scale)),
        dh = Math.max(1, Math.round(h * scale));
      return drawToFile(img, 0, 0, w, h, dw, dh, false, "scan.jpg");
    });
  }
  function centerCropFile(file) {
    return loadImage(file).then(function (img) {
      var w = img.naturalWidth || img.width,
        h = img.naturalHeight || img.height;
      var cw = Math.max(1, Math.round(w * 0.7)),
        ch = Math.max(1, Math.round(h * 0.7));
      var x = Math.round((w - cw) / 2),
        y = Math.round((h - ch) / 2);
      return drawToFile(img, x, y, cw, ch, cw, ch, false, "crop.jpg");
    });
  }
  function rotate90File(file) {
    return loadImage(file).then(function (img) {
      var w = img.naturalWidth || img.width,
        h = img.naturalHeight || img.height;
      return drawToFile(img, 0, 0, w, h, w, h, true, "rot.jpg");
    });
  }
  function scanFileOnce(file) {
    return ensureLib().then(function () {
      var holder = $(fileReaderId);
      if (holder) holder.innerHTML = "";
      var qr = new window.Html5Qrcode(fileReaderId, {
        formatsToSupport: mapHtml5Formats(formatKeys()),
        verbose: false,
      });
      return qr.scanFile(file, false).then(
        function (text) {
          try {
            qr.clear();
          } catch (e) {}
          if (holder) holder.innerHTML = "";
          return text;
        },
        function () {
          try {
            qr.clear();
          } catch (e) {}
          if (holder) holder.innerHTML = "";
          return "";
        }
      );
    });
  }

  function decodeImage(file) {
    if (!file) return Promise.resolve("");
    return downscaleFile(file, 1600)
      .then(function (prepared) {
        return scanFileOnce(prepared).then(function (text) {
          if (text) return text;
          return centerCropFile(prepared)
            .then(function (crop) {
              return scanFileOnce(crop);
            })
            .then(function (text) {
              if (text) return text;
              return rotate90File(prepared).then(function (rot) {
                return scanFileOnce(rot);
              });
            });
        });
      })
      .then(function (text) {
        if (!text) return "";
        var n = normalizeBarcode(text);
        return n.ok ? n.text : "";
      })
      .catch(function () {
        return "";
      });
  }

  function warmUp() {
    return ensureLib()
      .then(function () {
        return getNativeDetector(formatKeys());
      })
      .then(function (det) {
        // iOS / no BarcodeDetector: pre-compile zxing-wasm before first frame
        if (!det || iosLike) return warmZxingWorker({ force: iosLike }).then(function () {
          return det;
        });
        return det;
      })
      .catch(function () {
        return null;
      });
  }

  function getState() {
    return {
      scanning: scanning,
      starting: starting || restarting,
      camOk: camOk,
      camPaused: camPaused,
      torchOn: torchOn,
      zoomCur: zoomCur,
      curCamId: curCamId,
      rearCams: rearCams.slice(),
      native: !!nativeDet,
    };
  }

  return {
    start: start,
    stop: stop,
    pause: pause,
    resume: resume,
    recoverOnVisible: recoverOnVisible,
    switchCam: switchCam,
    toggleTorch: toggleTorch,
    toggleZoom: toggleZoom,
    onCamTap: onCamTap,
    decodeImage: decodeImage,
    warmUp: warmUp,
    getState: getState,
    refocus: refocus,
  };
}

export function warmUpCamScan() {
  return ensureLib()
    .then(function () {
      return getNativeDetector(barcodeFormatsForMode("retail"));
    })
    .then(function (det) {
      if (!det || isIosLike()) {
        return warmZxingWorker({ force: isIosLike() }).then(function () {
          return det;
        });
      }
      return det;
    })
    .catch(function () {
      return null;
    });
}

export var CamScan = {
  VERSION: "20261231d",
  create: createCamController,
  warmUp: warmUpCamScan,
  warmZxingWorker: warmZxingWorker,
  ensureLib: ensureLib,
  camStartResTier: camStartResTier,
  html5QrcodeScriptCandidates: html5QrcodeScriptCandidates,
  HTML5_QRCODE_LOCAL: HTML5_QRCODE_LOCAL,
  HTML5_QRCODE_CDN: HTML5_QRCODE_CDN,
  barcode: CAM_BARCODE,
  normalizeBarcodeFormat: normalizeBarcodeFormat,
  normalizeBarcode: normalizeBarcode,
  barcodeConsensusPush: barcodeConsensusPush,
  barcodeFormatsForMode: barcodeFormatsForMode,
  stripBarcodeRaw: stripBarcodeRaw,
  gtinChecksumOk: gtinChecksumOk,
  expandUpce: expandUpce,
  isIosLikeUa: isIosLikeUa,
  consensusNeedForDecode: consensusNeedForDecode,
  preferRearCameraId: preferRearCameraId,
  DIGITAL_ZOOM_STEPS: DIGITAL_ZOOM_STEPS,
  nextDigitalZoom: nextDigitalZoom,
};

if (typeof window !== "undefined") {
  window.CamScan = CamScan;
}
