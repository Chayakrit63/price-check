/**
 * Pure barcode normalize / checksum / consensus helpers (Node-testable).
 * Used by cam-scan.mjs and unit tests. Keep in sync with any CamScan wrappers.
 */

/** Strip whitespace / ticks; keep digits+letters for Code128. */
export function stripBarcodeRaw(text) {
  return String(text || "")
    .trim()
    .replace(/^'+/, "")
    .replace(/\s+/g, "");
}

/** GTIN/EAN check digit (mod-10). digits = string of all digits including check. */
export function gtinChecksumOk(digits) {
  var s = String(digits || "");
  if (!/^\d{8}$|^\d{12}$|^\d{13}$|^\d{14}$/.test(s)) return false;
  var body = s.slice(0, -1);
  var check = Number(s.slice(-1));
  var sum = 0;
  // From the right: weight 3,1,3,1…
  for (var i = 0; i < body.length; i++) {
    var n = Number(body.charAt(body.length - 1 - i));
    sum += i % 2 === 0 ? n * 3 : n;
  }
  var expect = (10 - (sum % 10)) % 10;
  return expect === check;
}

/**
 * UPC-E expand to UPC-A (12 digits) when possible.
 * @returns {string|null}
 */
export function expandUpce(upce) {
  var s = String(upce || "");
  if (!/^\d{8}$/.test(s)) return null;
  // standard UPC-E: NABCDEXX where last is check, first is number system 0/1
  var ns = s.charAt(0);
  var body = s.slice(1, 7);
  var check = s.charAt(7);
  var d = body.split("");
  var upca;
  switch (d[5]) {
    case "0":
    case "1":
    case "2":
      upca = ns + d[0] + d[1] + d[5] + "0000" + d[2] + d[3] + d[4] + check;
      break;
    case "3":
      upca = ns + d[0] + d[1] + d[2] + "00000" + d[3] + d[4] + check;
      break;
    case "4":
      upca = ns + d[0] + d[1] + d[2] + d[3] + "00000" + d[4] + check;
      break;
    default:
      upca = ns + d[0] + d[1] + d[2] + d[3] + d[4] + "0000" + d[5] + check;
      break;
  }
  return /^\d{12}$/.test(upca) ? upca : null;
}

/**
 * Normalize detector format names (native BarcodeDetector / zxing-wasm / Html5Qrcode)
 * to canonical lowercase snake_case keys (e.g. "Code128" → "code_128", "EAN-8" → "ean_8", "QRCode" → "qr_code").
 */
export function normalizeBarcodeFormat(format) {
  var raw = String(format || "").trim();
  if (!raw) return "";
  var compact = raw.toLowerCase().replace(/[\s_-]+/g, "");
  switch (compact) {
    case "code128":
      return "code_128";
    case "ean8":
      return "ean_8";
    case "ean13":
      return "ean_13";
    case "upca":
      return "upc_a";
    case "upce":
      return "upc_e";
    case "qr":
    case "qrcode":
    case "qrcodemodel1":
    case "qrcodemodel2":
    case "microqrcode":
    case "rmqrcode":
      return "qr_code";
    case "datamatrix":
      return "data_matrix";
    default:
      return raw.toLowerCase().replace(/[\s-]+/g, "_");
  }
}

/**
 * Normalize a retail barcode:
 * - strip noise
 * - UPC-E → UPC-A when valid (unless format is explicitly ean_8 / qr_code / code_128)
 * - UPC-A (12) → EAN-13 with leading 0
 * - validate EAN-8 / EAN-13 / UPC-A checksum when applicable
 * - 8-digit that fails EAN-8 checksum → accepted as numeric SKU (`numeric8`)
 *   (Prestige import stickers: Code128 SKU like 10000153)
 * - 4–7 digit pure-numeric → accepted ONLY when detector confirms code_128 / qr_code
 * @param {string} raw
 * @param {{format?:string}} [opts] - detector format hint (e.g. "code_128", "Code128", "ean_8", "qr_code")
 * @returns {{ ok:boolean, text:string, kind:string, reason?:string }}
 */
export function normalizeBarcode(raw, opts) {
  opts = opts || {};
  var formatHint = normalizeBarcodeFormat(opts.format);
  var text = stripBarcodeRaw(raw);
  if (!text) return { ok: false, text: "", kind: "empty", reason: "empty" };

  // Prefer digit-only retail codes
  if (/^\d+$/.test(text)) {
    if (text.length === 8) {
      // Detector said Code128 or QR → treat as SKU text, not EAN-8 / UPC-E
      if (formatHint === "code_128" || formatHint === "qr_code") {
        return { ok: true, text: text, kind: "code128" };
      }
      // Could be EAN-8 or UPC-E
      if (gtinChecksumOk(text)) {
        // Skip UPC-E expansion when detector explicitly confirmed EAN-8;
        // if format is empty/unknown (or upc_e), preserve UPC-E expansion for number system 0/1.
        if (
          formatHint !== "ean_8" &&
          (text.charAt(0) === "0" || text.charAt(0) === "1")
        ) {
          var asUpce = expandUpce(text);
          if (asUpce && gtinChecksumOk(asUpce)) {
            var e13fromE = "0" + asUpce;
            if (gtinChecksumOk(e13fromE)) {
              return { ok: true, text: e13fromE, kind: "upce" };
            }
            return { ok: true, text: asUpce, kind: "upce-upca" };
          }
        }
        return { ok: true, text: text, kind: "ean8" };
      }
      // Prestige sticker SKUs are often 8 digits without EAN checksum
      return { ok: true, text: text, kind: "numeric8" };
    }
    if (text.length === 12) {
      if (!gtinChecksumOk(text)) {
        return { ok: false, text: text, kind: "upca", reason: "checksum" };
      }
      var e13 = "0" + text;
      if (gtinChecksumOk(e13)) return { ok: true, text: e13, kind: "upca" };
      return { ok: true, text: text, kind: "upca-raw" };
    }
    if (text.length === 13) {
      if (!gtinChecksumOk(text)) {
        return { ok: false, text: text, kind: "ean13", reason: "checksum" };
      }
      return { ok: true, text: text, kind: "ean13" };
    }
    if (text.length === 14) {
      if (!gtinChecksumOk(text)) {
        return { ok: false, text: text, kind: "gtin14", reason: "checksum" };
      }
      return { ok: true, text: text, kind: "gtin14" };
    }
    // Other pure-digit lengths: reject short junk; allow Code128/QR numeric SKUs 4–7 digits
    if (text.length < 4) {
      return { ok: false, text: text, kind: "short", reason: "short" };
    }
    if (text.length < 8) {
      if (formatHint === "code_128" || formatHint === "qr_code") {
        return { ok: true, text: text, kind: "code128" };
      }
      return { ok: false, text: text, kind: "partial", reason: "partial" };
    }
    return { ok: true, text: text, kind: "numeric" };
  }

  // Alphanumeric (Code128 / QR payload): require reasonable length
  if (text.length < 3) {
    return { ok: false, text: text, kind: "short", reason: "short" };
  }
  return { ok: true, text: text, kind: "code128" };
}

/**
 * Sliding consensus: require `need` identical normalized texts within windowMs.
 * @returns {{ accept:boolean, text:string, hits:number, reset?:boolean }}
 */
export function barcodeConsensusPush(state, raw, opts) {
  opts = opts || {};
  var need = Math.max(1, Number(opts.need) || 2);
  var windowMs = Number(opts.windowMs) || 450;
  var now = opts.now != null ? Number(opts.now) : Date.now();
  var norm = normalizeBarcode(raw, { format: opts.format });
  if (!norm.ok) {
    return { accept: false, text: "", hits: 0, rejected: norm.reason || "invalid" };
  }
  var text = norm.text;
  state = state || { text: "", times: [] };
  if (state.text !== text) {
    state.text = text;
    state.times = [now];
  } else {
    state.times = (state.times || []).filter(function (t) {
      return now - t <= windowMs;
    });
    state.times.push(now);
  }
  var hits = state.times.length;
  return {
    accept: hits >= need,
    text: text,
    hits: hits,
    kind: norm.kind,
    state: state,
  };
}

/** Format profile names → logical format keys (mapped by cam-scan to Html5 / native). */
export function barcodeFormatsForMode(mode) {
  var m = String(mode || "retail").toLowerCase();
  if (m === "pack" || m === "all") {
    return ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "qr_code", "data_matrix"];
  }
  // oneshot / info / count / retail: product barcodes + sticker QR (SKU+date)
  return ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "qr_code"];
}

