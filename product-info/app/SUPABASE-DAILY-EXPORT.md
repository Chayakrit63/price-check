# Supabase daily Sheet backup + keep-alive

Script: [`supabase-daily-export.gs`](./supabase-daily-export.gs)

Copies `boxes`, `box_lines`, `counters`, and `pack_ops` from Supabase REST into dated Sheet tabs (`boxes_YYYYMMDD`, …). Keeps the last **7** Bangkok calendar days. The daily read is also the project anti-pause ping.

## Pass criterion

After `runSupabaseDailyExport` (or `verifySupabaseSheetCounts`):

- Sheet data-row count for **boxes** == DB `Prefer: count=exact` total  
- Sheet data-row count for **box_lines** == DB total  

## Setup (do not commit secrets)

1. Supabase → API Keys → create secret key named **`sheet-export`**.
2. Apps Script → Script properties:
   - `SUPABASE_URL` = `https://jvuelhfekapjvjroxeby.supabase.co`
   - `SUPABASE_SHEET_EXPORT_KEY` = paste the secret (never in repo files)
3. Paste `supabase-daily-export.gs` into the bound Sheet’s Apps Script project.
4. Set project timezone to **Asia/Bangkok**, then run **`installSupabaseDailyExportTrigger`** once (~02:00 daily).
5. Smoke: `runSupabaseDailyExport` → `verifySupabaseSheetCounts`.

Do **not** deploy from this agent; apply the packing `export_box_lines` SQL migration separately after review.
