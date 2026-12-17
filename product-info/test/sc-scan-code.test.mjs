import test from "node:test";
import assert from "node:assert/strict";
import {
  VERSION,
  normalizeScanCode,
  stripTrailingMfgDateSuffix,
  stripDelimitedMfgScan,
  isEnglishMfgDateToken,
} from "../lib/sc-scan-code.mjs";
import {
  scWedgeBurstInitial,
  scWedgeBurstHandleKey,
  scWedgeBurstCommitText,
  SC_WEDGE_BURST_GAP_MS,
} from "../lib/sc-scan-wedge.mjs";

test("sc-scan-code VERSION lockstep", () => {
  assert.equal(VERSION, "20261217a");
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

test("negative: retail barcodes and SKUs without MFG", () => {
  assert.equal(normalizeScanCode("3360374507206"), "3360374507206");
  assert.equal(normalizeScanCode("8056209881928"), "8056209881928");
  assert.equal(normalizeScanCode("23456709"), "23456709");
  assert.equal(normalizeScanCode("RA152230"), "RA152230");
  assert.equal(normalizeScanCode("RA1CMR22"), "RA1CMR22");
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
  var t = 1000;
  var s = scWedgeBurstInitial();
  var keys = "RA152230+ 10/Jun/2026".split("");
  keys.forEach(function (k, i) {
    var hk = scWedgeBurstHandleKey(s, k, t + i * 12);
    s = hk.state;
  });
  assert.equal(s.chars, "RA15223010Jun2026");
  var committed = scWedgeBurstCommitText(s, t + keys.length * 12);
  assert.equal(committed, "RA15223010Jun2026");
  assert.equal(normalizeScanCode(committed), "RA152230");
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