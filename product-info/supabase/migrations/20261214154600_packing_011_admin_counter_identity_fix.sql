-- Fix admin_upsert_counter INSERT: counters.id is GENERATED ALWAYS AS IDENTITY — do not supply id on insert.
-- Resync sequence after insert-without-id (already applied on production).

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
    insert into public.counters (code, name, pinned, pin_order, hidden, updated_at)
    values (
      v_code,
      v_name,
      coalesce(p_pinned, false),
      p_pin_order,
      coalesce(p_hidden, false),
      pg_catalog.now()
    )
    returning * into v_row;
    -- counters.id is GENERATED ALWAYS AS IDENTITY: let Postgres assign it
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

select pg_catalog.setval(
  pg_catalog.pg_get_serial_sequence('public.counters', 'id'),
  (select coalesce(max(id), 1) from public.counters),
  true
);