/**
 * Head token before `+` / whitespace (Prestige sticker QR: `10000153+ 26/Jul/2023`).
 * Mirrors candidates()/scScanCode head split used by Price Check + Stock Count.
 */
export function scanSkuHead(text) {
  var t = String(text || "").trim();
  if (!t) return "";
  var head = t.split(/[+\s|;,]+/)[0];
  return String(head || t).trim();
}

/** Map logical keys → zxing-wasm format names. */
export function zxingFormatsForKeys(keys) {
  var map = {
    ean_13: "EAN13",
    ean_8: "EAN8",
    upc_a: "UPCA",
    upc_e: "UPCE",
    code_128: "Code128",
    qr_code: "QRCode",
    data_matrix: "DataMatrix",
  };
  var out = [];
  (keys || barcodeFormatsForMode("retail")).forEach(function (k) {
    if (map[k]) out.push(map[k]);
  });
  return out.length ? out : ["EAN13", "EAN8", "UPCA", "UPCE", "Code128"];
}

/**
 * Kinds that already passed GTIN checksum in normalizeBarcode — safe for 1-hit consensus
 * on the ZXing/wasm fallback path.
 */
export function isChecksumValidRetailKind(kind) {
  var k = String(kind || "").toLowerCase();
  return (
    k === "ean13" ||
    k === "ean8" ||
    k === "upca" ||
    k === "upca-raw" ||
    k === "upce" ||
    k === "upce-upca" ||
    k === "gtin14"
  );
}

