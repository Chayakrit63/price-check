import test from "node:test";
import assert from "node:assert/strict";
import {
  gtinChecksumOk,
  expandUpce,
  normalizeBarcode,
  barcodeConsensusPush,
  barcodeFormatsForMode,
  scanSkuHead,
  stripBarcodeRaw,
  zxingFormatsForKeys,
  isChecksumValidRetailKind,
  consensusNeedForDecode,
  preferRearCameraId,
  orderedRearCameras,
  nextDigitalZoom,
  DIGITAL_ZOOM_STEPS,
  camLabelIsBadLens,
  camLabelLooksBackCamera,
} from "../lib/cam-barcode.mjs";

test("gtinChecksumOk EAN-13 / EAN-8 / UPC-A", () => {
  assert.equal(gtinChecksumOk("3360374507206"), true); // Prestige sample
  assert.equal(gtinChecksumOk("4006381333931"), true);
  assert.equal(gtinChecksumOk("12345670"), true); // EAN-8
  assert.equal(gtinChecksumOk("042100005264"), true); // UPC-A
  assert.equal(gtinChecksumOk("3360374507207"), false); // bad check
  assert.equal(gtinChecksumOk("123"), false);
  assert.equal(gtinChecksumOk(""), false);
});

test("normalizeBarcode: UPC-A → EAN-13, strip spaces, reject bad checksum", () => {
  assert.equal(stripBarcodeRaw(" 3360 3745 07206 "), "3360374507206");
  var ean = normalizeBarcode("3360374507206");
  assert.equal(ean.ok, true);
  assert.equal(ean.text, "3360374507206");
  assert.equal(ean.kind, "ean13");

  var upca = normalizeBarcode("042100005264");
  assert.equal(upca.ok, true);
  assert.equal(upca.text, "0042100005264"); // leading 0
  assert.equal(upca.kind, "upca");

  var spaced = normalizeBarcode(" 3360 3745 07206 ");
  assert.equal(spaced.ok, true);
  assert.equal(spaced.text, "3360374507206");

  var bad = normalizeBarcode("3360374507207");
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, "checksum");

  var short = normalizeBarcode("12345");
  assert.equal(short.ok, false);
  assert.match(short.reason, /partial|short/);

  var code128 = normalizeBarcode("PK-261122-007");
  assert.equal(code128.ok, true);
  assert.equal(code128.kind, "code128");
});

test("expandUpce + normalize UPC-E (number system 0/1 only)", () => {
  // Classic example: 01234565 → UPC-A 012000003465 (then EAN-13)
  var upce = "01234565";
  assert.equal(gtinChecksumOk(upce), true);
  var expanded = expandUpce(upce);
  assert.ok(expanded);
  assert.equal(expanded.length, 12);
  assert.equal(gtinChecksumOk(expanded), true);
  var n = normalizeBarcode(upce);
  assert.equal(n.ok, true);
  assert.ok(n.kind === "upce" || n.kind === "upce-upca" || n.kind === "ean8");
});

test("barcodeConsensusPush: need 2 matching reads in window", () => {
  var st = { text: "", times: [] };
  var t0 = 1_000_000;
  var a = barcodeConsensusPush(st, "3360374507206", { need: 2, windowMs: 400, now: t0 });
  assert.equal(a.accept, false);
  assert.equal(a.hits, 1);
  st = a.state;
  var b = barcodeConsensusPush(st, "3360374507206", { need: 2, windowMs: 400, now: t0 + 100 });
  assert.equal(b.accept, true);
  assert.equal(b.text, "3360374507206");
  assert.equal(b.hits, 2);

  // Different code resets
  st = b.state;
  var c = barcodeConsensusPush(st, "4006381333931", { need: 2, windowMs: 400, now: t0 + 150 });
  assert.equal(c.accept, false);
  assert.equal(c.hits, 1);

  // Bad checksum never accepts
  var bad = barcodeConsensusPush({ text: "", times: [] }, "3360374507207", {
    need: 1,
    now: t0,
  });
  assert.equal(bad.accept, false);
  assert.equal(bad.rejected, "checksum");

  // Native path can use need:1
  var one = barcodeConsensusPush({ text: "", times: [] }, "3360374507206", {
    need: 1,
    now: t0,
  });
  assert.equal(one.accept, true);
});

test("normalizeBarcode: Prestige 8-digit sticker SKU (failed EAN-8) → numeric8", () => {
  assert.equal(gtinChecksumOk("10000153"), false);
  var n = normalizeBarcode("10000153");
  assert.equal(n.ok, true);
  assert.equal(n.text, "10000153");
  assert.equal(n.kind, "numeric8");

  // Detector format hint prefers Code128 over EAN-8 attempt
  var as128 = normalizeBarcode("10000153", { format: "code_128" });
  assert.equal(as128.ok, true);
  assert.equal(as128.kind, "code128");
  assert.equal(as128.text, "10000153");

  // Valid EAN-8 (not UPC-E number system) still accepted
  var e8 = normalizeBarcode("23456709");
  assert.equal(e8.ok, true);
  assert.equal(e8.kind, "ean8");
  assert.equal(e8.text, "23456709");

  // numeric8 needs consensus 2 on wasm (not 1)
  assert.equal(isChecksumValidRetailKind("numeric8"), false);
  assert.equal(consensusNeedForDecode("wasm", "numeric8"), 2);
  assert.equal(consensusNeedForDecode("native", "numeric8"), 1);
  var st = { text: "", times: [] };
  var a = barcodeConsensusPush(st, "10000153", { need: 2, now: 1_000_000 });
  assert.equal(a.accept, false);
  assert.equal(a.kind, "numeric8");
  var b = barcodeConsensusPush(a.state, "10000153", { need: 2, now: 1_000_050 });
  assert.equal(b.accept, true);
  assert.equal(b.text, "10000153");
});

