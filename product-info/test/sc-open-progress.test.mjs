import test from "node:test";
import assert from "node:assert/strict";
import {
  SC_OPEN_DUR_DEFAULT_MS,
  WAIT_CAP_PCT,
  SLOW_CAP_PCT,
  DOWNLOAD_START_PCT,
  DOWNLOAD_END_PCT,
  readOpenDurations,
  recordOpenDuration,
  medianOpenDuration,
  waitingProgress,
  waitingStage,
  clampProgressMonotonic,
  shouldIgnoreDuplicateOpen,
  shouldHideProgressUi,
  thinBarAcquire,
  thinBarRelease,
  releaseOwnThinBarOnSettle,
  downloadProgress,
  parseProgress,
  shouldApplyOpenResult,
  readResponseTextWithProgress,
  parseSessionJson,
  VERSION,
} from "../lib/sc-open-progress.mjs";

function memStorage(seed) {
  var bag = Object.assign({}, seed || {});
  return {
    getItem: function (k) {
      return bag[k] == null ? null : bag[k];
    },
    setItem: function (k, v) {
      bag[k] = String(v);
    },
    _bag: bag,
  };
}

test("VERSION is 20261127r", () => {
  assert.equal(VERSION, "20261127r");
});

test("progress estimator: monotonic, capped at 90 before data, uses stored median", () => {
  var ls = memStorage();
  recordOpenDuration(ls, 10000);
  recordOpenDuration(ls, 12000);
  recordOpenDuration(ls, 11000);
  assert.equal(medianOpenDuration(ls), 11000);
  assert.equal(medianOpenDuration(memStorage()), SC_OPEN_DUR_DEFAULT_MS);

  var expected = medianOpenDuration(ls);
  var prev = -1;
  for (var t = 0; t <= expected; t += 500) {
    var p = waitingProgress(t, expected);
    assert.ok(p >= prev - 0.0001, "monotonic at t=" + t + " " + p + " < " + prev);
    assert.ok(p < WAIT_CAP_PCT, "must stay under wait cap before data, got " + p);
    prev = p;
  }
  assert.ok(waitingProgress(expected, expected) < WAIT_CAP_PCT);
  assert.equal(waitingStage(100, expected), "กำลังเชื่อมต่อเซิร์ฟเวอร์…");
  assert.equal(waitingStage(expected * 0.3, expected), "เซิร์ฟเวอร์กำลังเตรียมข้อมูล…");
  assert.equal(waitingStage(expected * 0.8, expected), "กำลังรอเซิร์ฟเวอร์…");
  assert.equal(waitingStage(expected * 0.8, expected, { downloadPhase: true }), "กำลังดาวน์โหลด…");
});

test("progress estimator: slow creep past estimate toward 95, never 100", () => {
  var expected = 11000;
  var p1 = waitingProgress(expected + 1000, expected);
  var p2 = waitingProgress(expected + 8000, expected);
  assert.ok(p1 >= WAIT_CAP_PCT);
  assert.ok(p2 >= p1);
  assert.ok(p2 <= SLOW_CAP_PCT);
  assert.ok(waitingProgress(expected * 50, expected) <= SLOW_CAP_PCT);
  assert.equal(waitingStage(expected + 1, expected), "เซิร์ฟเวอร์ช้ากว่าปกติ กำลังรอ…");
  // Without downloadPhase flag, past-estimate text must win (not stuck on ดาวน์โหลด)
  assert.doesNotMatch(waitingStage(expected + 1, expected, { downloadPhase: false }), /ดาวน์โหลด/);
});

test("monotonic clamp never goes backward", () => {
  assert.equal(clampProgressMonotonic(95, 90), 95);
  assert.equal(clampProgressMonotonic(90, 93), 93);
  assert.equal(clampProgressMonotonic(0, 12), 12);
});

test("duplicate same-session open ignored; A-then-B allowed", () => {
  assert.equal(
    shouldIgnoreDuplicateOpen({ overlayOn: true, loadingNo: "SC-A", requestedNo: "SC-A" }),
    true
  );
  assert.equal(
    shouldIgnoreDuplicateOpen({ overlayOn: true, loadingNo: "SC-A", requestedNo: "SC-B" }),
    false
  );
  assert.equal(
    shouldIgnoreDuplicateOpen({ overlayOn: false, loadingNo: "SC-A", requestedNo: "SC-A" }),
    false
  );
});

test("stale open must not hide newer overlay; cancel may", () => {
  assert.equal(shouldHideProgressUi({ stillCurrent: false }), false);
  assert.equal(shouldHideProgressUi({ stillCurrent: true }), true);
  assert.equal(shouldHideProgressUi({ stillCurrent: false, cancelledByUser: true }), true);
});

