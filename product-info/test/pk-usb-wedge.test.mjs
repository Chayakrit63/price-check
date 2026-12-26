import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  VERSION as WEDGE_VERSION,
  scWedgeBurstInitial,
  pkPackWedgeScanReady,
  scDocWedgeHandleEvent,
} from "../lib/sc-scan-wedge.mjs";
import {
  VERSION as CORE_VERSION,
  packingScanStageNeedsScroll,
} from "../lib/catalog-core.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const HTML = readFileSync(join(ROOT, "index.html"), "utf8");

function feedBurst(buf, chars, startMs, stepMs, target, terminator) {
  let t = startMs;
  let midResults = [];
  for (let i = 0; i < chars.length; i++) {
    t += i === 0 ? 0 : stepMs;
    midResults.push(
      scDocWedgeHandleEvent(
        buf,
        { key: chars[i], nowMs: t },
        { target: target, editableFocused: false }
      )
    );
  }
  t += stepMs;
  const end = scDocWedgeHandleEvent(
    buf,
    { key: terminator, nowMs: t },
    { target: target, editableFocused: false }
  );
  return { midResults, end, lastMs: t };
}

test("pk-usb-wedge: VERSION lockstep 20261226e", () => {
  assert.equal(WEDGE_VERSION, "20261226e");
  assert.equal(CORE_VERSION, "20261226e");
});

test("Packing unfocused + USB burst + Enter/Tab commits and prevents focused button click", () => {
  // 1. Numeric EAN-13 + Enter
  let buf = scWedgeBurstInitial();
  const ean = feedBurst(buf, "8055596189310", 1000, 12, "pack", "Enter");
  assert.equal(ean.end.action, "commit");
  assert.equal(ean.end.target, "pack");
  assert.equal(ean.end.text, "8055596189310");
  assert.equal(ean.end.preventDefault, true);
  assert.equal(ean.end.stopPropagation, true);
  assert.equal(buf.chars, "");

  // 2. Hyphenated SKU + Enter
  buf = scWedgeBurstInitial();
  const skuHyphen = feedBurst(buf, "EDP0071B-TST", 2000, 12, "pack", "Enter");
  assert.equal(skuHyphen.end.action, "commit");
  assert.equal(skuHyphen.end.target, "pack");
  assert.equal(skuHyphen.end.text, "EDP0071B-TST");
  assert.equal(skuHyphen.end.preventDefault, true);
  assert.equal(skuHyphen.end.stopPropagation, true);

  // 3. Alphanumeric SKU + Tab
  buf = scWedgeBurstInitial();
  const skuTab = feedBurst(buf, "LD004900", 3000, 15, "pack", "Tab");
  assert.equal(skuTab.end.action, "commit");
  assert.equal(skuTab.end.target, "pack");
  assert.equal(skuTab.end.text, "LD004900");
  assert.equal(skuTab.end.preventDefault, true);
  assert.equal(skuTab.end.stopPropagation, true);

  // 4. Dated Prestige QR sticker — mid-burst space must preventDefault/stopPropagation
  buf = scWedgeBurstInitial();
  const qr = feedBurst(
    buf,
    "10000153+ 26/Jul/2023",
    4000,
    8,
    "pack",
    "Enter"
  );
  const spaceIdx = "10000153+ 26/Jul/2023".indexOf(" ");
  assert.equal(qr.midResults[spaceIdx].action, "buffer");
  assert.equal(qr.midResults[spaceIdx].preventDefault, true);
  assert.equal(qr.midResults[spaceIdx].stopPropagation, true);
  assert.equal(qr.end.action, "commit");
  assert.equal(qr.end.text, "1000015326Jul2023");

  // 5. Simulated focused button click blocked on Enter
  let buttonClicked = false;
  let prevented = false;
  let stopped = false;
  buf = scWedgeBurstInitial();
  const btnBurst = feedBurst(buf, "8055596189310", 5000, 10, "pack", "Enter");
  if (btnBurst.end.preventDefault) prevented = true;
  if (btnBurst.end.stopPropagation) stopped = true;
  if (!prevented && !stopped) buttonClicked = true;
  assert.equal(prevented, true);
  assert.equal(stopped, true);
  assert.equal(buttonClicked, false);
});

