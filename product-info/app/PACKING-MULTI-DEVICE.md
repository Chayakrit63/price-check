# Multi-device packing + counter-wide SOH (deploy notes)

## What the app does

1. **Delta ops** — each scan/qty change enqueues `{opId, deviceId, deltaQty, …}` and POSTs `appendpackops` (idempotent). Pending ops stay in `localStorage` if offline.
2. **Poll (~8s)** while a PK is open + visible: pull `api=box`, refresh `api=packtotals`, heartbeat `packpresence`. Peer banner: «อีก N เครื่องกำลังแพ็คกล่องนี้».
3. **Counter-wide line SOH** — `POS 6 · แพ็คแล้ว 3 (กล่องนี้ 1) · เหลือ 3` using `packtotals` (other PKs) + open draft. Summary bar uses the same numbers. Over = red.
4. **Close/save** — flush pending ops first; `savebox` sends `expectedRev` + stable `saveId`. Client retries on timeout/`LOCK_BUSY` with backoff; recovers via GET if the save already landed. Draft kept on final failure (no data loss). `STALE_VERSION` → merge + ask to save again (no silent overwrite).

## Concurrent save fix (20261204c)

**Root cause:** `LockService.getScriptLock()` + `waitLock(30000)` shared with PosSOH. A second phone waited up to 30s for the lock, then still had sheet work left — past the client’s 30s `apiPost` timeout → toast *Save failed, draft kept (timeout)* / stuck *Saving…*.

**Server (`packing-multi-device.gs`):** short `tryLock` retries (no 30s wait); hold lock only for PackOps append / per-box Lines+Boxes write; `saveId` replay via PropertiesService; load/enrich box **outside** the lock. Prefer `packSaveBoxFast_` (scoped Lines replace for one `boxNo`) so two phones packing **different** boxes both survive.

**Also paste `soh-addon.gs`** if PosSOH is in the same project — it no longer `waitLock(30000)` either (returns `LOCK_BUSY` instead of starving packing).

**Client:** save/flush POST timeout **90s**; automatic retry with backoff; `saveId` for idempotent retries; after timeout, GET `api=box` to detect already-applied saves (works even before Apps Script redeploy).

Until Apps Script is redeployed, the new client still works with the old server (longer timeout + GET recover + retry). Redeploy for lock contention + `saveId` server replay.

## Apps Script (manual — keep same `/exec` URL)

1. Open the existing ITEM MASTER Apps Script project.
2. Replace / paste from repo:
   - **`product-info/app/packing-multi-device.gs`** (required for packing concurrent save)
   - **`product-info/app/soh-addon.gs`** (recommended — same ScriptLock)
3. Wire `doGet` / `doPost` as documented at the top of `packing-multi-device.gs`:
   - `api=packtotals`
   - enrich `api=box` with `rev` + `peers`
   - `action=appendpackops`, `packpresence`
   - wrap `savebox` with **`saveBoxWithRev_`** (handles `saveId` + fast per-box write)
4. Deploy → **Edit existing** web app → New version → Deploy (do **not** create a new URL).
5. Smoke:
   - Two phones, same counter, **different** PKs → both Save within ~a few seconds (no timeout toast).
   - Retry after killing network mid-save → no double lines (`saveId` / opId).

## Version bump

`APP_VER` / `CatalogCore.VERSION` = **20261204c** (cache-bust).

GET-after-timeout recover requires **line qty multiset + from/shipTo** match — never trust `status=Closed` alone (re-edit of a previously closed box).

## Frontend safety (v6 → v7 cutover)

- Poll/`api=box` only replaces local lines when `supportsDelta` is true (v6 empty draft responses must not wipe scans).
- Ignore server `rev` older than local (slow GET after flush).
- `packpresence` updates peers only — never `rev`.
- On first delta contact / after `newbox` assigns `boxNo`, seed `(local − server)` qty as append ops before adopting server lines.
- `appendpackops` `ok:false` (deleted/missing) drops that box’s queued ops and toasts; does not retry forever.
