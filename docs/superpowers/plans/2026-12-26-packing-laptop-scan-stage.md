# Implementation Plan: Packing Laptop 2-Column Scan Focus Stage

- **Branch:** `feat/packing-laptop-scan-stage`
- **Spec:** `docs/superpowers/specs/2026-12-26-packing-laptop-scan-stage-design.md`
- **Target `APP_VER`:** `20261226b`

## Tasks

1. **Pure Scan Stage Helpers (`product-info/lib/catalog-core.mjs`)**
   - Add and export (both ES `export` and `window.CatalogCore`):
     - `PACKING_SCAN_STAGE_MAX_HISTORY = 5`
     - `PACKING_SCAN_DUP_WINDOW_MS = 3000`
     - `packingScanStageCreate(boxId)`
     - `packingScanStageFormatGapSec(ms)`
     - `packingScanStageRecord(stage, entry, opts)`
     - `packingScanStageMarkUndone(stage, target)`
     - `packingScanStageActivePair(stage)`
     - `packingScanStageShiftBoxSeqAfterDelete(stage, deletedSeq)`

2. **Laptop Packing UI, Camera Guard & Scan Stage Wiring (`product-info/index.html`)**
   - Add `#h-cam-tog` in `#pk-head .row1` and `#pk-scan-stage` in `#scan` right after `#file-reader`.
   - Add mobile-hidden defaults and `@media (min-width: 900px)` rules scoped to `body.mode-pack.pk-box-open`, plus `1024px` tightening, `prefers-reduced-motion: reduce`, and `html[data-theme="dark"]` contrast styles. Keep `#sc-scan-slot .cam` untouched.
   - Add in-memory `pkLaptopCamOpen`, `PK_SCAN_STAGE`, `pkScanStageFlashedSeq`, and guard `camWanted`, `pkAfter`, `onCat`, `visibilitychange`, `setCamUserOn`, and `resize` with `pkLaptopCamHidden()`.
   - Split `pkHideSnackbarUi()` (5s UI auto-hide preserving `pkUndo`) from `pkHideSnackbar()` (clears `pkUndo`); add `pkClearUndoIfMatching()`.
   - Wire `pkRecordScanStage()` into `pkAdd`, `pkAddUnknown`, and repeat-NIM inside `pkScan`; wire `packingScanStageMarkUndone` into `pkUndoLastAdd` (clearing `pkUndo` before `pkRenderBox()`) and `packingScanStageShiftBoxSeqAfterDelete` into `pkDeleteEmptyBox`.
   - Implement `pkRenderScanStage()`, `pkHeroAdjust()`, and `pkJumpToStageLine()` with delegated click handler on `#pk-scan-stage`.
   - Expose read-only `scanStage` and `toggleLaptopCam` on `window.__pk`.

3. **Unit & Structural Regression Tests (`product-info/test/pk-scan-stage.test.mjs`)**
   - Test all pure helper edge cases (first scan, 3.0s dup window, cross-boxSeq isolation, `*6` multiplier, NIM, max-5 cap, box switch reset, undo promotion & non-false-dup after undo, `boxSeq` shift, gap formatting).
   - Test `index.html` structural contracts (unique IDs, desktop-only scoping, dark mode, reduced motion, camera guards, snackbar/undo split, all 3 add paths wired, zero `localStorage` persistence of `PK_SCAN_STAGE`, peer sync isolation, Stock Count `.cam` untouched).

4. **Lockstep Version Bump (`20261226a` → `20261226b`)**
   - Update `index.html`, `product-info/index.html`, `product-info/lib/*.mjs`, `product-info/test/*.test.mjs`, and `product-info/README.md`.

5. **Verification & PR**
   - Run targeted tests + full `node --test --test-concurrency=1 product-info/test/*.test.mjs`.
   - Visually inspect live app in browser across `1024px`, `1280px`, `1440px` (Light/Dark) and `375px` (Light/Dark).
   - Commit, push, and open PR against `main` (do not merge).
