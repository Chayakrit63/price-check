-- Packing 019: Match human-visible short box numbers (PK-YYMMDD-###) in list_boxes search.
-- Keeps full box_no (PK-<TAG>-YYMMDD-###) searchable too, without mangling legacy PK-YYMMDD-###.
-- Preserves STABLE, search_path = '', return JSON shape, and anon/authenticated EXECUTE grants.

create or replace function public.list_boxes(p_q text default ''::text, p_lim integer default 200)
returns jsonb
language plpgsql
stable
set search_path to ''
as $function$
declare
  n integer := least(greatest(coalesce(nullif(p_lim, 0), 200), 1), 1000);
  needle text := lower(pk_internal.s(p_q, 80));
  v_total integer; v_boxes jsonb; v_ship jsonb;
begin
  select count(*) into v_total from public.boxes b
   where b.status <> 'Deleted'
     and (
       needle = ''
       or position(
            needle in lower(
              concat_ws(
                ' ',
                b.box_no,
                regexp_replace(b.box_no, '^PK-[A-Z0-9]{2,12}-([0-9]{6}-[0-9]{3,})$', 'PK-\1', 'i'),
                b.ship_to,
                b.from_counter,
                b.ref_no,
                b.packed_by
              )
            )
          ) > 0
     );

  select coalesce(jsonb_agg(pk_internal.box_json(x.b) order by (x.b).created_at desc, (x.b).box_no desc), '[]'::jsonb)
    into v_boxes
    from (select b from public.boxes b
           where b.status <> 'Deleted'
             and (
               needle = ''
               or position(
                    needle in lower(
                      concat_ws(
                        ' ',
                        b.box_no,
                        regexp_replace(b.box_no, '^PK-[A-Z0-9]{2,12}-([0-9]{6}-[0-9]{3,})$', 'PK-\1', 'i'),
                        b.ship_to,
                        b.from_counter,
                        b.ref_no,
                        b.packed_by
                      )
                    )
                  ) > 0
             )
           order by b.created_at desc, b.box_no desc
           limit n) x;

  select coalesce(jsonb_agg(t.ship_to order by t.created_at desc, t.box_no desc), '[]'::jsonb) into v_ship
    from (select d.ship_to, d.created_at, d.box_no
            from (select distinct on (lower(b.ship_to)) b.ship_to, b.created_at, b.box_no
                    from public.boxes b where b.status <> 'Deleted' and b.ship_to <> ''
                   order by lower(b.ship_to), b.created_at desc, b.box_no desc) d
           order by d.created_at desc, d.box_no desc limit 30) t;

  return jsonb_build_object('ok', true, 'total', v_total, 'boxes', v_boxes, 'shipTos', v_ship);
end
$function$;

revoke all on function public.list_boxes(text, integer) from public;
grant execute on function public.list_boxes(text, integer) to anon, authenticated;
