# Product Info (Packing + Stock Count web client)

Client for Prestige packing lists (PK) and stock count. Serves from this folder (`index.html` + `lib/`).

## Version

Client version string: **`20261231a`** (`APP_VER` in `index.html` and `product-info/version.json`, matched by `CatalogCore.VERSION` / `CamScan` / `ScOpenProgress` / `PackingBackend.VERSION` / `CatalogBackend.VERSION` / `PosSoh` / `StockCountBackend` / `ScBatch` / `PackingActiveCounter` / `ScScanWedge.VERSION` / `ScScanCode.VERSION` / `GrfExport.VERSION`).

### Counter Check By-PK Direct Open Box (`20261228d`)
- **Direct box opening from `แยกตามกล่อง PK`:** Replaces the row `ไปค้นหา` button (`data-pack-go`) inside Counter Check's `แยกตามกล่อง PK` table with **`เปิดกล่อง`** (`data-open-pk-box="<full box_no>"` + `data-open-pk-sku`), and adds a compact **`เปิดกล่อง`** button on each PK card header (sibling inside `.ctr-pk-card-hd-row` with `stopPropagation()` so it never toggles collapse/expand). Opens the exact box via `pkOpenView` using full `box_no` (handling legacy `PK-YYMMDD-###`, per-counter `PK-<TAG>-YYMMDD-###`, and unsaved local drafts) and scrolls/highlights the clicked SKU row (`.vt tr.vt-focus`, Light + Dark + `prefers-reduced-motion`). Leaves the `รายการ SKU` tab's `+ แพ็ค` / `ไปค้นหา` (`jumpToPackRow`) untouched.

### Packing Display Search, Stale-Tab Banner, Tag-Free Exports & Migration Sync (`20261228c`)
- **Short box search (`PK-YYMMDD-###`):** Adds `product-info/supabase/migrations/20261228060000_packing_019_list_boxes_display_search.sql` (not applied automatically) so `public.list_boxes` matches both full `box_no` and display `PK-YYMMDD-###`; `#pk-q` Enter and `searchManual()` resolve short box numbers via `resolveShortPackBoxEnter` against the active counter first and fall back to the picker list when ambiguous/unscoped.
- **Stale-tab version check:** Adds `product-info/version.json` and a non-intrusive `visibilitychange` check (5-minute throttle, `cache: "no-store"`, silent on offline/error) that shows a dismissible `"มีเวอร์ชันใหม่ — แตะเพื่อรีเฟรช"` banner without auto-reloading.
- **Human-facing exports & messages:** Hides the 4-char counter tag via `formatDisplayBoxNo` / `pkDisplayBoxNo` in CSV (`boxCsv`, `allCsv`, `rowsFromExport`, `rowsFromBoxes`), Counter Check Excel & Copy Reports, GRF Excel `Packing list` sheet (grouping internally by full `box_no` and using `SUMIFS` across counters when display numbers match), and `fetchBoxesCsv` error text, while keeping full `box_no` in DB PK, RPC, `data-*`, `?box=`, QR, and Code128.
- **Migration sync:** Adds `packing_016`, `packing_017`, and `packing_018` SQL files matching live production alongside `packing_019`.

### Per-Counter Daily Packing Box Numbering (`20261228a`–`20261228b`)

- **Per-counter daily sequence (SQL migration `packing_015`):** Adds `product-info/supabase/migrations/20261228040000_packing_015_per_counter_box_seq.sql` (not applied automatically — review and run on Supabase after packing hours) introducing `public.pack_counter_tags`, `public.pack_counter_day_seq`, `pk_internal.counter_base_tag`, `pk_internal.resolve_counter_tag`, and `pk_internal.next_box_no_for_counter`. Each counter numbers `001, 002, 003…` per Bangkok day (`PK-<TAG>-YYMMDD-###`, e.g. `PK-CLPD-261228-001`, `PK-HQPR-261228-001`, `PK-CLOM78-261228-001` for shared-code counters, `PK-X<5-HEX>-261228-001` for custom counters, `PK-GEN-261228-001` for blank `from`), serialized per `(day, counter_tag)` via advisory xact lock + atomic upsert.
- **Full legacy backward compatibility:** Widens `boxes_box_no_check`, `save_box`, `CatalogCore.parsePackScan` / `parsePackBoxDeepLink`, and `product-info/index.html` (`parsePackScan`, `?box=` deep link, print label `.lb-no-long` + Code128 width) to support both legacy `PK-YYMMDD-###` and per-counter `PK-<TAG>-YYMMDD-###` seamlessly.