/**
 * Consensus hits required before accepting a decode.
 * Native BarcodeDetector → 1. Fallback ZXing/wasm → 1 for checksum-valid EAN/UPC, else 2.
 * @param {string} src - "native" | "loop" | "lib" | "wasm" | …
 * @param {string} [kind] - normalizeBarcode().kind
 */
export function consensusNeedForDecode(src, kind, opts) {
  opts = opts || {};
  if (String(src || "").toLowerCase() === "native") {
    return Math.max(1, Number(opts.nativeNeed) || 1);
  }
  if (isChecksumValidRetailKind(kind)) {
    return Math.max(1, Number(opts.retailNeed) || 1);
  }
  return Math.max(1, Number(opts.otherNeed) || 2);
}

/** Labels that are usually a bad iPhone lens for product barcodes. */
export function camLabelIsBadLens(label) {
  return /wide|ultra|tele|depth|macro|infrared|\bir\b|front|หน้า/i.test(label || "");
}

export function camLabelIsRear(label) {
  return /back|rear|environment|หลัง|ท้าย|world/i.test(label || "");
}

export function camLabelLooksBackCamera(label) {
  // Prefer the main "Back Camera" / "Camera 0" style — not ultra-wide.
  return /^(back\s*camera|rear\s*camera|camera\s*0\b)/i.test(String(label || "").trim());
}

/**
 * Pick a rear camera id: prefer saved if still a good rear lens; else Back Camera;
 * avoid ultra-wide/tele. Returns null if none.
 * @param {{id:string,label?:string}[]} cameras
 * @param {string} [savedId]
 */
