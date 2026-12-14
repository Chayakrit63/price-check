-- Batch column on Stock Count SOH + lines; optional `batch` key in JSON RPC payloads.
-- DO NOT apply from the agent — review first, then apply in Supabase SQL editor / db push.

alter table public.count_soh
  add column if not exists batch text null;

alter table public.count_lines
  add column if not exists batch text null;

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
    'groupOverride', r.group_override,
    'batch', r.batch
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
    'flag', r.flag,
    'batch', r.batch
  );
$function$;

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
      coalesce(nullif((e.elem ->> 'line'), '')::integer, 0) as line,
      nullif(
        upper(pk_internal.s(coalesce(e.elem ->> 'batch', ''), 80)),
        ''
      ) as batch
    from jsonb_array_elements(p_lines) with ordinality as e(elem, ord)
  ),
  ins as (
    insert into public.count_lines (
      session_no, line, ts, user_name, location, mode, scanned, sku, barcode, descr, qty, flag,
      event_id, kind, ref_event_id, batch
    )
    select
      v_no, s.line, s.ts, s.user_name, s.location, s.mode, s.scanned, s.sku, s.barcode, s.descr, s.qty, s.flag,
      s.event_id, s.kind, s.ref_event_id, s.batch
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
    session_no, line, sku, barcode, brand, descr, qty, avg_cost, value, grp, group_override, batch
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
    pk_internal.s(coalesce(e.elem ->> 'groupOverride', ''), 40),
    nullif(
      upper(pk_internal.s(coalesce(e.elem ->> 'batch', ''), 80)),
      ''
    )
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