-- Phase 1 / PR A: POS SOH tables + RPCs (schema only for the client — no ?soh= switch yet).
-- DO NOT apply from the agent — review first, then apply in the Supabase SQL editor
-- or via `supabase db push` / Dashboard → Migrations.
--
-- Mirrors Apps Script PosSOH (product-info/app/soh-addon.gs):
--   get_pos_soh / list_pos_soh / replace_pos_soh / delete_pos_soh
-- Response field names match the live possoh / possohlist / replacepossoh / deletepossoh APIs.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.pos_soh_counters (
  counter_key text primary key,           -- lower(trim(counter_name))
  counter_name text not null,             -- display casing from last replace
  as_of text not null default '',
  source_file text not null default '',
  sku_count integer not null default 0,
  pcs numeric not null default 0,
  imported_at timestamptz not null default now(),
  constraint pos_soh_counters_key_chk check (counter_key = lower(btrim(counter_name)))
);

create table if not exists public.pos_soh (
  id bigserial primary key,
  counter_key text not null references public.pos_soh_counters (counter_key) on delete cascade,
  sku text not null,
  barcode text not null default '',
  descr text not null default '',
  qty numeric not null,
  constraint pos_soh_sku_chk check (btrim(sku) <> ''),
  constraint pos_soh_qty_nonzero_chk check (qty <> 0)
);

create index if not exists pos_soh_counter_sku_idx
  on public.pos_soh (counter_key, sku);

create index if not exists pos_soh_counter_barcode_idx
  on public.pos_soh (counter_key, barcode);

comment on table public.pos_soh_counters is
  'POS SOH import meta per counter (Phase 1). Access via RPC only.';
comment on table public.pos_soh is
  'POS SOH line rows per counter (Phase 1). JSON field "desc" maps from column descr.';

-- ---------------------------------------------------------------------------
-- RLS: enabled; no direct anon/authenticated table privileges
-- ---------------------------------------------------------------------------

alter table public.pos_soh_counters enable row level security;
alter table public.pos_soh enable row level security;

revoke all on table public.pos_soh_counters from public, anon, authenticated;
revoke all on table public.pos_soh from public, anon, authenticated;
revoke all on sequence public.pos_soh_id_seq from public, anon, authenticated;

-- Explicit deny policies (belt + suspenders; table grants already revoked)
drop policy if exists pos_soh_counters_no_direct on public.pos_soh_counters;
create policy pos_soh_counters_no_direct
  on public.pos_soh_counters
  for all
  to anon, authenticated
  using (false)
  with check (false);

drop policy if exists pos_soh_no_direct on public.pos_soh;
create policy pos_soh_no_direct
  on public.pos_soh
  for all
  to anon, authenticated
  using (false)
  with check (false);

-- ---------------------------------------------------------------------------
-- Helpers (internal)
-- ---------------------------------------------------------------------------

create or replace function pk_internal.pos_soh_key(p_counter text)
returns text
language sql
immutable
set search_path to ''
as $function$
  select lower(btrim(coalesce(p_counter, '')));
$function$;

create or replace function pk_internal.pos_soh_clean_text(p text)
returns text
language sql
immutable
set search_path to ''
as $function$
  -- Strip leading ASCII/Unicode apostrophes (Excel text prefix), then trim — matches soh-addon.gs
  select btrim(regexp_replace(coalesce(p, ''), '^[''\u2018\u2019]+', ''));
$function$;

create or replace function pk_internal.pos_soh_fmt_imported_at(p timestamptz)
returns text
language sql
stable
set search_path to ''
as $function$
  select to_char(timezone('Asia/Bangkok', coalesce(p, now())), 'YYYY-MM-DD HH24:MI:SS');
$function$;

revoke all on function pk_internal.pos_soh_key(text) from public;
revoke all on function pk_internal.pos_soh_clean_text(text) from public;
revoke all on function pk_internal.pos_soh_fmt_imported_at(timestamptz) from public;

