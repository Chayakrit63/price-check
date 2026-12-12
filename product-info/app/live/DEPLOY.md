# Deploy live Code.gs (Product Info / packing server)

After packing ends for the night. **Same `/exec` URL** — edit existing deployment v7, do not create a new web app.

## 1. Back up

1. Open the **Product Info** Apps Script project (bound spreadsheet).
2. Open `Code.gs`.
3. **File → Make a copy** of the project, **or** select all → copy into a local Notepad/TextEdit file named `Code.gs.v7-backup`.

## 2. Paste the new file

1. In the repo: `product-info/app/live/Code.gs` (optimized packing lock / replaceLines / saveId / packtotals cache).
2. In the Apps Script editor: select all in `Code.gs` → delete → paste the full file → Save.

## 3. Deploy (keep same URL)

1. **Deploy → Manage deployments**.
2. Edit the **active** deployment (**v7** “multi-device packing”).
3. **Version → New version**.
4. **Deploy**.
5. Confirm the `/exec` URL is unchanged (same as `API=` in `product-info/index.html`).

## 4. Smoke test

With the same `/exec` URL (browser or curl):

- `GET …/exec?api=packtotals&counter=<a%20counter%20name>` → `{ok:true,skuQty:{…}}`
- `GET …/exec?api=box&no=PK-…` → `{ok:true,box:{…,rev,supportsDelta}}`
- On one phone: open a draft PK, scan a few lines, **Save** → should finish without timeout toast under multi-phone load.
- Optional: save twice with the same `saveId` (client does this on retry) → no duplicated lines.

## 5. Roll back

1. **Deploy → Manage deployments** → edit the same deployment.
2. **Version →** pick the previous version (**7** / prior New version).
3. **Deploy**.
4. Or restore from your Notepad backup into `Code.gs` and deploy a new version.

## Notes

- Clients **20261204c / 20261204d** stay compatible (same action names; additive `saveId` / `LOCK_BUSY`).
- `packPresence` was already CacheService-only (no sheet lock); TTL is now **120s**.
- Packing `saveBox` / `newBox` / `appendPackOps` (when they wrote) call `SpreadsheetApp.flush()` **before** releasing the ScriptLock so the next holder sees Rev / BoxNo. STALE / saveId-replay paths do not flush. Stock Count paths still flush as before.
