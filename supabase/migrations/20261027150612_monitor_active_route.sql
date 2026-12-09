begin;
create or replace function public.operational_monitor_snapshot(p_actor_id uuid)
returns jsonb language plpgsql stable security invoker
set search_path='' set row_security=on set timezone='UTC' as $$
declare snapshot jsonb; workers jsonb; health jsonb; result jsonb; shared_orders jsonb;
begin
  if p_actor_id is distinct from auth.uid() or not coalesce(sync_private.has_role(array['Administrador','Supervisor']),false) then
    raise exception using errcode='42501',message='No autorizado para consultar monitoreo.';
  end if;
  select coalesce(jsonb_agg(w order by w->>'name',w->>'id'),'[]'::jsonb) into workers from (
    select jsonb_build_object('id',p.user_id,'name',coalesce(nullif(p.display_name,''),nullif(p.full_name,''),'Sin nombre'),
      'roles',(select jsonb_agg(distinct r.name order by r.name) from public.user_roles ur join public.roles r on r.id=ur.role_id
        where ur.user_id=p.user_id and ur.deleted_at is null and r.deleted_at is null and r.name in ('Vendedor','Prospector'))) w
    from public.user_profiles p where p.is_active and p.deleted_at is null
      and exists(select 1 from public.user_roles ur join public.roles r on r.id=ur.role_id where ur.user_id=p.user_id
        and ur.deleted_at is null and r.deleted_at is null and r.name in ('Vendedor','Prospector'))
      and exists(select 1 from public.user_operator_memberships m join public.operators o on o.id=m.operator_id and o.active
        where m.user_id=p.user_id and m.active and sync_private.is_member(m.operator_id))
  ) eligible;
  if jsonb_array_length(workers)>5000 then raise exception using errcode='54000',message='El equipo excede el limite de consulta completa.'; end if;
  snapshot:=public.pull_sync_delta('[]'::jsonb,true,false);
  health:=public.list_sync_device_health();
  select coalesce(jsonb_agg(entry order by entry->>'table',entry->>'id'),'[]'::jsonb) into shared_orders from (
    select jsonb_build_object('table','prospector_day_itineraries','id',p.route_id::text||':'||p.seller_id::text||':'||p.work_date::text,
      'row',to_jsonb(p)||jsonb_build_object('id',p.route_id::text||':'||p.seller_id::text||':'||p.work_date::text)) entry
    from public.prospector_day_itineraries p
    where p.work_date=((snapshot->>'snapshotAt')::timestamptz at time zone 'America/Mexico_City')::date
      and sync_private.is_member(p.operator_id) and sync_private.can_supervise(p.operator_id)
      and exists(select 1 from jsonb_array_elements(workers) w where w->>'id'=p.seller_id::text)
    union all
    select jsonb_build_object('table','route_daily_orders','id',p.route_id::text||':'||p.seller_id::text||':'||p.work_date::text,
      'row',to_jsonb(p)||jsonb_build_object('id',p.route_id::text||':'||p.seller_id::text||':'||p.work_date::text))
    from public.route_daily_orders p
    where p.work_date=((snapshot->>'snapshotAt')::timestamptz at time zone 'America/Mexico_City')::date
      and sync_private.is_member(p.operator_id) and sync_private.can_supervise(p.operator_id)
      and exists(select 1 from jsonb_array_elements(workers) w where w->>'id'=p.seller_id::text)
  ) ordered;

  -- Active fixed routes may have no historical route_assignments row.
  with active_routes as materialized (
    select r.* from public.routes r where r.deleted_at is null
      and sync_private.is_member(r.owner_operator_id) and sync_private.can_supervise(r.owner_operator_id)
      and exists(select 1 from jsonb_array_elements(snapshot->'changes') e
        where e->>'table' in ('seller_journeys','route_executions')
          and e->'row'->>'status'='active' and e->'row'->>'route_id'=r.id::text
          and nullif(e->'row'->>'deleted_at','') is null
          and (nullif(e->'row'->>'operator_id','') is null or e->'row'->>'operator_id'=r.owner_operator_id::text)
          and ((e->'row'->>'started_at')::timestamptz at time zone 'America/Mexico_City')::date
            =((snapshot->>'snapshotAt')::timestamptz at time zone 'America/Mexico_City')::date
          and exists(select 1 from jsonb_array_elements(workers) w where w->>'id'=e->'row'->>'seller_id'))
  ), active_stops as materialized (
    select rs.* from public.route_stores rs join active_routes r on r.id=rs.route_id
      where rs.deleted_at is null and rs.is_active
  ), catalog as (
    select 'routes' as tab,r.id,to_jsonb(r) as row_data from active_routes r
    union all select 'route_stores',rs.id,to_jsonb(rs) from active_stops rs
    union all select 'stores',s.id,to_jsonb(s)||jsonb_build_object('store_locations',
      (select coalesce(jsonb_agg(to_jsonb(l)),'[]'::jsonb) from public.store_locations l where l.store_id=s.id and l.deleted_at is null))
      from public.stores s where s.deleted_at is null and exists(select 1 from active_stops rs where rs.store_id=s.id)
  )
  select shared_orders||coalesce(jsonb_agg(jsonb_build_object('table',c.tab,'id',c.id::text,'row',c.row_data)
    order by c.tab,c.id),'[]'::jsonb) into shared_orders
    from catalog c where not exists(select 1 from jsonb_array_elements(snapshot->'changes') e
      where e->>'table'=c.tab and e->>'id'=c.id::text);

  select jsonb_build_object('protocol',1,'complete',true,'routePlanningProtocol',1,'userId',auth.uid(),'snapshotAt',snapshot->'snapshotAt','workers',workers,
    'rows',coalesce(jsonb_agg(e order by e->>'table',e->>'id'),'[]'::jsonb)||shared_orders,
    'devices',coalesce((select jsonb_agg(d) from jsonb_array_elements(health->'devices') d where exists(
      select 1 from jsonb_array_elements(workers) w where w->>'id'=d->>'user_id')),'[]'::jsonb)) into result
    from jsonb_array_elements(snapshot->'changes') e
    where e->>'table' in ('products','stores','route_assignments','route_stores','prospects',
      'sales','sale_items','payments','visits','seller_journeys','route_executions','movements',
      'seller_loads','seller_load_items','route_closures','route_receptions','route_reception_items');
  if jsonb_array_length(result->'rows')>50000 or octet_length(result::text)>20000000 then
    raise exception using errcode='54000',message='Monitoreo excede el limite; no se enviaran datos incompletos.';
  end if;
  return result;
end $$;
revoke all on function public.operational_monitor_snapshot(uuid) from public,anon;
grant execute on function public.operational_monitor_snapshot(uuid) to authenticated;
notify pgrst,'reload schema';
commit;


