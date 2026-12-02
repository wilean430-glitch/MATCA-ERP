begin;

-- Read-only monitoring shares the proven complete/RLS-scoped pull, but never
-- projects it into the operator's financial caches or the phone's outbox.
create function public.operational_monitor_snapshot(p_actor_id uuid)
returns jsonb language plpgsql stable security invoker
set search_path = '' set row_security = on set timezone = 'UTC'
as $function$
declare
  snapshot jsonb;
  workers jsonb;
  health jsonb;
  result jsonb;
begin
  if p_actor_id is distinct from auth.uid() or not coalesce(
    sync_private.has_role(array['Administrador','Supervisor']),false) then
    raise exception using errcode='42501',message='No autorizado para consultar monitoreo.';
  end if;

  select coalesce(jsonb_agg(w order by w->>'name',w->>'id'),'[]'::jsonb) into workers
  from (
    select jsonb_build_object('id',p.user_id,
      'name',coalesce(nullif(p.display_name,''),nullif(p.full_name,''),'Sin nombre'),
      'roles',(select jsonb_agg(distinct r.name order by r.name)
        from public.user_roles ur join public.roles r on r.id=ur.role_id
        where ur.user_id=p.user_id and ur.deleted_at is null and r.deleted_at is null
          and r.name in ('Vendedor','Prospector'))) w
    from public.user_profiles p
    where p.is_active and p.deleted_at is null
      and exists(select 1 from public.user_roles ur join public.roles r on r.id=ur.role_id
        where ur.user_id=p.user_id and ur.deleted_at is null and r.deleted_at is null
          and r.name in ('Vendedor','Prospector'))
      and exists(select 1 from public.user_operator_memberships m
        join public.operators o on o.id=m.operator_id and o.active
        where m.user_id=p.user_id and m.active and sync_private.is_member(m.operator_id))
  ) eligible;
  if jsonb_array_length(workers)>5000 then
    raise exception using errcode='54000',message='El equipo excede el limite de consulta completa.';
  end if;

  snapshot := public.pull_sync_delta('[]'::jsonb,true,false);
  health := public.list_sync_device_health();
  select jsonb_build_object('protocol',1,'complete',true,'userId',auth.uid(),
    'snapshotAt',snapshot->'snapshotAt','workers',workers,
    'rows',coalesce(jsonb_agg(e order by e->>'table',e->>'id'),'[]'::jsonb),
    'devices',coalesce((select jsonb_agg(d) from jsonb_array_elements(health->'devices') d
      where exists(select 1 from jsonb_array_elements(workers) w where w->>'id'=d->>'user_id')),'[]'::jsonb))
    into result
  from jsonb_array_elements(snapshot->'changes') e
  where e->>'table' in ('products','stores','route_assignments','route_stores',
    'sales','sale_items','payments','visits','seller_journeys','route_executions',
    'movements','seller_loads','seller_load_items','route_closures',
    'route_receptions','route_reception_items');
  if octet_length(result::text)>20000000 then
    raise exception using errcode='54000',message='Monitoreo excede el limite; no se enviaran datos incompletos.';
  end if;
  return result;
end;
$function$;
revoke all on function public.operational_monitor_snapshot(uuid) from public,anon;
grant execute on function public.operational_monitor_snapshot(uuid) to authenticated;
comment on function public.operational_monitor_snapshot(uuid) is
  'Complete read-only operational snapshot for active Admin/Supervisor within common active operators. STABLE: all nested reads use the calling statement snapshot.';
commit;
