import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  VERSION,
  stockCountRecountClampDelta,
  stockCountRecountEffectiveQty,
  stockCountRecountApplyStep,
  stockCountRecountMergePending,
  stockCountRecountKindForDelta,
  stockCountRecountPosMatchDelta,
  stockCountRecountTargetDelta,
  stockCountRecountFormatLocation,
  stockCountRecountBuildLine,
  stockCountRecountUndoAllowed,
  stockCountRecountLineKey,
} from "../lib/sc-recount.mjs";
import {
  stockCountApplyCountedDelta,
  stockCountAnnotateLogLines,
  stockCountCountedMap,
  stockCountVoidMakesNetNegative,
  stockCountPerEventVoid,
  stockCountModeLabel,
} from "../lib/catalog-core.mjs";

var HTML = readFileSync(new URL("../index.html", import.meta.url), "utf8");

test("ScRecount VERSION lockstep 20261220a", () => {
  assert.equal(VERSION, "20261220a");
});

test("stockCountRecountClampDelta never below zero net", () => {
  assert.equal(stockCountRecountClampDelta(3, -5), -3);
  assert.equal(stockCountRecountClampDelta(0, -1), 0);
  assert.equal(stockCountRecountClampDelta(2, 4), 4);
});

test("stale pending clamp at flush time (concurrent minus)", () => {
  assert.equal(stockCountRecountClampDelta(1, -3), -1);
});

test("stockCountRecountEffectiveQty floors display at 0", () => {
  assert.equal(stockCountRecountEffectiveQty(0, -5), 0);
  assert.equal(stockCountRecountEffectiveQty(2, 1), 3);
});

test("stockCountRecountApplyStep batches steps with clamp", () => {
  assert.equal(stockCountRecountApplyStep(1, 0, -1), -1);
  assert.equal(stockCountRecountEffectiveQty(1, -1), 0);
  assert.equal(stockCountRecountApplyStep(1, 0, 3), 3);
  assert.equal(stockCountRecountApplyStep(2, 1, -1), 0);
});

test("stockCountRecountMergePending merges tap deltas", () => {
  assert.equal(stockCountRecountMergePending(0, 1, 2), 1);
  assert.equal(stockCountRecountMergePending(2, 1, 2), 3);
});

test("stockCountRecountPosMatchDelta and target delta", () => {
  assert.equal(stockCountRecountPosMatchDelta(10, 7), 3);
  assert.equal(stockCountRecountPosMatchDelta(-1, 0), null);
  assert.equal(stockCountRecountPosMatchDelta(5, 5), 0);
  assert.equal(stockCountRecountTargetDelta(4, 9), 5);
  assert.equal(stockCountRecountTargetDelta(4, 4), null);
  assert.equal(stockCountRecountTargetDelta(4, ""), null);
  assert.equal(stockCountRecountTargetDelta(7, "   "), null);
});

test("stockCountRecountFormatLocation avoids double Recount", () => {
  assert.equal(stockCountRecountFormatLocation(""), "Recount");
  assert.equal(stockCountRecountFormatLocation("Recount"), "Recount");
  assert.equal(stockCountRecountFormatLocation("เจอหลังตู้"), "Recount · เจอหลังตู้");
});

test("stockCountRecountLineKey barcode / NOT IN MASTER", () => {
  assert.equal(stockCountRecountLineKey({ sku: "", barcode: "99001", scanned: "99001" }), "99001");
  assert.equal(
    stockCountRecountLineKey({ sku: "", scanned: "X", flag: "NOT IN MASTER" }),
    "X"
  );
});

test("kind adjust for negative qty lines", () => {
  assert.equal(stockCountRecountKindForDelta(2), "count");
  assert.equal(stockCountRecountKindForDelta(-1), "adjust");
  var line = stockCountRecountBuildLine(
    { sku: "A", desc: "x", barcode: "1", scanned: "A" },
    -2,
    { eventId: "e1", ts: "t", user: "u", note: "เจอหลังตู้" }
  );
  assert.equal(line.kind, "adjust");
  assert.equal(line.qty, -2);
  assert.equal(line.mode, "reconcile");
  assert.equal(line.location, "Recount · เจอหลังตู้");
});

test("signed void undoes negative adjust", () => {
  var lines = [
    { eventId: "c1", kind: "count", sku: "K", qty: 10, ts: "1" },
    { eventId: "a1", kind: "adjust", sku: "K", qty: -3, ts: "2" },
  ];
  assert.equal(stockCountCountedMap(lines).K, 7);
  var ev = lines[1];
  assert.equal(stockCountVoidMakesNetNegative(lines, ev), false);
  var v = stockCountPerEventVoid(ev, {});
  assert.equal(v.qty, 3);
  var after = lines.concat([Object.assign({ eventId: "v1", ts: "3" }, v)]);
  assert.equal(stockCountCountedMap(after).K, 10);
});

test("void adjust -3 allowed when net is 0", () => {
  var lines = [
    { eventId: "c1", kind: "count", sku: "K", qty: 3, ts: "1" },
    { eventId: "a1", kind: "adjust", sku: "K", qty: -3, ts: "2" },
  ];
  assert.equal(stockCountCountedMap(lines).K, 0);
  var ev = lines[1];
  assert.equal(stockCountVoidMakesNetNegative(lines, ev), false);
  var v = stockCountPerEventVoid(ev, {});
  assert.equal(v.qty, 3);
});

test("void positive event blocked when net would go negative", () => {
  var lines = [
    { eventId: "e1", kind: "count", sku: "K", qty: 5, ts: "1" },
    { eventId: "e2", kind: "adjust", sku: "K", qty: -2, ts: "2" },
  ];
  assert.equal(stockCountCountedMap(lines).K, 3);
  assert.equal(stockCountVoidMakesNetNegative(lines, lines[0]), true);
});

test("stockCountApplyCountedDelta sums adjust negatives", () => {
  var map = Object.create(null);
  map = stockCountApplyCountedDelta(map, { sku: "Z", qty: 5, kind: "count" });
  map = stockCountApplyCountedDelta(map, { sku: "Z", qty: -2, kind: "adjust" });
  assert.equal(map.Z, 3);
});

test("stockCountAnnotateLogLines treats adjust as active qty", () => {
  var lines = [
    { eventId: "a1", kind: "count", sku: "S1", qty: 2, ts: "1" },
    { eventId: "a2", kind: "adjust", sku: "S1", qty: -1, ts: "2" },
  ];
  var ann = stockCountAnnotateLogLines(lines);
  assert.equal(ann[1].canFix, true);
});

test("undo void guard", () => {
  var lines = [{ eventId: "c1", kind: "count", sku: "K", qty: 1, ts: "1" }];
  var ev = { eventId: "c1", kind: "count", sku: "K", qty: 1 };
  assert.equal(stockCountRecountUndoAllowed(lines, ev, stockCountVoidMakesNetNegative), true);
});

test("stockCountModeLabel reconcile", () => {
  assert.equal(stockCountModeLabel("reconcile"), "กระทบยอด · Recount");
});

test("index.html wires hybrid recount mode + session flush order", () => {
  assert.match(HTML, /lib\/sc-recount\.mjs\?v=20261220a/);
  assert.match(HTML, /id="sc-recount-toggle"/);
  assert.match(HTML, /if\(sessionChanged&&SC\.sess\) scRecountFlushAll\(\)/);
  assert.match(HTML, /scSessionPatchMeta/);
  assert.match(HTML, /function scRecountIfSessionLocked/);
  assert.match(HTML, /pagehide.*scRecountFlushAll/);
});