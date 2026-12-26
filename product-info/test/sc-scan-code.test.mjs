import test from "node:test";
import assert from "node:assert/strict";
import {
  VERSION,
  normalizeScanCode,
  stripTrailingMfgDateSuffix,
  stripDelimitedMfgScan,
  stripPlusHead,
  isEnglishMfgDateToken,
} from "../lib/sc-scan-code.mjs";
import {
  scWedgeBurstInitial,
  scWedgeBurstHandleKey,
  scWedgeBurstCommitText,
  scWedgeTerminatorCommit,
  SC_WEDGE_BURST_GAP_MS,
  SC_WEDGE_BURST_MAX_MS,
} from "../lib/sc-scan-wedge.mjs";

function wedgePipeCommit(qr, gapMs) {
  gapMs = gapMs == null ? 12 : gapMs;
  var t = 10000;
  var s = scWedgeBurstInitial();
  var keys = String(qr).split("");
  keys.forEach(function (k, i) {
    s = scWedgeBurstHandleKey(s, k, t + i * gapMs).state;
  });
  var end = t + keys.length * gapMs;
  var committed = scWedgeBurstCommitText(s, end);
  var term = scWedgeTerminatorCommit(s, "Enter", end);
  assert.equal(term.commit, true, "commit " + qr);
  assert.equal(committed, term.text);
  return term.text;
}

function wedgePipeNormalize(qr, gapMs) {
  return normalizeScanCode(wedgePipeCommit(qr, gapMs));
}

test("sc-scan-code VERSION lockstep", () => {
  assert.equal(VERSION, "20261226f");
});

test("screenshot concatenated Prestige sticker scans", () => {
  assert.equal(normalizeScanCode("RA15223010Jun2026"), "RA152230");
  assert.equal(normalizeScanCode("RA1CMR2222May2026"), "RA1CMR22");
  assert.equal(normalizeScanCode("RA15233018May2026"), "RA152330");
});

test("delimited sticker QR forms", () => {
  assert.equal(normalizeScanCode("RA152230+ 10/Jun/2026"), "RA152230");
  assert.equal(normalizeScanCode("RA152230+10Jun2026"), "RA152230");
  assert.equal(normalizeScanCode("RA152230 10/Jun/2026"), "RA152230");
  assert.equal(normalizeScanCode("RA152230|10-Jun-2026"), "RA152230");
  assert.equal(normalizeScanCode("1110042+ 20/Nov/2025"), "1110042");
  assert.equal(normalizeScanCode("RA152230+ MFG 10/Jun/2026"), "RA152230");
});

test("wedge buffer + normalize: numeric and alphanumeric Prestige QRs", () => {
  assert.equal(wedgePipeNormalize("1110042+ 20/Nov/2025"), "1110042");
  assert.equal(wedgePipeNormalize("10000153+ 26/Jul/2023"), "10000153");
  assert.equal(wedgePipeNormalize("RA152230+ 10/Jun/2026"), "RA152230");
});

test("wedge concatenated + MFG label after delimiter swallowing", () => {
  assert.equal(normalizeScanCode("RA152230MFG10Jun2026"), "RA152230");
  assert.equal(normalizeScanCode("RA15223010-Jun-2026"), "RA152230");
  assert.equal(wedgePipeNormalize("RA152230|10-Jun-2026"), "RA152230");
  assert.equal(wedgePipeNormalize("RA152230+ MFG 10/Jun/2026"), "RA152230");
});

test("legacy plus split SKU+LOT", () => {
  assert.equal(stripPlusHead("SKU+LOT99"), "SKU");
  assert.equal(normalizeScanCode("SKU+LOT99"), "SKU");
});

test("SKU internal dash preserved", () => {
  assert.equal(normalizeScanCode("T-L3720002"), "T-L3720002");
});

test("fast USB wedge keeps hyphens in real tester SKUs", () => {
  assert.equal(wedgePipeCommit("T-EXT0029"), "T-EXT0029");
  assert.equal(wedgePipeNormalize("T-EXT0029"), "T-EXT0029");
  assert.equal(wedgePipeCommit("T-L3720002"), "T-L3720002");
  assert.equal(wedgePipeNormalize("T-L3720002"), "T-L3720002");
  assert.equal(wedgePipeCommit("TST-CREED-01"), "TST-CREED-01");
  assert.equal(wedgePipeNormalize("TST-CREED-01"), "TST-CREED-01");
});

