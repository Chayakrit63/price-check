import test from "node:test";
import assert from "node:assert/strict";
import {
  VERSION,
  SC_WEDGE_BURST_GAP_MS,
  SC_WEDGE_BURST_SCAN_MANUAL,
  keepScanFocusPreferred,
  isWedgeDigitKey,
  scWedgeBurstPushDigit,
  scWedgeBurstCommitText,
  scWedgeBurstReset,
  shouldRefocusScScanInput,
  shouldSelectQOnRefocus,
} from "../lib/sc-scan-wedge.mjs";

test("sc-scan-wedge VERSION lockstep", () => {
  assert.equal(VERSION, "20261214e");
});

test("isWedgeDigitKey", () => {
  assert.equal(isWedgeDigitKey("5"), true);
  assert.equal(isWedgeDigitKey("a"), false);
});

test("scWedgeBurstPushDigit resets on long gap", () => {
  var s = scWedgeBurstPushDigit({ chars: "", t0: 0, last: 0 }, "1", 1000);
  s = scWedgeBurstPushDigit(s, "2", 1000 + SC_WEDGE_BURST_GAP_MS + 1);
  assert.equal(s.chars, "2");
});

test("scWedgeBurstCommitText requires min length and time window", () => {
  var s = scWedgeBurstPushDigit({ chars: "", t0: 0, last: 0 }, "1", 100);
  s = scWedgeBurstPushDigit(s, "2", 110);
  assert.equal(scWedgeBurstCommitText(s, 120), "");
  s = scWedgeBurstPushDigit(s, "3", 130);
  s = scWedgeBurstPushDigit(s, "4", 140);
  assert.equal(scWedgeBurstCommitText(s, 200), "1234");
  assert.equal(scWedgeBurstCommitText(s, 1000), "");
});

test("scWedgeBurstReset clears buffer", () => {
  var s = scWedgeBurstPushDigit({ chars: "", t0: 0, last: 0 }, "9", 1);
  scWedgeBurstReset(s);
  assert.equal(s.chars, "");
});

test("document burst uses manual scan semantics", () => {
  assert.equal(SC_WEDGE_BURST_SCAN_MANUAL, true);
});

test("shouldRefocusScScanInput guards wedge refocus", () => {
  var base = { scanReady: true, sheetOpen: false, keepFocusPreferred: true, qValue: "", activeIsQ: false, otherEditableFocused: false };
  assert.equal(shouldRefocusScScanInput(base), true);
  assert.equal(shouldRefocusScScanInput({ ...base, qValue: "3360374507206" }), false);
  assert.equal(shouldRefocusScScanInput({ ...base, keepFocusPreferred: false }), false);
  assert.equal(shouldRefocusScScanInput({ ...base, otherEditableFocused: true }), false);
  assert.equal(
    shouldRefocusScScanInput({ ...base, otherEditableFocused: true, activeIsQ: true }),
    true
  );
});

test("shouldSelectQOnRefocus only when empty", () => {
  assert.equal(shouldSelectQOnRefocus(""), true);
  assert.equal(shouldSelectQOnRefocus("   "), true);
  assert.equal(shouldSelectQOnRefocus("123"), false);
});

test("keepScanFocusPreferred respects coarse pointer", () => {
  assert.equal(
    keepScanFocusPreferred({
      matchMedia: function () {
        return { matches: false };
      },
      ontouchstart: true,
    }),
    false
  );
  assert.equal(
    keepScanFocusPreferred({
      matchMedia: function (q) {
        return { matches: q === "(pointer: fine)" };
      },
    }),
    true
  );
});