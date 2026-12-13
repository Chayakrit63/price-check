-- Admin counter manager: PIN-verified SECURITY DEFINER RPCs (no direct writes on public.counters).
-- Apply in Supabase SQL editor or via supabase db push after review.
-- Set owner PIN once (SQL editor as postgres / service_role):
--   select public.set_admin_pin('your-secret-pin');

-- ---------------------------------------------------------------------------
-- Secrets (PIN hash only — never store plaintext in DB)
-- ---------------------------------------------------------------------------

create table if not exists public.app_admin_secrets (
  key text primary key,
  secret_hash text not null,
  updated_at timestamptz not null default now()
);

alter table public.app_admin_secrets enable row level security;

revoke all on table public.app_admin_secrets from public, anon, authenticated;

comment on table public.app_admin_secrets is
  'App admin credentials (bcrypt hashes). No default rows — fails closed until set_admin_pin.';

-- ---------------------------------------------------------------------------
-- PIN helpers (not callable by anon/authenticated)
-- ---------------------------------------------------------------------------

create or replace function public.set_admin_pin(p_pin text)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_pin text := btrim(coalesce(p_pin, ''));
  v_hash text;
begin
  if v_pin = '' then
    raise exception 'PIN required';
  end if;
  v_hash := extensions.crypt(v_pin, extensions.gen_salt('bf', 10));
  insert into public.app_admin_secrets as s (key, secret_hash, updated_at)
  values ('counter_admin_pin', v_hash, pg_catalog.now())
  on conflict (key) do update
    set secret_hash = excluded.secret_hash,
        updated_at = excluded.updated_at;
end;
$function$;

revoke all on function public.set_admin_pin(text) from public, anon, authenticated;
grant execute on function public.set_admin_pin(text) to service_role;

create or replace function public._verify_admin_pin(p_pin text)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_hash text;
  v_pin text := coalesce(p_pin, '');
begin
  select s.secret_hash
    into v_hash
    from public.app_admin_secrets s
   where s.key = 'counter_admin_pin';

  if v_hash is null or btrim(v_hash) = '' then
    return 'not_configured';
  end if;

  if btrim(v_pin) = '' then
    perform pg_catalog.pg_sleep(0.35);
    return 'invalid';
  end if;

  if extensions.crypt(v_pin, v_hash) is distinct from v_hash then
    perform pg_catalog.pg_sleep(0.35);
    return 'invalid';
  end if;

  return 'ok';
end;
$function$;

