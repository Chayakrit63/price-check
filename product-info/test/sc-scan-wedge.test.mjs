import test from "node:test";
import assert from "node:assert/strict";
import {
  VERSION,
  SC_WEDGE_BURST_GAP_MS,
  SC_WEDGE_BURST_SCAN_MANUAL,
  SC_BATCH_PICKER_HUMAN_GAP_MS,
  SC_BATCH_PICKER_BURST_MIN,
  SC_ENTER_LOCK_MS,
  SC_QTY_MAX,
  SC_QTY_BURST_HUMAN_GAP_MS,
  keepScanFocusPreferred,
  isWedgeDigitKey,
  isWedgeBarcodeCharKey,
  scWedgeBurstInitial,
  scWedgeBurstPushDigit,
  scWedgeBurstPushChar,
  scWedgeBurstCommitText,
  scWedgeBurstReset,
  scWedgeTerminatorCommit,
  scWedgeKeyEventsIsScannerBurst,
  batchPickerBufInitial,
  batchPickerEvaluateKey,
  batchPickerHumanPickAfterGap,
  scCountSheetShouldBlockScan,
  scEnterLockHandleEnter,
  scQtyFieldWedgeBurstReject,
  scQtyBurstSessionInitial,
  scQtyBurstMaybeExpireSession,
  scQtyBurstOnDigitKey,
  scQtyBurstOnPrintableKey,
  scQtyBurstOnTerminator,
  scQtyBurstOnEnter,
  scQtyCommitValidate,
  shouldRefocusScScanInput,
  shouldSelectQOnRefocus,
  scWedgeBurstHandleKey,
  scWedgeBurstCommitSuspicious,
  SC_WEDGE_BURST_MAX_MS,
} from "../lib/sc-scan-wedge.mjs";

test("sc-scan-wedge VERSION lockstep", () => {
  assert.equal(VERSION, "20270101b");
});

test("isWedgeDigitKey", () => {
  assert.equal(isWedgeDigitKey("5"), true);
  assert.equal(isWedgeDigitKey("a"), false);
});

test("isWedgeBarcodeCharKey allows alphanumeric SKU", () => {
  assert.equal(isWedgeBarcodeCharKey("F"), true);
  assert.equal(isWedgeBarcodeCharKey("-"), true);
  assert.equal(isWedgeBarcodeCharKey("_"), false);
});

test("scWedgeBurstPushDigit resets on long gap", () => {
  var s = scWedgeBurstPushDigit({ chars: "", t0: 0, last: 0 }, "1", 1000);
  s = scWedgeBurstPushDigit(s, "2", 1000 + SC_WEDGE_BURST_GAP_MS + 1);
  assert.equal(s.chars, "2");
});

test("scWedgeBurstPushChar builds alphanumeric code", () => {
  var t = 100;
  var s = scWedgeBurstPushChar({ chars: "", t0: 0, last: 0 }, "1", t);
  s = scWedgeBurstPushChar(s, "1", t + 10);
  s = scWedgeBurstPushChar(s, "0", t + 20);
  s = scWedgeBurstPushChar(s, "7", t + 30);
  s = scWedgeBurstPushChar(s, "F", t + 40);
  assert.equal(s.chars, "1107F");
  assert.equal(scWedgeBurstCommitText(s, t + 50), "1107F");
});

test("scWedgeBurstCommitText requires min length and time window", () => {
  var s = scWedgeBurstPushDigit({ chars: "", t0: 0, last: 0 }, "1", 100);
  s = scWedgeBurstPushDigit(s, "2", 110);
  assert.equal(scWedgeBurstCommitText(s, 120), "");
  s = scWedgeBurstPushDigit(s, "3", 130);
  s = scWedgeBurstPushDigit(s, "4", 140);
  assert.equal(scWedgeBurstCommitText(s, 200), "1234");
  assert.equal(scWedgeBurstCommitText(s, 100 + SC_WEDGE_BURST_MAX_MS + 1), "");
});

test("scWedgeTerminatorCommit Tab suffix on fast burst", () => {
  var t = 5000;
  var s = scWedgeBurstPushDigit({ chars: "", t0: 0, last: 0 }, "8", t);
  s = scWedgeBurstPushDigit(s, "0", t + 15);
  s = scWedgeBurstPushDigit(s, "5", t + 30);
  s = scWedgeBurstPushDigit(s, "6", t + 45);
  var tab = scWedgeTerminatorCommit(s, "Tab", t + 60);
  assert.equal(tab.commit, true);
  assert.equal(tab.text, "8056");
  assert.equal(tab.slowTab, false);
  var slow = scWedgeTerminatorCommit(scWedgeBurstInitial(), "Tab", t + 60);
  assert.equal(slow.commit, false);
  assert.equal(slow.slowTab, true);
});