test("Packing + modal/sheet open blocks wedge capture", () => {
  assert.equal(
    pkPackWedgeScanReady({
      mode: "pack",
      pkView: "box",
      hasCurBox: true,
      sheetOpen: false,
      modalOpen: false,
    }),
    true
  );
  assert.equal(
    pkPackWedgeScanReady({
      mode: "pack",
      pkView: "box",
      hasCurBox: true,
      sheetOpen: true,
      modalOpen: false,
    }),
    false
  );
  assert.equal(
    pkPackWedgeScanReady({
      mode: "pack",
      pkView: "box",
      hasCurBox: true,
      sheetOpen: false,
      modalOpen: true,
    }),
    false
  );
  assert.equal(
    pkPackWedgeScanReady({
      mode: "pack",
      pkView: "home",
      hasCurBox: true,
      sheetOpen: false,
      modalOpen: false,
    }),
    false
  );
  assert.equal(
    pkPackWedgeScanReady({
      mode: "pack",
      pkView: "box",
      hasCurBox: false,
      sheetOpen: false,
      modalOpen: false,
    }),
    false
  );
  assert.equal(
    pkPackWedgeScanReady({
      mode: "count",
      pkView: "box",
      hasCurBox: true,
      sheetOpen: false,
      modalOpen: false,
    }),
    false
  );

  // Empty target (blocked by modal/sheet/wrong view) ignores all keys
  const buf = scWedgeBurstInitial();
  const r = scDocWedgeHandleEvent(
    buf,
    { key: "8", nowMs: 100 },
    { target: "", editableFocused: false }
  );
  assert.equal(r.action, "ignore");
  assert.equal(buf.chars, "");
});

test("Editable focused, modifier shortcuts, and IME composition are ignored", () => {
  const buf = scWedgeBurstInitial();

  // <input> / <textarea> / <select> / contentEditable
  const ed = scDocWedgeHandleEvent(
    buf,
    { key: "8", nowMs: 100 },
    { target: "pack", editableFocused: true }
  );
  assert.equal(ed.action, "ignore");
  assert.equal(buf.chars, "");

  // Modifier keys
  for (const mod of [
    { ctrlKey: true },
    { metaKey: true },
    { altKey: true },
  ]) {
    const rm = scDocWedgeHandleEvent(
      buf,
      Object.assign({ key: "a", nowMs: 100 }, mod),
      { target: "pack", editableFocused: false }
    );
    assert.equal(rm.action, "ignore");
  }

  // IME composition
  assert.equal(
    scDocWedgeHandleEvent(
      buf,
      { key: "8", isComposing: true, nowMs: 100 },
      { target: "pack", editableFocused: false }
    ).action,
    "ignore"
  );
  assert.equal(
    scDocWedgeHandleEvent(
      buf,
      { key: "Enter", keyCode: 229, nowMs: 100 },
      { target: "pack", editableFocused: false }
    ).action,
    "ignore"
  );
});

test("Slow human typing + Enter and short bursts never trigger scan commit", () => {
  // Human typing 150ms apart
  let buf = scWedgeBurstInitial();
  const slow = feedBurst(buf, "805559", 1000, 150, "pack", "Enter");
  assert.equal(slow.end.action, "noop");
  assert.equal(slow.end.preventDefault, undefined);
  assert.equal(buf.chars, "");

  // Short burst (< 4 chars)
  buf = scWedgeBurstInitial();
  const short = feedBurst(buf, "123", 2000, 10, "pack", "Enter");
  assert.equal(short.end.action, "noop");
  assert.equal(buf.chars, "");

  // Slow standalone Tab does not preventDefault
  buf = scWedgeBurstInitial();
  const soloTab = scDocWedgeHandleEvent(
    buf,
    { key: "Tab", nowMs: 3000 },
    { target: "pack", editableFocused: false }
  );
  assert.equal(soloTab.action, "noop");
  assert.equal(soloTab.preventDefault, undefined);
});

