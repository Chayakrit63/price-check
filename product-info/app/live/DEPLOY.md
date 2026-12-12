# Deploy live Code.gs (Product Info / packing server)

After packing ends for the night. **Same `/exec` URL** — edit the **existing** deployment, do not create a new web app.

Current live baseline for this tree: Apps Script **v8** (multi-device packing + write-path speedups from PR #48). Paste this file and deploy a **New version** of that same deployment.

## 1. Back up

1. Open the **Product Info** Apps Script project (bound spreadsheet).
2. Open `Code.gs`.
3. **File → Make a copy** of the project, **or** select all → copy into a local Notepad/TextEdit file named `Code.gs.v8-backup`.

## 2. Paste the new file

1. In the repo: `product-info/app/live/Code.gs` (read caches + PR #48 write-path guarantees).
2. In the Apps Script editor: select all in `Code.gs` → delete → paste the full file → Save.

## 3. Deploy (keep same URL)

1. **Deploy → Manage deployments**.
2. Edit the **active** deployment (currently **v8**).
3. **Version → New version**.
4. **Deploy**.
5. Confirm the `/exec` URL is unchanged (same as `API=` in `product-info/index.html`).

## 4. Smoke test

With the same `/exec` URL (browser or curl):

- `GET …/exec?api=counters` → should be much faster on the 2nd hit (~CacheService 5 min).
- `GET …/exec?api=boxes&limit=3` → `{ok:true,boxes:[…]}` (cached Boxes list ~60s).
- `GET …/exec?api=packtotals&counter=<name>` → `{ok:true,skuQty:{…}}` (~30s cache; invalidated on save).
- `GET …/exec?api=box&no=PK-…` → `{ok:true,box:{…,rev,supportsDelta}}`.
- Save a PK on phone A → phone B’s Recent boxes / packtotals should show the new count on the next poll (cache bumped on write).

## 5. Roll back

1. **Deploy → Manage deployments** → edit the same deployment.
2. **Version →** pick the previous version (**8** / prior New version).
3. **Deploy**.
4. Or restore from your Notepad backup into `Code.gs` and deploy a new version.

## Optional: separate packing spreadsheet (`PACKING_SHEET_ID`)

If opening the big ItemMaster-bound spreadsheet is the main cost for packing APIs:

1. **File → Make a copy** of the Product Info spreadsheet (or create a blank workbook).
2. Copy/move only the packing-related tabs into it: **Boxes**, **BoxLines**, **PackOps**, optionally **CountSessions** / **CountSOH** / **CountLines**, **PackingReport**. Leave **Items** / **Counters** / **ScanLog** on the original.
3. In Apps Script → **Project Settings → Script properties** → add:
   - Key: `PACKING_SHEET_ID`
   - Value: the new spreadsheet’s id (from its URL: `…/d/<ID>/edit`).
4. Save → Deploy a new version of the same `/exec` deployment.
5. Leave the property **unset** to keep today’s behaviour (packing tabs on the active spreadsheet).

This code does **not** migrate data. You copy tabs yourself.

## Notes

- Clients **20261204c / 20261204d** stay compatible (same action names; additive `saveId` / `LOCK_BUSY`).
- Write path (PR #48): short `tryLock` → `LOCK_BUSY`; `flush()` before unlock on `saveBox` / `newBox` / `appendPackOps` (when they wrote); saveId replay; STALE_VERSION; opId dedupe.
- Read path: Boxes list CacheService (~60s, version-bumped on write); per-box lines cache; packtotals ~30s; counters ~5 min; `getValues` column reads (no full-sheet `getDisplayValues` on hot paths).
