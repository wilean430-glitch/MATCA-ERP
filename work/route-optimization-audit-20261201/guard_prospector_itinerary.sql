CREATE OR REPLACE FUNCTION sync_private.guard_prospector_itinerary()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
 SET lock_timeout TO '3s'
AS $function$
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
end $function$