test("Stock Count wedge path continues committing bursts cleanly", () => {
  let buf = scWedgeBurstInitial();
  const scEan = feedBurst(buf, "3360374507206", 1000, 10, "count", "Enter");
  assert.equal(scEan.end.action, "commit");
  assert.equal(scEan.end.target, "count");
  assert.equal(scEan.end.text, "3360374507206");

  buf = scWedgeBurstInitial();
  const scSku = feedBurst(buf, "1107552F", 2000, 15, "count", "Tab");
  assert.equal(scSku.end.action, "commit");
  assert.equal(scSku.end.target, "count");
  assert.equal(scSku.end.text, "1107552F");
});

test("packingScanStageNeedsScroll detects top-clipped, off-screen, visible, short-viewport, and hidden rects", () => {
  // Completely above viewport
  assert.equal(
    packingScanStageNeedsScroll({ top: -400, bottom: -102, height: 298 }, 800, 8),
    true
  );
  // Partially clipped at top (elementIsOffScreen alone would miss this!)
  assert.equal(
    packingScanStageNeedsScroll({ top: -40, bottom: 258, height: 298 }, 800, 8),
    true
  );
  // Below viewport
  assert.equal(
    packingScanStageNeedsScroll({ top: 900, bottom: 1198, height: 298 }, 800, 8),
    true
  );
  // Fully visible
  assert.equal(
    packingScanStageNeedsScroll({ top: 338, bottom: 636, height: 298 }, 800, 8),
    false
  );
  // Already parked near top on short viewport — no bounce
  assert.equal(
    packingScanStageNeedsScroll({ top: 14, bottom: 360, height: 346 }, 350, 8),
    false
  );
  // Hidden / display:none (mobile < 900px)
  assert.equal(
    packingScanStageNeedsScroll({ top: 0, bottom: 0, height: 0 }, 812, 8),
    false
  );
  // Null / zero viewport
  assert.equal(packingScanStageNeedsScroll(null, 800, 8), false);
  assert.equal(
    packingScanStageNeedsScroll({ top: -10, bottom: 200, height: 210 }, 0, 8),
    false
  );
});

