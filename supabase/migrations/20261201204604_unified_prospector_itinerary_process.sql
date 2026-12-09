-- PREPARED FOR LOCAL REVIEW. Do not apply to hosted Supabase without approval.
begin;
set local lock_timeout='3s';
set local statement_timeout='20s';
alter policy itinerary_read on public.prospector_day_itineraries using(sync_private.can_supervise(operator_id) or seller_id=(select auth.uid()) and sync_private.is_member(operator_id) and sync_private.owns_prospector_route(route_id,seller_id,operator_id));
alter policy itinerary_insert on public.prospector_day_itineraries with check(seller_id=(select auth.uid()) and sync_private.has_role(array['Prospector']) and sync_private.is_member(operator_id) and sync_private.owns_prospector_route(route_id,seller_id,operator_id));
alter policy itinerary_update on public.prospector_day_itineraries with check(seller_id=(select auth.uid()) and sync_private.has_role(array['Prospector']) and sync_private.is_member(operator_id) and sync_private.owns_prospector_route(route_id,seller_id,operator_id));
alter policy control_read on public.prospector_route_controls using(sync_private.can_supervise(operator_id) or seller_id=(select auth.uid()) and sync_private.is_member(operator_id) and sync_private.owns_prospector_route(route_id,seller_id,operator_id));

