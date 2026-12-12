/**
 * Stock Count open progress — staged estimator + optional streaming download.
 * Bump VERSION with APP_VER / CatalogCore / CamScan / sc-cache.
 */
export var VERSION = "20261212d";

export var SC_OPEN_DUR_KEY = "productInfo.sc.openDur.v1";
export var SC_OPEN_DUR_DEFAULT_MS = 11000;
export var SC_OPEN_DUR_MAX_SAMPLES = 8;

export var WAIT_CAP_PCT = 90;
export var SLOW_CAP_PCT = 95;
export var DOWNLOAD_START_PCT = 90;
export var DOWNLOAD_END_PCT = 97;
export var PARSE_START_PCT = 97;

export function readOpenDurations(storage) {
  storage = storage || (typeof localStorage !== "undefined" ? localStorage : null);
  if (!storage) return [];
  try {
    var arr = JSON.parse(storage.getItem(SC_OPEN_DUR_KEY) || "[]");
    if (!Array.isArray(arr)) return [];
    return arr
      .map(function (n) {
        return Number(n);
      })
      .filter(function (n) {
        return isFinite(n) && n > 500 && n < 120000;
      })
      .slice(-SC_OPEN_DUR_MAX_SAMPLES);
  } catch (e) {
    return [];
  }
}

export function recordOpenDuration(storage, ms) {
  storage = storage || (typeof localStorage !== "undefined" ? localStorage : null);
  ms = Number(ms);
  if (!storage || !isFinite(ms) || ms < 500) return readOpenDurations(storage);
  var arr = readOpenDurations(storage);
  arr.push(Math.round(ms));
  if (arr.length > SC_OPEN_DUR_MAX_SAMPLES) arr = arr.slice(-SC_OPEN_DUR_MAX_SAMPLES);
  try {
    storage.setItem(SC_OPEN_DUR_KEY, JSON.stringify(arr));
  } catch (e) {}
  return arr;
}

export function medianOpenDuration(storage, fallbackMs) {
  var arr = readOpenDurations(storage).slice().sort(function (a, b) {
    return a - b;
  });
  var fb = fallbackMs == null ? SC_OPEN_DUR_DEFAULT_MS : Number(fallbackMs);
  if (!isFinite(fb) || fb <= 0) fb = SC_OPEN_DUR_DEFAULT_MS;
  if (!arr.length) return fb;
  var mid = (arr.length - 1) / 2;
  var lo = arr[Math.floor(mid)];
  var hi = arr[Math.ceil(mid)];
  return Math.round((lo + hi) / 2);
}

/**
 * Waiting-phase %. Monotonic, capped at WAIT_CAP before data; after expected
 * duration creeps slowly toward SLOW_CAP. Never returns 100.
 */
export function waitingProgress(elapsedMs, expectedMs) {
  var elapsed = Math.max(0, Number(elapsedMs) || 0);
  var expected = Math.max(1, Number(expectedMs) || SC_OPEN_DUR_DEFAULT_MS);
  var t = elapsed / expected;
  if (t <= 1) {
    // ease-out toward but not onto WAIT_CAP until data arrives
    var e = 1 - Math.pow(1 - Math.min(1, t), 3);
    var pct = e * WAIT_CAP_PCT;
    return Math.min(WAIT_CAP_PCT - 0.25, Math.max(0, pct));
  }
  // slow creep 90 → 95
  var over = (elapsed - expected) / expected;
  var creep = WAIT_CAP_PCT + Math.min(SLOW_CAP_PCT - WAIT_CAP_PCT, over * 1.5);
  return Math.min(SLOW_CAP_PCT, Math.max(WAIT_CAP_PCT, creep));
}