revoke all on function public._verify_admin_pin(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Shared counter usage predicates (old identity: code + name)
-- ---------------------------------------------------------------------------

create or replace function public._admin_counter_box_count(p_code text, p_name text)
returns integer
language sql
stable
security definer
set search_path = ''
as $function$
  select count(*)::integer
    from public.boxes b
   where lower(btrim(b.from_counter)) = lower(btrim(coalesce(p_name, '')))
      or lower(btrim(b.ship_to)) = lower(btrim(coalesce(p_name, '')))
      or (
        btrim(coalesce(p_code, '')) <> ''
        and (
          lower(btrim(b.from_counter)) = lower(btrim(p_code))
          or lower(btrim(b.ship_to)) = lower(btrim(p_code))
        )
      );
$function$;

create or replace function public._admin_counter_session_count(p_code text, p_name text)
returns integer
language sql
stable
security definer
set search_path = ''
as $function$
  select count(*)::integer
    from public.count_sessions cs
   where lower(btrim(cs.counter_name)) = lower(btrim(coalesce(p_name, '')))
      or (
        btrim(coalesce(p_code, '')) <> ''
        and lower(btrim(cs.counter_code)) = lower(btrim(p_code))
      );
$function$;

create or replace function public._admin_counter_soh_count(p_name text)
returns integer
language sql
stable
security definer
set search_path = ''
as $function$
  select count(*)::integer
    from public.pos_soh_counters ps
   where ps.counter_key = lower(btrim(coalesce(p_name, '')));
$function$;

revoke all on function public._admin_counter_box_count(text, text) from public, anon, authenticated;
revoke all on function public._admin_counter_session_count(text, text) from public, anon, authenticated;
revoke all on function public._admin_counter_soh_count(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Admin RPCs (execute: anon + authenticated; PIN in RPC args only)
-- ---------------------------------------------------------------------------

create or replace function public.admin_verify_pin(p_pin text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_st text := public._verify_admin_pin(p_pin);
begin
  if v_st = 'ok' then
    return jsonb_build_object('ok', true);
  end if;
  if v_st = 'not_configured' then
    return jsonb_build_object('ok', false, 'error', 'Admin passcode not configured');
  end if;
  return jsonb_build_object('ok', false, 'error', 'รหัส Admin ไม่ถูกต้อง · Invalid passcode');
end;
$function$;

create or replace function public.admin_list_counters(p_pin text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_st text := public._verify_admin_pin(p_pin);
  v_rows jsonb;
begin
  if v_st = 'not_configured' then
    return jsonb_build_object('ok', false, 'error', 'Admin passcode not configured');
  end if;
  if v_st <> 'ok' then
    return jsonb_build_object('ok', false, 'error', 'รหัส Admin ไม่ถูกต้อง · Invalid passcode');
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', c.id,
        'code', c.code,
        'name', c.name,
        'pinned', coalesce(c.pinned, false),
        'pin_order', c.pin_order,
        'hidden', coalesce(c.hidden, false),
        'updated_at', c.updated_at,
        'boxCount', public._admin_counter_box_count(c.code, c.name),
        'sessionCount', public._admin_counter_session_count(c.code, c.name),
        'sohCount', public._admin_counter_soh_count(c.name)
      )
      order by coalesce(c.pinned, false) desc,
               coalesce(c.pin_order, 999999),
               lower(btrim(c.name))
    ),
    '[]'::jsonb
  )
  into v_rows
  from public.counters c;

  return jsonb_build_object('ok', true, 'counters', v_rows);
end;
$function$;

create or replace function public.admin_upsert_counter(
  p_pin text,
  p_id bigint default null,
  p_code text default '',
  p_name text default '',
  p_pinned boolean default false,
  p_pin_order integer default null,
  p_hidden boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_st text := public._verify_admin_pin(p_pin);
  v_code text := btrim(coalesce(p_code, ''));
  v_name text := btrim(coalesce(p_name, ''));
  v_row public.counters%rowtype;
  v_old public.counters%rowtype;
  v_seq text;
  v_new_id bigint;
  v_box integer;
  v_sess integer;
  v_soh integer;
begin
  if v_st = 'not_configured' then
    return jsonb_build_object('ok', false, 'error', 'Admin passcode not configured');
  end if;
  if v_st <> 'ok' then
    return jsonb_build_object('ok', false, 'error', 'รหัส Admin ไม่ถูกต้อง · Invalid passcode');
  end if;

  if v_name = '' or v_code = '' then
    return jsonb_build_object('ok', false, 'error', 'ต้องระบุรหัสและชื่อเคาน์เตอร์ · Code and name required');
  end if;

  lock table public.counters in exclusive mode;

  if p_id is not null then
    select * into v_old from public.counters c where c.id = p_id;
    if not found then
      return jsonb_build_object('ok', false, 'error', 'Counter not found');
    end if;

    if lower(btrim(coalesce(v_old.code, ''))) <> lower(v_code)
       or lower(btrim(coalesce(v_old.name, ''))) <> lower(v_name) then
      v_box := public._admin_counter_box_count(v_old.code, v_old.name);
      v_sess := public._admin_counter_session_count(v_old.code, v_old.name);
      v_soh := public._admin_counter_soh_count(v_old.name);
      if v_box + v_sess + v_soh > 0 then
        return jsonb_build_object(
          'ok', false,
          'inUse', true,
          'error',
          'เคาน์เตอร์นี้มีประวัติกล่อง/นับสต็อก/SOH อยู่ จึงเปลี่ยนรหัสหรือชื่อไม่ได้ (ยังปักหมุด ลำดับ หรือซ่อนได้)'
        );
      end if;
    end if;
  end if;

  if exists (
    select 1
      from public.counters c
     where lower(btrim(c.name)) = lower(v_name)
       and (p_id is null or c.id <> p_id)
  ) then
    return jsonb_build_object('ok', false, 'error', 'ชื่อเคาน์เตอร์ซ้ำ · Duplicate counter name');
  end if;

  if p_id is null then
    v_seq := pg_catalog.pg_get_serial_sequence('public.counters', 'id');
    if v_seq is not null then
      insert into public.counters (id, code, name, pinned, pin_order, hidden, updated_at)
      values (
        pg_catalog.nextval(v_seq::regclass),
        v_code,
        v_name,
        coalesce(p_pinned, false),
        p_pin_order,
        coalesce(p_hidden, false),
        pg_catalog.now()
      )
      returning * into v_row;
    else
      select coalesce(max(c.id), 0) + 1 into v_new_id from public.counters c;
      insert into public.counters (id, code, name, pinned, pin_order, hidden, updated_at)
      values (
        v_new_id,
        v_code,
        v_name,
        coalesce(p_pinned, false),
        p_pin_order,
        coalesce(p_hidden, false),
        pg_catalog.now()
      )
      returning * into v_row;
    end if;
  else
    update public.counters c
       set code = v_code,
           name = v_name,
           pinned = coalesce(p_pinned, false),
           pin_order = p_pin_order,
           hidden = coalesce(p_hidden, false),
           updated_at = pg_catalog.now()
     where c.id = p_id
     returning * into v_row;
  end if;

  return jsonb_build_object(
    'ok', true,
    'counter', jsonb_build_object(
      'id', v_row.id,
      'code', v_row.code,
      'name', v_row.name,
      'pinned', coalesce(v_row.pinned, false),
      'pin_order', v_row.pin_order,
      'hidden', coalesce(v_row.hidden, false),
      'updated_at', v_row.updated_at
    )
  );
end;
$function$;

create or replace function public.admin_delete_counter(p_pin text, p_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_st text := public._verify_admin_pin(p_pin);
  v_row public.counters%rowtype;
  v_box integer := 0;
  v_sess integer := 0;
  v_soh integer := 0;
begin
  if v_st = 'not_configured' then
    return jsonb_build_object('ok', false, 'error', 'Admin passcode not configured');
  end if;
  if v_st <> 'ok' then
    return jsonb_build_object('ok', false, 'error', 'รหัส Admin ไม่ถูกต้อง · Invalid passcode');
  end if;

  select * into v_row from public.counters c where c.id = p_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Counter not found');
  end if;

  v_box := public._admin_counter_box_count(v_row.code, v_row.name);
  v_sess := public._admin_counter_session_count(v_row.code, v_row.name);
  v_soh := public._admin_counter_soh_count(v_row.name);

  if v_box + v_sess + v_soh > 0 then
    return jsonb_build_object(
      'ok', false,
      'inUse', true,
      'error',
      'เคาน์เตอร์นี้มีข้อมูลกล่อง/นับสต็อก/SOH อยู่ — แนะนำให้กดซ่อน (Hide) แทนการลบ'
    );
  end if;

  delete from public.counters c where c.id = p_id;

  return jsonb_build_object('ok', true, 'id', p_id);
end;
$function$;

revoke all on function public.admin_verify_pin(text) from public;
revoke all on function public.admin_list_counters(text) from public;
revoke all on function public.admin_upsert_counter(text, bigint, text, text, boolean, integer, boolean) from public;
revoke all on function public.admin_delete_counter(text, bigint) from public;

grant execute on function public.admin_verify_pin(text) to anon, authenticated;
grant execute on function public.admin_list_counters(text) to anon, authenticated;
grant execute on function public.admin_upsert_counter(text, bigint, text, text, boolean, integer, boolean) to anon, authenticated;
grant execute on function public.admin_delete_counter(text, bigint) to anon, authenticated;

comment on function public.admin_list_counters(text) is
  'Admin: list counters with box/session/SOH usage counts (PIN required).';
comment on function public.admin_upsert_counter(text, bigint, text, text, boolean, integer, boolean) is
  'Admin: insert/update counter row (PIN required; no direct table writes for clients).';
comment on function public.admin_delete_counter(text, bigint) is
  'Admin: delete counter if unused in boxes, count_sessions, pos_soh_counters.';