### Packing Export Filtering, Strict Validation, Multi-Draft Merge & QC — Phase 4 (`20261226g`)

- **H10 (Export cancelled/zero-qty filter — SQL + client):** Adds `product-info/supabase/migrations/20261226190000_packing_014_export_filter_cancelled.sql` (not applied automatically — review and run on Supabase manually) updating `public.export_box_lines(text[])` to exclude `deleted`/`cancelled`/`canceled` boxes and `qty <= 0` lines while preserving grants. Adds client-side filtering via `pkIsExportableBoxStatus` / `pkFilterExportRows` in `allCsv()`, `rowsFromExport()`, `rowsFromBoxes()`, and `pkExportRowsToLines()`.
- **H11 (Strict export validation & cap warnings):** `normalizeExportPayload()` now requires `d.ok === true && Array.isArray(d.rows)` (otherwise returns `ok: false`, `rows: []`, `error`). `pkBatchExportNos()` requires `Array.isArray(res.rows)`. `fetchBoxesCsv()` rejects with the list of failed box numbers instead of exporting a partial CSV silently. `pkRefreshList()` and Counter Check warn when `list_boxes` hits its `limit` cap (500 / `pkRecentListLimit()`).
- **M5 (Multi-draft Counter Check merge & Quick GRF warning):** `pkMergeOpenDraftIntoBundles()` now merges every matching non-deleted/non-cancelled draft in `PK.drafts` (plus `curBox()`), normalizes `byBox` keys uppercase, and returns `unsavedDrafts` so Counter Check aggregates `draftPacked` across all unsaved drafts. `runQuickGrfExport()` and `pkShowGrfModal()` display a clear warning whenever `includedOpen === true`.
- **M6 + L3 (Review / GRF / Counter Check / RPC cleanup):** `buildPackingReviewRows()` tracks distinct `NOT IN MASTER` rows with `sku: "-"` and `rowKey` without leaking `__NIM__` into `sku` or distorting SKU totals. `grf-export.mjs` adds a fallback key for NIM lines lacking SKU/EAN/desc, preserves flag-only rows in `boxesFromExportRows()`, trims Column A (`boxNo` in `Packing list` and `grfNo` in group sheets), and forwards resolved Item Master `group` in `enrichLineFields()`. `extractPackingCounterCode()` requires at least one digit after `:`. `counterCheckGroupBars()` aligns No-POS-only groups with `comp.pos` when `rows` is supplied. `packingPostToRpc()` (`savebox` only) and `pkPostSaveBoxOnce()` filter `qty <= 0` lines, and Counter Check / `pkRefreshList` compare status case-insensitively.

### Packing Offline Queue, USB Burst, Reserve/Box Isolation, SOH & Realtime Resilience — Phase 3 (`20261226f`)

