begin;
create table sync_private.road_route_usage (
 actor_id uuid not null, work_date date not null, requests integer not null check(requests>0),
 last_requested_at timestamptz not null, primary key(actor_id,work_date)
);
alter table sync_private.road_route_usage enable row level security;
revoke all on sync_private.road_route_usage from public,anon,authenticated;

create function sync_private.road_route_context(p_route uuid,p_seller uuid,p_operator uuid,p_day date,p_mode text,p_stores uuid[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare canonical uuid[]; pins uuid[]; payload jsonb; requested_at timestamptz:=clock_timestamp(); usage_row sync_private.road_route_usage;
begin
 if auth.uid() is null or p_day is distinct from (requested_at at time zone 'America/Mexico_City')::date
  or p_mode not in ('prospector','admin') or p_mode is null
  or not sync_private.is_member(p_operator)
  or not exists(select 1 from public.user_profiles p where p.user_id=auth.uid() and p.is_active and p.deleted_at is null)
  or not exists(select 1 from public.user_profiles p join public.user_operator_memberships m on m.user_id=p.user_id
   where p.user_id=p_seller and p.is_active and p.deleted_at is null and m.operator_id=p_operator and m.active)
  or not exists(select 1 from public.routes r where r.id=p_route and r.owner_operator_id=p_operator and r.is_active and r.deleted_at is null
   and (r.default_seller_id=p_seller or exists(select 1 from public.route_assignments a where a.route_id=r.id and a.user_id=p_seller and a.is_active))) then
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
 left join lateral(select sl.latitude,sl.longitude from public.store_locations sl where sl.store_id=i.id and sl.deleted_at is null
   order by sl.is_primary desc nulls last,sl.id limit 1) l on true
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
end $$;
revoke all on function sync_private.road_route_context(uuid,uuid,uuid,date,text,uuid[]) from public,anon;
grant execute on function sync_private.road_route_context(uuid,uuid,uuid,date,text,uuid[]) to authenticated;
create function public.road_route_context(p_route uuid,p_seller uuid,p_operator uuid,p_day date,p_mode text,p_stores uuid[])
returns jsonb language sql security invoker set search_path='' as $$
 select sync_private.road_route_context(p_route,p_seller,p_operator,p_day,p_mode,p_stores)
$$;
revoke all on function public.road_route_context(uuid,uuid,uuid,date,text,uuid[]) from public,anon;
grant execute on function public.road_route_context(uuid,uuid,uuid,date,text,uuid[]) to authenticated;
alter table public.prospector_day_itineraries add column road_geometry jsonb;
create function sync_private.guard_road_geometry() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if new.road_geometry is null then return new; end if;
 if octet_length(new.road_geometry::text)>1000000
  or new.road_geometry->>'provider' is distinct from 'openrouteservice'
  or new.road_geometry->>'routeId' is distinct from new.route_id::text
  or new.road_geometry->>'sellerId' is distinct from new.seller_id::text
  or new.road_geometry->>'operatorId' is distinct from new.operator_id::text
  or new.road_geometry->>'workDate' is distinct from new.work_date::text
  or new.road_geometry->>'mode' is distinct from 'prospector'
  or new.road_geometry->'storeIds' is distinct from to_jsonb(new.store_ids)
  or jsonb_typeof(new.road_geometry->'segments') is distinct from 'array' then
  raise exception 'El trazado no coincide con el recorrido confirmado.' using errcode='23514'; end if;
 if exists(select 1 from jsonb_array_elements(new.road_geometry->'segments') s
  where s->>'fromStoreId' is null or not (s->>'fromStoreId')=any(new.store_ids::text[])
    or not (s->>'toStoreId')=any(new.store_ids::text[])) then
  raise exception 'No se comparte el GPS de salida ni tramos ajenos a la ruta.' using errcode='23514'; end if;
 return new;
end $$;
revoke all on function sync_private.guard_road_geometry() from public,anon,authenticated;
create trigger guard_road_geometry before insert or update on public.prospector_day_itineraries
 for each row execute function sync_private.guard_road_geometry();
create or replace function sync_private.guard_prospector_itinerary()
returns trigger language plpgsql security invoker set search_path='' set lock_timeout='3s' as $$
declare canonical uuid[]; baseline uuid[]; pins uuid[]; locked_id uuid; expected_kind text; seen_prospect boolean:=false;
  day_start timestamptz; item record; previous_rank integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(new.route_id::text,527));
  if auth.uid() is null or new.seller_id<>auth.uid() or not sync_private.has_role(array['Prospector'])
    or not sync_private.is_member(new.operator_id)
    or not sync_private.owns_prospector_route(new.route_id,new.seller_id,new.operator_id) then
    raise exception 'No tienes permiso para ordenar esta ruta.' using errcode='42501';
  end if;
  select pinned_store_ids into pins from public.prospector_route_controls where route_id=new.route_id and seller_id=new.seller_id and can_optimize;
  if not found and exists(select 1 from public.prospector_route_controls where route_id=new.route_id and seller_id=new.seller_id) then
    raise exception 'Administracion desactivo Optimizar recorrido del dia.' using errcode='42501';
  end if;
  if new.work_date is distinct from (clock_timestamp() at time zone 'America/Mexico_City')::date then
    raise exception 'Solo puedes confirmar el recorrido de hoy.' using errcode='PT409';
  end if;
  if tg_op='UPDATE' then
    if new.route_id<>old.route_id or new.seller_id<>old.seller_id or new.operator_id<>old.operator_id or new.work_date<>old.work_date then
      raise exception 'La identidad del recorrido no puede cambiar.' using errcode='23514';
    end if;
    if new.store_ids=old.store_ids and new.road_geometry is not distinct from old.road_geometry then return old; end if;
    if new.expected_revision<>old.revision then raise exception 'Otro equipo cambio el recorrido. Actualiza antes de confirmar.' using errcode='PT409'; end if;
  elsif new.expected_revision<>0 then raise exception 'La version inicial no coincide.' using errcode='PT409'; end if;
  select array_agg(d.store_id order by d.ordinal) into canonical from sync_private.prospector_day_stores(new.route_id,new.seller_id,new.work_date) d;
  if canonical is null or cardinality(new.store_ids)<>cardinality(canonical)
    or (select count(distinct x) from unnest(new.store_ids) x)<>cardinality(canonical)
    or not new.store_ids @> canonical or array_position(new.store_ids,null) is not null then
    raise exception 'Cambian las tiendas de hoy. Sincroniza antes de ordenar; no se agregan ni se omiten visitas.' using errcode='PT409';
  end if;
  foreach locked_id in array new.store_ids loop
    select d.kind into expected_kind from sync_private.prospector_day_stores(new.route_id,new.seller_id,new.work_date) d where d.store_id=locked_id;
    if expected_kind='prospect' then seen_prospect:=true;
    elsif seen_prospect then raise exception 'Primero se visita la ruta asignada y despues los prospectos.' using errcode='23514'; end if;
  end loop;
  baseline:=canonical;
  if tg_op='UPDATE' then
    select array_agg(x order by case when d.kind='route' then 0 else 1 end,coalesce(array_position(old.store_ids,x),100000),d.ordinal) into baseline
      from unnest(canonical) x join sync_private.prospector_day_stores(new.route_id,new.seller_id,new.work_date) d on d.store_id=x;
  end if;
  day_start:=new.work_date::timestamp at time zone 'America/Mexico_City';
  if exists(select 1 from public.route_executions e where e.seller_id=new.seller_id and e.route_id=new.route_id
    and e.deleted_at is null and e.status='active' and e.started_at<day_start) then
    raise exception 'Finaliza la jornada anterior antes de optimizar.' using errcode='PT409';
  end if;
  if (select e.status from public.route_executions e where e.seller_id=new.seller_id and e.route_id=new.route_id
    and e.deleted_at is null and e.started_at>=day_start and e.started_at<day_start+interval '1 day'
    order by e.started_at desc limit 1)='completed' then
    raise exception 'La ruta de hoy ya termino.' using errcode='PT409';
  end if;
  for item in select distinct x id from unnest(coalesce(pins,'{}'::uuid[])) x
    union select v.store_id from public.visits v where v.seller_id=new.seller_id and v.deleted_at is null
      and v.store_id=any(canonical) and v.operator_id=new.operator_id
      and (v.status='en_curso' or v.status in ('cerrada','completada','FINALIZADA') and coalesce(v.arrival_at,v.created_at)>=day_start
        and coalesce(v.arrival_at,v.created_at)<day_start+interval '1 day')
      and not exists(select 1 from public.visits extra where extra.idempotency_key='admin-extra-visit:'||v.id::text
        and extra.seller_id=v.seller_id and extra.store_id=v.store_id and extra.route_id is not distinct from v.route_id
        and extra.operator_id=v.operator_id and extra.deleted_at is null and extra.created_at>coalesce(v.departure_at,v.created_at))
  loop
    previous_rank:=array_position(baseline,item.id);
    if previous_rank is not null and array_position(new.store_ids,item.id)<>previous_rank then
      raise exception 'No se mueven paradas fijadas, terminadas o en curso.' using errcode='PT409';
    end if;
  end loop;
  new.revision:=case when tg_op='INSERT' then 1 else old.revision+1 end;
  new.updated_by:=auth.uid(); new.updated_at:=clock_timestamp(); return new;
end $$;

notify pgrst,'reload schema';
commit;
