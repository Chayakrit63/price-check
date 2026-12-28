-- Packing 017: Re-enable per-counter daily box numbering (PK-<TAG>-YYMMDD-###)
-- now that UI PR #116 (APP_VER 20261228b) hides the 4-letter counter tag in staff UI,
-- and seed today's (261228) per-counter sequences for Siam Paragon - Prada (next 006)
-- and Central Chidlom - Prada (next 014 or latest + 1).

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
-- Historical idempotent seed for 261228 only (skipped on DBs without 261228 legacy boxes;
-- never lowers or overwrites an existing higher last_seq on production).
do $seed$
begin
  if exists (select 1 from public.boxes where box_no ~ '^PK-261228-[0-9]+$') then
    -- HQPR (SIAM PARAGON - PRADA): last_seq >= 5 -> next box 006+
    insert into public.pack_counter_day_seq (day, counter_tag, last_seq)
    values ('261228', 'HQPR', 5)
    on conflict (day, counter_tag)
    do update set last_seq = greatest(public.pack_counter_day_seq.last_seq, 5);

    -- CLPD (CENTRAL CHIDLOM - PRADA): last_seq >= greatest(13, max active legacy seq on 261228)
    insert into public.pack_counter_day_seq (day, counter_tag, last_seq)
    values (
      '261228',
      'CLPD',
      greatest(
        13,
        coalesce(
          (select max(substring(box_no from '([0-9]+)$')::integer)
             from public.boxes
            where box_no ~ '^PK-261228-[0-9]+$'
              and from_counter = 'CENTRAL CHIDLOM - PRADA'
              and status <> 'Deleted'),
          0
        )
      )
    )
    on conflict (day, counter_tag)
    do update set last_seq = greatest(public.pack_counter_day_seq.last_seq, excluded.last_seq);
  end if;
end
$seed$;