- **H6 (Offline queue & eviction):** Adds `PACKING_LS_LIST_KEY` (`productInfo.pack.list`) to `packingLocalStorageEvictKeys` (between catalog caches and stale drafts), adds `packingMergeOpsQueues` for safe 2-tab queue merging with `ackedOpIds` suppression, preserves RAM queue when `PK_DELTA.storageDirty === true`, calls `localStorage.removeItem(PK_OPS_KEY)` when queue is empty, and clears `_sent` flags on live queue ops in `pkClearSentFlags()`.
- **H7 (Rapid USB burst `<120ms` in Packing):** Adds `pkEnterLockQueue` / `pkDrainEnterLockQueue` reusing `ScScanWedge.scEnterLockHandleEnter` on both `#q` `Tab` and `Enter` so rapid scans are queued instead of silently dropped; clears queue on tab/view/sheet change.
- **H8 (Reserve/Save race & per-box flush isolation):** Tracks `b._reservePromise` (with `.then` guard and cleanup on load/restore) so `pkDoSaveBox()` awaits reservation before flushing/saving and `pkReserve()` skips delta seeding/flushing if `pkSaving` is active; returns `"wait"` in `packingFlushStartAction` for cross-box flushes, isolates errors via `PK_DELTA.lastErrByBox`, and chains remaining pending boxes via `pkScheduleOtherPendingBoxFlush()`.
- **H9 (SOH "แพ็คแล้ว" 2× double-count fix):** Adds `packingShouldUseCounterPacked` requiring `PK_CTR_PACK.exclude === b.boxNo`, adds `reqSeq` / `loadingKey` to `pkFetchCounterPacked`, and refreshes totals excluding the new `boxNo` in `pkReserve()`.
- **M2 (Lifecycle & restore):** Extends `beforeunload` via `pkHasUnsavedWork()` across all tabs/drafts/queues, registers `online`/`visibilitychange`/`pagehide` hooks in `pkInit()` to flush all non-reopened buckets, and resets `restored.deltaSeeded = false` (plus clears `reserving`/`_reservePromise`) in `pkOfferRestoreDraft()`.
- **M3 (`pkSeedLocalDeltas`):** Overlays `pendingOps` onto `serverLines` in `packingSeedDeltaPartials(localLines, serverLines, pendingOps)` to prevent double-seeding already-queued local ops.
- **M4 + L1 + L2 (Realtime & poll resilience):** Checks `payload.new`, `payload.old`, and `payload.record` in `totalsEventMatchesCounter`; captures local channel refs in `createPackingRealtime` to prevent post-stop null-deref and recovers from `CHANNEL_ERROR`/`TIMED_OUT`/`CLOSED` via `hooks.onChannelError`; registers connectivity hooks in `pkStartPackPoll()`, stops pack poll on `setTab()`, guards `pkPullBoxSync` with `PK_DELTA.pollSeq`, and caps `b.rev` jump on `!hasLines` while setting `pkSbSyncDirty = true`.
- **Phase 2 review cleanups:** Calls `pkFlushSupabaseSyncDirty()` on any `closeSheet()` in `MODE === "pack"`, runs `pkSeedLocalDeltas` before `if(transitionedToClosed) b.reopened=true;`, and trims `row.sku` in `pkPick` fallback sort and inbox badge.

### Packing Core Sync / Flush / Reopen Safety — Phase 2 (`20261226e`)

- **C4 + H1 (Flush error / timeout & `STALE_VERSION` order):** Marks ops `_sent = true` in `localStorage` before POSTing stripped `wireOps` to `append_pack_ops`, skips `pkFlushSupabaseSyncDirty()` on flush error/`.catch()` when pending ops remain, and defers non-`flush`/non-`save` server applies while unconfirmed `_sent` ops exist. On `STALE_VERSION`, clears `_sent` and calls `pkClearFlushState()` **before** `pkApplyServerBox(..., "flush")` so rejected ops stay overlaid in `b.lines`.
- **C5 (Reopen atomic save):** `pkEnqueueDelta` and `pkFlushPackOps` refuse `reopened` boxes (even with `{force:true}`), `pkDoSaveBox` skips `pkFlushPackOpsWithRetry` and commits reopened drafts atomically via `save_box(expectedRev)`, poll/realtime warns without overwriting reopened `lines`/`rev`, and `packingBoxIsOpenStatus("Edited")` returns `false`.
- **H2 (`applyPackingOps` & `packingLineKey`):** Accumulates duplicate `baseLines` keys instead of overwriting, ignores legacy `"S:-"` / skips `sku` when `packingLineIsNotInMaster(line)` (falling back to `"N:" + norm(ean || barcode || desc)`), passes `flag` into `packingLineKey` in delta builders/appliers, and trims `sku` in `pkAdd` / `pkPick`.
- **H3 (Review modal / `flushP` / `boxCount`):** `packingShouldDeferServerBoxApply` defers while `sheetOpen` (except `edit`/`save`) or `saving` (except `flush`/`save`). `pkDoSaveBox` recomputes `boxCountOf(b)` inside `trySave()`, passes `"save"` on `STALE_VERSION`, and compares `preFlushLines` vs `b.lines` after `flushP` to re-open `pkConfirmSummary` if peer lines changed. `closeSheet(true)` drains deferred peer sync.
- **H4 (Peer status/header sync & `pkOpenView`):** `pkApplyServerBox` aborts/drops `Deleted`/`Cancelled` boxes and transitions Open → Closed/Edited (`reopened = true`, preserving local pending ops before dropping queue, syncing `boxCount` and non-dirty headers); `pkEditBox` `else` syncs `status`/`reopened`/`boxCount`/non-dirty headers; `pkOpenView` normalizes responses via `pkNormalizeServerBox(res) || res.box`.
- **H5 (`packingSaveAlreadyApplied` & >60-char NIM):** Requires closed status (`closed`/`edited`/`saved`/`done`/`complete`), expands `packingSaveMetaMatch` to check `refNo`/`packedBy`/`note`/`boxCount`, requires `srvRev > expectedRev` when `localBox.reopened`, and slices NIM codes to 60 chars before deriving `"N:"` keys in `pkAddUnknown` and `pkScan`.

