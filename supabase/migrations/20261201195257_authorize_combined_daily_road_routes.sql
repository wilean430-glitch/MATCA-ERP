begin;
set local lock_timeout='3s';
set local statement_timeout='20s';
-- Recognize the already authorized daily plan; never create a permanent assignment.
do $patch$
declare definition text:=replace(pg_get_functiondef('sync_private.road_route_context(uuid,uuid,uuid,date,text,uuid[])'::regprocedure),chr(13),'');
old_permission text:=$old$and (r.default_seller_id=p_seller or exists(select 1 from public.route_assignments a where a.route_id=r.id and a.user_id=p_seller and a.is_active))) then$old$;
new_permission text:=$new$and (r.default_seller_id=p_seller or exists(select 1 from public.route_assignments a where a.route_id=r.id and a.user_id=p_seller and a.is_active)
    or (p_mode='prospector' and p_seller=auth.uid() and exists(select 1 from sync_private.route_combinations c
      where c.primary_route_id=r.id and c.seller_id=p_seller and c.operator_id=p_operator and c.work_date=p_day and c.status='confirmed')))) then$new$;
old_gps text:=$old$and p.suggested_route_id=p_route and p.status='EN_PRUEBA'$old$;
new_gps text:=$new$and (p.suggested_route_id=p_route or exists(select 1 from sync_private.route_combinations c
         cross join lateral jsonb_array_elements(c.stops) st cross join lateral jsonb_array_elements(st->'combination_sources') src
         where c.primary_route_id=p_route and c.seller_id=p_seller and c.operator_id=p_operator and c.work_date=p_day and c.status='confirmed'
           and (st->>'store_id')::uuid=p.store_id and src->>'kind'='prospect' and (src->>'route_id')::uuid=p.suggested_route_id)) and p.status='EN_PRUEBA'$new$;
begin
 if position(old_permission in definition)=0 or position(old_gps in definition)=0 then
  raise exception 'El contrato del cálculo por calles cambió; revisar antes de aplicar.';
 end if;
 definition:=replace(definition,old_permission,new_permission);
 definition:=replace(definition,old_gps,new_gps);
 execute definition;
end $patch$;
notify pgrst,'reload schema';
commit;

;
