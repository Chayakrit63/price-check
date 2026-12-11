-- Phase 2 / PR A: Stock Count tables + RPCs (schema only — no ?count= switch yet).
-- DO NOT apply from the agent — review first, then apply in the Supabase SQL editor
-- or via `supabase db push` / Dashboard → Migrations.
--
-- Client contract (Apps Script still authoritative until PR B):
--   GET  api=sessions | api=session
--   POST newsess | deletesess | appendsclines | replacescoh | setsohgroup
-- Response field names match product-info/index.html consumers exactly.
-- Concurrent phones: append_count_lines uses ON CONFLICT (event_id) DO NOTHING
-- and stays within anon statement_timeout (3s). No Realtime on count_lines.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.sc_day_seq (
  day text primary key,
  last integer not null default 0,
  constraint sc_day_seq_day_chk check (day ~ '^[0-9]{6}$'),
  constraint sc_day_seq_last_chk check (last >= 0)
);

create table if not exists public.count_sessions (
  session_no text primary key,
  created_at timestamptz not null default now(),
  count_date text not null default '',
  counter_code text not null default '',
  counter_name text not null default '',
  counted_by text not null default '',
  status text not null default 'Open',
  client_id text not null default '',
  deleted_at timestamptz null,
  deleted_by text not null default '',
  soh_as_of text not null default '',
  soh_file text not null default '',
  soh_rows integer not null default 0,
  soh_qty numeric not null default 0,
  brands text not null default '',
  count_brands text not null default '',
  line_count integer not null default 0,
  total_counted numeric not null default 0,
  updated_at timestamptz not null default now(),
  constraint count_sessions_no_chk check (session_no ~ '^SC-[0-9]{6}-[0-9]{3,}$'),
  constraint count_sessions_status_chk check (status in ('Open', 'Closed', 'Deleted'))
);

create unique index if not exists count_sessions_client_id_uidx
  on public.count_sessions (client_id)
  where client_id <> '';

create index if not exists count_sessions_created_at_idx
  on public.count_sessions (created_at desc);

create table if not exists public.count_soh (
  session_no text not null references public.count_sessions (session_no) on delete cascade,
  line integer not null,
  sku text not null default '',
  barcode text not null default '',
  brand text not null default '',
  descr text not null default '',
  qty numeric not null default 0,
  avg_cost numeric not null default 0,
  value numeric not null default 0,
  grp text not null default '',
  group_override text not null default '',
  primary key (session_no, line)
);

create index if not exists count_soh_session_sku_idx
  on public.count_soh (session_no, sku);

create table if not exists public.count_lines (
  seq bigint generated always as identity primary key,
  session_no text not null references public.count_sessions (session_no) on delete cascade,
  line integer not null default 0,
  ts text not null default '',
  user_name text not null default '',
  location text not null default '',
  mode text not null default '',
  scanned text not null default '',
  sku text not null default '',
  barcode text not null default '',
  descr text not null default '',
  qty numeric not null default 0,
  flag text not null default '',
  event_id text not null,
  kind text not null default 'count',
  ref_event_id text not null default '',
  constraint count_lines_event_id_uidx unique (event_id),
  constraint count_lines_kind_chk check (kind in ('count', 'void', 'adjust')),
  constraint count_lines_event_id_chk check (btrim(event_id) <> '')
);

create index if not exists count_lines_session_seq_idx
  on public.count_lines (session_no, seq);

comment on table public.count_sessions is
  'Stock Count sessions (Phase 2). Access via RPC only.';
comment on table public.count_soh is
  'Per-session POS SOH snapshot. JSON field "desc"/"group" map from descr/grp.';
comment on table public.count_lines is
  'Append-only count/void/adjust events. event_id unique for multi-phone dedupe.';
comment on table public.sc_day_seq is
  'Daily sequence for SC-YYMMDD-NNN (mirrors pack_day_seq).';

-- ---------------------------------------------------------------------------
-- RLS: enabled; no direct anon/authenticated table privileges
-- ---------------------------------------------------------------------------

alter table public.sc_day_seq enable row level security;
alter table public.count_sessions enable row level security;
alter table public.count_soh enable row level security;
alter table public.count_lines enable row level security;

revoke all on table public.sc_day_seq from public, anon, authenticated;
revoke all on table public.count_sessions from public, anon, authenticated;
revoke all on table public.count_soh from public, anon, authenticated;
revoke all on table public.count_lines from public, anon, authenticated;
revoke all on sequence public.count_lines_seq_seq from public, anon, authenticated;

