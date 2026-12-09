begin;
set local lock_timeout='3s';
set local statement_timeout='20s';
-- Use the same owned-prospect GPS fallback as road_route_context. This enriches
-- the authorized snapshot only; no store, prospect or location record is changed.
create function sync_private.combination_stop_store(plan sync_private.route_combinations,stop jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare store jsonb; fallback jsonb;
begin
 store:=sync_private.combination_store((stop->>'store_id')::uuid);
 if store is null or store->>'owner_operator_id'<>plan.operator_id::text or stop->>'stop_kind'<>'prospect' then return store; end if;
 if exists(select 1 from public.store_locations l where l.store_id=(stop->>'store_id')::uuid and l.deleted_at is null
  and l.latitude between -90 and 90 and l.longitude between -180 and 180) then return store; end if;
 select jsonb_build_object('id','prospect-gps:'||q.id::text,'latitude',q.latitude,'longitude',q.longitude,'is_primary',true)
 into fallback from public.prospects q where q.store_id=(stop->>'store_id')::uuid and q.prospectist_user_id=plan.seller_id
  and q.status='EN_PRUEBA' and q.trial_decision is null and q.deleted_at is null
  and q.latitude between -90 and 90 and q.longitude between -180 and 180
  and (q.suggested_route_id=plan.primary_route_id or exists(select 1 from jsonb_array_elements(stop->'combination_sources') src
   where src->>'kind'='prospect' and (src->>'route_id')::uuid=q.suggested_route_id)) order by q.id limit 1;
 if fallback is not null then return store||jsonb_build_object('store_locations',jsonb_build_array(fallback)); end if;
 return store;
end; $$;
revoke all on function sync_private.combination_stop_store(sync_private.route_combinations,jsonb) from public,anon,authenticated;
do $patch$
declare definition text:=pg_get_functiondef('sync_private.combination_value(sync_private.route_combinations)'::regprocedure);
 old_part text:=$old$'stores',sync_private.combination_store((x.value->>'store_id')::uuid)$old$;
 new_part text:=$new$'stores',sync_private.combination_stop_store(p,x.value)$new$;
begin
 if position(old_part in definition)=0 then raise exception 'Cambió el contrato del mapa combinado; revisar antes de aplicar.'; end if;
 execute replace(definition,old_part,new_part);
end $patch$;
notify pgrst,'reload schema';
commit;

;