test("batch picker rejects scanner burst digit (bug A)", () => {
  var batches = ["B1", "B2", "B3"];
  var buf = batchPickerBufInitial();
  var t = 0;
  var keys = ["8", "0", "2"];
  var reject = false;
  keys.forEach(function (k) {
    t += 15;
    var ev = batchPickerEvaluateKey(buf, k, t);
    buf = ev.state;
    if (ev.rejectBurst) reject = true;
  });
  assert.equal(reject, true);
  buf = batchPickerBufInitial();
  t = 100;
  var ev2 = batchPickerEvaluateKey(buf, "2", t);
  assert.equal(ev2.rejectBurst, false);
  var pick = batchPickerHumanPickAfterGap(ev2.state, t + SC_BATCH_PICKER_HUMAN_GAP_MS + 1, batches);
  assert.equal(pick.batch, batches[1]);
});

test("batch picker rejects Enter after fast digits", () => {
  var buf = batchPickerBufInitial();
  var t = 0;
  ["8", "0"].forEach(function (k) {
    t += 12;
    buf = batchPickerEvaluateKey(buf, k, t).state;
  });
  t += 12;
  var end = batchPickerEvaluateKey(buf, "Enter", t);
  assert.equal(end.rejectBurst, true);
});

test("scWedgeKeyEventsIsScannerBurst thresholds", () => {
  var fast = [
    { key: "1", t: 0 },
    { key: "2", t: 20 },
    { key: "3", t: 40 },
  ];
  assert.equal(scWedgeKeyEventsIsScannerBurst(fast, false), fast.length >= SC_BATCH_PICKER_BURST_MIN);
  var slow = [
    { key: "1", t: 0 },
    { key: "2", t: 200 },
  ];
  assert.equal(scWedgeKeyEventsIsScannerBurst(slow, false), false);
});

test("scQtyFieldWedgeBurstReject and scQtyCommitValidate (bug B)", () => {
  var t = 0;
  var buf = scWedgeBurstPushDigit({ chars: "", t0: 0, last: 0 }, "8", t);
  for (var i = 0; i < 12; i++) {
    t += 15;
    buf = scWedgeBurstPushDigit(buf, String((i + 2) % 10), t);
  }
  assert.equal(scQtyFieldWedgeBurstReject(buf, t + 20).reject, true);
  assert.equal(scQtyCommitValidate("12").ok, true);
  assert.equal(scQtyCommitValidate("0").ok, false);
  assert.equal(scQtyCommitValidate(String(SC_QTY_MAX + 1)).ok, false);
  assert.equal(scQtyCommitValidate("100000").code, "max");
});

test("scQtyBurst: 8056209881928 after item — rollback first digit, Enter swallowed", () => {
  var session = scQtyBurstSessionInitial();
  var field = "";
  var t = 0;
  var code = "8056209881928";
  for (var i = 0; i < code.length; i++) {
    t += 5;
    var r = scQtyBurstOnPrintableKey(session, code[i], t, field);
    session = r.session;
    if (r.preventDefault) {
      if (r.restoreValue != null) field = r.restoreValue;
    } else {
      field = field + code[i];
    }
  }
  assert.equal(field, "", "leaked first digit must be rolled back before Enter");
  t += 5;
  var ent = scQtyBurstOnTerminator(session, "Enter", t);
  session = ent.session;
  assert.equal(ent.swallow, true);
  assert.equal(ent.restoreValue, "");
  assert.equal(scQtyCommitValidate(field).ok, false);
});

test("scQtyBurst: slow 3 then Enter still commits", () => {
  var session = scQtyBurstSessionInitial();
  var field = "";
  var r1 = scQtyBurstOnDigitKey(session, "3", 0, field);
  session = r1.session;
  assert.equal(r1.preventDefault, false);
  field = "3";
  var ent = scQtyBurstOnTerminator(session, "Enter", 500);
  assert.equal(ent.swallow, false);
  assert.equal(scQtyCommitValidate(field).ok, true);
  assert.equal(scQtyCommitValidate(field).qty, 3);
});

test("scQtyBurst: CRLF double Enter keeps pre-burst 5, no commit", () => {
  var session = scQtyBurstSessionInitial();
  var field = "5";
  var t = 0;
  ["8", "0", "5", "6"].forEach(function (k) {
    t += 5;
    var r = scQtyBurstOnPrintableKey(session, k, t, field);
    session = r.session;
    if (r.preventDefault && r.restoreValue != null) field = r.restoreValue;
    else field = field + k;
  });
  t += 5;
  var e1 = scQtyBurstOnTerminator(session, "Enter", t);
  session = e1.session;
  assert.equal(e1.swallow, true);
  field = e1.restoreValue;
  assert.equal(field, "5");
  t += 15;
  var e2 = scQtyBurstOnTerminator(session, "Enter", t);
  assert.equal(e2.swallow, true);
  assert.equal(e2.restoreValue, "5");
});

