-- Item Master catalog tables + versioned conditional RPC + service_role write RPCs.
-- DO NOT apply without explicit user approval!
-- Review RLS, anon/authenticated vs service_role grants, and every function before running.
--
-- Scope: stores Active + Whilest Stock Last Item Master rows only (~18k rows, ~2.5 MB JSON).
-- Access model:
--   - RLS enabled on both tables; all direct anon/authenticated table access revoked + denied.
--   - Read RPC public.get_item_master(bigint) granted to anon, authenticated, service_role.
--     Supports conditional p_if_version check (~95 B notModified:true when unchanged).
--   - Write RPCs upsert_item_master_batch and delete_item_master_skus granted to service_role ONLY.
--   - Internal helpers live in pk_internal with public/anon/authenticated revoked.
--   - Version numbers come from monotonic non-cycling public.item_master_version_seq and are bumped
--     automatically on every write batch that changes data AND on every delete (including deleting
--     the table empty), so clients can never get stuck on a stale or recycled version number.

-- ---------------------------------------------------------------------------
-- Tables & monotonic version sequence
-- ---------------------------------------------------------------------------

create sequence if not exists public.item_master_version_seq
  as bigint
  start with 1
  increment by 1
  minvalue 1
  no maxvalue
  no cycle;

revoke all on sequence public.item_master_version_seq from public, anon, authenticated;

create table if not exists public.item_master_meta (
  id smallint primary key default 1 check (id = 1),
  version bigint not null default 0 check (version >= 0),
  row_count integer not null default 0 check (row_count >= 0),
  updated_at timestamptz not null default now(),
  source_note text not null default ''
);

insert into public.item_master_meta (id, version, row_count, updated_at, source_note)
values (1, 0, 0, now(), 'initialized')
on conflict (id) do nothing;

create table if not exists public.item_master (
  sku_key text primary key,               -- upper(btrim(sku))
  sku text not null,                      -- display casing preserved
  brand text not null default '',
  brandline text not null default '',
  descr text not null default '',
  grp text not null default '',
  category text not null default '',
  availability text not null default '',
  ean1 text not null default '',
  ean2 text not null default '',
  ean3 text not null default '',
  updated_at timestamptz not null default now(),
  constraint item_master_sku_key_chk
    check (sku_key = upper(btrim(sku)) and sku_key <> '')
);

comment on table public.item_master_meta is
  'Singleton version/count metadata for Item Master catalog. Access via RPC only.';
comment on table public.item_master is
  'Item Master catalog (Active + Whilest Stock Last only). Access via RPC only; writes service_role only.';

-- ---------------------------------------------------------------------------
-- RLS & table privileges: deny all direct anon/authenticated table access
-- ---------------------------------------------------------------------------

alter table public.item_master_meta enable row level security;
alter table public.item_master enable row level security;

revoke all on table public.item_master_meta from public, anon, authenticated;
revoke all on table public.item_master from public, anon, authenticated;

drop policy if exists item_master_meta_no_direct on public.item_master_meta;
create policy item_master_meta_no_direct
  on public.item_master_meta
  for all
  to anon, authenticated
  using (false)
  with check (false);

drop policy if exists item_master_no_direct on public.item_master;
create policy item_master_no_direct
  on public.item_master
  for all
  to anon, authenticated
  using (false)
  with check (false);

-- ---------------------------------------------------------------------------
-- Internal helpers (pk_internal — revoked from public, anon, authenticated)
-- ---------------------------------------------------------------------------

create or replace function pk_internal.item_master_clean_text(p text)
returns text
language sql
immutable
set search_path to ''
as $function$
  -- Strip leading ASCII/Unicode apostrophes (Excel text prefix), then trim.
  select btrim(regexp_replace(coalesce(p, ''), E'^[''\u2018\u2019]+', ''));
$function$;

create or replace function pk_internal.item_master_fmt_updated(p timestamptz)
returns text
language sql
stable
set search_path to ''
as $function$
  select to_char(timezone('Asia/Bangkok', coalesce(p, now())), 'DD/MM/YYYY HH24:MI');
$function$;

create or replace function pk_internal.item_master_next_version()
returns bigint
language plpgsql
volatile
set search_path to ''
as $function$
declare
  v_seq bigint;
  v_cur bigint;
begin
  select coalesce(max(version), 0) into v_cur from public.item_master_meta;
  v_seq := pg_catalog.nextval('public.item_master_version_seq');
  while v_seq <= v_cur loop
    v_seq := pg_catalog.nextval('public.item_master_version_seq');
  end loop;
  return v_seq;
end;
$function$;

