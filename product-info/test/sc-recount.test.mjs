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
} from "../lib/sc-recount.mjs";
import {
  stockCountApplyCountedDelta,
  stockCountAnnotateLogLines,
  stockCountVoidMakesNetNegative,
  stockCountModeLabel,
} from "../lib/catalog-core.mjs";

var HTML = readFileSync(new URL("../index.html", import.meta.url), "utf8");

test("ScRecount VERSION lockstep 20261213a", () => {
  assert.equal(VERSION, "20261213a");
});

test("stockCountRecountClampDelta never below zero net", () => {
  assert.equal(stockCountRecountClampDelta(3, -5), -3);
  assert.equal(stockCountRecountClampDelta(0, -1), 0);
  assert.equal(stockCountRecountClampDelta(2, 4), 4);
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
});

test("kind adjust for negative qty lines", () => {
  assert.equal(stockCountRecountKindForDelta(2), "count");
  assert.equal(stockCountRecountKindForDelta(-1), "adjust");
  var line = stockCountRecountBuildLine(
    { sku: "A", desc: "x", barcode: "1" },
    -2,
    { eventId: "e1", ts: "t", user: "u", note: "เจอหลังตู้" }
  );
  assert.equal(line.kind, "adjust");
  assert.equal(line.qty, -2);
  assert.equal(line.mode, "reconcile");
  assert.equal(line.location, "Recount · เจอหลังตู้");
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

test("undo void guard blocks negative net", () => {
  var lines = [{ eventId: "c1", kind: "count", sku: "K", qty: 1, ts: "1" }];
  var ev = { eventId: "c1", kind: "count", sku: "K", qty: 1 };
  assert.equal(stockCountRecountUndoAllowed(lines, ev, stockCountVoidMakesNetNegative), true);
  assert.equal(
    stockCountRecountUndoAllowed(lines, ev, function () {
      return true;
    }),
    false
  );
});

test("stockCountModeLabel reconcile", () => {
  assert.equal(stockCountModeLabel("reconcile"), "กระทบยอด · Recount");
});

test("index.html wires hybrid recount mode", () => {
  assert.match(HTML, /lib\/sc-recount\.mjs\?v=20261213a/);
  assert.match(HTML, /id="sc-recount-toggle"/);
  assert.match(HTML, /id="sc-recount-undo"/);
  assert.match(HTML, /function scRecountFlushAll/);
  assert.match(HTML, /mode:"reconcile"/);
});