-- ---------------------------------------------------------------------------
-- get_pos_soh(p_counter) → {ok,counter,asOf,rows,skuCount,pcs}
-- ---------------------------------------------------------------------------

create or replace function public.get_pos_soh(p_counter text)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  v_counter text := btrim(coalesce(p_counter, ''));
  v_key text := pk_internal.pos_soh_key(v_counter);
  v_as_of text := '';
  v_rows jsonb;
  v_pcs numeric := 0;
  v_n integer := 0;
begin
  if v_key = '' then
    return jsonb_build_object(
      'ok', false,
      'error', 'counter required',
      'rows', '[]'::jsonb
    );
  end if;

  select coalesce(c.as_of, '')
    into v_as_of
    from public.pos_soh_counters c
   where c.counter_key = v_key;

  select
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'sku', s.sku,
          'barcode', s.barcode,
          'desc', s.descr,
          'qty', s.qty
        )
        order by s.id
      ),
      '[]'::jsonb
    ),
    coalesce(sum(s.qty), 0),
    coalesce(count(*)::integer, 0)
  into v_rows, v_pcs, v_n
  from public.pos_soh s
  where s.counter_key = v_key
    and btrim(s.sku) <> ''
    and s.qty <> 0;

  return jsonb_build_object(
    'ok', true,
    'counter', v_counter,
    'asOf', coalesce(v_as_of, ''),
    'rows', v_rows,
    'skuCount', v_n,
    'pcs', v_pcs
  );
end
$function$;

comment on function public.get_pos_soh(text) is
  'POS SOH get: Apps Script possoh shape {ok,counter,asOf,rows[{sku,barcode,desc,qty}],skuCount,pcs}.';

-- ---------------------------------------------------------------------------
-- list_pos_soh() → {ok,counters:[{counter,asOf,skuCount,pcs}]}
-- ---------------------------------------------------------------------------

create or replace function public.list_pos_soh()
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  v_counters jsonb;
begin
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'counter', c.counter_name,
        'asOf', c.as_of,
        'skuCount', c.sku_count,
        'pcs', c.pcs
      )
      order by c.counter_name
    ),
    '[]'::jsonb
  )
  into v_counters
  from public.pos_soh_counters c
  where c.sku_count > 0;

  return jsonb_build_object('ok', true, 'counters', v_counters);
end
$function$;

comment on function public.list_pos_soh() is
  'POS SOH list: Apps Script possohlist shape {ok,counters:[{counter,asOf,skuCount,pcs}]}.';

-- ---------------------------------------------------------------------------
-- replace_pos_soh(...) — delete+insert one transaction; skip qty=0 / missing SKU
-- ---------------------------------------------------------------------------

create or replace function public.replace_pos_soh(
  p_counter text,
  p_as_of text,
  p_source_file text,
  p_rows jsonb
)
returns jsonb
language plpgsql
volatile
security definer
set search_path to ''
as $function$
declare
  v_counter text := btrim(coalesce(p_counter, ''));
  v_key text := pk_internal.pos_soh_key(v_counter);
  v_as_of text := btrim(coalesce(p_as_of, ''));
  v_source text := btrim(coalesce(p_source_file, ''));
  v_imported_at timestamptz := now();
  v_imported_txt text;
  v_filtered jsonb := '[]'::jsonb;
  v_pcs numeric := 0;
  v_n integer := 0;