drop policy if exists sc_day_seq_no_direct on public.sc_day_seq;
create policy sc_day_seq_no_direct on public.sc_day_seq
  for all to anon, authenticated using (false) with check (false);

drop policy if exists count_sessions_no_direct on public.count_sessions;
create policy count_sessions_no_direct on public.count_sessions
  for all to anon, authenticated using (false) with check (false);

drop policy if exists count_soh_no_direct on public.count_soh;
create policy count_soh_no_direct on public.count_soh
  for all to anon, authenticated using (false) with check (false);

drop policy if exists count_lines_no_direct on public.count_lines;
create policy count_lines_no_direct on public.count_lines
  for all to anon, authenticated using (false) with check (false);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function pk_internal.next_sc_session_no(p_ts timestamptz default now())
returns text
language plpgsql
volatile
set search_path to ''
as $function$
declare
  d text := to_char(p_ts at time zone 'Asia/Bangkok', 'YYMMDD');
  n integer;
  v_no text;
begin
  loop
    insert into public.sc_day_seq (day, last) values (d, 1)
      on conflict (day) do update set last = public.sc_day_seq.last + 1
      returning last into n;
    v_no := 'SC-' || d || '-' || lpad(n::text, 3, '0');
    exit when not exists (select 1 from public.count_sessions where session_no = v_no);
  end loop;
  return v_no;
end
$function$;