test("scanSkuHead: sticker QR SKU+date → SKU", () => {
  assert.equal(scanSkuHead("10000153+ 26/Jul/2023"), "10000153");
  assert.equal(scanSkuHead("10000153+26/Jul/2023"), "10000153");
  var qr = normalizeBarcode("10000153+ 26/Jul/2023");
  assert.equal(qr.ok, true);
  assert.equal(qr.kind, "code128");
  assert.equal(scanSkuHead(qr.text), "10000153");
});

test("barcodeFormatsForMode: oneshot/count/pack include qr_code", () => {
  assert.deepEqual(barcodeFormatsForMode("oneshot"), [
    "ean_13",
    "ean_8",
    "upc_a",
    "upc_e",
    "code_128",
    "qr_code",
  ]);
  assert.deepEqual(barcodeFormatsForMode("count"), barcodeFormatsForMode("oneshot"));
  assert.deepEqual(barcodeFormatsForMode("info"), barcodeFormatsForMode("retail"));
  assert.ok(barcodeFormatsForMode("pack").includes("qr_code"));
  assert.ok(barcodeFormatsForMode("count").includes("qr_code"));
  assert.ok(barcodeFormatsForMode("retail").includes("qr_code"));
});

test("zxingFormatsForKeys maps retail keys", () => {
  assert.deepEqual(
    zxingFormatsForKeys(["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "qr_code"]),
    ["EAN13", "EAN8", "UPCA", "UPCE", "Code128", "QRCode"]
  );
});

test("isChecksumValidRetailKind + consensusNeedForDecode", () => {
  assert.equal(isChecksumValidRetailKind("ean13"), true);
  assert.equal(isChecksumValidRetailKind("ean8"), true);
  assert.equal(isChecksumValidRetailKind("upca"), true);
  assert.equal(isChecksumValidRetailKind("code128"), false);
  assert.equal(isChecksumValidRetailKind("numeric8"), false);
  assert.equal(isChecksumValidRetailKind("empty"), false);

  assert.equal(consensusNeedForDecode("native", "ean13"), 1);
  assert.equal(consensusNeedForDecode("wasm", "ean13"), 1);
  assert.equal(consensusNeedForDecode("loop", "ean8"), 1);
  assert.equal(consensusNeedForDecode("wasm", "upca"), 1);
  assert.equal(consensusNeedForDecode("wasm", "code128"), 2);
  assert.equal(consensusNeedForDecode("lib", "partial"), 2);
  assert.equal(consensusNeedForDecode("wasm", "code128", { otherNeed: 3 }), 3);

  // Integration: checksum-valid EAN-13 accepts on need:1 (wasm path)
  var need = consensusNeedForDecode("wasm", normalizeBarcode("3360374507206").kind);
  assert.equal(need, 1);
  var one = barcodeConsensusPush({ text: "", times: [] }, "3360374507206", {
    need: need,
    now: 1_000_000,
  });
  assert.equal(one.accept, true);

  // Code128 still needs 2 on wasm/fallback
  var need128 = consensusNeedForDecode("wasm", normalizeBarcode("PK-261122-007").kind);
  assert.equal(need128, 2);
  var a = barcodeConsensusPush({ text: "", times: [] }, "PK-261122-007", {
    need: need128,
    now: 1_000_000,
  });
  assert.equal(a.accept, false);
  var b = barcodeConsensusPush(a.state, "PK-261122-007", {
    need: need128,
    now: 1_000_050,
  });
  assert.equal(b.accept, true);
});

test("preferRearCameraId: Back Camera over ultra-wide; skip bad saved", () => {
  var cams = [
    { id: "uw", label: "Back Ultra Wide Camera" },
    { id: "back", label: "Back Camera" },
    { id: "tele", label: "Back Telephoto Camera" },
    { id: "front", label: "Front Camera" },
  ];
  assert.equal(camLabelIsBadLens("Back Ultra Wide Camera"), true);
  assert.equal(camLabelLooksBackCamera("Back Camera"), true);
  assert.equal(preferRearCameraId(cams, null), "back");
  assert.equal(preferRearCameraId(cams, "back"), "back");
  // Saved ultra-wide is rejected → pick Back Camera
  assert.equal(preferRearCameraId(cams, "uw"), "back");
  var ordered = orderedRearCameras(cams);
  assert.equal(ordered[0].id, "back");
  assert.ok(ordered.every((c) => c.id !== "front"));
});

test("nextDigitalZoom cycles 1 → 1.5 → 2 → 1", () => {
  assert.deepEqual(DIGITAL_ZOOM_STEPS, [1, 1.5, 2]);
  assert.equal(nextDigitalZoom(1), 1.5);
  assert.equal(nextDigitalZoom(1.5), 2);
  assert.equal(nextDigitalZoom(2), 1);
  assert.equal(nextDigitalZoom(1.2), 1.5);
});