create or replace function pk_internal.item_master_row_json(r public.item_master)
returns jsonb
language sql
immutable
set search_path to ''
as $function$
  -- Compact 7..10 element array matching Apps Script ?api=catalog / unpack(a).
  select case
    when r.ean3 <> '' then jsonb_build_array(r.sku, r.brand, r.brandline, r.descr, r.grp, r.category, r.availability, r.ean1, r.ean2, r.ean3)
    when r.ean2 <> '' then jsonb_build_array(r.sku, r.brand, r.brandline, r.descr, r.grp, r.category, r.availability, r.ean1, r.ean2)
    when r.ean1 <> '' then jsonb_build_array(r.sku, r.brand, r.brandline, r.descr, r.grp, r.category, r.availability, r.ean1)
    else jsonb_build_array(r.sku, r.brand, r.brandline, r.descr, r.grp, r.category, r.availability)
  end;
$function$;

revoke all on function pk_internal.item_master_clean_text(text) from public, anon, authenticated;
revoke all on function pk_internal.item_master_fmt_updated(timestamptz) from public, anon, authenticated;
revoke all on function pk_internal.item_master_next_version() from public, anon, authenticated;
revoke all on function pk_internal.item_master_row_json(public.item_master) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Read RPC: get_item_master(p_if_version)
-- Public read via RPC only (anon, authenticated, service_role).
-- Returns ~95 B notModified:true when client version matches item_master_meta.version.
-- ---------------------------------------------------------------------------

create or replace function public.get_item_master(p_if_version bigint default null)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  v_version bigint := 0;
  v_count integer := 0;
  v_updated_at timestamptz := now();
  v_updated text := '';
  v_rows jsonb;
  v_actual_count integer := 0;
begin
  select m.version, m.row_count, m.updated_at
    into v_version, v_count, v_updated_at
    from public.item_master_meta m
   where m.id = 1;

  v_version := coalesce(v_version, 0);
  v_count := coalesce(v_count, 0);
  v_updated := pk_internal.item_master_fmt_updated(v_updated_at);

  if v_version <= 0 or v_count <= 0 then
    return jsonb_build_object(
      'ok', false,
      'error', 'item_master empty',
      'version', v_version,
      'count', 0,
      'updated', v_updated,
      'rows', '[]'::jsonb
    );
  end if;

  if p_if_version is not null and p_if_version = v_version then
    return jsonb_build_object(
      'ok', true,
      'notModified', true,
      'version', v_version,
      'count', v_count,
      'updated', v_updated
    );
  end if;

  select
    coalesce(
      jsonb_agg(pk_internal.item_master_row_json(m) order by m.sku_key),
      '[]'::jsonb
    ),
    count(*)::integer
    into v_rows, v_actual_count
    from public.item_master m;

  if v_actual_count = 0 then
    return jsonb_build_object(
      'ok', false,
      'error', 'item_master empty',
      'version', v_version,
      'count', 0,
      'updated', v_updated,
      'rows', '[]'::jsonb
    );
  end if;

  return jsonb_build_object(
    'ok', true,
    'notModified', false,
    'version', v_version,
    'count', v_actual_count,
    'updated', v_updated,
    'cols', jsonb_build_array('SKU', 'Brand', 'Brandline', 'Description', 'Group', 'Category', 'Availability', 'EAN1', 'EAN2', 'EAN3'),
    'rows', v_rows
  );
end;
$function$;

comment on function public.get_item_master(bigint) is
  'Read Item Master catalog with optional p_if_version conditional check (~95 B notModified:true).';

revoke all on function public.get_item_master(bigint) from public;
grant execute on function public.get_item_master(bigint) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Write RPC (service_role ONLY): upsert_item_master_batch
-- Accepts array of objects OR 7..10 element arrays (max 5000 rows per call).
-- Always advances monotonic item_master_version_seq when rows are inserted/updated
-- (or when populating from version 0), preventing stale client caches during multi-batch loads.
-- ---------------------------------------------------------------------------

