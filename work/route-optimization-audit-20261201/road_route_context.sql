CREATE OR REPLACE FUNCTION sync_private.road_route_context(p_route uuid, p_seller uuid, p_operator uuid, p_day date, p_mode text, p_stores uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare canonical uuid[]; pins uuid[]; payload jsonb; requested_at timestamptz:=clock_timestamp(); usage_row sync_private.road_route_usage;
begin
 if auth.uid() is null or p_day is distinct from (requested_at at time zone 'America/Mexico_City')::date
  or p_mode not in ('prospector','admin') or p_mode is null
  or not sync_private.is_member(p_operator)
  or not exists(select 1 from public.user_profiles p where p.user_id=auth.uid() and p.is_active and p.deleted_at is null)
  or not exists(select 1 from public.user_profiles p join public.user_operator_memberships m on m.user_id=p.user_id
   where p.user_id=p_seller and p.is_active and p.deleted_at is null and m.operator_id=p_operator and m.active)
  or not exists(select 1 from public.routes r where r.id=p_route and r.owner_operator_id=p_operator and r.is_active and r.deleted_at is null
   and (r.default_seller_id=p_seller or exists(select 1 from public.route_assignments a where a.route_id=r.id and a.user_id=p_seller and a.is_active)
    or (p_mode='prospector' and p_seller=auth.uid() and exists(select 1 from sync_private.route_combinations c
      where c.primary_route_id=r.id and c.seller_id=p_seller and c.operator_id=p_operator and c.work_date=p_day and c.status='confirmed')))) then
  raise exception 'No tienes permiso para calcular esta ruta de hoy.' using errcode='42501'; end if;
 if p_mode='admin' then
  if not sync_private.has_role(array['Administrador','Supervisor']) or not sync_private.can_supervise(p_operator) then
   raise exception 'Se requiere administracion de este operador.' using errcode='42501'; end if;
  select array_agg(rs.store_id order by rs.sequence,rs.id) into canonical from public.route_stores rs
   join public.stores s on s.id=rs.store_id where rs.route_id=p_route and rs.is_active and rs.deleted_at is null
   and s.deleted_at is null and s.owner_operator_id=p_operator;
 else
  if p_seller<>auth.uid() or not sync_private.has_role(array['Prospector'])
   or not sync_private.owns_prospector_route(p_route,p_seller,p_operator) then
   raise exception 'Solo puedes calcular tu propio recorrido.' using errcode='42501'; end if;
  select pinned_store_ids into pins from public.prospector_route_controls where route_id=p_route and seller_id=p_seller;
  if exists(select 1 from public.prospector_route_controls where route_id=p_route and seller_id=p_seller and not can_optimize) then
   raise exception 'Administracion desactivo Optimizar recorrido del dia.' using errcode='42501'; end if;
  select array_agg(d.store_id order by d.ordinal) into canonical from sync_private.prospector_day_stores(p_route,p_seller,p_day) d;
 end if;
 if canonical is null or p_stores is null or cardinality(p_stores) not between 1 and 49 or cardinality(p_stores)<>cardinality(canonical)
  or array_position(p_stores,null) is not null or (select count(distinct id) from unnest(p_stores) id)<>cardinality(canonical)
  or not p_stores @> canonical then
  raise exception 'Cambian las tiendas de hoy. Sincroniza antes de calcular.' using errcode='PT409'; end if;
 if exists(select 1 from public.route_executions e where e.route_id=p_route and e.seller_id=p_seller and e.deleted_at is null
  and e.status='active' and (e.started_at at time zone 'America/Mexico_City')::date<p_day) then
  raise exception 'Finaliza la jornada anterior antes de ordenar.' using errcode='PT409'; end if;
 if (select e.status from public.route_executions e where e.route_id=p_route and e.seller_id=p_seller
  and e.deleted_at is null and (e.started_at at time zone 'America/Mexico_City')::date=p_day
  order by e.started_at desc limit 1)='completed' then
  raise exception 'La ruta de hoy ya termino.' using errcode='PT409'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('storeId',i.id,'kind',coalesce(d.kind,'route'),
  'position',case when l.latitude between -90 and 90 and l.longitude between -180 and 180 then jsonb_build_array(l.latitude,l.longitude) end,
  'due',case when p_mode='prospector' then true else sync_private.route_store_due(s.visit_frequency,
    coalesce(rs.visit_cycle_start_date,s.visit_cycle_start_date,r.first_visit_date),p_day) end,
  'locked',case when v.status='en_curso' then 'current' when v.status is not null then 'completed'
    when i.id=any(coalesce(pins,'{}'::uuid[])) then 'pinned' end) order by i.n),'[]') into payload
 from unnest(p_stores) with ordinality i(id,n) join public.stores s on s.id=i.id and s.owner_operator_id=p_operator
 join public.routes r on r.id=p_route
 left join public.route_stores rs on rs.route_id=p_route and rs.store_id=i.id and rs.is_active and rs.deleted_at is null
 left join lateral(select x.kind from sync_private.prospector_day_stores(p_route,p_seller,p_day) x where p_mode='prospector' and x.store_id=i.id) d on true
 left join lateral(
   select gps.latitude,gps.longitude from (
     select sl.latitude,sl.longitude,0 source,sl.is_primary,sl.id from public.store_locations sl
     where sl.store_id=i.id and sl.deleted_at is null and sl.latitude between -90 and 90 and sl.longitude between -180 and 180
     union all
     select p.latitude,p.longitude,1 source,true,p.id from public.prospects p
     where p_mode='prospector' and d.kind='prospect' and p.store_id=i.id and p.prospectist_user_id=p_seller
       and (p.suggested_route_id=p_route or exists(select 1 from sync_private.route_combinations c
         cross join lateral jsonb_array_elements(c.stops) st cross join lateral jsonb_array_elements(st->'combination_sources') src
         where c.primary_route_id=p_route and c.seller_id=p_seller and c.operator_id=p_operator and c.work_date=p_day and c.status='confirmed'
           and (st->>'store_id')::uuid=p.store_id and src->>'kind'='prospect' and (src->>'route_id')::uuid=p.suggested_route_id)) and p.status='EN_PRUEBA' and p.trial_decision is null and p.deleted_at is null
       and p.latitude between -90 and 90 and p.longitude between -180 and 180
   ) gps order by gps.source,gps.is_primary desc nulls last,gps.id limit 1
 ) l on true
 left join lateral(select vi.status from public.visits vi where vi.seller_id=p_seller and vi.operator_id=p_operator and vi.store_id=i.id
   and vi.deleted_at is null and (vi.status='en_curso' or vi.status in ('cerrada','completada','FINALIZADA')
     and (coalesce(vi.arrival_at,vi.created_at) at time zone 'America/Mexico_City')::date=p_day)
   and not exists(select 1 from public.visits extra where extra.idempotency_key='admin-extra-visit:'||vi.id::text
    and extra.seller_id=vi.seller_id and extra.store_id=vi.store_id and extra.route_id is not distinct from vi.route_id
    and extra.operator_id=vi.operator_id and extra.deleted_at is null and extra.created_at>coalesce(vi.departure_at,vi.created_at))
   order by coalesce(vi.arrival_at,vi.created_at) desc limit 1) v on true;
 if jsonb_array_length(payload)<>cardinality(p_stores) then raise exception 'La ruta contiene paradas duplicadas o no disponibles.' using errcode='PT409'; end if;
 -- A shared quota cannot be bypassed by parallel serverless instances.
 perform pg_advisory_xact_lock(74261903);
 select * into usage_row from sync_private.road_route_usage where actor_id=auth.uid() and work_date=p_day;
 if found and usage_row.last_requested_at>requested_at-interval '30 seconds' then
  raise exception 'Espera 30 segundos antes de volver a calcular.' using errcode='PT429'; end if;
 if coalesce(usage_row.requests,0)>=30 or (select coalesce(sum(requests),0) from sync_private.road_route_usage where work_date=p_day)>=60 then
  raise exception 'Se alcanzo el limite diario de calculos. Se conserva el recorrido confirmado.' using errcode='PT429'; end if;
 insert into sync_private.road_route_usage values(auth.uid(),p_day,1,requested_at)
  on conflict(actor_id,work_date) do update set requests=road_route_usage.requests+1,last_requested_at=excluded.last_requested_at;
 return jsonb_build_object('stops',payload);
end $function$

