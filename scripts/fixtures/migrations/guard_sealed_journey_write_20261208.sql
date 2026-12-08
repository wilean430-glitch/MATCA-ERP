CREATE OR REPLACE FUNCTION sync_private.guard_sealed_journey_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
 SET lock_timeout TO '3s'
AS $function$
declare row_data jsonb; seller uuid; occurred timestamptz; linked_visit uuid; old_seller uuid; new_seller uuid;
begin
  if tg_op='UPDATE' and to_jsonb(new)-array['updated_at','sync_status'] = to_jsonb(old)-array['updated_at','sync_status'] then return new; end if;
  -- Lock both identities in deterministic order for reassignment attempts.
  if tg_op<>'INSERT' then old_seller:=(to_jsonb(old)->>'seller_id')::uuid; end if;
  if tg_op<>'DELETE' then new_seller:=(to_jsonb(new)->>'seller_id')::uuid; end if;
  for seller in select distinct x from unnest(array[old_seller,new_seller]) x where x is not null order by x loop
    perform pg_advisory_xact_lock(hashtextextended(seller::text,471));
  end loop;
  for row_data in select value from jsonb_array_elements(case when tg_op='INSERT' then jsonb_build_array(to_jsonb(new))
      when tg_op='DELETE' then jsonb_build_array(to_jsonb(old)) else jsonb_build_array(to_jsonb(old),to_jsonb(new)) end) loop
    seller:=null; occurred:=null; linked_visit:=null;
    if tg_table_name='seller_journeys' then seller:=(row_data->>'seller_id')::uuid; occurred:=(row_data->>'started_at')::timestamptz;
    elsif tg_table_name='visits' then seller:=(row_data->>'seller_id')::uuid; occurred:=coalesce((row_data->>'arrival_at')::timestamptz,(row_data->>'created_at')::timestamptz);
    elsif tg_table_name='sales' then seller:=(row_data->>'seller_id')::uuid; occurred:=coalesce((row_data->>'sold_at')::timestamptz,(row_data->>'created_at')::timestamptz);
    elsif tg_table_name='payments' then seller:=(row_data->>'seller_id')::uuid; occurred:=coalesce((row_data->>'paid_at')::timestamptz,(row_data->>'created_at')::timestamptz);
    elsif tg_table_name='movements' then seller:=(row_data->>'seller_id')::uuid; occurred:=(row_data->>'created_at')::timestamptz; linked_visit:=(row_data->>'visit_id')::uuid; elsif tg_table_name='sale_items' then select s.seller_id,coalesce(s.sold_at,s.created_at) into seller,occurred from public.sales s where s.id=(row_data->>'sale_id')::uuid;
    elsif tg_table_name='change_items' then select h.visit_id into linked_visit from public.change_headers h where h.id=(row_data->>'change_id')::uuid;
    else linked_visit:=(row_data->>'visit_id')::uuid; end if;
    if linked_visit is not null then select v.seller_id,coalesce(v.arrival_at,v.created_at) into seller,occurred from public.visits v where v.id=linked_visit; end if;
    if seller is null then continue; end if;
    perform pg_advisory_xact_lock(hashtextextended(seller::text,471));
    if tg_table_name='seller_journeys' and exists(select 1 from public.route_closures c
      where c.journey_id=(row_data->>'id')::uuid and c.sync_manifest is not null) then
      raise exception 'La jornada ya tiene manifiesto; no se puede cambiar su periodo ni identidad.' using errcode='PT409';
    end if;
    -- RECOVERED_JOURNEY_HISTORY: never rewrite an administrative recovery with a stale client packet.
    if exists(select 1 from public.journey_historical_recoveries r where r.seller_id=seller
      and occurred between (r.summary->>'startedAt')::timestamptz and coalesce(r.original_finished_at,r.administrative_finished_at)) then
      raise exception 'Esta jornada tiene recuperacion historica. Sus registros requieren revision; no se modificaron.' using errcode='PT409';
    end if;
    if exists(select 1 from public.route_closures c where c.seller_id=seller and c.daily_closure_status='closed'
      and c.daily_closure_snapshot->'serverSeal'->>'contract'='journey-v1' and occurred between c.started_at and c.closed_at) then
      raise exception 'La jornada ya tiene liquidacion verificada. Requiere conciliacion; no se modificaron sus movimientos.' using errcode='PT409';
    end if;
  end loop;
  if tg_op='DELETE' then return old; end if; return new;
end $function$
;
