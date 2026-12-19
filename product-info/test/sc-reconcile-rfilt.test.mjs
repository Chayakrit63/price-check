import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  stockCountReconcileRfiltChips,
  stockCountReconcileRowMatchesRfilt,
  stockCountReconcileRfiltShowsStatusTag,
  stockCountReconcileRfiltChipLabel,
  stockCountReconcileStatusTagClass,
  STOCK_COUNT_RECONCILE_RFILT_SHORT_NC,
  STOCK_COUNT_RECONCILE_RFILT_VARIANCE,
} from "../lib/catalog-core.mjs";

const HTML = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "..", "index.html"),
  "utf8"
);

function row(status) {
  return { sku: "X", status };
}

test("reconcile chip order is explicit (Short adjacent to Not counted)", () => {
  var chips = stockCountReconcileRfiltChips();
  var labels = chips.map(function (c) {
    return c.label;
  });
  var fs = chips.map(function (c) {
    return c.f;
  });
  assert.deepEqual(labels, [
    "All",
    "ขาดทั้งหมด",
    "มีผลต่าง",
    "Short",
    "Not counted",
    "Over",
    "Match",
    "Not in POS",
  ]);
  assert.deepEqual(fs, [
    "All",
    STOCK_COUNT_RECONCILE_RFILT_SHORT_NC,
    STOCK_COUNT_RECONCILE_RFILT_VARIANCE,
    "Short",
    "Not counted",
    "Over",
    "Match",
    "Not in POS",
  ]);
  var iShort = fs.indexOf("Short");
  var iNc = fs.indexOf("Not counted");
  assert.equal(iNc - iShort, 1);
});

test("ขาดทั้งหมด matches Short and Not counted only", () => {
  assert.ok(stockCountReconcileRowMatchesRfilt(row("Short"), STOCK_COUNT_RECONCILE_RFILT_SHORT_NC));
  assert.ok(stockCountReconcileRowMatchesRfilt(row("Not counted"), STOCK_COUNT_RECONCILE_RFILT_SHORT_NC));
  assert.ok(!stockCountReconcileRowMatchesRfilt(row("Over"), STOCK_COUNT_RECONCILE_RFILT_SHORT_NC));
  assert.ok(!stockCountReconcileRowMatchesRfilt(row("Match"), STOCK_COUNT_RECONCILE_RFILT_SHORT_NC));
  assert.ok(!stockCountReconcileRowMatchesRfilt(row("Not in POS"), STOCK_COUNT_RECONCILE_RFILT_SHORT_NC));
});

test("มีผลต่าง excludes Match and includes four variance statuses", () => {
  ["Short", "Over", "Not counted", "Not in POS"].forEach(function (st) {
    assert.ok(stockCountReconcileRowMatchesRfilt(row(st), STOCK_COUNT_RECONCILE_RFILT_VARIANCE), st);
  });
  assert.ok(!stockCountReconcileRowMatchesRfilt(row("Match"), STOCK_COUNT_RECONCILE_RFILT_VARIANCE));
});

test("single-status filters unchanged", () => {
  assert.ok(stockCountReconcileRowMatchesRfilt(row("Short"), "Short"));
  assert.ok(!stockCountReconcileRowMatchesRfilt(row("Over"), "Short"));
  assert.ok(stockCountReconcileRowMatchesRfilt(row("Over"), "Over"));
  assert.ok(stockCountReconcileRowMatchesRfilt(row("Match"), "Match"));
  assert.ok(stockCountReconcileRowMatchesRfilt(row("Not in POS"), "Not in POS"));
  assert.ok(stockCountReconcileRowMatchesRfilt(row("Not counted"), "Not counted"));
  assert.ok(stockCountReconcileRowMatchesRfilt(row("Short"), "All"));
});

test("unknown rfilt falls back to All", () => {
  assert.ok(stockCountReconcileRowMatchesRfilt(row("Over"), "bogus"));
  assert.ok(stockCountReconcileRowMatchesRfilt(row("Match"), ""));
});

test("combined chips show status tags; singles do not", () => {
  assert.ok(stockCountReconcileRfiltShowsStatusTag(STOCK_COUNT_RECONCILE_RFILT_SHORT_NC));
  assert.ok(stockCountReconcileRfiltShowsStatusTag(STOCK_COUNT_RECONCILE_RFILT_VARIANCE));
  assert.ok(!stockCountReconcileRfiltShowsStatusTag("Short"));
  assert.ok(!stockCountReconcileRfiltShowsStatusTag("All"));
});

test("chip label appends count only for combined chips", () => {
  assert.equal(
    stockCountReconcileRfiltChipLabel({ label: "ขาดทั้งหมด", showCount: true }, 2),
    "ขาดทั้งหมด 2"
  );
  assert.equal(stockCountReconcileRfiltChipLabel({ label: "Short", showCount: false }, 9), "Short");
});

test("status tag CSS slugs", () => {
  assert.equal(stockCountReconcileStatusTagClass("Short"), "short");
  assert.equal(stockCountReconcileStatusTagClass("Not counted"), "not-counted");
  assert.equal(stockCountReconcileStatusTagClass("Over"), "over");
  assert.equal(stockCountReconcileStatusTagClass("Not in POS"), "not-in-pos");
});

test("index.html scRenderRec uses CatalogCore rfilt chips (not Object.keys)", () => {
  assert.match(HTML, /stockCountReconcileRfiltChips/);
  assert.match(HTML, /scRecRowMatchesRfilt/);
  assert.match(HTML, /scRecRfiltChipsHtml/);
  assert.match(HTML, /sc-chips-pair/);
  assert.doesNotMatch(HTML, /Object\.keys\(filt\)\.map\(function\(k\)/);
});