### Packing Sync/Save Safety Guards — Phase 1 (`20261226d`)

- **C1 (`saveId` fingerprint):** Invalidates `b.saveId` + `b.saveIdFp` on any local edit (`pkAdd`, `pkAddUnknown`, repeat NIM in `pkScan`, `pkLineEvent`, `pkHeroAdjust`, `pkUndoLastAdd`, `pkMoveLine`, `pkAddBox`, `pkDeleteEmptyBox`, header edits in `pkFormSubmit`) and when `pkApplyServerBox` changes the save payload; resolves `saveId` after `flushP` via `CatalogCore.packingResolveSaveId` so identical-payload retries keep idempotency without replaying stale items over new edits.
- **C2 + M1 (`pkSaving` & modal guards):** Blocks scans, edits, discard, back, and new-form navigation while `pkSaving === true` (including `pkPackWedgeScanReady`, `onScanFromCam`, and `searchManual`), blurs `#q` in `openSheet()` for `MODE === "pack"`, and blocks `searchManual()` while `pkSheetOpen || pkAnyModalOpen()`.
- **C3 (`pkDeleteEmptyBox`):** Emits ascending paired delta shifts via `CatalogCore.packingDeleteEmptyBoxDeltas`, sets `b.headerDirty = true`, clears `saveId`, and dismisses `pkUndo` when `(pkUndo.boxSeq || 1) >= k`.
- **C6 (`pkDeleteDraft`):** Discards reopened edit drafts locally without calling `deletebox` or dropping the saved box from `pkBoxes`.
- **C7 (`packingUndoResult` / `pkUndoLastAdd` / `pkMoveLine`):** Always subtracts `addedQty` instead of splicing the whole line on `created === true`, and clears `pkUndo` for both `from` and `to` sub-boxes on `pkMoveLine`.

## Camera scan (iOS)

Android/Chrome keeps native `BarcodeDetector`. On iOS (no detector), `CamScan` still uses html5-qrcode for the stream and decodes with **zxing-wasm** in a module Worker (`lib/cam-zxing-worker.mjs`, CDN reader + ~0.90 MiB wasm, loaded only on fallback). Full-res center ROI, optional 90° pass, digital CSS zoom when hardware zoom is missing, Back Camera preference, and a bilingual “move back 20–25 cm, then use zoom” hint.

## Packing home (Clean list)

Mobile packing home is a dense two-line list: search + Filter button (badge = active filter count), active-filter chips, long-press / **เลือก** selection mode (Export / ลบ sticky bar). Import SOH and Counter check live in the ⋯ menu. Phone filters open in a bottom sheet (`visualViewport`-aware); ≥900px keeps filters inline. Filter state still uses `sessionStorage` (`productInfo.pack.recentFilters`); list load limit **1000** (`PACKING_RECENT_LIST_LIMIT`).

All place pickers (Ship To / From, Counter check, Import SOH counter, Stock Count counter + location, recent-box filters) use a custom dark combobox — no native `<datalist>`. The panel is `position:fixed` on `document.body` so sheet overflow and the mobile keyboard cannot hide it.

## Packing backend (`PACK_BACKEND`)

Packing API calls are **locked to Supabase** (RPCs + Realtime). The old `?backend=appscript` / `localStorage pk_backend` Sheet override is ignored; on load the client always `removeItem('pk_backend')` so phones previously stuck in Sheet mode self-heal. The **`DB: Sheet (fallback)`** badge never shows.

**Stock Count** (`?count=appscript` rollback), **POS SOH** (`?soh=appscript` rollback), and **Item Master Catalog** (`?catalog=appscript` rollback) default to **Supabase** (with `?backend=appscript` forcing all three back to Sheet). Root Price Check's Price List and `logScan()` remain on Google Apps Script.

### Packing laptop Scan Focus Stage (`20261226b` / `20261226c`)