export function waitingStage(elapsedMs, expectedMs, opts) {
  opts = opts || {};
  var elapsed = Math.max(0, Number(elapsedMs) || 0);
  var expected = Math.max(1, Number(expectedMs) || SC_OPEN_DUR_DEFAULT_MS);
  // Real download phase owns the "กำลังดาวน์โหลด…" label (set by the fetch onProgress).
  if (opts.downloadPhase) return "กำลังดาวน์โหลด…";
  if (elapsed > expected) return "เซิร์ฟเวอร์ช้ากว่าปกติ กำลังรอ…";
  var t = elapsed / expected;
  if (t < 0.12) return "กำลังเชื่อมต่อเซิร์ฟเวอร์…";
  if (t < 0.55) return "เซิร์ฟเวอร์กำลังเตรียมข้อมูล…";
  return "กำลังรอเซิร์ฟเวอร์…";
}

/** Never let the visible % go backward (e.g. wait-creep 95 then stream starts at 90). */
export function clampProgressMonotonic(currentPct, nextPct) {
  var cur = Math.max(0, Number(currentPct) || 0);
  var next = Math.max(0, Number(nextPct) || 0);
  return Math.max(cur, next);
}

/** Ignore a second เปิด for the same session while its overlay load is already in flight. */
export function shouldIgnoreDuplicateOpen(opts) {
  opts = opts || {};
  var req = String(opts.requestedNo || "");
  if (!req) return false;
  return !!(opts.overlayOn && String(opts.loadingNo || "") === req);
}

/** Only the current open generation may tear down the overlay / thin bar. */
export function shouldHideProgressUi(opts) {
  opts = opts || {};
  if (opts.cancelledByUser) return true;
  return !!opts.stillCurrent;
}

/** Ref-counted thin-bar owners: acquire/release tokens; visible while any owner remains. */
export function thinBarAcquire(owners, owner) {
  owners = owners && typeof owners === "object" ? owners : Object.create(null);
  var key = String(owner || "");
  if (key) owners[key] = (owners[key] | 0) + 1;
  return { owners: owners, visible: Object.keys(owners).length > 0 };
}

export function thinBarRelease(owners, owner) {
  owners = owners && typeof owners === "object" ? owners : Object.create(null);
  var key = String(owner || "");
  // Idempotent: missing owner is a no-op
  if (key && owners[key]) {
    owners[key] = (owners[key] | 0) - 1;
    if (owners[key] <= 0) delete owners[key];
  }
  return { owners: owners, visible: Object.keys(owners).length > 0 };
}

/**
 * Simulate superseded cached-open settle: always release own token; never touch peer.
 * outcomes: "ok" | "busy" | "network" | "abort"
 */
export function releaseOwnThinBarOnSettle(owners, ownOwner, peerOwner) {
  var after = thinBarRelease(owners, ownOwner);
  // peer must remain if present
  if (peerOwner && after.owners[String(peerOwner)]) {
    return { owners: after.owners, visible: after.visible, peerIntact: true };
  }
  return {
    owners: after.owners,
    visible: after.visible,
    peerIntact: !peerOwner || !owners || !owners[String(peerOwner)],
  };
}

export function downloadProgress(bytesRead, contentLength) {
  var total = Number(contentLength) || 0;
  if (!(total > 0)) return null;
  var read = Math.max(0, Number(bytesRead) || 0);
  var frac = Math.min(1, read / total);
  return DOWNLOAD_START_PCT + frac * (DOWNLOAD_END_PCT - DOWNLOAD_START_PCT);
}

export function parseProgress(step, totalSteps) {
  var steps = Math.max(1, Number(totalSteps) || 1);
  var s = Math.max(0, Math.min(steps, Number(step) || 0));
  return PARSE_START_PCT + (s / steps) * (100 - PARSE_START_PCT);
}

export function formatElapsed(ms) {
  var s = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  return s + " วินาที";
}

export function shouldApplyOpenResult(opts) {
  opts = opts || {};
  if (opts.cancelled) return false;
  if (opts.openGen != null && opts.currentOpenGen != null && opts.openGen !== opts.currentOpenGen) {
    return false;
  }
  return true;
}

