-- Phase 4 (H10): exclude Deleted / Cancelled / Canceled boxes and qty <= 0 lines from export_box_lines.
-- DO NOT apply from the agent — review first, then apply in the Supabase SQL editor
-- or via `supabase db push` / Dashboard → Migrations.
--
-- Based on 20261211080000_packing_007_export_box_lines.sql.
-- Keeps the exact { ok, cols, rows } shape matching CSV_COLS and identical grants.

create or replace function public.export_box_lines(p_nos text[] default null)
returns jsonb
language plpgsql
stable
set search_path to ''
as $function$
declare
  v_cols jsonb := jsonb_build_array(
    'BoxNo',
    'Created',
    'Closed',
    'ShipTo',
    'From',
    'RefNo',
    'PackedBy',
    'Status',
    'BoxOf',
    'Box',
    'Line',
    'SKU',
    'EAN scanned',
    'Description',
    'Brand',
    'Qty',
    'Flag'
  );
  v_rows jsonb;
  v_filter boolean;
begin
  -- Empty / null p_nos → all active boxes (excludes Deleted / Cancelled / Canceled and qty <= 0).
  v_filter := p_nos is not null and cardinality(p_nos) > 0
    and exists (
      select 1
        from unnest(p_nos) as x(no)
       where btrim(coalesce(x.no, '')) <> ''
    );

  select coalesce(
    jsonb_agg(
      jsonb_build_array(
        e.box_no,
        pk_internal.fmt_bkk(e.created_at),
        pk_internal.fmt_bkk(e.closed_at),
        e.ship_to,
        e.from_counter,
        e.ref_no,
        e.packed_by,
        e.status,
        (e.box_seq::text || '/' || greatest(b.box_count, e.box_seq)::text),
        e.box_seq,
        e.line,
        e.sku,
        e.ean_scanned,
        e.description,
        e.brand,
        e.qty,
        e.flag
      )
      order by e.box_no, e.line
    ),
    '[]'::jsonb
  )
  into v_rows
  from public.box_export_lines e
  join public.boxes b on b.box_no = e.box_no
  where lower(coalesce(e.status, '')) not in ('deleted', 'cancelled', 'canceled')
    and coalesce(e.qty, 0) > 0
    and (
      not v_filter
      or e.box_no in (
        select upper(btrim(x.no))
          from unnest(p_nos) as x(no)
         where btrim(coalesce(x.no, '')) <> ''
      )
    );

  return jsonb_build_object('ok', true, 'cols', v_cols, 'rows', v_rows);
end
$function$;

comment on function public.export_box_lines(text[]) is
  'Packing CSV export: one round-trip over box_export_lines, excluding Deleted/Cancelled/Canceled boxes and qty <= 0 lines. p_nos null/empty = all active boxes.';

revoke all on function public.export_box_lines(text[]) from public;
grant execute on function public.export_box_lines(text[]) to anon, authenticated;