export function preferRearCameraId(cameras, savedId) {
  var cams = cameras || [];
  if (!cams.length) return null;
  var rear = cams.filter(function (c) {
    return camLabelIsRear(c.label);
  });
  if (!rear.length) rear = cams.length > 1 ? cams.slice(1) : cams.slice();
  rear.sort(function (a, b) {
    var ba = camLabelIsBadLens(a.label) ? 1 : 0;
    var bb = camLabelIsBadLens(b.label) ? 1 : 0;
    if (ba !== bb) return ba - bb;
    var pa = camLabelLooksBackCamera(a.label) ? 0 : 1;
    var pb = camLabelLooksBackCamera(b.label) ? 0 : 1;
    if (pa !== pb) return pa - pb;
    var na =
      (/camera2?\s*(\d+)/i.exec(a.label || "") || /(\d+)/.exec(a.label || "") || [])[1];
    var nb =
      (/camera2?\s*(\d+)/i.exec(b.label || "") || /(\d+)/.exec(b.label || "") || [])[1];
    return (na != null ? +na : 99) - (nb != null ? +nb : 99);
  });
  var saved = String(savedId || "");
  if (saved) {
    for (var i = 0; i < rear.length; i++) {
      if (rear[i].id === saved && !camLabelIsBadLens(rear[i].label)) return saved;
    }
  }
  return rear[0] ? rear[0].id : null;
}

/** Ordered rear cams (good lenses first) for switch-camera UI. */
export function orderedRearCameras(cameras) {
  var cams = cameras || [];
  var rear = cams.filter(function (c) {
    return camLabelIsRear(c.label);
  });
  if (!rear.length) rear = cams.length > 1 ? cams.slice(1) : cams.slice();
  rear = rear.slice().sort(function (a, b) {
    var ba = camLabelIsBadLens(a.label) ? 1 : 0;
    var bb = camLabelIsBadLens(b.label) ? 1 : 0;
    if (ba !== bb) return ba - bb;
    var pa = camLabelLooksBackCamera(a.label) ? 0 : 1;
    var pb = camLabelLooksBackCamera(b.label) ? 0 : 1;
    if (pa !== pb) return pa - pb;
    return 0;
  });
  return rear;
}

export var DIGITAL_ZOOM_STEPS = [1, 1.5, 2];

/** Cycle digital zoom: 1 → 1.5 → 2 → 1 */
export function nextDigitalZoom(cur, steps) {
  var list = steps && steps.length ? steps : DIGITAL_ZOOM_STEPS;
  var z = Number(cur) || 1;
  var best = 0;
  for (var i = 0; i < list.length; i++) {
    if (Math.abs(list[i] - z) < 0.05) {
      best = i;
      break;
    }
    if (list[i] < z) best = i;
  }
  return list[(best + 1) % list.length];
}

export var CAM_BARCODE = {
  stripBarcodeRaw: stripBarcodeRaw,
  gtinChecksumOk: gtinChecksumOk,
  expandUpce: expandUpce,
  normalizeBarcodeFormat: normalizeBarcodeFormat,
  normalizeBarcode: normalizeBarcode,
  barcodeConsensusPush: barcodeConsensusPush,
  barcodeFormatsForMode: barcodeFormatsForMode,
  scanSkuHead: scanSkuHead,
  zxingFormatsForKeys: zxingFormatsForKeys,
  isChecksumValidRetailKind: isChecksumValidRetailKind,
  consensusNeedForDecode: consensusNeedForDecode,
  camLabelIsBadLens: camLabelIsBadLens,
  camLabelIsRear: camLabelIsRear,
  camLabelLooksBackCamera: camLabelLooksBackCamera,
  preferRearCameraId: preferRearCameraId,
  orderedRearCameras: orderedRearCameras,
  DIGITAL_ZOOM_STEPS: DIGITAL_ZOOM_STEPS,
  nextDigitalZoom: nextDigitalZoom,
};