create or replace function public.upsert_item_master_batch(
  p_rows jsonb,
  p_source_note text default ''
)
returns jsonb
language plpgsql
volatile
security definer
set search_path to ''
as $function$
declare
  v_raw_count integer := 0;
  v_valid_count integer := 0;
  v_dedup_count integer := 0;
  v_inserted integer := 0;
  v_updated integer := 0;
  v_unchanged integer := 0;
  v_skipped integer := 0;
  v_total integer := 0;
  v_cur_version bigint := 0;
  v_next_ver bigint := 0;
  v_version bigint := 0;
  v_version_bumped boolean := false;
  v_updated_at timestamptz := now();
  v_note text := left(btrim(coalesce(p_source_note, '')), 200);
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    return jsonb_build_object('ok', false, 'error', 'p_rows must be a JSON array');
  end if;

  v_raw_count := jsonb_array_length(p_rows);
  if v_raw_count > 5000 then
    return jsonb_build_object('ok', false, 'error', 'batch exceeds max 5000 rows');
  end if;

  with parsed as (
    select
      e.ord,
      case
        when jsonb_typeof(e.val) = 'array' then pk_internal.item_master_clean_text(e.val->>0)
        when jsonb_typeof(e.val) = 'object' then pk_internal.item_master_clean_text(e.val->>'sku')
        else ''
      end as sku,
      case
        when jsonb_typeof(e.val) = 'array' then pk_internal.item_master_clean_text(e.val->>1)
        when jsonb_typeof(e.val) = 'object' then pk_internal.item_master_clean_text(e.val->>'brand')
        else ''
      end as brand,
      case
        when jsonb_typeof(e.val) = 'array' then pk_internal.item_master_clean_text(e.val->>2)
        when jsonb_typeof(e.val) = 'object' then pk_internal.item_master_clean_text(coalesce(e.val->>'brandline', e.val->>'line'))
        else ''
      end as brandline,
      case
        when jsonb_typeof(e.val) = 'array' then pk_internal.item_master_clean_text(e.val->>3)
        when jsonb_typeof(e.val) = 'object' then pk_internal.item_master_clean_text(coalesce(e.val->>'desc', e.val->>'descr'))
        else ''
      end as descr,
      case
        when jsonb_typeof(e.val) = 'array' then pk_internal.item_master_clean_text(e.val->>4)
        when jsonb_typeof(e.val) = 'object' then pk_internal.item_master_clean_text(coalesce(e.val->>'group', e.val->>'grp'))
        else ''
      end as grp,
      case
        when jsonb_typeof(e.val) = 'array' then pk_internal.item_master_clean_text(e.val->>5)
        when jsonb_typeof(e.val) = 'object' then pk_internal.item_master_clean_text(coalesce(e.val->>'category', e.val->>'cat'))
        else ''
      end as category,
      case
        when jsonb_typeof(e.val) = 'array' then pk_internal.item_master_clean_text(e.val->>6)
        when jsonb_typeof(e.val) = 'object' then pk_internal.item_master_clean_text(coalesce(e.val->>'availability', e.val->>'av'))
        else ''
      end as availability,
      case
        when jsonb_typeof(e.val) = 'array' then pk_internal.item_master_clean_text(e.val->>7)
        when jsonb_typeof(e.val) = 'object' then pk_internal.item_master_clean_text(e.val->>'ean1')
        else ''
      end as ean1,
      case
        when jsonb_typeof(e.val) = 'array' then pk_internal.item_master_clean_text(e.val->>8)
        when jsonb_typeof(e.val) = 'object' then pk_internal.item_master_clean_text(e.val->>'ean2')
        else ''
      end as ean2,
      case
        when jsonb_typeof(e.val) = 'array' then pk_internal.item_master_clean_text(e.val->>9)
        when jsonb_typeof(e.val) = 'object' then pk_internal.item_master_clean_text(e.val->>'ean3')
        else ''
      end as ean3
    from jsonb_array_elements(p_rows) with ordinality as e(val, ord)
  ),
  valid as (
    select upper(sku) as sku_key, *
      from parsed
     where sku <> ''
  ),
  dedup as (
    select distinct on (sku_key)
      sku_key, sku, brand, brandline, descr, grp, category, availability, ean1, ean2, ean3
      from valid
     order by sku_key, ord desc
  ),
  upserted as (
    insert into public.item_master as im (
      sku_key, sku, brand, brandline, descr, grp, category, availability, ean1, ean2, ean3, updated_at
    )
    select
      d.sku_key, d.sku, d.brand, d.brandline, d.descr, d.grp, d.category, d.availability, d.ean1, d.ean2, d.ean3, pg_catalog.now()
      from dedup d
    on conflict (sku_key) do update
      set sku = excluded.sku,
          brand = excluded.brand,
          brandline = excluded.brandline,
          descr = excluded.descr,
          grp = excluded.grp,
          category = excluded.category,
          availability = excluded.availability,
          ean1 = excluded.ean1,
          ean2 = excluded.ean2,
          ean3 = excluded.ean3,
          updated_at = pg_catalog.now()
    where (im.sku, im.brand, im.brandline, im.descr, im.grp, im.category, im.availability, im.ean1, im.ean2, im.ean3)
          is distinct from
          (excluded.sku, excluded.brand, excluded.brandline, excluded.descr, excluded.grp, excluded.category, excluded.availability, excluded.ean1, excluded.ean2, excluded.ean3)
    returning (xmax = 0) as is_insert
  )
  select
    (select count(*)::integer from valid),
    (select count(*)::integer from dedup),
    coalesce((select count(*)::integer from upserted where is_insert), 0),
    coalesce((select count(*)::integer from upserted where not is_insert), 0)
    into v_valid_count, v_dedup_count, v_inserted, v_updated;

  v_skipped := greatest(0, v_raw_count - v_valid_count);
  v_unchanged := greatest(0, v_dedup_count - v_inserted - v_updated);

  select count(*)::integer into v_total from public.item_master;
  select coalesce(max(m.version), 0) into v_cur_version from public.item_master_meta m where m.id = 1;

  if (v_inserted > 0 or v_updated > 0) or (v_total > 0 and v_cur_version = 0) then
    v_next_ver := pk_internal.item_master_next_version();
    v_version_bumped := true;

    insert into public.item_master_meta as mm (id, version, row_count, updated_at, source_note)
    values (
      1,
      v_next_ver,
      v_total,
      pg_catalog.now(),
      case when v_note <> '' then v_note else 'upsert_item_master_batch' end
    )
    on conflict (id) do update
      set row_count = v_total,
          version = v_next_ver,
          updated_at = pg_catalog.now(),
          source_note = case when v_note <> '' then v_note else mm.source_note end
    returning version, updated_at into v_version, v_updated_at;
  else
    insert into public.item_master_meta as mm (id, version, row_count, updated_at, source_note)
    values (
      1,
      0,
      v_total,
      pg_catalog.now(),
      case when v_note <> '' then v_note else 'upsert_item_master_batch' end
    )
    on conflict (id) do update
      set row_count = v_total
    returning version, updated_at into v_version, v_updated_at;
  end if;

  return jsonb_build_object(
    'ok', true,
    'inserted', v_inserted,
    'updated', v_updated,
    'unchanged', v_unchanged,
    'skipped', v_skipped,
    'totalRows', v_total,
    'version', coalesce(v_version, 0),
    'versionBumped', v_version_bumped,
    'updatedAt', pk_internal.item_master_fmt_updated(v_updated_at)
  );
