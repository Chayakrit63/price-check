-- Packing 015: Per-counter daily box numbering (PK-<TAG>-YYMMDD-###)
-- DO NOT apply during active packing hours — review PR first, then apply via
-- Supabase SQL editor or `supabase db push` / Dashboard -> Migrations.
--
-- Goals:
--   1. Each counter starts from 001 independently each Bangkok day (UTC+7 YYMMDD).
--   2. box_no remains globally unique across all counters, including counters that
--      share the same public.counters.code (e.g. CC002-CLOM, CS004-HQAP, CC002-PKET,
--      CC001-HQM, CS004-HQM, CC001-ESTZ, CC002-ZM, CS004-HQAS) and custom/blank
--      from_counter values.
--   3. Full backward compatibility: existing PK-YYMMDD-### boxes are untouched and
--      continue to satisfy boxes_box_no_check and all RPCs.
--   4. Concurrency-safe: per-(day, counter_tag) advisory xact lock + atomic
--      INSERT ... ON CONFLICT DO UPDATE RETURNING on public.pack_counter_day_seq.
--   5. Idempotent: safe to re-run without altering existing tags or sequences.

-- ---------------------------------------------------------------------------
-- 1. Widen public.boxes box_no check constraint (legacy + per-counter format)
-- ---------------------------------------------------------------------------

alter table public.boxes
  drop constraint if exists boxes_box_no_check;

alter table public.boxes
  add constraint boxes_box_no_check
  check (box_no ~ '^PK-([A-Z0-9]{2,12}-)?[0-9]{6}-[0-9]{3,}$');

-- ---------------------------------------------------------------------------
-- 2. Counter tag registry & per-counter daily sequence tables (RLS deny-all)
-- ---------------------------------------------------------------------------

create table if not exists public.pack_counter_tags (
  counter_key text primary key,
  counter_tag text not null unique,
  counter_id bigint,
  counter_name text not null default '',
  created_at timestamptz not null default now(),
  constraint pack_counter_tags_key_chk check (counter_key = lower(btrim(counter_key)) and counter_key <> ''),
  constraint pack_counter_tags_tag_chk check (counter_tag ~ '^[A-Z0-9]{2,12}$')
);

comment on table public.pack_counter_tags is
  'Stable unique short tag per packing counter for PK-<TAG>-YYMMDD-### box numbers. Access via RPC only.';

create table if not exists public.pack_counter_day_seq (
  day text not null,
  counter_tag text not null,
  last_seq integer not null default 0,
  primary key (day, counter_tag),
  constraint pack_counter_day_seq_day_chk check (day ~ '^[0-9]{6}$'),
  constraint pack_counter_day_seq_tag_chk check (counter_tag ~ '^[A-Z0-9]{2,12}$'),
  constraint pack_counter_day_seq_last_chk check (last_seq >= 0)
);

comment on table public.pack_counter_day_seq is
  'Per-counter daily sequence (Asia/Bangkok YYMMDD) for PK-<TAG>-YYMMDD-### box numbers. Access via RPC only.';

alter table public.pack_counter_tags enable row level security;
alter table public.pack_counter_day_seq enable row level security;

revoke all on table public.pack_counter_tags from public, anon, authenticated;
revoke all on table public.pack_counter_day_seq from public, anon, authenticated;

drop policy if exists pack_counter_tags_no_direct on public.pack_counter_tags;
create policy pack_counter_tags_no_direct
  on public.pack_counter_tags
  for all
  to anon, authenticated
  using (false)
  with check (false);

drop policy if exists pack_counter_day_seq_no_direct on public.pack_counter_day_seq;
create policy pack_counter_day_seq_no_direct
  on public.pack_counter_day_seq
  for all
  to anon, authenticated
  using (false)
  with check (false);

-- ---------------------------------------------------------------------------
-- 3. Internal helpers: base tag, stable unique tag resolver, per-counter seq
-- ---------------------------------------------------------------------------

create or replace function pk_internal.counter_base_tag(p_code text)
returns text
language sql
immutable
set search_path to ''
as $function$
  -- Extract short readable base tag from counters.code:
  -- part after the last '-' (or full code if no '-'), uppercase A-Z0-9 only, max 6 chars.
  -- Examples: 'CC002-CLPD' -> 'CLPD', 'CS004-HQPR' -> 'HQPR', '001' -> '001', 'CC002-CLOM' -> 'CLOM'.
  select left(
    regexp_replace(
      upper(
        case
          when position('-' in btrim(coalesce(p_code, ''))) > 0 then
            split_part(
              btrim(coalesce(p_code, '')),
              '-',
              array_length(string_to_array(btrim(coalesce(p_code, '')), '-'), 1)
            )
          else btrim(coalesce(p_code, ''))
        end
      ),
      '[^A-Z0-9]',
      '',
      'g'
    ),
    6
  );
$function$;

create or replace function pk_internal.resolve_counter_tag(p_from text)
returns text
language plpgsql
set search_path to ''
as $function$
declare
  v_from text := pk_internal.s(p_from, 120);
  v_key text := case when v_from = '' then '__gen__' else lower(v_from) end;
  v_tag text;
  v_cid bigint;
  v_code text;
  v_cname text;
  v_code_cnt integer := 0;
  v_dup_cnt integer := 0;
  v_base text;
  v_sep text;
  v_cand text;
  v_try integer := 0;
begin
  -- Fast path: already assigned (no lock needed)
  select t.counter_tag
    into v_tag
    from public.pack_counter_tags t
   where t.counter_key = v_key;
  if v_tag is not null then
    return v_tag;
  end if;

  -- Slow path (first box ever for this counter): serialize tag allocation
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('pktag:alloc'));

  select t.counter_tag
    into v_tag
    from public.pack_counter_tags t
   where t.counter_key = v_key;
  if v_tag is not null then
    return v_tag;
  end if;

  if v_key = '__gen__' then
    v_cand := 'GEN';
    v_cname := '';
  else
    -- 1) Match by counter name (deterministic order by id asc for any legacy dup names)
    select c.id, c.code, c.name
      into v_cid, v_code, v_cname
      from public.counters c
     where lower(btrim(c.name)) = v_key
     order by c.id asc
     limit 1;

    -- 2) If not matched by name, match by code only when code is unique in public.counters
    if v_cid is null then
      select count(*)
        into v_code_cnt
        from public.counters c
       where lower(btrim(c.code)) = v_key;
      if v_code_cnt = 1 then
        select c.id, c.code, c.name
          into v_cid, v_code, v_cname
          from public.counters c
         where lower(btrim(c.code)) = v_key
         limit 1;
        v_key := lower(btrim(v_cname));
        select t.counter_tag
          into v_tag
          from public.pack_counter_tags t
         where t.counter_key = v_key;
        if v_tag is not null then
          return v_tag;
        end if;
      end if;
    end if;

    if v_cid is not null then
      v_base := pk_internal.counter_base_tag(v_code);
      select count(*)
        into v_dup_cnt
        from public.counters c
       where pk_internal.counter_base_tag(c.code) = v_base;

      if length(v_base) >= 2
         and v_dup_cnt = 1
         and not exists (select 1 from public.pack_counter_tags t where t.counter_tag = v_base) then
        v_cand := v_base;
      elsif length(v_base) >= 1 then
        -- Disambiguate shared codes/suffixes with counters.id (insert 'C' if base ends in digit)
        v_sep := case when v_base ~ '[0-9]$' then 'C' else '' end;
        v_cand := left(left(v_base, 5) || v_sep || v_cid::text, 12);
      else
        v_cand := left('C' || v_cid::text, 12);
      end if;
    else
      -- Unlisted / custom from_counter: deterministic 6-char hash tag X<5-HEX>
      v_cand := 'X' || upper(left(pg_catalog.md5(v_key), 5));
      v_cname := v_from;
    end if;
  end if;

  -- Final collision guard against public.pack_counter_tags.counter_tag unique constraint
  v_tag := v_cand;
  while exists (select 1 from public.pack_counter_tags t where t.counter_tag = v_tag) loop
    v_try := v_try + 1;
    v_tag := left(v_cand, 12 - length(v_try::text)) || v_try::text;
  end loop;

  insert into public.pack_counter_tags (counter_key, counter_tag, counter_id, counter_name)
  values (v_key, v_tag, v_cid, coalesce(v_cname, ''))
  on conflict (counter_key) do nothing;

  select t.counter_tag
    into v_tag
    from public.pack_counter_tags t
   where t.counter_key = v_key;

  return v_tag;
