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
  assert.equal(VERSION, "20261214b");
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