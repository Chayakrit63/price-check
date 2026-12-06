# Product Info (Packing + Stock Count web client)

Client for Prestige packing lists (PK) and stock count. Serves from this folder (`index.html` + `lib/`).

## Version

Client version string: **`20261206f`** (`APP_VER` in `index.html`, matched by `CatalogCore.VERSION` / `CamScan` / `ScOpenProgress` / `PackingBackend.VERSION`).

## Packing backend flag (`PACK_BACKEND`)

Packing API calls can run against either backend:

| mode | meaning |
|---|---|
| `supabase` (**default**) | Supabase RPCs + Realtime |
| `appscript` | Live Apps Script (emergency per-phone Sheet fallback) |

Default is **`supabase`** (`PACK_BACKEND_DEFAULT` in `index.html` and `lib/packing-backend.mjs`). **One-line rollback:** set `PACK_BACKEND_DEFAULT = "appscript"`.

The Apps Script server (`app/live/Code.gs`) is not changed by this cutover. POS SOH / Stock Count / catalog stay on Apps Script.

### Per-device override

1. Normal open (no param, no stored value) → **supabase** (no badge).
2. Phones that stored `pk_backend=supabase` during the pilot → still **supabase** (keep working).
3. **Emergency Sheet fallback on one phone:** open with `?backend=appscript` once. Persists in `localStorage` (`pk_backend`). Badge **`DB: Sheet (fallback)`** shows while that override is active.
4. **Clear fallback / return to default:** `?backend=supabase` or `?backend=default` (removes `pk_backend`). Badge disappears.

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

## Theme (light / dark)

Default is **light**. Tap the moon/sun control (top-left of the Prestige header) to toggle. Choice is stored in `localStorage` key `pi_theme` (`light` | `dark`) and applied in `<head>` before first paint. Print / packing labels stay light.

## Tests

```bash
cd product-info && node --test test/*.test.mjs
```

## Cutover / rollback

1. After merge, open Packing with no param — no badge; packing uses Supabase.
2. If one phone needs the Sheet: `?backend=appscript` → badge **DB: Sheet (fallback)**.
3. Clear that phone: `?backend=default` (or `?backend=supabase`).
4. Global rollback (all devices): set `PACK_BACKEND_DEFAULT = "appscript"` and ship a client bump (or use the per-phone override until then).