-- One read-only source for permission, canonical stops, coordinates and visit locks.
create function sync_private.itinerary_day_state(p_route uuid,p_seller uuid,p_operator uuid,p_day date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare combo sync_private.route_combinations%rowtype; source_ids uuid[]; pins uuid[]; enabled boolean; stops jsonb; control jsonb;
begin
 if auth.uid() is null or p_day is null or not (
   auth.uid()=p_seller and sync_private.has_role(array['Prospector']) and sync_private.is_member(p_operator)
   or sync_private.can_supervise(p_operator))
  or not sync_private.owns_prospector_route(p_route,p_seller,p_operator)
  or not exists(select 1 from public.routes r where r.id=p_route and r.owner_operator_id=p_operator and r.is_active and r.deleted_at is null)
 then raise exception 'No tienes permiso para consultar este recorrido.' using errcode='42501'; end if;
 select * into combo from sync_private.route_combinations c where c.primary_route_id=p_route and c.seller_id=p_seller
  and c.operator_id=p_operator and c.work_date=p_day and c.status='confirmed';
 if found then select array_agg((s->>'route_id')::uuid) into source_ids from jsonb_array_elements(combo.sources) s;
 else source_ids:=array[p_route]; end if;
 select not exists(select 1 from public.prospector_route_controls c where c.seller_id=p_seller and c.operator_id=p_operator
  and c.route_id=any(source_ids) and not c.can_optimize) into enabled;
 select coalesce(array_agg(distinct pin order by pin),'{}'::uuid[]) into pins from public.prospector_route_controls c
  cross join lateral unnest(c.pinned_store_ids) pin where c.seller_id=p_seller and c.operator_id=p_operator and c.route_id=any(source_ids);
 select coalesce(jsonb_agg(jsonb_build_object('storeId',d.store_id,'kind',d.kind,'due',true,'position',gps.position,
  'locked',case when own.status='en_curso' then 'current' when own.status is not null or external_done.done then 'completed'
    when d.store_id=any(pins) then 'pinned' end) order by d.ordinal),'[]') into stops
 from sync_private.prospector_day_stores(p_route,p_seller,p_day) d
 join public.stores s on s.id=d.store_id and s.owner_operator_id=p_operator and s.deleted_at is null
 left join lateral(select jsonb_build_array(g.latitude,g.longitude) position from (
   select l.latitude,l.longitude,0 source,l.is_primary,l.id from public.store_locations l where l.store_id=d.store_id and l.deleted_at is null
    and l.latitude between -90 and 90 and l.longitude between -180 and 180
   union all select q.latitude,q.longitude,1,true,q.id from public.prospects q where d.kind='prospect'
    and q.store_id=d.store_id and q.prospectist_user_id=p_seller and q.status='EN_PRUEBA' and q.trial_decision is null and q.deleted_at is null
    and q.latitude between -90 and 90 and q.longitude between -180 and 180
    and (q.suggested_route_id=p_route or exists(select 1 from jsonb_array_elements(combo.stops) st
      cross join lateral jsonb_array_elements(st->'combination_sources') src where (st->>'store_id')::uuid=d.store_id
       and src->>'kind'='prospect' and (src->>'route_id')::uuid=q.suggested_route_id))
  ) g order by g.source,g.is_primary desc nulls last,g.id limit 1) gps on true
 left join lateral(select v.status from public.visits v where v.seller_id=p_seller and v.operator_id=p_operator and v.store_id=d.store_id and v.deleted_at is null
   and (v.status='en_curso' or v.status in ('cerrada','completada','completed','closed','FINALIZADA') and v.departure_at is not null
     and (coalesce(v.arrival_at,v.created_at) at time zone 'America/Mexico_City')::date=p_day)
   and not exists(select 1 from public.visits e where e.idempotency_key='admin-extra-visit:'||v.id::text and e.seller_id=v.seller_id
    and e.store_id=v.store_id and e.route_id is not distinct from v.route_id and e.operator_id=v.operator_id and e.deleted_at is null and e.created_at>coalesce(v.departure_at,v.created_at))
   order by coalesce(v.arrival_at,v.created_at) desc limit 1) own on true
 cross join lateral(select combo.id is not null and exists(select 1 from public.visits v where v.operator_id=p_operator and v.store_id=d.store_id and v.deleted_at is null
   and v.departure_at is not null and v.status in ('cerrada','completada','completed','closed','FINALIZADA') and v.created_at>=combo.created_at
   and (coalesce(v.arrival_at,v.created_at) at time zone 'America/Mexico_City')::date=p_day) done) external_done;
 control:=jsonb_build_object('route_id',p_route,'seller_id',p_seller,'operator_id',p_operator,'can_optimize',enabled,'pinned_store_ids',to_jsonb(pins));
 return jsonb_build_object('actor_id',auth.uid(),'control',control,'stops',stops,
  'contextFingerprint',md5(jsonb_build_array(p_route,p_seller,p_operator,p_day,control,stops)::text));
end; $$;
revoke all on function sync_private.itinerary_day_state(uuid,uuid,uuid,date) from public,anon;
grant execute on function sync_private.itinerary_day_state(uuid,uuid,uuid,date) to authenticated;
create function public.prospector_itinerary_context(p_route uuid,p_seller uuid,p_operator uuid,p_day date) returns jsonb
language sql security invoker set search_path='' as $$select sync_private.itinerary_day_state(p_route,p_seller,p_operator,p_day)$$;
revoke all on function public.prospector_itinerary_context(uuid,uuid,uuid,date) from public,anon;
grant execute on function public.prospector_itinerary_context(uuid,uuid,uuid,date) to authenticated;

-- Geometry must match the current state, complete store-to-store edges and metrics.
create or replace function sync_private.guard_road_geometry() returns trigger language plpgsql security invoker set search_path='' as $$
declare r jsonb:=new.road_geometry; state jsonb; positions jsonb; expected_edges jsonb:='[]'; actual_edges jsonb:='[]'; previous_id text;
 s jsonb; edge jsonb; point jsonb; store_key uuid; edge_meters numeric:=0; edge_seconds numeric:=0; computed timestamptz;
begin
 if r is null then return new; end if;
 if tg_op='UPDATE' and r is not distinct from old.road_geometry and new.store_ids=old.store_ids then return new; end if;
 state:=sync_private.itinerary_day_state(new.route_id,new.seller_id,new.operator_id,new.work_date);
 if not (state->'control'->>'can_optimize')::boolean then raise exception 'Administración desactivó la optimización de una ruta incluida.' using errcode='42501'; end if;
 if octet_length(r::text)>1000000 or r->>'protocol' is distinct from '1' or r->>'provider' is distinct from 'openrouteservice'
  or r->>'routeId' is distinct from new.route_id::text or r->>'sellerId' is distinct from new.seller_id::text
  or r->>'operatorId' is distinct from new.operator_id::text or r->>'workDate' is distinct from new.work_date::text or r->>'mode' is distinct from 'prospector'
  or r->'storeIds' is distinct from to_jsonb(new.store_ids) or jsonb_typeof(r->'segments') is distinct from 'array'
  or jsonb_typeof(r->'positions') is distinct from 'object' or jsonb_typeof(r->'meters') is distinct from 'number'
  or jsonb_typeof(r->'seconds') is distinct from 'number' or coalesce((r->>'meters')::numeric,-1)<0 or coalesce((r->>'seconds')::numeric,-1)<0
 then raise exception 'El dibujo está incompleto o no corresponde a este recorrido. Calcula una propuesta nueva.' using errcode='23514'; end if;
 if r->>'contextFingerprint' is distinct from state->>'contextFingerprint' then
  raise exception 'Cambió una tienda, ubicación, visita o permiso. Actualiza el recorrido antes de confirmar.' using errcode='PT409'; end if;
 begin computed:=(r->>'computedAt')::timestamptz; exception when others then computed:=null; end;
 if computed is null or computed<clock_timestamp()-interval '2 minutes' or computed>clock_timestamp()+interval '30 seconds' then
  raise exception 'La propuesta venció. Calcula una nueva antes de confirmar.' using errcode='PT409'; end if;
 select jsonb_object_agg(x->>'storeId',x->'position') into positions from jsonb_array_elements(state->'stops') x;
 if r->'positions' is distinct from positions then raise exception 'Las ubicaciones cambiaron. Actualiza antes de confirmar.' using errcode='PT409'; end if;
 if jsonb_typeof(r->'skippedStoreIds') is distinct from 'array' or jsonb_typeof(r->'missingStoreIds') is distinct from 'array'
  or exists(select 1 from jsonb_array_elements_text(r->'skippedStoreIds') i where not exists(select 1 from jsonb_array_elements(state->'stops') x where x->>'storeId'=i and x->>'locked' in ('completed','current')))
  or exists(select 1 from jsonb_array_elements_text(r->'missingStoreIds') i where not exists(select 1 from jsonb_array_elements(state->'stops') x where x->>'storeId'=i and x->'position'='null'::jsonb and coalesce(x->>'locked','') not in ('completed','current')))
 then raise exception 'Los estados de las paradas no coinciden con el recorrido.' using errcode='23514'; end if;
 if array(select i from jsonb_array_elements_text(r->'skippedStoreIds') i order by i) is distinct from
    array(select x->>'storeId' from jsonb_array_elements(state->'stops') x where x->>'locked' in ('completed','current') order by x->>'storeId')
  or array(select i from jsonb_array_elements_text(r->'missingStoreIds') i order by i) is distinct from
    array(select x->>'storeId' from jsonb_array_elements(state->'stops') x where x->'position'='null'::jsonb and coalesce(x->>'locked','') not in ('completed','current') order by x->>'storeId')
 then raise exception 'Faltan estados de las paradas o están repetidos.' using errcode='23514'; end if;
 foreach store_key in array new.store_ids loop
  select x into s from jsonb_array_elements(state->'stops') x where x->>'storeId'=store_key::text;
  if s->>'locked' in ('completed','current') then continue; end if;
  if s->'position'='null'::jsonb then previous_id:=null; continue; end if;
  if previous_id is not null then expected_edges:=expected_edges||jsonb_build_array(jsonb_build_array(previous_id,store_key)); end if;
  previous_id:=store_key::text;
 end loop;
 for edge in select value from jsonb_array_elements(r->'segments') loop
  if edge->>'fromStoreId' is null or not (edge->>'fromStoreId')=any(new.store_ids::text[]) or not (edge->>'toStoreId')=any(new.store_ids::text[])
   or jsonb_typeof(edge->'meters') is distinct from 'number' or jsonb_typeof(edge->'seconds') is distinct from 'number'
   or coalesce((edge->>'meters')::numeric,-1)<0 or coalesce((edge->>'seconds')::numeric,-1)<0
   or jsonb_typeof(edge->'positions') is distinct from 'array' then raise exception 'El dibujo contiene un tramo inválido.' using errcode='23514'; end if;
  if jsonb_array_length(edge->'positions') not between 1 and 30000 then raise exception 'El tramo no tiene un dibujo válido.' using errcode='23514'; end if;
  select x into s from jsonb_array_elements(state->'stops') x where x->>'storeId'=edge->>'toStoreId';
  if edge->>'kind' is distinct from s->>'kind' then raise exception 'El tipo de parada cambió.' using errcode='23514'; end if;
  for point in select value from jsonb_array_elements(edge->'positions') loop
   if jsonb_typeof(point) is distinct from 'array' then raise exception 'Coordenada inválida.' using errcode='23514'; end if;
   if jsonb_array_length(point)<>2 or jsonb_typeof(point->0) is distinct from 'number' or jsonb_typeof(point->1) is distinct from 'number'
    or (point->>0)::numeric not between -90 and 90 or (point->>1)::numeric not between -180 and 180 then raise exception 'Coordenada inválida.' using errcode='23514'; end if;
  end loop;
  actual_edges:=actual_edges||jsonb_build_array(jsonb_build_array(edge->>'fromStoreId',edge->>'toStoreId'));
  edge_meters:=edge_meters+(edge->>'meters')::numeric; edge_seconds:=edge_seconds+(edge->>'seconds')::numeric;
 end loop;
 if actual_edges is distinct from expected_edges or abs(edge_meters-(r->>'meters')::numeric)>0.01 or abs(edge_seconds-(r->>'seconds')::numeric)>0.01 then
  raise exception 'Faltan tramos o sus distancias no coinciden. El recorrido anterior se conserva.' using errcode='23514'; end if;
 return new;
exception when invalid_text_representation or numeric_value_out_of_range or invalid_parameter_value then
 raise exception 'El dibujo contiene valores inválidos. Calcula una propuesta nueva; el recorrido anterior se conserva.' using errcode='23514';
end; $$;
revoke all on function sync_private.guard_road_geometry() from public,anon,authenticated;
-- The existing guards and rate limits are composed below, not removed.

CREATE OR REPLACE FUNCTION sync_private.road_route_context(p_route uuid, p_seller uuid, p_operator uuid, p_day date, p_mode text, p_stores uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare state jsonb; canonical uuid[]; pins uuid[]; payload jsonb; requested_at timestamptz:=clock_timestamp(); usage_row sync_private.road_route_usage;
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
  state:=sync_private.itinerary_day_state(p_route,p_seller,p_operator,p_day);
  if not (state->'control'->>'can_optimize')::boolean then raise exception 'Administración desactivó la optimización de una ruta incluida.' using errcode='42501'; end if;
  select array_agg(x::uuid) into pins from jsonb_array_elements_text(state->'control'->'pinned_store_ids') x;
  select array_agg((x->>'storeId')::uuid order by n) into canonical from jsonb_array_elements(state->'stops') with ordinality t(x,n);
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
 if p_mode='prospector' then
  select coalesce(jsonb_agg(s order by i.n),'[]') into payload from unnest(p_stores) with ordinality i(id,n)
   join lateral(select x s from jsonb_array_elements(state->'stops') x where x->>'storeId'=i.id::text) d on true;
 else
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
 end if;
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
 return jsonb_build_object('stops',payload,'contextFingerprint',state->'contextFingerprint');
end $function$;
CREATE OR REPLACE FUNCTION sync_private.guard_prospector_itinerary()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
 SET lock_timeout TO '3s'
AS $function$
declare state jsonb; canonical uuid[]; baseline uuid[]; pins uuid[]; locked_id uuid; expected_kind text; seen_prospect boolean:=false;
  day_start timestamptz; item record; previous_rank integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(new.route_id::text,527));
  if auth.uid() is null or new.seller_id<>auth.uid() or not sync_private.has_role(array['Prospector'])
    or not sync_private.is_member(new.operator_id)
    or not sync_private.owns_prospector_route(new.route_id,new.seller_id,new.operator_id) then
    raise exception 'No tienes permiso para ordenar esta ruta.' using errcode='42501';
  end if;
  state:=sync_private.itinerary_day_state(new.route_id,new.seller_id,new.operator_id,new.work_date);
  if not (state->'control'->>'can_optimize')::boolean then raise exception 'Administración desactivó la optimización de una ruta incluida.' using errcode='42501'; end if;
  select array_agg(x::uuid) into pins from jsonb_array_elements_text(state->'control'->'pinned_store_ids') x;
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
  select array_agg((x->>'storeId')::uuid order by n) into canonical from jsonb_array_elements(state->'stops') with ordinality t(x,n);
  if canonical is null or cardinality(new.store_ids)<>cardinality(canonical)
    or (select count(distinct x) from unnest(new.store_ids) x)<>cardinality(canonical)
    or not new.store_ids @> canonical or array_position(new.store_ids,null) is not null then
    raise exception 'Cambian las tiendas de hoy. Sincroniza antes de ordenar; no se agregan ni se omiten visitas.' using errcode='PT409';
  end if;
  baseline:=canonical;
  if tg_op='UPDATE' then
    select array_agg(x order by coalesce(array_position(old.store_ids,x),100000),d.ordinal) into baseline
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
  for item in select (x->>'storeId')::uuid id from jsonb_array_elements(state->'stops') x where x->>'locked' is not null
  loop
    previous_rank:=array_position(baseline,item.id);
    if previous_rank is not null and array_position(new.store_ids,item.id)<>previous_rank then
      raise exception 'No se mueven paradas fijadas, terminadas o en curso.' using errcode='PT409';
    end if;
  end loop;
  new.revision:=case when tg_op='INSERT' then 1 else old.revision+1 end;
  new.updated_by:=auth.uid(); new.updated_at:=clock_timestamp(); return new;
end $function$;
notify pgrst,'reload schema';
commit;

;
