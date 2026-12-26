# Design Spec: Packing Laptop 2-Column Scan Focus Stage

- **Date:** 2026-12-26
- **Branch:** `feat/packing-laptop-scan-stage`
- **Target `APP_VER`:** `20261226b` (from `20261226a`)
- **Status:** Approved by user ("ชอบ" / "ลุยเลย")

## Problem

On laptop/desktop widths (`min-width: 900px`) during Packing, staff scan items using a **USB barcode scanner** (keyboard wedge into `#q` + Enter). The large camera viewfinder (`#cam`, 250–330px tall) occupies the primary above-the-fold area without being needed, while causing two operational pain points:

1. **Rapid-fire uncertainty ("ยิงรัวๆ แล้วจำไม่ได้ว่าชิ้นเมื่อกี้เข้าหรือยัง"):** Staff cannot clearly see at a glance whether the last scan registered and what quantity trail changed (`prev + delta → new`).
2. **Silent USB double-scans ("ยิงเบิ้ลไม่รู้ตัว"):** Existing `camDup` detection checks `!opts.typed`, so USB scanner submissions (`typed = true`) never trigger duplicate-scan warnings.

## Approved Solution (Approach 1 — 2-Column Scan Focus Stage)

### 1. Hide `#cam` by Default on Laptop Packing + Header Toggle
- Scoped strictly to `@media (min-width: 900px)` when `body.mode-pack.pk-box-open` is active.
- Hide `#cam`, `#under-cam`, and legacy compact `#pk-soh-last` by default.
- Add `#h-cam-tog` (`📷 เปิดกล้อง` / `📷 ซ่อนกล้อง`) inside `#pk-head .row1` to open/close the webcam on demand.
- Guard all camera activation hooks (`camWanted`, `pkAfter`, `onCat`, `visibilitychange`, `setCamUserOn`, `resize`) with `pkLaptopCamHidden()` so the webcam does not power on in the background while hidden.

### 2. 2-Column Scan Focus Stage (`#pk-scan-stage`)
- **Left column (~64%) — Hero Latest Scan Card + 1-item Previous Strip:**
  - Live pill `● สแกนล่าสุด #<seq>`, `HH:MM:SS` clock, `กล่อง X / N` badge, and scan-flash animation on every scan (`prefers-reduced-motion: reduce` respected).
  - Large bold product description (`clamp(22px, 2.1vw, 27px)`), monospace SKU & Barcode, group pill (`STOCK` / `TESTER` / `GWPS` / `OTH` / `NOT IN MASTER`), brand.
  - Right-side quantity trail box: `เดิม <prevQty>` · `เพิ่มครั้งนี้ +<delta>` → `ในกล่อง <newQty>` (extra-large bold tabular numbers).
  - Optional POS SOH status pill when SOH is loaded; card works fully without SOH.
  - Optional live-quantity mismatch chip (`ยอดจริงตอนนี้ X ชิ้น` / `ลบออกจากกล่องแล้ว`) when peer sync or manual edits change the box line away from `latest.newQty`.
  - Persistent **`↶ ย้อนกลับ (−N)`** button wired to `pkUndoLastAdd()` (snackbar UI auto-hides after 5s via `pkHideSnackbarUi()` without clearing `pkUndo`), plus quick **`−1`** / **`+1`** adjust buttons reusing the standard delta-enqueue sync flow.
  - Bottom **`ก่อนหน้า (#prevSeq · HH:MM:SS)`** 1-line strip (clickable to jump/highlight that item in `#pk-lines`).
  - Clean dashed empty/ready state before the first scan.
- **Right column (~36%) — Recent 5 Scans History Rail:**
  - Shows up to 5 most recent scan events (newest first) with `#seq`, time, product name, `+delta → newQty`, `กล่อง X`, `ซ้ำ ×N`, and `ย้อนแล้ว` tags.
  - Undone entries stay visible in the rail (struck through) while the next active scan is promoted to the Hero Card.
  - Clicking any rail row switches sub-box if needed (and clears an active SOH filter hiding the line), scrolls `#pk-lines` to the row, and pulses it.

### 3. Non-Blocking USB Duplicate-Scan Awareness
- Track rapid repeat scans in `CatalogCore.packingScanStageRecord` for the same item key in the same `boxSeq` within **3.0 seconds** (`PACKING_SCAN_DUP_WINDOW_MS = 3000`).
- Applies to all 3 scan-add paths: `pkAdd`, `pkAddUnknown`, and repeat `NOT IN MASTER` inside `pkScan`.
- Never blocks intentional rapid scans; shifts Hero Card to amber styling with `⚠ ยิงซ้ำติดกัน ×N · X.X วิ`, triggers `pkFeedback("warn")`, and flags the row in the 5-scan rail.

## Scope & Safety Invariants
- **UI / in-memory state only:** `PK_SCAN_STAGE` and `pkLaptopCamOpen` are never persisted to `localStorage` and never synced to Supabase.
- **Zero backend / schema / sync changes:** No changes to Supabase migrations, RPCs, `b.lines` format, or delta sync ops.
- **Peer sync isolation:** `pkApplyServerBox` only re-renders via `pkRenderBox()` and never appends peer updates to `PK_SCAN_STAGE.history`.
- **Untouched surfaces:** Mobile (`< 900px`) layout, Info tab, and Stock Count (`#sc-scan-slot .cam`) remain unchanged.
- **Lockstep versioning:** Bump `APP_VER` from `20261226a` to `20261226b` across all lockstep files.