test("index.html: Packing global USB wedge + auto-scroll wiring & safety invariants", () => {
  // scroll-margin-top on #pk-scan-stage
  assert.match(
    HTML,
    /body\.mode-pack\.pk-box-open #pk-scan-stage\{[\s\S]*?scroll-margin-top:14px;/
  );

  // Modal guard checks all overlays/sheets
  const modalFn = HTML.match(/function pkAnyModalOpen\([\s\S]*?\n\}/);
  assert.ok(modalFn);
  assert.match(modalFn[0], /pkSheetOpen/);
  assert.match(modalFn[0], /grf-modal/);
  assert.match(modalFn[0], /pk-filter-sheet/);
  assert.match(modalFn[0], /pk-admin-form-sheet/);

  // scOnDocKeydownWedge supports both count and pack via scDocWedgeHandleEvent
  const docWedgeFn = HTML.match(/function scOnDocKeydownWedge\([\s\S]*?\nfunction scReconcileMasterForRow/);
  assert.ok(docWedgeFn);
  assert.match(docWedgeFn[0], /scCountWedgeScanReady\(\)\?"count":\(pkPackWedgeScanReady\(\)\?"pack":""\)/);
  assert.match(docWedgeFn[0], /scDocWedgeHandleEvent/);
  assert.match(docWedgeFn[0], /if\(res\.preventDefault\) e\.preventDefault\(\);/);
  assert.match(docWedgeFn[0], /if\(res\.stopPropagation\) e\.stopPropagation\(\);/);
  assert.match(docWedgeFn[0], /pkScan\(res\.text,\s*true\)/);
  assert.match(docWedgeFn[0], /hideSug\(\);/);
  assert.match(docWedgeFn[0], /keepScanFocusPreferred\(\)&&!pkAnyModalOpen\(\)\) refocusPackScanInput\(\)/);
  assert.match(docWedgeFn[0], /scScan\(res\.text,/);

  // #q keydown supports Tab-terminated USB scans on Packing while keeping Enter -> searchManual()
  assert.match(HTML, /else if\(wedgePack&&Wt&&Wt\.scWedgeTerminatorCommit\)/);
  assert.match(HTML, /var rawQ=String\(\$\("q"\)\.value\|\|""\)\.trim\(\)\|\|tabP\.text;/);
  assert.match(HTML, /if\(wedgeCount\|\|wedgePack\) scWedgeBufReset\(\);/);

  // refocusPackScanInput uses focus({preventScroll:true}) and guards pkAnyModalOpen()
  const refocusFn = HTML.match(/function refocusPackScanInput\([\s\S]*?\n\}/);
  assert.ok(refocusFn);
  assert.match(refocusFn[0], /if\(pkSheetOpen\|\|pkAnyModalOpen\(\)\) return;/);
  assert.match(refocusFn[0], /qel\.focus\(\{preventScroll:true\}\)/);

  // Wedge buffer resets on tab/view/sheet transitions
  const setTabFn = HTML.match(/function setTab\([\s\S]*?\nfunction camWanted/);
  const pkShowFn = HTML.match(/function pkShow\([\s\S]*?\n\/\* ---------- home/);
  const openSheetFn = HTML.match(/function openSheet\([\s\S]*?\nfunction closeSheet/);
  const closeSheetFn = HTML.match(/function closeSheet\([\s\S]*?\nfunction pkPick/);
  assert.ok(setTabFn && pkShowFn && openSheetFn && closeSheetFn);
  assert.match(setTabFn[0], /scWedgeBufReset\(\);/);
  assert.match(pkShowFn[0], /scWedgeBufReset\(\);/);
  assert.match(openSheetFn[0], /scWedgeBufReset\(\);/);
  assert.match(closeSheetFn[0], /scWedgeBufReset\(\);/);

  // Auto-scroll helper & strict placement (3 local scan paths ONLY; never peer sync or pkShow)
  const scrollFn = HTML.match(/function pkScrollScanStageIntoView\([\s\S]*?\n\}/);
  assert.ok(scrollFn);
  assert.match(scrollFn[0], /pkPackBoxActive\(\)/);
  assert.match(scrollFn[0], /pkIsLaptopViewport\(\)/);
  assert.match(scrollFn[0], /packingScanStageNeedsScroll/);
  assert.match(scrollFn[0], /prefers-reduced-motion:\s*reduce/);
  assert.match(scrollFn[0], /scrollIntoView/);

  const pkAddFn = HTML.match(/function pkAdd\([\s\S]*?\nfunction pkAddUnknown/);
  const pkAddUnkFn = HTML.match(/function pkAddUnknown\([\s\S]*?\n\/\* scanned/);
  const pkScanFn = HTML.match(/function pkScan\([\s\S]*?\n\/\* resume/);
  const applyServerFn = HTML.match(/function pkApplyServerBox\([\s\S]*?\nfunction pkUpdatePeerBanner/);
  assert.ok(pkAddFn && pkAddUnkFn && pkScanFn && applyServerFn);
  assert.match(pkAddFn[0], /pkRenderBox\(\);\s*\n\s*pkScrollScanStageIntoView\(\);/);
  assert.match(pkAddUnkFn[0], /pkRenderBox\(\);\s*\n\s*pkScrollScanStageIntoView\(\);/);
  assert.match(pkScanFn[0], /pkRenderBox\(\);\s*\n\s*pkScrollScanStageIntoView\(\);/);
  assert.doesNotMatch(applyServerFn[0], /pkScrollScanStageIntoView/);
  assert.doesNotMatch(pkShowFn[0], /pkScrollScanStageIntoView/);

  // Capture-phase listener remains registered
  assert.match(HTML, /document\.addEventListener\("keydown",\s*scOnDocKeydownWedge,\s*true\);/);
});