create or replace function pk_internal.count_brands_text(p jsonb)
returns text
language sql
immutable
set search_path to ''
as $function$
  select case
    when p is null then ''
    when jsonb_typeof(p) = 'array' then (
      select coalesce(string_agg(pk_internal.s(value #>> '{}', 80), ', ' order by ordinality), '')
        from jsonb_array_elements(p) with ordinality
    )
    when jsonb_typeof(p) = 'string' then pk_internal.s(p #>> '{}', 2000)
    else pk_internal.s(p::text, 2000)
  end;
$function$;

create or replace function pk_internal.count_session_json(s public.count_sessions)
returns jsonb
language sql
stable
set search_path to ''
as $function$
  select jsonb_build_object(
    'sessionNo', s.session_no,
    'counterCode', s.counter_code,
    'counterName', s.counter_name,
    'countDate', s.count_date,
    'countedBy', s.counted_by,
    'status', s.status,
    'clientId', s.client_id,
    'sohAsOf', s.soh_as_of,
    'sohFile', s.soh_file,
    'sohRows', s.soh_rows,
    'sohQty', s.soh_qty,
    'brands', s.brands,
    'countBrands', s.count_brands,
    'lineCount', s.line_count,
    'totalCounted', s.total_counted,
    'created', pk_internal.fmt_bkk(s.created_at),
    'createdAt', pk_internal.fmt_bkk(s.created_at),
    'updated', pk_internal.fmt_bkk(s.updated_at),
    'updatedAt', pk_internal.fmt_bkk(s.updated_at),
    'deletedAt', case when s.deleted_at is null then '' else pk_internal.fmt_bkk(s.deleted_at) end,
    'deletedBy', s.deleted_by
  );
$function$;

create or replace function pk_internal.count_soh_json(r public.count_soh)
returns jsonb
language sql
stable
set search_path to ''
as $function$
  select jsonb_build_object(
    'sku', r.sku,
    'barcode', r.barcode,
    'brand', r.brand,
    'desc', r.descr,
    'qty', r.qty,
    'avgCost', r.avg_cost,
    'value', r.value,
    'line', r.line,
    'group', r.grp,
    'groupOverride', r.group_override
  );
$function$;

create or replace function pk_internal.count_line_json(r public.count_lines)
returns jsonb
language sql
stable
set search_path to ''
as $function$
  select jsonb_build_object(
    'seq', r.seq,
    'line', r.line,
    'eventId', r.event_id,
    'kind', r.kind,
    'refEventId', r.ref_event_id,
    'ts', r.ts,
    'user', r.user_name,
    'location', r.location,
    'mode', r.mode,
    'scanned', r.scanned,
    'sku', r.sku,
    'barcode', r.barcode,
    'desc', r.descr,
    'qty', r.qty,
    'flag', r.flag
  );
$function$;

revoke all on function pk_internal.next_sc_session_no(timestamptz) from public;
revoke all on function pk_internal.count_brands_text(jsonb) from public;
revoke all on function pk_internal.count_session_json(public.count_sessions) from public;
revoke all on function pk_internal.count_soh_json(public.count_soh) from public;
revoke all on function pk_internal.count_line_json(public.count_lines) from public;

-- ---------------------------------------------------------------------------
-- list_sessions
-- ---------------------------------------------------------------------------

create or replace function public.list_sessions(
  p_q text default '',
  p_limit integer default 80
)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  v_q text := lower(pk_internal.s(p_q, 120));
  v_lim integer := least(greatest(coalesce(p_limit, 80), 1), 200);
  v_sessions jsonb;
begin
  select coalesce(
    jsonb_agg(pk_internal.count_session_json(s) order by s.created_at desc),
    '[]'::jsonb
  )
  into v_sessions
  from (
    select *
      from public.count_sessions c
     where c.deleted_at is null
       and c.status <> 'Deleted'
       and (
         v_q = ''
         or position(v_q in lower(c.session_no)) > 0
         or position(v_q in lower(c.counter_code)) > 0
         or position(v_q in lower(c.counter_name)) > 0
         or position(v_q in lower(c.counted_by)) > 0
         or position(v_q in lower(c.count_date)) > 0
       )
     order by c.created_at desc
     limit v_lim
  ) s;

  return jsonb_build_object('ok', true, 'sessions', v_sessions);
end
$function$;

-- ---------------------------------------------------------------------------
-- get_session / get_session_lines / count_lines_since
-- ---------------------------------------------------------------------------

create or replace function public.get_session(p_no text)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  v_no text := upper(pk_internal.s(p_no, 40));
  v_sess public.count_sessions%rowtype;
  v_soh jsonb;
  v_lines jsonb;
begin
  if v_no = '' then
    return jsonb_build_object('ok', false, 'error', 'session required');
  end if;

  select * into v_sess
    from public.count_sessions
   where session_no = v_no;

  if not found or v_sess.deleted_at is not null or v_sess.status = 'Deleted' then
    return jsonb_build_object('ok', false, 'error', 'not found');
  end if;

  select coalesce(jsonb_agg(pk_internal.count_soh_json(r) order by r.line), '[]'::jsonb)
    into v_soh
    from public.count_soh r
   where r.session_no = v_no;

  select coalesce(jsonb_agg(pk_internal.count_line_json(r) order by r.seq), '[]'::jsonb)
    into v_lines
    from (
      select * from public.count_lines
       where session_no = v_no
       order by seq
       limit 50000
    ) r;

  return jsonb_build_object(
    'ok', true,
    'session', pk_internal.count_session_json(v_sess),
    'soh', v_soh,
    'lines', v_lines
  );
end
$function$;

create or replace function public.get_session_lines(
  p_no text,
  p_after_seq bigint default 0,
  p_lim integer default 5000
)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  v_no text := upper(pk_internal.s(p_no, 40));
  v_after bigint := greatest(coalesce(p_after_seq, 0), 0);
  v_lim integer := least(greatest(coalesce(p_lim, 5000), 1), 20000);
  v_lines jsonb;
  v_last bigint := v_after;
begin
  if v_no = '' then
    return jsonb_build_object('ok', false, 'error', 'session required', 'lines', '[]'::jsonb);
  end if;
  if not exists (
    select 1 from public.count_sessions
     where session_no = v_no and deleted_at is null and status <> 'Deleted'
  ) then
    return jsonb_build_object('ok', false, 'error', 'not found', 'lines', '[]'::jsonb);
  end if;

  select coalesce(jsonb_agg(pk_internal.count_line_json(r) order by r.seq), '[]'::jsonb),
         coalesce(max(r.seq), v_after)
    into v_lines, v_last
    from (
      select * from public.count_lines
       where session_no = v_no and seq > v_after
       order by seq
       limit v_lim
    ) r;

  return jsonb_build_object(
    'ok', true,
    'sessionNo', v_no,
    'afterSeq', v_after,
    'lastSeq', v_last,
    'lines', v_lines
  );
end
$function$;

create or replace function public.count_lines_since(
  p_session text,
  p_after_seq bigint default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $function$
begin
  -- Alias of get_session_lines with a default page size tuned for 15–20s poll.
  return public.get_session_lines(p_session, p_after_seq, 2000);
end
$function$;

-- ---------------------------------------------------------------------------
-- new_session
-- ---------------------------------------------------------------------------

create or replace function public.new_session(p_session jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path to ''
as $function$
declare
  v_code text;
  v_name text;
  v_date text;
  v_by text;
  v_client text;
  v_existing public.count_sessions%rowtype;
  v_no text;
  v_row public.count_sessions%rowtype;
begin
  p_session := coalesce(p_session, '{}'::jsonb);
  v_code := pk_internal.s(coalesce(p_session ->> 'counterCode', ''), 40);
  v_name := pk_internal.s(coalesce(p_session ->> 'counterName', ''), 200);
  v_date := pk_internal.s(coalesce(p_session ->> 'countDate', ''), 32);
  v_by := pk_internal.s(coalesce(p_session ->> 'countedBy', ''), 80);
  v_client := pk_internal.s(coalesce(p_session ->> 'clientId', ''), 80);

  if v_code = '' and v_name = '' then
    return jsonb_build_object('ok', false, 'error', 'counter required');
  end if;
  if v_by = '' then
    return jsonb_build_object('ok', false, 'error', 'countedBy required');
  end if;

  if v_client <> '' then
    select * into v_existing
      from public.count_sessions
     where client_id = v_client
     limit 1;
    if found then
      return jsonb_build_object('ok', true, 'session', pk_internal.count_session_json(v_existing));
    end if;
  end if;

  v_no := pk_internal.next_sc_session_no(now());
  insert into public.count_sessions (
    session_no, count_date, counter_code, counter_name, counted_by, status, client_id
  ) values (
    v_no, v_date, v_code, v_name, v_by, 'Open', v_client
  )
  returning * into v_row;

  return jsonb_build_object('ok', true, 'session', pk_internal.count_session_json(v_row));
end
$function$;

-- ---------------------------------------------------------------------------
-- delete_session (soft)
-- ---------------------------------------------------------------------------

create or replace function public.delete_session(
  p_no text,
  p_deleted_by text default ''
)
returns jsonb
language plpgsql
volatile
security definer
set search_path to ''
as $function$
declare
  v_no text := upper(pk_internal.s(p_no, 40));
  v_by text := pk_internal.s(p_deleted_by, 80);
  v_row public.count_sessions%rowtype;
begin
  if v_no = '' then
    return jsonb_build_object('ok', false, 'error', 'session required');
  end if;

  update public.count_sessions
     set status = 'Deleted',
         deleted_at = coalesce(deleted_at, now()),
         deleted_by = case when deleted_by = '' then v_by else deleted_by end,
         updated_at = now()
   where session_no = v_no
   returning * into v_row;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'not found');
  end if;

  return jsonb_build_object('ok', true, 'sessionNo', v_no, 'session', pk_internal.count_session_json(v_row));
end
$function$;

-- ---------------------------------------------------------------------------
-- append_count_lines (multi-phone safe)
-- ---------------------------------------------------------------------------

create or replace function public.append_count_lines(
  p_session_no text,
  p_lines jsonb
)
returns jsonb
language plpgsql
volatile
security definer
set search_path to ''
as $function$
declare
  v_no text := upper(pk_internal.s(p_session_no, 40));
  v_sess public.count_sessions%rowtype;
  v_n integer := 0;
  v_qty numeric := 0;
begin
  if v_no = '' then
    return jsonb_build_object('ok', false, 'error', 'session required');
  end if;

  select * into v_sess
    from public.count_sessions
   where session_no = v_no
   for update;

  if not found or v_sess.deleted_at is not null or v_sess.status = 'Deleted' then
    return jsonb_build_object('ok', false, 'error', 'not found');
  end if;

  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then
    p_lines := '[]'::jsonb;
  end if;
  if jsonb_array_length(p_lines) > 500 then
    return jsonb_build_object('ok', false, 'error', 'too many lines');
  end if;

  with src as (
    select
      pk_internal.s(e.elem ->> 'eventId', 80) as event_id,
      case
        when lower(pk_internal.s(e.elem ->> 'kind', 16)) in ('count', 'void', 'adjust')
          then lower(pk_internal.s(e.elem ->> 'kind', 16))
        else 'count'
      end as kind,
      pk_internal.s(coalesce(e.elem ->> 'refEventId', ''), 80) as ref_event_id,
      pk_internal.s(coalesce(e.elem ->> 'ts', ''), 40) as ts,
      pk_internal.s(coalesce(e.elem ->> 'user', ''), 80) as user_name,
      pk_internal.s(coalesce(e.elem ->> 'location', ''), 80) as location,
      pk_internal.s(coalesce(e.elem ->> 'mode', ''), 24) as mode,
      pk_internal.s(coalesce(e.elem ->> 'scanned', ''), 120) as scanned,
      pk_internal.s(coalesce(e.elem ->> 'sku', ''), 80) as sku,
      pk_internal.s(coalesce(e.elem ->> 'barcode', ''), 80) as barcode,
      pk_internal.s(coalesce(e.elem ->> 'desc', ''), 240) as descr,
      case
        when nullif(btrim(e.elem ->> 'qty'), '') is null then 0::numeric
        when btrim(e.elem ->> 'qty') ~ '^[+-]?[0-9]+(\.[0-9]+)?$'
          then btrim(e.elem ->> 'qty')::numeric
        else 0::numeric
      end as qty,
      pk_internal.s(coalesce(e.elem ->> 'flag', ''), 40) as flag,
      coalesce(nullif((e.elem ->> 'line'), '')::integer, 0) as line
    from jsonb_array_elements(p_lines) with ordinality as e(elem, ord)
  ),
  ins as (
    insert into public.count_lines (
      session_no, line, ts, user_name, location, mode, scanned, sku, barcode, descr, qty, flag,
      event_id, kind, ref_event_id
    )
    select
      v_no, s.line, s.ts, s.user_name, s.location, s.mode, s.scanned, s.sku, s.barcode, s.descr, s.qty, s.flag,
      s.event_id, s.kind, s.ref_event_id
    from src s
    where s.event_id <> ''
    on conflict (event_id) do nothing
    returning qty
  )
  select coalesce(count(*)::integer, 0), coalesce(sum(qty), 0)
    into v_n, v_qty
    from ins;

  if v_n > 0 then
    update public.count_sessions
       set line_count = line_count + v_n,
           total_counted = total_counted + v_qty,
           updated_at = now()
     where session_no = v_no
     returning * into v_sess;
  end if;

  return jsonb_build_object(
    'ok', true,
    'inserted', v_n,
    'session', pk_internal.count_session_json(v_sess)
  );
end
$function$;

-- ---------------------------------------------------------------------------
-- replace_count_soh
-- ---------------------------------------------------------------------------

create or replace function public.replace_count_soh(
  p_session_no text,
  p_soh_file text default '',
  p_soh_as_of text default '',
  p_brands jsonb default '[]'::jsonb,
  p_count_brands jsonb default '[]'::jsonb,
  p_rows jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
volatile
security definer
set search_path to ''
as $function$
declare
  v_no text := upper(pk_internal.s(p_session_no, 40));
  v_sess public.count_sessions%rowtype;
  v_n integer := 0;
  v_qty numeric := 0;
  v_brands text;
  v_count_brands text;
begin
  if v_no = '' then
    return jsonb_build_object('ok', false, 'error', 'session required');
  end if;

  select * into v_sess
    from public.count_sessions
   where session_no = v_no
   for update;

  if not found or v_sess.deleted_at is not null or v_sess.status = 'Deleted' then
    return jsonb_build_object('ok', false, 'error', 'not found');
  end if;

  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    p_rows := '[]'::jsonb;
  end if;
  if jsonb_array_length(p_rows) > 30000 then
    return jsonb_build_object('ok', false, 'error', 'too many soh rows');
  end if;

  v_brands := pk_internal.count_brands_text(p_brands);
  v_count_brands := pk_internal.count_brands_text(p_count_brands);

  delete from public.count_soh where session_no = v_no;

  insert into public.count_soh (
    session_no, line, sku, barcode, brand, descr, qty, avg_cost, value, grp, group_override
  )
  select
    v_no,
    coalesce(
      nullif((e.elem ->> 'line'), '')::integer,
      (row_number() over ())::integer
    ),
    pk_internal.s(coalesce(e.elem ->> 'sku', ''), 80),
    pk_internal.s(coalesce(e.elem ->> 'barcode', ''), 80),
    pk_internal.s(coalesce(e.elem ->> 'brand', ''), 80),
    pk_internal.s(coalesce(e.elem ->> 'desc', ''), 240),
    case
      when nullif(btrim(e.elem ->> 'qty'), '') is null then 0::numeric
      when btrim(e.elem ->> 'qty') ~ '^[+-]?[0-9]+(\.[0-9]+)?$'
        then btrim(e.elem ->> 'qty')::numeric
      else 0::numeric
    end,
    case
      when nullif(btrim(e.elem ->> 'avgCost'), '') is null then 0::numeric
      when btrim(e.elem ->> 'avgCost') ~ '^[+-]?[0-9]+(\.[0-9]+)?$'
        then btrim(e.elem ->> 'avgCost')::numeric
      else 0::numeric
    end,
    case
      when nullif(btrim(e.elem ->> 'value'), '') is null then 0::numeric
      when btrim(e.elem ->> 'value') ~ '^[+-]?[0-9]+(\.[0-9]+)?$'
        then btrim(e.elem ->> 'value')::numeric
      else 0::numeric
    end,
    pk_internal.s(coalesce(e.elem ->> 'group', ''), 40),
    pk_internal.s(coalesce(e.elem ->> 'groupOverride', ''), 40)
  from jsonb_array_elements(p_rows) with ordinality as e(elem, ord)
  where pk_internal.s(coalesce(e.elem ->> 'sku', ''), 80) <> '';

  select count(*)::integer, coalesce(sum(qty), 0)
    into v_n, v_qty
    from public.count_soh
   where session_no = v_no;

  update public.count_sessions
     set soh_file = pk_internal.s(p_soh_file, 200),
         soh_as_of = pk_internal.s(p_soh_as_of, 80),
         brands = v_brands,
         count_brands = v_count_brands,
         soh_rows = v_n,
         soh_qty = v_qty,
         updated_at = now()
   where session_no = v_no
   returning * into v_sess;

  return jsonb_build_object(
    'ok', true,
    'session', pk_internal.count_session_json(v_sess)
  );
end
$function$;

-- ---------------------------------------------------------------------------
-- set_soh_group
-- ---------------------------------------------------------------------------

create or replace function public.set_soh_group(
  p_session_no text,
  p_sku text,
  p_group_override text default ''
)
returns jsonb
language plpgsql
volatile
security definer
set search_path to ''
as $function$
declare
  v_no text := upper(pk_internal.s(p_session_no, 40));
  v_sku text := pk_internal.s(p_sku, 80);
  v_ov text := pk_internal.s(p_group_override, 40);
  v_n integer := 0;
begin
  if v_no = '' then
    return jsonb_build_object('ok', false, 'error', 'session required');
  end if;
  if v_sku = '' then
    return jsonb_build_object('ok', false, 'error', 'sku required');
  end if;
  if not exists (
    select 1 from public.count_sessions
     where session_no = v_no and deleted_at is null and status <> 'Deleted'
  ) then
    return jsonb_build_object('ok', false, 'error', 'not found');
  end if;

  update public.count_soh
     set group_override = v_ov
   where session_no = v_no and sku = v_sku;
  get diagnostics v_n = row_count;

  update public.count_sessions set updated_at = now() where session_no = v_no;

  return jsonb_build_object('ok', true, 'updated', v_n);
end
$function$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke all on function public.list_sessions(text, integer) from public;
revoke all on function public.get_session(text) from public;
revoke all on function public.get_session_lines(text, bigint, integer) from public;
revoke all on function public.count_lines_since(text, bigint) from public;
revoke all on function public.new_session(jsonb) from public;
revoke all on function public.delete_session(text, text) from public;
revoke all on function public.append_count_lines(text, jsonb) from public;
revoke all on function public.replace_count_soh(text, text, text, jsonb, jsonb, jsonb) from public;
revoke all on function public.set_soh_group(text, text, text) from public;

grant execute on function public.list_sessions(text, integer) to anon, authenticated;
grant execute on function public.get_session(text) to anon, authenticated;
grant execute on function public.get_session_lines(text, bigint, integer) to anon, authenticated;
grant execute on function public.count_lines_since(text, bigint) to anon, authenticated;
grant execute on function public.new_session(jsonb) to anon, authenticated;
grant execute on function public.delete_session(text, text) to anon, authenticated;
grant execute on function public.append_count_lines(text, jsonb) to anon, authenticated;
grant execute on function public.replace_count_soh(text, text, text, jsonb, jsonb, jsonb) to anon, authenticated;
grant execute on function public.set_soh_group(text, text, text) to anon, authenticated;