end;
$function$;

comment on function public.upsert_item_master_batch(jsonb, text) is
  'service_role only: batch upsert into public.item_master (max 5000 rows); monotonically bumps version whenever rows change.';

revoke all on function public.upsert_item_master_batch(jsonb, text) from public, anon, authenticated;
grant execute on function public.upsert_item_master_batch(jsonb, text) to service_role;

-- ---------------------------------------------------------------------------
-- Write RPC (service_role ONLY): delete_item_master_skus
-- Opt-in deletion for explicit Full Sync removals.
-- Always advances monotonic item_master_version_seq when rows are deleted
-- (even if table becomes empty), preventing version reuse after delete + re-seed.
-- ---------------------------------------------------------------------------

create or replace function public.delete_item_master_skus(
  p_skus text[],
  p_source_note text default ''
)
returns jsonb
language plpgsql
volatile
security definer
set search_path to ''
as $function$
declare
  v_keys text[];
  v_deleted integer := 0;
  v_total integer := 0;
  v_next_ver bigint := 0;
  v_version bigint := 0;
  v_updated_at timestamptz := now();
  v_note text := left(btrim(coalesce(p_source_note, '')), 200);
begin
  select array_agg(distinct upper(pk_internal.item_master_clean_text(s)))
    into v_keys
    from unnest(coalesce(p_skus, array[]::text[])) as s
   where pk_internal.item_master_clean_text(s) <> '';

  if v_keys is not null and cardinality(v_keys) > 0 then
    delete from public.item_master
     where sku_key = any(v_keys);
    get diagnostics v_deleted = row_count;
  end if;

  select count(*)::integer into v_total from public.item_master;

  if v_deleted > 0 then
    v_next_ver := pk_internal.item_master_next_version();

    insert into public.item_master_meta as mm (id, version, row_count, updated_at, source_note)
    values (
      1,
      v_next_ver,
      v_total,
      pg_catalog.now(),
      case when v_note <> '' then v_note else 'delete_item_master_skus' end
    )
    on conflict (id) do update
      set row_count = v_total,
          version = v_next_ver,
          updated_at = pg_catalog.now(),
          source_note = case when v_note <> '' then v_note else mm.source_note end
    returning version, updated_at into v_version, v_updated_at;
  else
    select m.version, m.updated_at
      into v_version, v_updated_at
      from public.item_master_meta m
     where m.id = 1;
  end if;

  return jsonb_build_object(
    'ok', true,
    'deleted', v_deleted,
    'totalRows', v_total,
    'version', coalesce(v_version, 0),
    'versionBumped', (v_deleted > 0),
    'updatedAt', pk_internal.item_master_fmt_updated(v_updated_at)
  );
end;
$function$;

comment on function public.delete_item_master_skus(text[], text) is
  'service_role only: opt-in Full Sync deletion of specified sku_keys; monotonically bumps version when rows deleted.';

revoke all on function public.delete_item_master_skus(text[], text) from public, anon, authenticated;
grant execute on function public.delete_item_master_skus(text[], text) to service_role;