test("fast USB wedge dash-formatted MFG dates still strip to SKU", () => {
  assert.equal(wedgePipeNormalize("RA152230|10-Jun-2026"), "RA152230");
  assert.equal(wedgePipeNormalize("RA152230+ 10-Jun-2026"), "RA152230");
  assert.equal(wedgePipeNormalize("RA152230-10-Jun-2026"), "RA152230");
  assert.equal(wedgePipeNormalize("1110042+ 20-Nov-2025"), "1110042");
  assert.equal(normalizeScanCode("RA152230-10-Jun-2026"), "RA152230");
  assert.equal(normalizeScanCode("RA152230 10-Jun-2026"), "RA152230");
});

test("negative: retail barcodes and SKUs without MFG", () => {
  assert.equal(normalizeScanCode("3360374507206"), "3360374507206");
  assert.equal(normalizeScanCode("8056209881928"), "8056209881928");
  assert.equal(normalizeScanCode("23456709"), "23456709");
  assert.equal(normalizeScanCode("RA152230"), "RA152230");
  assert.equal(normalizeScanCode("RA1CMR22"), "RA1CMR22");
  assert.equal(stripTrailingMfgDateSuffix("111004220Nov2025"), "1110042");
  assert.equal(stripTrailingMfgDateSuffix("ABCDEF10Jan2020"), "ABCDEF");
  assert.equal(stripTrailingMfgDateSuffix("10Jun2026"), "10Jun2026");
  assert.equal(normalizeScanCode("RA152230NOTADATE"), "RA152230NOTADATE");
  assert.equal(isEnglishMfgDateToken("32Jan2026"), false);
  assert.equal(isEnglishMfgDateToken("10Foo2026"), false);
});

test("stripDelimitedMfgScan leaves bare SKU", () => {
  assert.equal(stripDelimitedMfgScan("RA152230"), "RA152230");
});

test("USB wedge burst: delimiters do not reset or append", () => {
  assert.equal(wedgePipeNormalize("RA152230+ 10/Jun/2026"), "RA152230");
});

test("USB wedge burst: + mid-burst does not reset buffer", () => {
  var t = 2000;
  var s = scWedgeBurstInitial();
  "1107".split("").forEach(function (k, i) {
    s = scWedgeBurstHandleKey(s, k, t + i * 10).state;
  });
  var plus = scWedgeBurstHandleKey(s, "+", t + 50);
  assert.equal(plus.action, "ignore");
  assert.equal(plus.state.chars, "1107");
  s = scWedgeBurstHandleKey(s, "F", t + 60).state;
  assert.equal(s.chars, "1107F");
});

test("USB wedge: slow lone + does not append", () => {
  var s = scWedgeBurstInitial();
  var hk = scWedgeBurstHandleKey(s, "+", 100);
  assert.equal(hk.action, "none");
  assert.equal(hk.state.chars, "");
});

test("USB wedge: long gap resets before new burst", () => {
  var t = 0;
  var s = scWedgeBurstHandleKey(scWedgeBurstInitial(), "A", t).state;
  var hk = scWedgeBurstHandleKey(s, "B", t + SC_WEDGE_BURST_GAP_MS + 5);
  assert.equal(hk.state.chars, "B");
});

test("22-char QR at 25ms/key commits within burst max window", () => {
  var qr = "RA152230+ 10/Jun/2026";
  var gap = 25;
  var t = 50000;
  var s = scWedgeBurstInitial();
  qr.split("").forEach(function (k, i) {
    s = scWedgeBurstHandleKey(s, k, t + i * gap).state;
  });
  var end = t + qr.length * gap;
  assert.ok(end - s.t0 <= SC_WEDGE_BURST_MAX_MS + 5);
  var term = scWedgeTerminatorCommit(s, "Enter", end);
  assert.equal(term.commit, true);
  assert.equal(normalizeScanCode(term.text), "RA152230");
});

test("Thai-layout noise mid-burst must not commit truncated 2026", () => {
  var t = 80000;
  var s = scWedgeBurstInitial();
  var prefix = "RA152230+ 10/".split("");
  var thai = ["\u0e01", "\u0e02", "\u0e14"];
  var suffix = "/2026".split("");
  var all = prefix.concat(thai, suffix);
  all.forEach(function (k, i) {
    var hk = scWedgeBurstHandleKey(s, k, t + i * 8);
    if (thai.indexOf(k) >= 0) assert.equal(hk.action, "ignore");
    s = hk.state;
  });
  assert.equal(s.chars, "RA152230102026");
  assert.equal(s.burstNoise, thai.length);
  var end = t + all.length * 8;
  var term = scWedgeTerminatorCommit(s, "Enter", end);
  assert.equal(term.commit, false, "must not wedge-commit lone year tail after Thai noise");
});