test("scQtyBurst: fast 1107552F + Enter does not reset latch on F", () => {
  var session = scQtyBurstSessionInitial();
  var field = "5";
  var t = 0;
  "1107552F".split("").forEach(function (k) {
    t += 5;
    var r = scQtyBurstOnPrintableKey(session, k, t, field);
    session = r.session;
    if (r.preventDefault && r.restoreValue != null) field = r.restoreValue;
    else field = field + k;
  });
  t += 5;
  var ent = scQtyBurstOnTerminator(session, "Enter", t);
  session = ent.session;
  assert.equal(ent.swallow, true);
  assert.equal(field, "5");
  t += 10;
  var e2 = scQtyBurstOnTerminator(session, "Enter", t);
  assert.equal(e2.swallow, true);
});

test("scQtyBurst: Tab suffix swallowed like Enter", () => {
  var session = scQtyBurstSessionInitial();
  var field = "1";
  var t = 0;
  ["8", "0"].forEach(function (k) {
    t += 5;
    var r = scQtyBurstOnPrintableKey(session, k, t, field);
    session = r.session;
    if (r.preventDefault && r.restoreValue != null) field = r.restoreValue;
    else field = field + k;
  });
  t += 5;
  var tab = scQtyBurstOnTerminator(session, "Tab", t);
  assert.equal(tab.swallow, true);
  assert.equal(tab.restoreValue, "1");
});

test("scQtyBurst: human 12 Enter after expired latch saves 12", () => {
  var session = scQtyBurstSessionInitial();
  var field = "";
  var t = 0;
  "8056".split("").forEach(function (k) {
    t += 5;
    var r = scQtyBurstOnPrintableKey(session, k, t, field);
    session = r.session;
    if (r.preventDefault && r.restoreValue != null) field = r.restoreValue;
    else field = field + k;
  });
  t += 5;
  session = scQtyBurstOnTerminator(session, "Enter", t).session;
  t += SC_QTY_BURST_HUMAN_GAP_MS + 50;
  session = scQtyBurstMaybeExpireSession(session, t);
  field = "";
  ["1", "2"].forEach(function (k) {
    t += 120;
    var r = scQtyBurstOnPrintableKey(session, k, t, field);
    session = r.session;
    if (!r.preventDefault) field += k;
  });
  t += 120;
  var ent = scQtyBurstOnTerminator(session, "Enter", t);
  assert.equal(ent.swallow, false);
  assert.equal(scQtyCommitValidate(field).qty, 12);
});

test("scCountSheetShouldBlockScan (bug C)", () => {
  assert.equal(scCountSheetShouldBlockScan("count", "work", true), true);
  assert.equal(scCountSheetShouldBlockScan("count", "home", true), false);
  assert.equal(scCountSheetShouldBlockScan("pack", "work", true), false);
});

test("scEnterLockHandleEnter queues during lock (bug D)", () => {
  var lockUntil = 1000;
  var during = scEnterLockHandleEnter(500, lockUntil, "8056209886053");
  assert.equal(during.proceed, false);
  assert.equal(during.enqueue, "8056209886053");
  var after = scEnterLockHandleEnter(1100, lockUntil, "999");
  assert.equal(after.proceed, true);
  assert.equal(after.nextLockUntil, 1100 + SC_ENTER_LOCK_MS);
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

test("scWedgeBurstHandleKey keeps burst through Prestige QR punctuation", () => {
  var t = 3000;
  var s = scWedgeBurstInitial();
  "10000153+ 26/Jul/2023".split("").forEach(function (k, i) {
    s = scWedgeBurstHandleKey(s, k, t + i * 8).state;
  });
  assert.equal(s.chars, "1000015326Jul2023");
});

test("scWedgeBurstCommitSuspicious blocks digit tail after burst noise", () => {
  var s = scWedgeBurstInitial();
  s.chars = "2026";
  s.burstNoise = 2;
  assert.equal(scWedgeBurstCommitSuspicious("2026", s), true);
  assert.equal(scWedgeBurstCommitSuspicious("RA15223010Jun2026", s), false);
});

test("SC_WEDGE_BURST_MAX_MS fits ~22 keys at 25ms", () => {
  assert.ok(SC_WEDGE_BURST_MAX_MS >= 550);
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