-- Keep the complete existing function and its ACLs; change only the GPS query alias.
do $repair$
declare definition text; original text;
begin
 select pg_get_functiondef('sync_private.denue_action(uuid,text,jsonb)'::regprocedure) into original;
 if position('public.store_locations route_location on route_location.store_id=s.id' in original)>0 then return;end if;
 if position('public.store_locations l on l.store_id=s.id and l.deleted_at is null' in original)=0 then raise exception 'Unexpected DENUE origin query; review before replacing.';end if;
 definition=replace(original,'jsonb_build_array(l.latitude,l.longitude) into origin','jsonb_build_array(route_location.latitude,route_location.longitude) into origin');
 definition=replace(definition,'public.store_locations l on l.store_id=s.id and l.deleted_at is null','public.store_locations route_location on route_location.store_id=s.id and route_location.deleted_at is null');
 definition=replace(definition,'order by rs.sequence,l.is_primary desc,l.id limit 1','order by rs.sequence,route_location.is_primary desc,route_location.id limit 1');
 if definition=original or position('jsonb_build_array(l.latitude,l.longitude) into origin' in definition)>0 then raise exception 'DENUE alias patch incomplete.';end if;
 execute definition;
end $repair$;
