import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const HTML = readFileSync(join(ROOT, "index.html"), "utf8");

/** Collect id="…" occurrences (static markup + JS string templates). */
function idCounts(src) {
  var counts = Object.create(null);
  var re = /\bid=["']([^"']+)["']/g;
  var m;
  while ((m = re.exec(src))) {
    counts[m[1]] = (counts[m[1]] || 0) + 1;
  }
  return counts;
}

test("Counter check: combobox input; results list id stays unique", () => {
  assert.match(HTML, /id="ctr-check-ctr"/);
  assert.doesNotMatch(HTML, /ctr-check-ctr-opts/);
  assert.doesNotMatch(HTML, /fillDatalist\(/);
  assert.match(HTML, /pkComboBind\(\$\("ctr-check-ctr"\)/);
  assert.match(HTML, /<div id="ctr-check-list"><\/div>/);
  assert.equal((HTML.match(/id="ctr-check-list"/g) || []).length, 1);
  // Tap handler + row paint must target the results node inside #ctr-check-body
  assert.match(HTML, /host\.querySelector\("#ctr-check-list"\)/);
  assert.equal((HTML.match(/host\.querySelector\("#ctr-check-list"\)/g) || []).length >= 2, true);
  // No silent row slice in Counter check list paint
  assert.match(HTML, /rows\.forEach\(function\(r\)\{\s*listHtml\+=ctrCheckItemHtml\(r\);\s*\}\)/);
  assert.doesNotMatch(HTML, /rows\.slice\(0,\s*\d+\).*ctrCheckItemHtml/);
});

test("index.html: no native datalist remains (all pickers use pkCombo)", () => {
  assert.doesNotMatch(HTML, /<datalist\b/i);
  assert.doesNotMatch(HTML, /\blist\s*=\s*["'][^"']+["']/);
  assert.doesNotMatch(HTML, /function fillDatalist\(/);
  assert.match(HTML, /function pkComboBind\(/);
  assert.match(HTML, /function pkComboPositionPanel\(/);
  assert.match(HTML, /visualViewport/);
  assert.match(HTML, /pkEnsureSohCtrCombo|pkEnsureScCombos/);
  assert.match(HTML, /id="soh-ctr"/);
  assert.match(HTML, /id="sc-f-ctr"/);
  assert.match(HTML, /id="sc-loc"/);
  assert.match(HTML, /id="ctr-check-ctr"/);
  // Stock Count / SOH / Counter check / form all use combo wrap
  assert.match(HTML, /pk-combo-wrap[\s\S]*?id="soh-ctr"|id="soh-ctr"[\s\S]*?pk-combo-wrap/);
});

test("index.html: packing save retry + saveId + longer timeout wiring", () => {
  assert.match(HTML, /function pkDoSaveBox\(/);
  assert.match(HTML, /packingEnsureSaveId|b\.saveId/);
  assert.match(HTML, /saveId:saveId/);
  assert.match(HTML, /pkFlushPackOpsWithRetry|packingSaveShouldRetry/);
  assert.match(HTML, /pkRecoverSaveAfterTimeout|packingSaveAlreadyApplied/);
  assert.match(HTML, /PACKING_SAVE_POST_TIMEOUT_MS|pkSavePostTimeoutMs/);
  assert.match(HTML, /packingFlushStartAction|flushPromise/);
  assert.match(HTML, /apiPost\(body,\s*\{timeoutMs:/);
  assert.match(HTML, /pkSaving=false/);
  assert.match(HTML, /Save failed, draft kept/);
  assert.match(HTML, /pkSaveBusyLabel|Saving… \(retry/);
  assert.match(HTML, /pkSaveAttempt/);
  assert.match(HTML, /PACKING_POLL_INTERVAL_MS|pkSchedulePackPoll/);
  assert.match(HTML, /packingPresenceShouldSend|pkMaybeSendPresence/);
  assert.match(HTML, /PACKING_FLUSH_DEBOUNCE_MS|pkFlushDebounceMs/);
  assert.doesNotMatch(HTML, /setInterval\(function\(\)\{\s*if\(!pkPackBoxActive/);
  assert.match(HTML, /lib\/packing-backend\.mjs\?v=20270101c/);
  assert.match(HTML, /lib\/grf-export\.mjs\?v=20270101c/);
  assert.match(HTML, /lib\/catalog-idb\.mjs\?v=20270101c/);
  assert.match(HTML, /lib\/sc-scan-code\.mjs\?v=20270101c/);
  assert.match(HTML, /ScScanCode\.normalizeScanCode/);
  assert.match(HTML, /id="pk-grf-all"/);
  assert.match(HTML, /id="pk-grf-sel"/);
  assert.match(HTML, /id="grf-modal"/);
  assert.match(HTML, /function pkExportGrfXlsx\(opts\)\{[\s\S]*?pkLoadXlsxForWrite\(\)/);
  assert.match(HTML, /pkExportGrfXlsx[\s\S]*?cellStyles:\s*true/);
  assert.match(HTML, /GrfExport\.applyGrfSheetStyles/);
  // In-flight append_pack_ops vs get_box: never double-count / never drop optimistic qty
  assert.match(HTML, /flushingBoxNo|flushingOpIds/);
  assert.match(HTML, /packingShouldDeferServerBoxApply/);
  assert.match(HTML, /packingPendingOpsForApply/);
  assert.doesNotMatch(HTML, /packingProtectOptimisticQty/);
  assert.match(HTML, /pkNormalizeServerBox\(res\)[\s\S]*?pkApplyServerBox\(curBox\(\),\s*norm,\s*true,\s*"flush"\)/);
  assert.match(HTML, /pkEnqueueDelta\.timers/);
  assert.match(HTML, /packingAppendOpsIsUnknownApi|pkPackAppendIsUnknown/);
  assert.match(HTML, /pkScheduleFlushFollowUp|pkScheduleFlushBackoff/);
  assert.match(HTML, /pkAbortBoxSync|headerDirty/);
  assert.match(HTML, /addEventListener\("online"/);
  assert.doesNotMatch(HTML, /pkSohIsUnknownApi\(res\)[\s\S]{0,80}PK_DELTA\.ok=false/);
  // localStorage quota recovery: evict catalog/stale drafts, toast only if retry fails
  assert.match(HTML, /function pkTrySetStorage\(/);
  assert.match(HTML, /packingTrySetLocalStorage/);
  assert.match(HTML, /function pkPersist\(\)\{[\s\S]{0,400}?pkTrySetStorage\(PKKEY/);
  assert.match(HTML, /function pkSaveOpsQueue\(\)\{[\s\S]{0,300}?pkTrySetStorage\(PK_OPS_KEY/);
  assert.match(HTML, /function readStoreAsync\([\s\S]{0,350}?CatalogIdb\.readCatalogCache|mod\.readCatalogCache/);
  assert.match(HTML, /function writeStore\(data\)\{[\s\S]{0,450}?mod\.writeCatalogCache/);
  assert.match(HTML, /Soft update: refresh SOH badges only/);
  assert.match(HTML, /function pkRefreshCounterPackedUi\(\)\{[\s\S]{0,600}?querySelectorAll\("\.ln"\)/);
  // NOT-IN-MASTER existing line must enqueue +delta (same as master hits; H5 slices to 60 chars before N: key)
  assert.match(
    HTML,
    /var nimCode60=String\(code\|\|""\)\.trim\(\)\.slice\(0,60\);\s*\n\s*var nl=findLine\(b,"N:"\+norm\(nimCode60\)\.toUpperCase\(\)\);[\s\S]*?pkEnqueueDelta\(b,\s*nl,\s*qty\)/
  );
  assert.match(HTML, /PACK_BACKEND_DEFAULT="supabase"/);
  assert.match(HTML, /var PACK_BACKEND=PACK_BACKEND_DEFAULT/);
  assert.match(HTML, /pk-backend-badge/);
  // Packing locked to supabase: ignore URL/storage override; self-heal removeItem
  assert.match(HTML, /function pkInitBackendFlag\(\)\{[\s\S]*?localStorage\.removeItem\(KEY\)/);
  assert.match(HTML, /PACK_BACKEND="supabase"/);
  assert.doesNotMatch(HTML, /localStorage\.setItem\(KEY,"appscript"\)/);
  assert.doesNotMatch(HTML, /DB: Sheet \(fallback\)/);
  assert.match(HTML, /pkEnsureSupabase|pkIsSupabaseBackend/);
  assert.match(HTML, /PACKING_SUPABASE_FALLBACK_POLL_MS/);
  // Version label in red header (not fixed over scrolling cards)
  assert.match(HTML, /id="app-ver-label"/);
  assert.match(HTML, /class="top-meta"/);
  assert.match(HTML, /top-meta[\s\S]*?app-ver-label/);
  assert.doesNotMatch(HTML, /\.app-ver-label\{[^}]*position:\s*fixed/);
  assert.match(HTML, /"v"\+APP_VER\+" · Supabase"/);
  assert.match(HTML, /top-meta\.has-badge \.app-ver-label/);
  assert.match(HTML, /\.bx-no\{[^}]*white-space:\s*nowrap/);
  assert.match(HTML, /\.bx-no\{[^}]*overflow:\s*visible/);
  assert.doesNotMatch(HTML, /\.bx-no\{[^}]*text-overflow:\s*ellipsis/);
  assert.match(HTML, /\.bx-t\{[^}]*flex-wrap:\s*wrap/);
  // Counter-first Recent cards: counter label (.bx-from) stays readable; route truncates
  assert.match(HTML, /\.bx-from\{[^}]*text-overflow:\s*ellipsis/);
  assert.match(HTML, /\.bx-route\{[^}]*text-overflow:\s*ellipsis/);
  assert.match(HTML, /bx-from[\s\S]*?bx-route/);
  // Prestige Classic theme tokens + solid status badges + taller rows
  assert.match(HTML, /:root\{[\s\S]*--muted:#6b574a/);
  assert.match(HTML, /html\[data-theme="dark"\]\{[\s\S]*--muted:#cbb9a8/);
  assert.match(HTML, /\.chip\.st-open\{[^}]*--status-open-bg/);
  assert.match(HTML, /\.chip\.st-closed\{[^}]*--status-closed-bg/);
  assert.match(HTML, /\.chip\.st-edited\{[^}]*--status-edited-bg/);
  assert.match(HTML, /\.bx\{[^}]*min-height:\s*56px/);
  // Qty badge lives in .bx-right, outside truncating .bx-s route line; ชิ้น never ellipsizes
  assert.match(
    HTML,
    /bx-left[\s\S]*?bx-s[\s\S]*?bx-right[\s\S]*?bx-when[\s\S]*?bx-pcs/
  );
  assert.match(HTML, /bx-pcs-qty/);
  assert.match(HTML, /bx-pcs-lines/);
  assert.match(HTML, /chip st-open">เปิดอยู่/);
  assert.match(HTML, /chip st-closed">ปิดแล้ว/);
  assert.match(HTML, /chip st-edited">แก้ไขแล้ว/);
  // Shared combobox clear (×) — one path in pkComboBind / pkComboSyncClear
  assert.match(HTML, /function pkComboSyncClear\(/);
  assert.match(HTML, /className="pk-combo-clear"/);
  assert.match(HTML, /aria-label","ล้าง · Clear"/);
  assert.match(HTML, /\.pk-combo-clear\{[^}]*min-width:\s*40px/);
  assert.match(HTML, /refresh\.busy/);
  assert.match(HTML, /@media print\{[^}]*\.app-ver-label/);
  // Camera stop must never blank Packing/Count on tab switch (pending start race)
  assert.match(HTML, /function stopCam\(\)\{[\s\S]*?catch\(e\)/);
  assert.match(HTML, /function setTab\(t,noShow\)\{[\s\S]*?try\{[\s\S]*?camWanted/);
  assert.match(HTML, /SC\.view==="home"[\s\S]*?stopCam\(\)/);
  assert.match(HTML, /lib\/cam-scan\.mjs\?v=20270101c/);
  // Packing editor: back to main keeps draft; dark detail cards
  assert.match(HTML, /id="h-back"/);
  assert.match(HTML, /กลับหน้าหลัก · Back/);
  assert.match(HTML, /class="pk-back"/);
  assert.match(HTML, /@keyframes\s+pkBackPulse\b/);
  assert.match(HTML, /@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)\s*\{[\s\S]*?\.pk-back\{[^}]*animation:\s*none/);
  assert.match(HTML, /\.pk-back\{[\s\S]*?border-radius:\s*12px/);
  assert.match(HTML, /\.pk-back\{[\s\S]*?min-height:\s*40px/);
  assert.match(HTML, /html\[data-theme="dark"\]\s*\.pk-back\{[\s\S]*?#f0a8a8/);
  assert.match(HTML, /function pkBackToMain\(/);
  assert.match(HTML, /pkBackToMain:pkBackToMain/);
  assert.match(HTML, /popstate/);
  assert.match(HTML, /html\[data-theme="dark"\] \.kv2/);
  assert.match(HTML, /html\[data-theme="dark"\] \.vt th/);
  // Dark theme toggle + early apply + print stays light
  assert.match(HTML, /localStorage\.getItem\("pi_theme"\)/);
  assert.match(HTML, /id="theme-tog"/);
  assert.match(HTML, /function piToggleTheme\(/);
  assert.match(HTML, /html\[data-theme="dark"\]/);
  assert.match(HTML, /@media print\{[\s\S]*data-theme="dark"[\s\S]*background:#fff/);
  assert.match(HTML, /class="txt-muted"/);
  // Realtime must start after NEW box gets a boxNo (pkStartPackPoll ran with empty no)
  assert.match(
    HTML,
    /b\.boxNo=res\.box\.boxNo[\s\S]*?pkEnsureSupabaseRealtime\(\)/
  );
  // Header-form edit re-syncs totals channel when From changes
  assert.match(
    HTML,
    /if\(pkFormEdit&&curBox\(\)\)\{[\s\S]*?pkEnsureSupabaseRealtime\(\)/
  );
  assert.match(HTML, /function pkOnSupabaseBoxChange\(/);
  assert.match(HTML, /pkSbSyncDirty=true/);
  assert.match(HTML, /pkFlushSupabaseSyncDirty\(\)/);
  assert.match(HTML, /function pkClearSbPeers\(/);
  assert.match(HTML, /pkStopPackPoll[\s\S]*?pkClearSbPeers\(\)/);
});

test("index.html: no duplicate DOM ids that would collide in one sheet", () => {
  var counts = idCounts(HTML);
  // soh-left-to-ctr appears in both branches of a ternary — only one is in the DOM.
  var allow = { "soh-left-to-ctr": true };
  var dups = Object.keys(counts)
    .filter((id) => counts[id] > 1 && !allow[id])
    .sort();
  assert.deepEqual(dups, [], "duplicate ids: " + dups.join(", "));
});

test("index.html: inline scripts parse (syntax check)", () => {
  var re = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;
  var m;
  var n = 0;
  while ((m = re.exec(HTML))) {
    var body = m[1].trim();
    if (!body || body.indexOf("import ") === 0) continue;
    n++;
    assert.doesNotThrow(() => {
      // eslint-disable-next-line no-new-func
      new Function(body);
    }, "inline script #" + n + " failed to parse");
  }
  assert.ok(n >= 1, "expected at least one inline script");
});

test("index.html: Info tab uses shared smartSearch (not a forked engine)", () => {
  assert.match(HTML, /function ensureSmartIndex\(/);
  assert.match(HTML, /function suggestInfoSmart\(/);
  assert.match(HTML, /CatalogCore\.smartSearch/);
  assert.match(HTML, /var BYSKU/);
  assert.match(HTML, /function catalogRowByOwnSku\(/);
  assert.match(HTML, /infoAllowEnterSuggestion/);
  assert.match(HTML, /isBarcodeShapedQuery/);
  assert.match(HTML, /sugUserNav/);
  assert.match(HTML, /noFuzzy:\s*true/);
  assert.match(HTML, /noFuzzy:\s*false/);
  assert.match(HTML, /fromScan:\s*true/);
  assert.match(HTML, /_smartSohRows/);
  assert.doesNotMatch(HTML, /counts\[cat\]=SUGS\.length/);
  assert.match(HTML, /scEnsureSmartIndex\(\)\{return ensureSmartIndex\(\);\}/);
  assert.doesNotMatch(HTML, /function buildInfoSearchIndex/);
});

test("index.html: Check-mode scSmartSohRows still uses scCheckSohContext (fetch)", () => {
  // Info uses availableSmartSohRows (no fetch); Check restores PR #32 path
  assert.match(HTML, /function availableSmartSohRows\(/);
  assert.match(
    HTML,
    /function scSmartSohRows\(\)\{\s*if\(SC\.sess&&SC\.sess\.soh&&SC\.sess\.soh\.length\) return SC\.sess\.soh;\s*var ctx=scCheckSohContext\(\);/
  );
  assert.match(HTML, /scEnsurePackingSohFetch\(\)/);
  // scCheckSohContext accepts qty-map-only Packing cache
  assert.match(HTML, /pack\.map&&Object\.keys\(pack\.map\)\.length/);
  assert.match(HTML, /function scPackingSohRowsFromEntry\(pack\)/);
});

test("index.html: Scan log filters + per-event fix wiring", () => {
  assert.match(HTML, /id="sc-log-filt"/);
  assert.match(HTML, /id="sc-log-q"/);
  assert.match(HTML, /id="sc-log-user"/);
  assert.match(HTML, /id="sc-log-loc"/);
  assert.match(HTML, /id="sc-log-fixes"/);
  assert.match(HTML, /id="sc-log-nim"/);
  assert.match(HTML, /CatalogCore\.stockCountBuildLogView/);
  assert.match(HTML, /CatalogCore\.stockCountPerEventVoid/);
  assert.match(HTML, /CatalogCore\.stockCountPerEventEdit/);
  assert.match(HTML, /CatalogCore\.stockCountCodeHistory/);
  assert.match(HTML, /function scLogVoidEvent\(/);
  assert.match(HTML, /function scLogEditEvent\(/);
  assert.match(HTML, /stockCountVoidMakesNetNegative|scLogVoidWouldGoNegative/);
  assert.match(HTML, /Void would make net negative/);
  assert.match(HTML, /sc-log-ed/);
  assert.match(HTML, /sc-log-rm/);
  assert.match(HTML, /ยกเลิกแล้ว/);
});

test("index.html: Stock Count NIM rows use shared net key helpers for แก้/ลบ", () => {
  assert.match(HTML, /CatalogCore\.stockCountNetFromLines/);
  assert.match(HTML, /CatalogCore\.stockCountVoidEvent/);
  assert.match(HTML, /CatalogCore\.stockCountNotInMasterBarcode/);
  assert.match(HTML, /function scNetLookup\(/);
  assert.match(HTML, /function scRowCode\(/);
  // Row data-sku = exact net key; display uses scRowCode; ov select keeps real SKU
  assert.match(HTML, /data-sku="'\+esc\(key\|\|code\)\+'/);
  assert.match(HTML, /var ovSku=String\(r\.sku\|\|""\)\.trim\(\)/);
  assert.match(HTML, /sc-ov" data-sku="'\+esc\(ovSku\)\+'/);
  assert.match(HTML, /var ovSku=e\.target\.getAttribute\("data-sku"\)/);
  assert.match(HTML, /if\(!ovSku\) return;/);
  assert.match(HTML, /rows\[i\]\.key\|\|""\)\.toUpperCase\(\)===lastKey/);
  assert.match(HTML, /scNetLookup\(net,\s*sku\)/);
  assert.match(HTML, /Missing row code/);
});

test("index.html: pinned/hidden from Supabase table with hardcoded fallback", () => {
  const mmClosed =
    "MM HOLIDAY Animation at Fashion Hall Siam Paragon : 060 28 Nov - 6 Dec 2026";
  const chidlom011 = "MM Animation at Central Chidlom : 011 (12-23 Dec 2026)";
  // Offline fallback: Kilian + 011 Chidlom + Prestige WHS; closed 060-MMHOLIDAY
  assert.match(HTML, /var PK_PINNED_FROM=\[/);
  assert.match(HTML, /Kilian Paris Cocktail & Festive Pop-up : 054 at Thara Hall, ICONSIAM \(4-11 Dec 26\)/);
  assert.match(HTML, /MM Animation at Central Chidlom : 011 \(12-23 Dec 2026\)/);
  assert.match(HTML, /PRESTIGE PRODUCTS : 001 WHS/);
  assert.match(
    HTML,
    new RegExp(
      String.raw`var PK_CLOSED_FROM=\[[\s\S]*?` +
        mmClosed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    )
  );
  // 060 must NOT remain in PK_PINNED_FROM
  const pinBlock = HTML.match(/var PK_PINNED_FROM=\[[\s\S]*?\];/);
  assert.ok(pinBlock, "PK_PINNED_FROM block");
  assert.doesNotMatch(pinBlock[0], /MM HOLIDAY Animation at Fashion Hall/);
  assert.match(pinBlock[0], /Central Chidlom : 011/);
  // Supabase-sourced pinned/hidden vars + extraction + overwrite guard
  assert.match(HTML, /var pkCountersFromSupabase=false/);
  assert.match(HTML, /var pkTablePinned=null, pkTableHidden=null/);
  assert.match(HTML, /function pkEffectivePinned\(\)/);
  assert.match(HTML, /function pkEffectiveHidden\(\)/);
  assert.match(HTML, /function pkExtractPinStatus\(counters\)/);
  assert.match(HTML, /function pkFilterHiddenCounters\(counters\)/);
  assert.match(HTML, /function pkEnsureCountersLoaded\(/);
  assert.match(HTML, /pkCountersFromSupabase=true/);
  assert.match(HTML, /!pkCountersFromSupabase/);
  // Usage sites use effective getters, not raw arrays
  assert.match(HTML, /pkFilterClosedFrom\(merge\(pkEffectivePinned\(\)/);
  assert.match(HTML, /filterClosedPlaceNames\(names, pkEffectiveHidden\(\)\)/);
  assert.match(HTML, /resolveCounterCheckSeed/);
  assert.match(HTML, /pkSavedActiveCounter\(\)/);
  assert.match(HTML, /PK_FILTERS&&PK_FILTERS\.counter/);
  // loadCounters extracts pin status
  assert.match(HTML, /pkExtractPinStatus\(res\.counters\)/);
  assert.match(HTML, /pkFilterHiddenCounters\(res\.counters\)/);
  // Stock Count counter picker uses custom combobox (not native datalist)
  assert.match(HTML, /function pkScCtrComboItems\(/);
  assert.match(HTML, /pkEnsureScCombos/);
  assert.doesNotMatch(HTML, /sc-ctr-list/);
  assert.match(HTML, /var SHIP_PRESETS=\["Pullback to Warehouse","Pullback to Office"\]/);
  void chidlom011;
});

test("preventive contract: every counter picker uses pkEffectivePinned / pkCounters", () => {
  // DOM anchors for all pickers
  assert.match(HTML, /id="pk-ctr-pick-list"/);
  assert.match(HTML, /id="f-from"/);
  assert.match(HTML, /id="soh-ctr"/);
  assert.match(HTML, /id="pk-f-ctr"/);
  assert.match(HTML, /id="sc-f-ctr"/);
  // Packing gate picker → pkFromComboItems → packingPlaceComboItems(pkCounters, …, pkEffectivePinned)
  assert.match(HTML, /function pkCtrPickerItems\([\s\S]*?pkFromComboItems/);
  assert.match(
    HTML,
    /function pkFromComboItems\([\s\S]*?packingPlaceComboItems\(pkCounters\|\|\[\],\s*extras,\s*pkEffectivePinned\(\),\s*pkEffectiveHidden\(\)\)/
  );
  assert.match(HTML, /pkComboBind\(\$\("f-from"\),\s*pkFromComboItems\)/);
  // Import SOH #soh-ctr
  assert.match(HTML, /function pkSohCtrComboItems\([\s\S]*?return pkFromComboItems/);
  assert.match(HTML, /pkComboBind\(\$\("soh-ctr"\),\s*pkSohCtrComboItems\)/);
  // Recent filter #pk-f-ctr
  assert.match(
    HTML,
    /pkComboBind\(\$\("pk-f-ctr"\)[\s\S]*?packingComboboxFilter\(items,\s*q,\s*pkEffectivePinned\(\)\)/
  );
  // Stock Count #sc-f-ctr
  assert.match(
    HTML,
    /function pkScCtrComboItems\([\s\S]*?packingComboboxFilter\(items,\s*query,\s*pkEffectivePinned\(\)\)/
  );
  assert.match(HTML, /pkComboBind\(\$\("sc-f-ctr"\),\s*pkScCtrComboItems\)/);
  // Early ensure on SOH / Stock Count / Packing tabs
  assert.match(HTML, /function pkSohShow\(\)\{[\s\S]*?pkEnsureCountersLoaded\(\)/);
  assert.match(HTML, /MODE==="pack"\|\|MODE==="count"\)\s*pkEnsureCountersLoaded\(\)/);
  assert.match(HTML, /SC\.view==="home"\|\|SC\.view==="form"\)\s*pkEnsureCountersLoaded\(\)/);
});

test("index.html: Stock Count scan keeps camera in view (no pin scroll while live)", () => {
  assert.match(HTML, /function scCamPreviewLive\(/);
  assert.match(HTML, /stockCountDisplayRowsNewestFirst/);
  assert.match(HTML, /shouldScrollPinAfterScan/);
  assert.match(HTML, /shouldScrollCameraIntoViewAfterScan/);
  assert.match(HTML, /cameraLive:camLive/);
  // Pin scroll is gated; camera-live path scrolls the camera host, not the pin
  assert.match(HTML, /wantPin&&pinEl/);
  assert.match(HTML, /wantCam&&camHost/);
  assert.match(HTML, /camHost\.scrollIntoView\(\{block:"start"/);
});

test("index.html: Stock Count sessions SWR + open cache + catalog stamp skip", () => {
  assert.match(HTML, /lib\/sc-cache\.mjs\?v=/);
  assert.match(HTML, /APP_VER="20270101c"/);
  assert.match(HTML, /stockCountBrandPassesFilter/);
  assert.doesNotMatch(HTML, /brands\.length&&row\.brand&&brands\.indexOf\(row\.brand\)/);
  assert.doesNotMatch(HTML, /SC\.brands&&SC\.brands\.length&&r\.brand&&SC\.brands\.indexOf\(r\.brand\)/);

  assert.match(HTML, /id="sc-list-status"/);
  assert.match(HTML, /function scRefreshList\(/);
  assert.match(HTML, /ScCache\.readSessionsListCache/);
  assert.match(HTML, /ScCache\.writeSessionsListCache/);
  assert.match(HTML, /scApplyLocalSessionFilter/);
  assert.match(HTML, /scScheduleSessionsPrefetch/);
  assert.match(HTML, /scCacheGetOpen/);
  assert.match(HTML, /scCachePutOpen/);
  assert.match(HTML, /resolveOpenRefresh/);
  assert.match(HTML, /mergeLinesByEventId/);
  assert.match(HTML, /isSessionNotFoundError|scIsSessionNotFound/);
  assert.match(HTML, /scNoteServerBusy/);
  assert.match(HTML, /scOfferDeletedSessionQueue/);
  assert.match(HTML, /scOpenDeadQueueSheet/);
  assert.match(HTML, /sc-dead-q/);
  assert.match(HTML, /sc-busy-retry|scShowBusyRetry/);
  assert.match(HTML, /queuedEventIdsAtFetch/);
  assert.match(HTML, /ackedEventIds|scAckedSince|scMarkLinesAcked/);
  assert.match(HTML, /deadSessions/);
  assert.match(HTML, /addTombstone/);
  assert.match(HTML, /raceWithTimeout/);
  assert.match(HTML, /SC\.openGen/);
  assert.match(HTML, /SC\.listGen/);
  assert.match(HTML, /catalogStampsEqual/);
  assert.match(HTML, /removeSessionFromListCache/);
  assert.match(HTML, /scClearStageOnModeChange/);
  assert.match(HTML, /force:\s*true/);
  assert.doesNotMatch(HTML, /scMaybePrefetchNewestOpen/);
  assert.match(HTML, /lib\/sc-open-progress\.mjs\?v=/);
  assert.match(HTML, /id="sc-open-ov"/);
  assert.match(HTML, /scShowOpenOverlay|scCancelOpenOverlay/);
  assert.match(HTML, /scFetchSessionProgress/);
  assert.match(HTML, /scThinBarAcquire|scThinBarRelease/);
  assert.match(HTML, /shouldIgnoreDuplicateOpen|openLoadingNo/);
  assert.match(HTML, /openDownloadPhase/);
  assert.match(HTML, /clearMyAbortSlot|myAbort/);
  assert.match(HTML, /id="sc-thin-bar"/);
  assert.match(HTML, /MODE===["']count["']/);
  // Thin-bar token always released on settle/exit; setTab re-renders visibility
  assert.match(HTML, /scThinBarRelease\(thinOwner\)/);
  assert.match(HTML, /function setTab[\s\S]*scRenderThinBar/);
});

test("root index.html: SOH from Stock Count sessions API + no duplicate ids", () => {
  const rootHtml = readFileSync(join(ROOT, "..", "index.html"), "utf8");
  assert.match(rootHtml, /APP_VER="20270101c"/);
  assert.match(rootHtml, /catalog-core\.mjs\?v=20270101c/);
  assert.match(rootHtml, /id="r-lbl"/);
  assert.match(rootHtml, /ราคาปกติ · REGULAR PRICE/);
  assert.match(rootHtml, /priceCheckPriceMode|priceModeOf/);
  assert.match(rootHtml, /SALE PRICE · ราคาพิเศษ/);
  assert.match(rootHtml, /id="r-soh"/);
  assert.match(rootHtml, /SC_API=/);
  assert.match(rootHtml, /api:"sessions"/);
  assert.match(rootHtml, /api:"session"/);
  assert.match(rootHtml, /pickNewestSohSession/);
  assert.match(rootHtml, /priceCheckFindSoh/);
  assert.match(rootHtml, /fetchRootSoh/);
  assert.match(rootHtml, /SOH_STORE/);
  assert.match(rootHtml, /คงเหลือ/);
  assert.match(rootHtml, /โหลดเมื่อ/);
  assert.match(rootHtml, /formatRootSohFooterLine|sohFooterLine/);
  assert.match(rootHtml, /ยอดคงเหลือ \(SOH\)/);
  assert.match(rootHtml, /barcodeIndexKeys|addBarcodeKeys/);
  assert.match(rootHtml, /resolveAndShow/);
  assert.match(rootHtml, /fetchItemMaster/);
  assert.match(rootHtml, /IM_STORE/);
  assert.match(rootHtml, /id="r-master-note"/);
  assert.match(rootHtml, /id="m-sugs"/);
  assert.match(rootHtml, /QR นี้ไม่ใช่รหัสสินค้า/);
  assert.match(rootHtml, /PENDING_CODE/);
  var counts = idCounts(rootHtml);
  var dups = Object.keys(counts).filter((id) => counts[id] > 1).sort();
  assert.deepEqual(dups, [], "root duplicate ids: " + dups.join(", "));
  // Inline script parses
  var re = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;
  var m;
  var n = 0;
  while ((m = re.exec(rootHtml))) {
    var body = m[1].trim();
    if (!body || body.indexOf("import ") === 0) continue;
    n++;
    assert.doesNotThrow(() => {
      // eslint-disable-next-line no-new-func
      new Function(body);
    }, "root inline script #" + n + " failed to parse");
  }
  assert.ok(n >= 1);
});

test("index.html: Price Check result card shows SOH from SC session snap", () => {
  assert.match(HTML, /id="r-soh-row"/);
  assert.match(HTML, /id="r-soh"/);
  assert.match(HTML, /function pkFillSohRow\(/);
  assert.match(HTML, /function pkSohSource\(/);
  assert.match(HTML, /function scApplyPkSohSnap\(/);
  assert.match(HTML, /function scWarmPkSohSnap\(/);
  assert.match(HTML, /function pkRefreshSohRowIfVisible\(/);
  assert.match(HTML, /SC\.pkSohSnap/);
  assert.match(HTML, /priceCheckFindSoh/);
  assert.match(HTML, /priceCheckSohDisplay/);
  assert.match(HTML, /pkFillSohRow\(row\)/);
  assert.match(HTML, /SC\.sess\.sohAsOf\s*=\s*asOf/);
  assert.match(HTML, /scWarmPkSohSnap\(\)/);
  assert.match(HTML, /scRefreshPkSohSnapFromSess\(\)/);
  assert.match(HTML, /pickNewestSessionCacheRow/);
  assert.match(HTML, /cache\.list/);
  assert.doesNotMatch(HTML, /cache\.get\(keys\[0\]\)/);
  assert.match(HTML, /SOH<span>คงเหลือ<\/span>/);
  assert.match(HTML, /soh-meta|soh-miss|soh-counted/);
});

test("index.html: recent-boxes filters + custom Ship/From combobox", () => {
  assert.match(HTML, /id="pk-filters"/);
  assert.match(HTML, /id="pk-filters-tog"/);
  assert.match(HTML, /id="pk-filter-btn"/);
  assert.match(HTML, /id="pk-filter-sheet"/);
  assert.match(HTML, /id="pk-active-chips"/);
  assert.match(HTML, /id="pk-home-more"/);
  assert.match(HTML, /id="pk-select-tog"/);
  assert.match(HTML, /id="pk-sel-actions"/);
  assert.match(HTML, /id="pk-del-sel"/);
  assert.match(HTML, /pkEnterSelectMode|pkSelMode/);
  assert.match(HTML, /packingShortFrom/);
  assert.match(HTML, /ตัวกรอง · Filter/);
  assert.match(HTML, /data-date="today"/);
  assert.match(HTML, /data-date="yesterday"/);
  assert.match(HTML, /data-date="last7"/);
  assert.match(HTML, /data-date="all"/);
  assert.match(HTML, /data-date="custom"/);
  assert.match(HTML, /id="pk-f-ctr"/);
  assert.match(HTML, /id="pk-f-ship"/);
  assert.match(HTML, /id="pk-f-by"/);
  assert.match(HTML, /data-status="open"/);
  assert.match(HTML, /ล้าง · Clear|ล้างทั้งหมด · Clear all/);
  assert.match(HTML, /PK_FILTERS_KEY="productInfo\.pack\.recentFilters"/);
  assert.match(HTML, /sessionStorage\.setItem\(PK_FILTERS_KEY/);
  assert.match(HTML, /filterPackingRecentBoxes/);
  assert.match(HTML, /pkRecentListLimit\(\)/);
  assert.match(HTML, /limit:pkRecentListLimit\(\)/);
  assert.match(HTML, /Select all must select only|currently visible \(filtered\)|filteredBoxes\(\)/);
  assert.doesNotMatch(HTML, /filteredBoxes\(\)\.slice\(0,\s*150\)/);
  assert.match(HTML, /boxes · |" \+ total \+ " ใบ|\/ "\+total\+" boxes/);
  // Custom combobox replaces native datalist on packing form
  assert.match(HTML, /id="f-ship"[^>]*autocomplete="off"/);
  assert.match(HTML, /id="f-from"[^>]*autocomplete="off"/);
  assert.doesNotMatch(HTML, /id="f-ship"[^>]*list=/);
  assert.doesNotMatch(HTML, /id="f-from"[^>]*list=/);
  assert.doesNotMatch(HTML, /<datalist id="ship-list">/);
  assert.doesNotMatch(HTML, /<datalist id="from-list">/);
  assert.match(HTML, /function pkComboBind\(/);
  assert.match(HTML, /pk-combo-panel/);
  assert.match(HTML, /pkEnsureFormCombos/);
  assert.match(HTML, /pkInitRecentFilters/);
  assert.match(HTML, /background:#1f1f1f/);
  assert.match(HTML, /max-height:min\(60vh/);
});

test("pkExtractPinStatus: pinned order, hidden excluded, no wipe without cols", () => {
  // The extraction logic is inline in index.html — test it by extracting & eval-ing the function
  const fnMatch = HTML.match(/function pkExtractPinStatus\(counters\)\{[\s\S]*?\n\}/);
  assert.ok(fnMatch, "pkExtractPinStatus found in HTML");
  const hiddenMatch = HTML.match(/function pkFilterHiddenCounters\(counters\)\{[\s\S]*?\n\}/);
  assert.ok(hiddenMatch, "pkFilterHiddenCounters found in HTML");

  // Stateful sandbox: keeps pkTablePinned/Hidden across calls (like the live page)
  const run = new Function(
    "counters",
    "state",
    "var pkTablePinned=state.pkTablePinned,pkTableHidden=state.pkTableHidden;" +
      fnMatch[0] +
      ";" +
      hiddenMatch[0] +
      ";" +
      "pkExtractPinStatus(counters);" +
      "return {pkTablePinned:pkTablePinned,pkTableHidden:pkTableHidden,filtered:pkFilterHiddenCounters(counters)};"
  );
  function apply(state, counters) {
    const r = run(counters, state);
    state.pkTablePinned = r.pkTablePinned;
    state.pkTableHidden = r.pkTableHidden;
    return r;
  }

  const state = { pkTablePinned: null, pkTableHidden: null };

  // 1) Pinned order from table (includes live 011)
  const rows = [
    { code: "001", name: "PRESTIGE PRODUCTS : 001 WHS", pinned: true, pin_order: 3, hidden: false },
    { code: "011", name: "MM Animation at Central Chidlom : 011 (12-23 Dec 2026)", pinned: true, pin_order: 1, hidden: false },
    { code: "054", name: "Kilian Paris Cocktail & Festive Pop-up : 054 at Thara Hall, ICONSIAM (4-11 Dec 26)", pinned: true, pin_order: 2, hidden: false },
    { code: "FM", name: "FM x GD POPUP at Fashion Hall, Siam Paragon 12-22 NOV 2026", pinned: false, hidden: true },
    { code: "ADP", name: "ICONSIAM - NICHE ADP", pinned: false, hidden: false },
  ];
  const r1 = apply(state, rows);
  assert.deepEqual(r1.pkTablePinned, [
    "MM Animation at Central Chidlom : 011 (12-23 Dec 2026)",
    "Kilian Paris Cocktail & Festive Pop-up : 054 at Thara Hall, ICONSIAM (4-11 Dec 26)",
    "PRESTIGE PRODUCTS : 001 WHS",
  ]);
  assert.deepEqual(r1.pkTableHidden, ["FM x GD POPUP at Fashion Hall, Siam Paragon 12-22 NOV 2026"]);
  assert.equal(r1.pkTablePinned[0].includes("011"), true);

  // 2) Hidden excluded from counter list
  assert.ok(r1.filtered.every((c) => !c.hidden));
  assert.equal(r1.filtered.length, 4);
  assert.ok(!r1.filtered.some((c) => c.name.includes("FM x GD")));

  // 3) De-dupe wiring
  assert.match(HTML, /merge\(pkEffectivePinned\(\)/);

  // 4) Columns absent (Google Sheets style) must NOT wipe prior Supabase pins
  const sheetRows = [
    { code: "001", name: "PRESTIGE PRODUCTS : 001" },
    { code: "ADP", name: "ICONSIAM - NICHE ADP" },
    // Missing 011 entirely — sheets catalog is stale
  ];
  const r2 = apply(state, sheetRows);
  assert.deepEqual(r2.pkTablePinned, r1.pkTablePinned);
  assert.deepEqual(r2.pkTableHidden, r1.pkTableHidden);
  assert.ok(r2.pkTablePinned.some((n) => /Central Chidlom : 011/.test(n)));

  // Fresh page (null state) + columns absent → still null (fallback arrays used by getters)
  const fresh = { pkTablePinned: null, pkTableHidden: null };
  const rFresh = apply(fresh, sheetRows);
  assert.equal(rFresh.pkTablePinned, null);
  assert.equal(rFresh.pkTableHidden, null);

  // 5) Null pin_order sorts last
  const mixState = { pkTablePinned: null, pkTableHidden: null };
  const r3 = apply(mixState, [
    { code: "B", name: "Beta", pinned: true, pin_order: null, hidden: false },
    { code: "A", name: "Alpha", pinned: true, pin_order: 1, hidden: false },
  ]);
  assert.deepEqual(r3.pkTablePinned, ["Alpha", "Beta"]);
});

test("preventive contract: onCat Google Sheets counters never overwrite Supabase pins", () => {
  // Guard must be present in onCat
  assert.match(
    HTML,
    /function onCat\(data\)\{[\s\S]*?data\.counters&&data\.counters\.length&&!pkCountersFromSupabase/
  );
  assert.doesNotMatch(
    HTML,
    /function onCat\(data\)\{[\s\S]*?if\(data&&data\.counters&&data\.counters\.length\)\{pkExtractPinStatus\(data\.counters\);pkCounters=/
  );

  const extractMatch = HTML.match(/function pkExtractPinStatus\(counters\)\{[\s\S]*?\n\}/);
  const filterMatch = HTML.match(/function pkFilterHiddenCounters\(counters\)\{[\s\S]*?\n\}/);
  assert.ok(extractMatch && filterMatch);

  // Simulate the onCat counter branch + loadCounters success path
  const simulate = new Function(
    `
    var pkCounters = [];
    var pkCountersFromSupabase = false;
    var pkTablePinned = null;
    var pkTableHidden = null;
    ${extractMatch[0]}
    ${filterMatch[0]}
    function applySupabase(counters) {
      pkExtractPinStatus(counters);
      pkCounters = pkFilterHiddenCounters(counters);
      pkCountersFromSupabase = true;
    }
    function onCatCounters(data) {
      if (data && data.counters && data.counters.length && !pkCountersFromSupabase) {
        pkExtractPinStatus(data.counters);
        pkCounters = pkFilterHiddenCounters(data.counters);
      }
    }
    return { applySupabase: applySupabase, onCatCounters: onCatCounters, snap: function() {
      return {
        pkCountersFromSupabase: pkCountersFromSupabase,
        pkCounters: pkCounters.slice(),
        pkTablePinned: pkTablePinned && pkTablePinned.slice(),
        pkTableHidden: pkTableHidden && pkTableHidden.slice(),
      };
    }};
    `
  );
  const api = simulate();
  const sb = [
    {
      code: "011",
      name: "MM Animation at Central Chidlom : 011 (12-23 Dec 2026)",
      pinned: true,
      pin_order: 1,
      hidden: false,
    },
    {
      code: "054",
      name: "Kilian Paris Cocktail & Festive Pop-up : 054 at Thara Hall, ICONSIAM (4-11 Dec 26)",
      pinned: true,
      pin_order: 2,
      hidden: false,
    },
    {
      code: "001",
      name: "PRESTIGE PRODUCTS : 001 WHS",
      pinned: true,
      pin_order: 3,
      hidden: false,
    },
  ];
  api.applySupabase(sb);
  const before = api.snap();
  assert.equal(before.pkCountersFromSupabase, true);
  assert.ok(before.pkCounters.some((c) => /Central Chidlom : 011/.test(c.name)));
  assert.deepEqual(before.pkTablePinned[0], "MM Animation at Central Chidlom : 011 (12-23 Dec 2026)");

  // Google Sheets-style catalog: no pinned/hidden, no 011
  api.onCatCounters({
    counters: [
      { code: "001", name: "PRESTIGE PRODUCTS : 001" },
      { code: "ADP", name: "ICONSIAM - NICHE ADP" },
      {
        code: "060",
        name: "MM HOLIDAY Animation at Fashion Hall Siam Paragon : 060 28 Nov - 6 Dec 2026",
      },
    ],
  });
  const after = api.snap();
  assert.equal(after.pkCountersFromSupabase, true);
  assert.deepEqual(after.pkCounters, before.pkCounters);
  assert.deepEqual(after.pkTablePinned, before.pkTablePinned);
  assert.deepEqual(after.pkTableHidden, before.pkTableHidden);
  assert.ok(after.pkCounters.some((c) => /Central Chidlom : 011/.test(c.name)));
  assert.ok(!after.pkCounters.some((c) => /MM HOLIDAY/.test(c.name)));
});

test("index.html: Batch 3 counter-check dark mode, quota storage, pkRenderList perf", () => {
  assert.doesNotMatch(HTML, /body\.dark/);
  assert.match(HTML, /html\[data-theme="dark"\][\s\S]*\.ctr-check-donut-pct/);
  assert.match(HTML, /html\[data-theme="dark"\] \.ctr-check-grp-fill\.warn\{background:#f59e0b\}/);
  assert.match(HTML, /html\[data-theme="dark"\] \.ctr-check-grp-fill\.bad\{background:#ef4444\}/);
  assert.match(HTML, /html\[data-theme="dark"\] \.ctr-check-st-dot--missing\{background:#e8b86a\}/);
  assert.match(HTML, /html\[data-theme="dark"\] \.ctr-check-st-delta\.neg\{color:#f28b8b\}/);
  assert.match(HTML, /html\[data-theme="dark"\] \.ctr-check-st-delta\.pos\{color:#a78bfa\}/);
  assert.match(HTML, /html\[data-theme="dark"\] \.ctr-check-grp-foot \.rem\.bad\{color:#f28b8b\}/);
  assert.match(HTML, /html\[data-theme="dark"\] \.ctr-check-grp-foot \.rem\.ok\{color:#3fb978\}/);
  assert.match(HTML, /completionPackedPcs/);
  assert.match(HTML, /var pkDeviceIdMem=/);
  assert.match(HTML, /function pkSaveBoxesListCache/);
  assert.match(HTML, /function scTrySetStorage/);
  assert.match(HTML, /scTrySetStorage[\s\S]{0,500}keepMirrorKey:\s*keepMirror/);
  assert.match(HTML, /function pkSyncSel\(listOpt\)/);
  assert.match(HTML, /function selectedNos\(listOpt\)/);
  assert.match(HTML, /pkSyncSel\(list\)/);
  assert.match(HTML, /pkGrfBangkokDateFmt/);
  assert.match(HTML, /pkSaveSohLocalStore/);
  assert.match(HTML, /pkTrySetStorage\(pkDraftKey\(b\)/);
});

test("index.html: batch check toggle on count tab", () => {
  assert.match(HTML, /id="sc-batch-check-wrap"/);
  assert.match(HTML, /id="sc-batch-check"/);
  assert.match(HTML, /เช็ค batch/);
  assert.match(HTML, /function scSessionHasBatchData\(/);
  assert.match(HTML, /function scBatchCheckEnabled\(/);
  assert.match(HTML, /function scSohRecForSku\(/);
  assert.match(HTML, /stockCountEffectiveUseBatch/);
  assert.match(HTML, /stockCountBuildLogView\(lines, filt, \{limit:limit\|\|80, useBatch:scUseBatch\(\)\}\)/);
  assert.match(HTML, /stockCountAnnotateLogLines\(SC\.sess\.lines\|\|\[\], \{useBatch:scUseBatch\(\)\}\)/);
  assert.match(HTML, /inp\.blur\(\)/);
  assert.match(HTML, /refocusScScanInput\(\)/);
  assert.match(HTML, /เปิดเช็ค batch/);
  assert.match(HTML, /ปิดเช็ค batch/);
  assert.match(HTML, /scBatchPickerSheetIsActive\(\)\) scBatchPickerCancel/);
});

test("sc-cache.mjs parses (syntax check)", async () => {
  const { readFileSync } = await import("node:fs");
  const { join, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const { spawnSync } = await import("node:child_process");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const file = join(root, "lib/sc-cache.mjs");
  assert.ok(readFileSync(file, "utf8").length > 100);
  const r = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const file2 = join(root, "lib/sc-open-progress.mjs");
  assert.ok(readFileSync(file2, "utf8").length > 100);
  const r2 = spawnSync(process.execPath, ["--check", file2], { encoding: "utf8" });
  assert.equal(r2.status, 0, r2.stderr || r2.stdout);
});

test("index.html: Stock Count mobile UI upgrade hooks", () => {
  assert.match(HTML, /id="sc-rec-q"/);
  assert.match(HTML, /id="sc-rec-q-clear"/);
  assert.match(HTML, /id="sc-filt-bar"/);
  assert.match(HTML, /id="sc-filter-sheet"/);
  assert.match(HTML, /id="sc-count-filt-warn"/);
  assert.match(HTML, /id="sc-recount-hint"/);
  assert.match(HTML, /id="sc-imp-current"/);
  assert.match(HTML, /CatalogCore\.stockCountReconcileSummary/);
  assert.match(HTML, /CatalogCore\.stockCountActiveFilterChips/);
  assert.match(HTML, /CatalogCore\.stockCountOverviewBrandGroups/);
  assert.match(HTML, /function scOpenLineActionSheet\(/);
  assert.match(HTML, /sc-sess-card/);
  assert.match(HTML, /sc-sess-pop/);
});

test("index.html: Stock Count laptop Spotlight Hero Card hooks", () => {
  assert.match(HTML, /id="sc-spotlight"/);
  assert.match(HTML, /function scRenderSpotlight\(/);
  assert.match(HTML, /CatalogCore\.stockCountBuildLastScan/);
});