/**
 * Read a fetch Response as text with optional byte progress.
 * Uses streaming when body.getReader + Content-Length exist; else response.text().
 * Works after Apps Script 302 → googleusercontent when the final response exposes length.
 */
export function readResponseTextWithProgress(response, onProgress) {
  onProgress = typeof onProgress === "function" ? onProgress : function () {};
  if (!response) return Promise.reject(new Error("no response"));

  function emit(partial) {
    try {
      onProgress(partial);
    } catch (e0) {}
  }

  var lenHeader = response.headers && response.headers.get ? response.headers.get("Content-Length") : null;
  var contentLength = Number(lenHeader) || 0;
  var canStream =
    !!(response.body && typeof response.body.getReader === "function" && contentLength > 0);

  if (!canStream) {
    return Promise.resolve(response.text()).then(function (text) {
      emit({
        phase: "download",
        streamed: false,
        bytes: text ? text.length : 0,
        total: 0,
        pct: null,
      });
      return text;
    });
  }

  var reader = response.body.getReader();
  var chunks = [];
  var read = 0;

  function pump() {
    return reader.read().then(function (result) {
      if (result.done) {
        var totalLen = read;
        var u8 = new Uint8Array(totalLen);
        var offset = 0;
        chunks.forEach(function (c) {
          u8.set(c, offset);
          offset += c.byteLength;
        });
        var text =
          typeof TextDecoder !== "undefined"
            ? new TextDecoder("utf-8").decode(u8)
            : String.fromCharCode.apply(null, u8);
        emit({
          phase: "download",
          streamed: true,
          bytes: read,
          total: contentLength,
          pct: downloadProgress(read, contentLength),
          done: true,
        });
        return text;
      }
      var value = result.value || new Uint8Array(0);
      chunks.push(value);
      read += value.byteLength || value.length || 0;
      emit({
        phase: "download",
        streamed: true,
        bytes: read,
        total: contentLength,
        pct: downloadProgress(read, contentLength),
      });
      return pump();
    });
  }

  return pump().catch(function () {
    // Streaming failed mid-way — fall back if body still readable is unlikely; rethrow
    return Promise.reject(new Error("stream failed"));
  });
}

export function parseSessionJson(text) {
  if (text == null || text === "") throw new Error("empty");
  var data = typeof text === "string" ? JSON.parse(text) : text;
  return data;
}

if (typeof window !== "undefined") {
  window.ScOpenProgress = {
    VERSION: VERSION,
    SC_OPEN_DUR_KEY: SC_OPEN_DUR_KEY,
    SC_OPEN_DUR_DEFAULT_MS: SC_OPEN_DUR_DEFAULT_MS,
    WAIT_CAP_PCT: WAIT_CAP_PCT,
    SLOW_CAP_PCT: SLOW_CAP_PCT,
    DOWNLOAD_START_PCT: DOWNLOAD_START_PCT,
    DOWNLOAD_END_PCT: DOWNLOAD_END_PCT,
    PARSE_START_PCT: PARSE_START_PCT,
    readOpenDurations: readOpenDurations,
    recordOpenDuration: recordOpenDuration,
    medianOpenDuration: medianOpenDuration,
    waitingProgress: waitingProgress,
    waitingStage: waitingStage,
    clampProgressMonotonic: clampProgressMonotonic,
    shouldIgnoreDuplicateOpen: shouldIgnoreDuplicateOpen,
    shouldHideProgressUi: shouldHideProgressUi,
    thinBarAcquire: thinBarAcquire,
    thinBarRelease: thinBarRelease,
    releaseOwnThinBarOnSettle: releaseOwnThinBarOnSettle,
    downloadProgress: downloadProgress,
    parseProgress: parseProgress,
    formatElapsed: formatElapsed,
    shouldApplyOpenResult: shouldApplyOpenResult,
    readResponseTextWithProgress: readResponseTextWithProgress,
    parseSessionJson: parseSessionJson,
  };
}