test("thin bar ref-count: list finish does not hide open owner", () => {
  var a = thinBarAcquire({}, "list:1");
  assert.equal(a.visible, true);
  var b = thinBarAcquire(a.owners, "open:2");
  assert.equal(b.visible, true);
  var c = thinBarRelease(b.owners, "list:1");
  assert.equal(c.visible, true);
  assert.ok(c.owners["open:2"]);
  var d = thinBarRelease(c.owners, "open:2");
  assert.equal(d.visible, false);
});

test("superseded cached open releases own thin-bar token for ok/busy/network/abort", () => {
  ["ok", "busy", "network", "abort"].forEach(function (outcome) {
    var start = thinBarAcquire({}, "open:1");
    start = thinBarAcquire(start.owners, "open:2");
    assert.ok(start.owners["open:1"]);
    assert.ok(start.owners["open:2"]);
    // A settles while B is live — A must drop only open:1
    var afterA = releaseOwnThinBarOnSettle(start.owners, "open:1", "open:2");
    assert.equal(afterA.owners["open:1"], undefined, outcome + ": A token gone");
    assert.equal(afterA.owners["open:2"], 1, outcome + ": B token intact");
    assert.equal(afterA.visible, true);
    // Idempotent second release of A
    var again = thinBarRelease(afterA.owners, "open:1");
    assert.equal(again.owners["open:2"], 1);
    // B settles
    var afterB = releaseOwnThinBarOnSettle(again.owners, "open:2", null);
    assert.equal(afterB.visible, false, outcome + ": empty after B");
    assert.deepEqual(Object.keys(afterB.owners), []);
  });
});

test("download progress maps bytes 90-97; unknown length returns null", () => {
  assert.equal(downloadProgress(0, 100), DOWNLOAD_START_PCT);
  assert.equal(downloadProgress(100, 100), DOWNLOAD_END_PCT);
  assert.ok(downloadProgress(50, 100) > DOWNLOAD_START_PCT);
  assert.equal(downloadProgress(50, 0), null);
  assert.equal(downloadProgress(50, null), null);
  assert.ok(parseProgress(1, 1) >= 99.9);
});

test("streaming fallback: no reader / no Content-Length uses text()", async () => {
  var calls = [];
  var textBody = JSON.stringify({ ok: true, session: { sessionNo: "SC-1" }, soh: [], lines: [] });
  var response = {
    headers: { get: function () { return null; } },
    body: null,
    text: function () {
      return Promise.resolve(textBody);
    },
  };
  var out = await readResponseTextWithProgress(response, function (info) {
    calls.push(info);
  });
  assert.equal(out, textBody);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].streamed, false);
  assert.equal(calls[0].pct, null);

  var parsed = parseSessionJson(out);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.session.sessionNo, "SC-1");
});

test("streaming with Content-Length reports byte pct", async () => {
  var enc = new TextEncoder();
  var part1 = enc.encode('{"ok":true,"');
  var part2 = enc.encode('session":{"sessionNo":"SC-9"},"soh":[],"lines":[]}');
  var total = part1.byteLength + part2.byteLength;
  var chunks = [part1, part2];
  var i = 0;
  var response = {
    headers: {
      get: function (h) {
        return String(h).toLowerCase() === "content-length" ? String(total) : null;
      },
    },
    body: {
      getReader: function () {
        return {
          read: function () {
            if (i >= chunks.length) return Promise.resolve({ done: true, value: undefined });
            var value = chunks[i++];
            return Promise.resolve({ done: false, value: value });
          },
        };
      },
    },
  };
  var pcts = [];
  var text = await readResponseTextWithProgress(response, function (info) {
    if (info.pct != null) pcts.push(info.pct);
  });
  assert.ok(pcts.length >= 1);
  assert.ok(pcts[0] >= DOWNLOAD_START_PCT);
  assert.ok(pcts[pcts.length - 1] <= DOWNLOAD_END_PCT + 0.01);
  var data = parseSessionJson(text);
  assert.equal(data.session.sessionNo, "SC-9");
});

test("cancel + openGen: late result must not apply", () => {
  assert.equal(
    shouldApplyOpenResult({ openGen: 1, currentOpenGen: 1, cancelled: false }),
    true
  );
  assert.equal(
    shouldApplyOpenResult({ openGen: 1, currentOpenGen: 2, cancelled: false }),
    false
  );
  assert.equal(
    shouldApplyOpenResult({ openGen: 3, currentOpenGen: 3, cancelled: true }),
    false
  );
});

test("duration history keeps last samples only", () => {
  var ls = memStorage();
  for (var i = 0; i < 12; i++) recordOpenDuration(ls, 8000 + i * 100);
  var arr = readOpenDurations(ls);
  assert.ok(arr.length <= 8);
  assert.ok(arr[0] >= 8000);
});
