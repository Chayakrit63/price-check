# Product Info (Packing + Stock Count web client)

Client for Prestige packing lists (PK) and stock count. Serves from this folder (`index.html` + `lib/`).

## Version

Client version string: **`20261206b`** (`APP_VER` in `index.html`, matched by `CatalogCore.VERSION` / `CamScan` / `ScOpenProgress` / `PackingBackend.VERSION`).

## Packing backend flag (`PACK_BACKEND`)

Packing API calls can run against either backend:

| mode | meaning |
|---|---|
| `appscript` (**default**) | Live Apps Script web app (unchanged staff behaviour) |
| `supabase` | Supabase RPCs + Realtime (pilot only) |

Default is always **`appscript`**. The Apps Script server (`app/live/Code.gs`) is not changed by the Supabase pilot.

### Per-device pilot override

1. Open the Packing app on the phone as usual.
2. Add `?backend=supabase` to the URL once (any other query params can stay).
3. The choice is stored in `localStorage` key `pk_backend`. Reloads keep Supabase without the param.
4. A small badge **`DB: Supabase`** appears (top-right) while Supabase mode is active.
5. **Rollback on that device:** open with `?backend=appscript` (clears the override) or remove `pk_backend` from site data. Badge disappears; packing traffic returns to Apps Script.

Non-packing features (Stock Count, POS SOH admin, catalog) always use Apps Script.

### Mapped packing calls (supabase mode)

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
| `api=export` / `action=export` | composed via `list_boxes` + `get_box` (same CSV shape) |
| `action=packpresence` | Realtime Presence on channel `pk-presence-{boxNo}` (no DB write) |
| poll `box` + `packtotals` | Realtime `postgres_changes` on `public.boxes` (totals: all events, client lower/trim match, ~500ms debounce) + **60s** fallback poll |

Realtime starts after a **new** PK number is reserved (`pkReserve`) and again after header-form edits so the totals channel follows a changed From. Presence peers always use `lastSeen=now` (no 30s idle flicker). Events during save/flush are deferred until the write ends.

Config (public publishable key only — never a `service_role` / secret key):

- Project URL: `https://jvuelhfekapjvjroxeby.supabase.co`
- Key: publishable `sb_publishable_…` in `lib/packing-backend.mjs`
- `supabase-js` v2.49.1 loaded from CDN **only** when supabase mode is active

Offline queue / retry / `STALE_VERSION` / `save_id` replay / `opId` idempotency behave the same in both modes.

## Tests

```bash
cd product-info && node --test test/*.test.mjs
```

## Pilot checklist (phone)

1. Confirm default open (no param) still shows **no** “DB: Supabase” badge and packing saves to Apps Script.
2. Open `…/product-info/?backend=supabase` on two test phones.
3. Confirm badge **DB: Supabase**.
4. Create a **TEST** PK, scan a few lines, save, reopen on the second phone (Realtime / presence).
5. Cancel / soft-delete a test box; confirm list updates.
6. Rollback: `?backend=appscript` — badge gone; new work goes to Apps Script again.
7. Do **not** flip the code default to supabase without an explicit OK (and a final delta import).