- Desktop/laptop-only (`@media (min-width: 900px)` with `body.mode-pack.pk-box-open`) hides `#cam`, `#under-cam`, and legacy `#pk-soh-last` by default (header `#h-cam-tog` toggles the webcam on demand while `pkLaptopCamHidden()` blocks background activation across `camWanted`, `pkAfter`, `onCat`, `visibilitychange`, `setCamUserOn`, and `resize`).
- Renders a 2-column `#pk-scan-stage`: Hero Latest Scan card (`เดิม` / `เพิ่มครั้งนี้` / `ในกล่อง`, optional POS SOH pill, live-qty mismatch chip, persistent `↶ ย้อนกลับ`, quick `−1` / `+1`, and 1-item `ก่อนหน้า` strip) paired with a 5-scan recent history rail (clickable to jump/switch sub-box and pulse the line).
- Uses in-memory `PK_SCAN_STAGE` (never persisted to `localStorage` or synced to Supabase; peer sync never writes to history) and `CatalogCore.packingScanStage*` helpers with non-blocking 3.0s rapid duplicate-scan awareness for USB scanners across `pkAdd`, `pkAddUnknown`, and repeat `NOT IN MASTER` scans in `pkScan`. Mobile (`< 900px`) and Stock Count (`#sc-scan-slot .cam`) stay untouched.
- **`20261226c` — Global USB wedge & auto-scroll:** Extends `ScScanWedge` (`pkPackWedgeScanReady` / `scDocWedgeHandleEvent`) and `scOnDocKeydownWedge` to capture USB barcode/SKU/QR bursts (`Enter` or `Tab`, including `Tab` inside `#q`) while a Packing box is open even when `#q` is unfocused, blocking focused button clicks, skipping editable fields/modals/modifiers/IME, and resetting buffers on tab/view/sheet changes. After local scans (`pkAdd` / `pkAddUnknown` / repeat `NOT IN MASTER`), `pkScrollScanStageIntoView()` scrolls back to `#pk-scan-stage` (`scroll-margin-top: 14px`) when clipped off-screen via `CatalogCore.packingScanStageNeedsScroll`, keeping `focus({ preventScroll: true })` and never scrolling on peer sync (`pkApplyServerBox`) or initial box open.

### Stock Count laptop Spotlight Hero Card (`20261223a`)

- Desktop/laptop-only (`@media (min-width: 900px)`) **Option A** hero card (`#sc-spotlight`) sits below the `กำลังนับ` status banner and above the `ที่เก็บ` row: warm gradient frame + left accent stripe, `สแกนล่าสุด` pill with live dot and scan time, vertical SKU/chips → title (`clamp(24px, 2.4vw, 30px)`) → brand/location → POS status; right column is a 3-column quantity math box (`เดิม` / `เพิ่มครั้งนี้` / `ยอดใหม่` at `34px` / `58px`) with `✎ แก้จำนวน` / `⋯ จัดการรายการ` underneath. Brief scan-flash animation (`prefers-reduced-motion`-aware).
- Uses in-memory `SC.lastScan` (never persisted to `localStorage` or synced to Supabase), built via `CatalogCore.stockCountBuildLastScan` / `stockCountSyncLastScanOnEdit` / `stockCountSyncLastScanOnVoid` / `stockCountFormatLastScanDelta`. Cleared on session switch, `เช็คสต๊อก` mode switch, and batch-check toggle; isolated from remote delta polls; keeps `#sc-scan-slot .cam` and `< 900px` mobile layout untouched.

### Item Master (`CATALOG_BACKEND`, `20261221a`)

- Migration `supabase/migrations/20261221000000_packing_013_item_master.sql` defines `item_master_meta`, `item_master` (Active + Whilest Stock Last only), and monotonic non-cycling `item_master_version_seq`. RLS is enabled with no direct table access; public read RPC `get_item_master(p_if_version)` and `service_role`-only write RPCs (`upsert_item_master_batch(jsonb, text)`, `delete_item_master_skus(text[], text)`) advance the monotonic version on every changed batch and every delete (preventing stale or recycled versions).
- Conditional version check: when the cached `source === "supabase"` version matches `item_master_meta.version`, `get_item_master` returns a ~95-byte `{ ok: true, notModified: true }` response instead of ~2.5 MB.
- Safety fallback & cache revalidation: if Supabase fails or returns empty rows, both `product-info/index.html` and root `index.html` (Item Master fallback only) automatically fall back to Apps Script or preserve the existing `localStorage` cache. Root `index.html` bypasses any stale Apps Script / untagged `IM_STORE` cache immediately in Supabase mode and revalidates Supabase caches every 5 minutes (plus on manual Reload).
- Switch: `?catalog=supabase` | `?catalog=appscript` | `?catalog=default` (persists in `localStorage` key `pk_catalog_backend`; header badge shows `Catalog · Sheet` only on Sheet rollback).
- Excel update workflow: `python3 product-info/scripts/item-master-sync.py <file.xlsm|.xlsx|.csv>` (upsert-only by default, opt-in `--mode full-sync` with abnormal-delete guard, **automatic** pre-update CSV backup snapshot with SHA-256 unless `--no-backup` on read-only diffs, `--emit-batches` JSON chunks).

