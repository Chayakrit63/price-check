-- Packing 018: Skip sequence numbers already used by the same counter's
-- legacy PK-YYMMDD-### boxes on the same day so display numbers never repeat
-- within a counter (e.g. Siam Paragon - Prada skips 014..016 -> 017 after 013).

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
  v_from_key text := lower(btrim(coalesce(p_from, '')));
  n integer;
  v_no text;
  v_legacy text;
begin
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
    v_legacy := 'PK-' || d || '-' || lpad(n::text, 3, '0');
    exit when not exists (select 1 from public.boxes where box_no = v_no)
          and not exists (
            select 1 from public.boxes
             where box_no = v_legacy
               and lower(btrim(from_counter)) = v_from_key
          );
  end loop;

  return v_no;
end
$function$;

revoke all on function pk_internal.next_box_no_for_counter(text, timestamptz) from public, anon, authenticated;
