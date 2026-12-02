begin;
set local lock_timeout='3s';
set local statement_timeout='20s';
-- One canonical GPS source for the server and prospectist map. No customer or financial data is changed.
do $patch$
declare definition text:=replace(pg_get_functiondef('sync_private.road_route_context(uuid,uuid,uuid,date,text,uuid[])'::regprocedure),chr(13),'');
 old_source text:=$old$left join lateral(select sl.latitude,sl.longitude from public.store_locations sl where sl.store_id=i.id and sl.deleted_at is null
   order by sl.is_primary desc nulls last,sl.id limit 1) l on true$old$;
 new_source text:=$new$left join lateral(
   select gps.latitude,gps.longitude from (
     select sl.latitude,sl.longitude,0 source,sl.is_primary,sl.id from public.store_locations sl
     where sl.store_id=i.id and sl.deleted_at is null and sl.latitude between -90 and 90 and sl.longitude between -180 and 180
     union all
     select p.latitude,p.longitude,1 source,true,p.id from public.prospects p
     where p_mode='prospector' and d.kind='prospect' and p.store_id=i.id and p.prospectist_user_id=p_seller
       and p.suggested_route_id=p_route and p.status='EN_PRUEBA' and p.trial_decision is null and p.deleted_at is null
       and p.latitude between -90 and 90 and p.longitude between -180 and 180
   ) gps order by gps.source,gps.is_primary desc nulls last,gps.id limit 1
 ) l on true$new$;
begin
 if position(old_source in definition)=0 then raise exception 'Road context contract changed; review migration.'; end if;
 execute replace(definition,old_source,new_source);
end $patch$;
commit;