### Stock Count & Reconcile mobile UI (`20261220a`)

- Compact single-row filter bar + bottom sheet on `< 900px` (`#sc-filt-bar` / `#sc-filter-sheet`), keeping inline filters on `≥ 900px`.
- Active-filter warning strip (`#sc-count-filt-warn`) and hidden-scan toast on **นับ**.
- Dedicated **กระทบยอด** search input (`#sc-rec-q`), KPI summary card (`#sc-rtot`) summing all negative diffs (`Short` + `Not counted`) into **ขาด** and all positive diffs (`Over` + `Not in POS`) into **เกิน** for the active filtered rows, and zero-clip mobile (`≤ 520px`) rows for both normal and Recount Mode.
- Stacked session cards with overflow `⋯` menu for Delete, plus clean count-line cards with `⋯` action sheet.

### Mapped packing calls (supabase)

| Client call | Supabase |
|---|---|
| `api=counters` | RPC `list_counters` |
| `api=boxes` | RPC `list_boxes` |
| `api=box` | RPC `get_box` |
| `api=packtotals` | RPC `pack_totals` |
| `action=newbox` | RPC `new_box` |
| `action=savebox` | RPC `save_box` (`STALE_VERSION` / `save_id` replay unchanged) |
| `action=appendpackops` | RPC `append_pack_ops` (`opId` idempotency unchanged) |
| `action=cancelbox` | RPC `cancel_box` |
| `action=deletebox` | RPC `soft_delete_box` |
| `api=export` / `action=export` | RPC `export_box_lines` over view `box_export_lines` (same CSV shape; migration in `supabase/migrations/`) |
| `action=packpresence` | Realtime Presence on channel `pk-presence-{boxNo}` (no DB write) |
| poll `box` + `packtotals` | Realtime `postgres_changes` on `public.boxes` (totals: all events, client lower/trim match, ~500ms debounce) + **60s** fallback poll |

### POS SOH (Phase 1)

Migration `supabase/migrations/20261211090000_packing_008_pos_soh.sql` adds `pos_soh_counters` / `pos_soh` plus RPCs `get_pos_soh`, `list_pos_soh`, `replace_pos_soh`, `delete_pos_soh` (Apps Script `possoh*` shapes). RLS: RPC execute only.

**Client switch (default Supabase):** `?soh=supabase` | `?soh=appscript` | `?soh=default` (clears). Persists in `localStorage` key `pk_soh_backend`. `?backend=appscript` forces SOH to Sheet; `?backend=default` clears the SOH override. Header badge shows `SOH · Supabase` / `SOH · Sheet` when not on the silent default. Packing stays Supabase-only.

Realtime starts after a **new** PK number is reserved (`pkReserve`) and again after header-form edits so the totals channel follows a changed From. Presence peers always use `lastSeen=now` (no 30s idle flicker). Events during save/flush are deferred until the write ends.

Config (public publishable key only — never a `service_role` / secret key):

- Project URL: `https://jvuelhfekapjvjroxeby.supabase.co`
- Key: publishable `sb_publishable_…` in `lib/packing-backend.mjs`
- `supabase-js` v2.49.1 loaded from CDN when packing runs

Offline queue / retry / `STALE_VERSION` / `save_id` replay / `opId` idempotency behave the same as before.

## Theme (light / dark)

**Prestige Classic** tokens live in `:root` / `html[data-theme="dark"]` CSS variables (`--bg`, `--surface`, `--header`, `--muted` `#6b574a` light / `#cbb9a8` dark, `--primary`, `--border`, status/stripe). Default is **light**. Tap the moon/sun control (top-left of the Prestige header) to toggle. Choice is stored in `localStorage` key `pi_theme` (`light` | `dark`) and applied in `<head>` before first paint. Print / packing labels stay light. Recent-box rows use solid Open/Closed badges (เปิดอยู่ / ปิดแล้ว), a left status stripe, ≥56px tap height, and a right-column qty badge so only the route line ellipsizes.

## Tests

```bash
cd product-info && node --test test/*.test.mjs
```