end
$function$;

create or replace function pk_internal.next_box_no_for_counter(
  p_from text,
  p_ts timestamptz default now()
)
returns text
language plpgsql
set search_path to ''
as $function$
declare
  d text := to_char(coalesce(p_ts, now()) at time zone 'Asia/Bangkok', 'YYMMDD');
  v_tag text := pk_internal.resolve_counter_tag(p_from);
  n integer;
  v_no text;
begin
  -- Per-(day, counter_tag) advisory lock serializes concurrent New Box calls
  -- at the same counter without blocking other counters.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('pkseq:' || d || ':' || v_tag)
  );

  loop
    insert into public.pack_counter_day_seq (day, counter_tag, last_seq)
    values (d, v_tag, 1)
    on conflict (day, counter_tag)
    do update set last_seq = public.pack_counter_day_seq.last_seq + 1
    returning last_seq into n;

    v_no := 'PK-' || v_tag || '-' || d || '-' || lpad(n::text, 3, '0');
    exit when not exists (select 1 from public.boxes where box_no = v_no);
  end loop;

  return v_no;
end
$function$;

revoke all on function pk_internal.counter_base_tag(text) from public, anon, authenticated;
revoke all on function pk_internal.resolve_counter_tag(text) from public, anon, authenticated;
revoke all on function pk_internal.next_box_no_for_counter(text, timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Pre-allocate stable tags for all existing rows in public.counters
--    (idempotent: already-assigned counter_keys are skipped cleanly)
-- ---------------------------------------------------------------------------

do $$
declare
  r record;
begin
  for r in select id, name from public.counters order by id asc loop
    perform pk_internal.resolve_counter_tag(r.name);
  end loop;
  -- Reserve 'GEN' for blank from_counter
  perform pk_internal.resolve_counter_tag('');
end $$;

-- ---------------------------------------------------------------------------
-- 5. Update public.new_box and public.save_box to use per-counter numbering
-- ---------------------------------------------------------------------------

create or replace function public.new_box(p_info jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_cid text := pk_internal.s(p_info->>'clientId', 60);
  v_from text := pk_internal.s(p_info->>'from', 120);
  b public.boxes;
begin
  if v_cid <> '' then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('pk:' || v_cid));
    select * into b from public.boxes where client_id = v_cid and status <> 'Deleted';
    if b.box_no is not null then
      return jsonb_build_object('ok', true, 'box', pk_internal.box_json(b), 'existed', true);
    end if;
  end if;

  insert into public.boxes (
    box_no, ship_to, from_counter, ref_no, packed_by, note, box_of, box_count, client_id, status, rev
  )
  values (
    pk_internal.next_box_no_for_counter(v_from),
    pk_internal.s(p_info->>'shipTo', 120),
    v_from,
    pk_internal.s(p_info->>'refNo', 80),
    pk_internal.s(p_info->>'packedBy', 60),
    pk_internal.s(p_info->>'note', 500),
    pk_internal.s(p_info->>'boxOf', 20),
    1,
    v_cid,
    'Open',
    0
  )
  returning * into b;

  return jsonb_build_object('ok', true, 'box', pk_internal.box_json(b));
end
$function$;

create or replace function public.save_box(
  p_box jsonb,
  p_expected_rev integer default null::integer,
  p_device_id text default null::text,
  p_save_id text default null::text
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_save_id text := pk_internal.s(p_save_id, 80);
  v_prev jsonb;
  v_no text := upper(pk_internal.s(p_box->>'boxNo', 40));
  v_cid text := pk_internal.s(p_box->>'clientId', 60);
  v_from text := pk_internal.s(p_box->>'from', 120);
  v_n integer; v_total integer; v_maxseq integer; v_count integer;
  v_found public.boxes; v_row public.boxes;
  v_ts numeric; v_created timestamptz; v_res jsonb;
begin
  if p_box is null or jsonb_typeof(p_box) <> 'object' then
    return jsonb_build_object('ok', false, 'error', 'missing box');
  end if;
  if v_save_id <> '' then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('pksave:' || v_save_id));
    select result into v_prev from public.pack_save_ids where save_id = v_save_id;
    if v_prev is not null and (v_prev->>'ok') = 'true' then
      return v_prev || '{"replayed":true}'::jsonb;
    end if;
  end if;

  select count(*), coalesce(sum(qty), 0), coalesce(max(box_seq), 1) into v_n, v_total, v_maxseq
    from pk_internal.clean_lines(p_box->'lines');
  if v_n = 0 then
    return jsonb_build_object('ok', false, 'error', 'กล่องว่าง / Box has no lines');
  end if;
  v_count := greatest(v_maxseq, coalesce(round(pk_internal.num(p_box->>'boxCount'))::integer, 1));

  if v_no <> '' or v_cid <> '' then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('pk:' || coalesce(nullif(v_no, ''), v_cid)));
  end if;
  if v_no <> '' then
    select * into v_found from public.boxes where box_no = v_no for update;
  end if;
  if v_found.box_no is null and v_cid <> '' then
    select * into v_found from public.boxes where client_id = v_cid and status <> 'Deleted' for update;
  end if;
  if v_found.box_no is not null and v_found.status = 'Deleted' then
    return jsonb_build_object('ok', false, 'error', 'กล่องถูกลบแล้ว / Box was deleted');
  end if;

  if v_found.box_no is not null and p_expected_rev is not null and p_expected_rev <> v_found.rev then
    return jsonb_build_object('ok', false, 'error', 'STALE_VERSION', 'rev', v_found.rev, 'expectedRev', p_expected_rev,
      'supportsDelta', true,
      'box', pk_internal.box_json(v_found) || jsonb_build_object('items', pk_internal.items_json(v_found.box_no),
                                                                  'supportsDelta', true, 'peers', '[]'::jsonb));
  end if;

  if v_found.box_no is not null then
    update public.boxes set
      ship_to = pk_internal.s(p_box->>'shipTo', 120), from_counter = v_from,
      ref_no = pk_internal.s(p_box->>'refNo', 80), packed_by = pk_internal.s(p_box->>'packedBy', 60),
      note = pk_internal.s(p_box->>'note', 500), box_of = v_count || ' boxes', box_count = v_count,
      lines = v_n, total_qty = v_total, closed_at = now(),
      status = case when status in ('Closed', 'Edited') then 'Edited' else 'Closed' end,
      client_id = case when client_id <> '' then client_id else v_cid end,
      rev = rev + 1
    where box_no = v_found.box_no
    returning * into v_row;
    delete from public.box_lines where box_no = v_row.box_no;
  else
    v_ts := pk_internal.num(p_box->>'createdTs');
    v_created := case when v_ts > 0 then least(to_timestamp(v_ts / 1000.0), now()) else now() end;
    insert into public.boxes (
      box_no, created_at, closed_at, ship_to, from_counter, ref_no, packed_by, note,
      lines, total_qty, status, box_of, client_id, box_count, rev
    )
    values (
      case
        when v_no ~ '^PK-([A-Z0-9]{2,12}-)?[0-9]{6}-[0-9]{3,}$' then v_no
        else pk_internal.next_box_no_for_counter(v_from)
      end,
      v_created, now(), pk_internal.s(p_box->>'shipTo', 120), v_from,
      pk_internal.s(p_box->>'refNo', 80), pk_internal.s(p_box->>'packedBy', 60), pk_internal.s(p_box->>'note', 500),
      v_n, v_total, 'Closed', v_count || ' boxes', v_cid, v_count, 1
    )
    returning * into v_row;
  end if;

  insert into public.box_lines (box_no, line, sku, ean_scanned, description, brand, qty, flag, box_seq)
  select v_row.box_no, c.ord, c.sku, c.ean, c.descr, c.brand, c.qty, c.flag, c.box_seq
    from pk_internal.clean_lines(p_box->'lines') c;

  v_res := jsonb_build_object('ok', true,
    'box', pk_internal.box_json(v_row) || jsonb_build_object('items', pk_internal.items_json(v_row.box_no), 'supportsDelta', true),
    'rev', v_row.rev, 'supportsDelta', true);
  if v_save_id <> '' then
    delete from public.pack_save_ids where created_at < now() - interval '24 hours';
    insert into public.pack_save_ids (save_id, box_no, result) values (v_save_id, v_row.box_no, v_res)
      on conflict (save_id) do nothing;
  end if;
  return v_res;
end
$function$;

revoke all on function public.new_box(jsonb) from public;
grant execute on function public.new_box(jsonb) to anon, authenticated;

revoke all on function public.save_box(jsonb, integer, text, text) from public;
grant execute on function public.save_box(jsonb, integer, text, text) to anon, authenticated;