begin
  if v_key = '' then
    return jsonb_build_object('ok', false, 'error', 'counter required');
  end if;

  v_imported_txt := pk_internal.pos_soh_fmt_imported_at(v_imported_at);

  -- Remove prior counter + lines (FK cascade). Empty replace ⇒ counter gone from list.
  delete from public.pos_soh_counters where counter_key = v_key;

  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    p_rows := '[]'::jsonb;
  end if;

  -- Filter like soh-addon.gs replacePosSoh: skip empty SKU / non-numeric / qty=0
  select
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'sku', x.sku,
          'barcode', x.barcode,
          'descr', x.descr,
          'qty', x.qty
        )
      ),
      '[]'::jsonb
    ),
    coalesce(sum(x.qty), 0),
    coalesce(count(*)::integer, 0)
  into v_filtered, v_pcs, v_n
  from (
    select
      pk_internal.pos_soh_clean_text(e.elem ->> 'sku') as sku,
      pk_internal.pos_soh_clean_text(e.elem ->> 'barcode') as barcode,
      btrim(coalesce(e.elem ->> 'desc', '')) as descr,
      case
        when nullif(btrim(e.elem ->> 'qty'), '') is null then null
        when btrim(e.elem ->> 'qty') ~ '^[+-]?[0-9]+(\.[0-9]+)?$'
          then btrim(e.elem ->> 'qty')::numeric
        else null
      end as qty
    from jsonb_array_elements(p_rows) as e(elem)
  ) x
  where x.sku <> ''
    and x.qty is not null
    and x.qty <> 0;

  if v_n = 0 then
    return jsonb_build_object(
      'ok', true,
      'counter', v_counter,
      'asOf', v_as_of,
      'skuCount', 0,
      'pcs', 0,
      'importedAt', v_imported_txt
    );
  end if;

  insert into public.pos_soh_counters (
    counter_key, counter_name, as_of, source_file, sku_count, pcs, imported_at
  ) values (
    v_key, v_counter, v_as_of, v_source, v_n, v_pcs, v_imported_at
  );

  insert into public.pos_soh (counter_key, sku, barcode, descr, qty)
  select
    v_key,
    f.elem ->> 'sku',
    coalesce(f.elem ->> 'barcode', ''),
    coalesce(f.elem ->> 'descr', ''),
    (f.elem ->> 'qty')::numeric
  from jsonb_array_elements(v_filtered) as f(elem);

  return jsonb_build_object(
    'ok', true,
    'counter', v_counter,
    'asOf', v_as_of,
    'skuCount', v_n,
    'pcs', v_pcs,
    'importedAt', v_imported_txt
  );
end
$function$;

comment on function public.replace_pos_soh(text, text, text, jsonb) is
  'POS SOH replace: Apps Script replacepossoh — delete+insert one txn; skip empty SKU / qty=0.';

-- ---------------------------------------------------------------------------
-- delete_pos_soh(p_counter) → {ok,counter,deleted}
-- ---------------------------------------------------------------------------

create or replace function public.delete_pos_soh(p_counter text)
returns jsonb
language plpgsql
volatile
security definer
set search_path to ''
as $function$
declare
  v_counter text := btrim(coalesce(p_counter, ''));
  v_key text := pk_internal.pos_soh_key(v_counter);
  v_deleted integer := 0;
begin
  if v_key = '' then
    return jsonb_build_object('ok', false, 'error', 'counter required');
  end if;

  select coalesce(count(*)::integer, 0)
    into v_deleted
    from public.pos_soh
   where counter_key = v_key;

  delete from public.pos_soh_counters where counter_key = v_key;

  return jsonb_build_object(
    'ok', true,
    'counter', v_counter,
    'deleted', v_deleted
  );
end
$function$;

comment on function public.delete_pos_soh(text) is
  'POS SOH delete: Apps Script deletepossoh shape {ok,counter,deleted}.';

-- ---------------------------------------------------------------------------
-- Grants: RPC execute only (no table grants)
-- ---------------------------------------------------------------------------

revoke all on function public.get_pos_soh(text) from public;
revoke all on function public.list_pos_soh() from public;
revoke all on function public.replace_pos_soh(text, text, text, jsonb) from public;
revoke all on function public.delete_pos_soh(text) from public;

grant execute on function public.get_pos_soh(text) to anon, authenticated;
grant execute on function public.list_pos_soh() to anon, authenticated;
grant execute on function public.replace_pos_soh(text, text, text, jsonb) to anon, authenticated;
grant execute on function public.delete_pos_soh(text) to anon, authenticated;
