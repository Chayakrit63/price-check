import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import {
  packingAppendOpsIsUnknownApi,
  packingFlushShouldDropQueuedOps,
  packingFlushBackoffMs,
  packingNormalizeServerBox,
  packingSaveShouldRetry,
  applyPackingOps,
  packingShouldApplyServerBox,
} from "../lib/catalog-core.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const HTML = readFileSync(join(__dirname, "../index.html"), "utf8");

test("packing P0: box not found must not be unknown API or drop-ops terminal", () => {
  var res = { ok: false, error: "box not found" };
  assert.equal(packingAppendOpsIsUnknownApi(res), false);
  assert.equal(packingFlushShouldDropQueuedOps(res), false);
});

test("packing P0: STALE_VERSION path uses normalized box with supportsDelta on Supabase", () => {
  var res = { ok: false, error: "STALE_VERSION", rev: 9, items: [{ sku: "A", qty: 1 }] };
  var norm = packingNormalizeServerBox(res, { supabaseBackend: true });
  assert.equal(norm.supportsDelta, true);
  assert.equal(packingShouldApplyServerBox(norm, 8), true);
});

test("packing P0: flush retry treats network flush pending as transient", () => {
  assert.equal(packingSaveShouldRetry(1, 3, new Error("network flush pending")), true);
  assert.equal(packingFlushBackoffMs(1), 6000);
});

test("packing P0: pkEditBox merges via pkApplyServerBox not blind d.rev", () => {
  assert.match(HTML, /function pkEditBox\(b\)\{[\s\S]*?pkApplyServerBox\(d,\s*norm,\s*true,\s*"edit"\)/);
  assert.doesNotMatch(HTML, /function pkEditBox\(b\)\{[\s\S]*?d\.rev=b\.rev/);
});

test("packing P0: discard/save cleanup drops timers, ops, mirror", () => {
  assert.match(HTML, /function finishOk\(res\)\{[\s\S]*?pkAbortBoxSync\(b\)/);
  assert.match(HTML, /function pkDiscard\(\)\{[\s\S]*?pkAbortBoxSync\(b\)/);
  assert.match(HTML, /function pkAbortBoxSync\(b\)\{[\s\S]*?pkDropOpsForBox/);
  assert.match(HTML, /function pkAbortBoxSync\(b\)\{[\s\S]*?pkClearMirrorDraft/);
});

test("packing P0: mid-flight follow-up flush after pkClearFlushState", () => {
  assert.match(HTML, /pkClearFlushState\(\);[\s\S]*?pkPendingOpsCount\(boxNo\)\)[\s\S]*?pkScheduleFlushFollowUp/);
});

test("packing P0: per-box debounce timers + reopened skips background flush", () => {
  assert.match(HTML, /if\(!b\.reopened\)\{[\s\S]*?pkEnqueueDelta\.timers\[key\]/);
  assert.match(HTML, /if\(!openB\.reopened\) pkFlushPackOps\(openB\.boxNo\)/);
  assert.match(HTML, /reopened&&!opts\.force\) return Promise\.resolve\(null\)/);
});

test("packing P0: poll in-flight sets pkSbSyncDirty and drains in finally", () => {
  assert.match(HTML, /if\(PK_DELTA\.pollInFlight\)\{[\s\S]*?pkSbSyncDirty=true/);
  assert.match(HTML, /\.finally\(function\(\)\{[\s\S]*?PK_DELTA\.pollInFlight=false[\s\S]*?pkFlushSupabaseSyncDirty/);
});

test("packing P0: merge server items onto stale local (applyPackingOps smoke)", () => {
  var server = [{ sku: "A", qty: 2, lineKey: "S:A" }];
  var pending = [{ opId: "op1", sku: "A", deltaQty: 1, lineKey: "S:A" }];
  var merged = applyPackingOps(server, pending, {});
  assert.equal(merged.lines.find((l) => l.sku === "A").qty, 3);
});