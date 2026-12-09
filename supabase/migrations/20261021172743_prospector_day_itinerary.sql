begin;
set local lock_timeout='3s';
set local statement_timeout='30s';

create table public.prospector_route_controls (
  route_id uuid not null references public.routes(id), seller_id uuid not null references auth.users(id),
  operator_id uuid not null references public.operators(id), can_optimize boolean not null default true,
  pinned_store_ids uuid[] not null default '{}', updated_by uuid not null default auth.uid() references auth.users(id),
  updated_at timestamptz not null default clock_timestamp(), primary key(route_id,seller_id)
);
create table public.prospector_day_itineraries (
  route_id uuid not null references public.routes(id), seller_id uuid not null references auth.users(id),
  operator_id uuid not null references public.operators(id), work_date date not null,
  store_ids uuid[] not null check(cardinality(store_ids) between 1 and 1000),
  revision integer not null default 1, expected_revision integer not null default 0,
  updated_by uuid not null default auth.uid() references auth.users(id), updated_at timestamptz not null default clock_timestamp(),
  primary key(route_id,seller_id,work_date)
);
create table public.prospector_itinerary_audit (
  id bigint generated always as identity primary key, route_id uuid not null, seller_id uuid not null,
  operator_id uuid not null, actor_id uuid not null, source_table text not null,
  previous_value jsonb, confirmed_value jsonb not null, created_at timestamptz not null default clock_timestamp()
);
create index prospector_controls_operator on public.prospector_route_controls(operator_id);
create index prospector_controls_seller on public.prospector_route_controls(seller_id);
create index prospector_controls_actor on public.prospector_route_controls(updated_by);
create index prospector_itineraries_operator on public.prospector_day_itineraries(operator_id);
create index prospector_itineraries_seller_date on public.prospector_day_itineraries(seller_id,work_date);
create index prospector_itineraries_actor on public.prospector_day_itineraries(updated_by);
create index prospector_itinerary_audit_operator on public.prospector_itinerary_audit(operator_id);
alter table public.prospector_route_controls enable row level security;
alter table public.prospector_day_itineraries enable row level security;
alter table public.prospector_itinerary_audit enable row level security;
revoke all on public.prospector_route_controls,public.prospector_day_itineraries,public.prospector_itinerary_audit from public,anon,authenticated;
grant select,insert,update on public.prospector_route_controls,public.prospector_day_itineraries to authenticated;
grant select on public.prospector_itinerary_audit to authenticated;

create function sync_private.owns_prospector_route(route_key uuid,seller_key uuid,operator_key uuid)
returns boolean language sql stable security invoker set search_path='' as $$
  select auth.uid() is not null and exists(select 1 from public.routes r
    where r.id=route_key and r.deleted_at is null and r.is_active and r.owner_operator_id=operator_key
    and (r.default_seller_id=seller_key or exists(select 1 from public.route_assignments a
      where a.route_id=r.id and a.user_id=seller_key and a.is_active)))
    and exists(select 1 from public.user_profiles p join public.user_roles ur on ur.user_id=p.user_id
      join public.roles role on role.id=ur.role_id
      join public.user_operator_memberships m on m.user_id=p.user_id and m.operator_id=operator_key and m.active
      where p.user_id=seller_key and p.is_active and p.deleted_at is null and ur.deleted_at is null
        and role.deleted_at is null and role.name='Prospector')
$$;
revoke all on function sync_private.owns_prospector_route(uuid,uuid,uuid) from public,anon;
grant execute on function sync_private.owns_prospector_route(uuid,uuid,uuid) to authenticated;

create policy control_read on public.prospector_route_controls for select to authenticated using (
  sync_private.can_supervise(operator_id) or seller_id=(select auth.uid()) and sync_private.is_member(operator_id)
    and sync_private.owns_prospector_route(route_id,seller_id,operator_id));
create policy control_insert on public.prospector_route_controls for insert to authenticated with check(sync_private.can_supervise(operator_id));
create policy control_update on public.prospector_route_controls for update to authenticated
  using(sync_private.can_supervise(operator_id)) with check(sync_private.can_supervise(operator_id));
create policy itinerary_read on public.prospector_day_itineraries for select to authenticated using (
  sync_private.can_supervise(operator_id) or seller_id=(select auth.uid()) and sync_private.is_member(operator_id)
    and sync_private.owns_prospector_route(route_id,seller_id,operator_id));
create policy itinerary_insert on public.prospector_day_itineraries for insert to authenticated with check (
  seller_id=(select auth.uid()) and sync_private.has_role(array['Prospector']) and sync_private.is_member(operator_id)
  and sync_private.owns_prospector_route(route_id,seller_id,operator_id));
create policy itinerary_update on public.prospector_day_itineraries for update to authenticated
  using(seller_id=(select auth.uid()) and sync_private.has_role(array['Prospector']) and sync_private.is_member(operator_id))
  with check(seller_id=(select auth.uid()) and sync_private.has_role(array['Prospector']) and sync_private.is_member(operator_id)
    and sync_private.owns_prospector_route(route_id,seller_id,operator_id));
create policy itinerary_audit_read on public.prospector_itinerary_audit for select to authenticated using(sync_private.can_supervise(operator_id));

-- Recompute membership from the same calendar as the phone; an order is not
-- allowed to change the assigned route, trial schedule or set of due stores.
create function sync_private.prospector_day_stores(route_key uuid,seller_key uuid,work_day date)
returns table(store_id uuid,kind text,ordinal bigint) language sql stable security invoker set search_path='' as $$
  with own_trials as (
    select p.* from public.prospects p where p.prospectist_user_id=seller_key and p.deleted_at is null
      and p.status='EN_PRUEBA' and p.trial_decision is null
  ), trial_calendar as (
    select p.*, d.first_due, f.first_visit, s.second_visit,
      case when f.first_visit is null then d.first_due when s.second_visit is null then greatest(d.first_due+14,f.first_visit+14) end next_due
    from own_trials p
    cross join lateral (select base.start_day+((sync_private.prospect_weekday(p.visit_day)-extract(dow from base.start_day)::integer+7)%7) first_due
      from (select (coalesce(p.first_sale_at,p.trial_started_at) at time zone 'America/Mexico_City')::date+14 as start_day) base) d
    cross join lateral (select min((coalesce(v.arrival_at,v.created_at) at time zone 'America/Mexico_City')::date) first_visit
      from public.visits v where v.seller_id=seller_key and v.store_id=p.store_id and v.deleted_at is null
        and v.status in ('cerrada','completada','completed','closed') and v.departure_at is not null
        and extract(dow from coalesce(v.arrival_at,v.created_at) at time zone 'America/Mexico_City')=sync_private.prospect_weekday(p.visit_day)
        and (coalesce(v.arrival_at,v.created_at) at time zone 'America/Mexico_City')::date between d.first_due and work_day) f
    cross join lateral (select min((coalesce(v.arrival_at,v.created_at) at time zone 'America/Mexico_City')::date) second_visit
      from public.visits v where v.seller_id=seller_key and v.store_id=p.store_id and v.deleted_at is null
        and v.status in ('cerrada','completada','completed','closed') and v.departure_at is not null and f.first_visit is not null
        and extract(dow from coalesce(v.arrival_at,v.created_at) at time zone 'America/Mexico_City')=sync_private.prospect_weekday(p.visit_day)
        and (coalesce(v.arrival_at,v.created_at) at time zone 'America/Mexico_City')::date between greatest(d.first_due+14,f.first_visit+14) and work_day) s
    where p.suggested_route_id=route_key and sync_private.prospect_weekday(p.visit_day)=extract(dow from work_day)
  ), eligible as (
    select s.id store_id,'route'::text kind,
      coalesce(array_position(o.stop_ids,rs.id),rs.sequence,0)::bigint sort_order,''::text name
    from public.route_stores rs join public.routes r on r.id=rs.route_id join public.stores s on s.id=rs.store_id
    left join public.route_daily_orders o on o.route_id=route_key and o.seller_id=seller_key and o.work_date=work_day and o.enabled
    where rs.route_id=route_key and rs.is_active and s.deleted_at is null and coalesce(s.operative_status,'activa')<>'inactiva'
      and s.owner_operator_id=r.owner_operator_id
      and sync_private.prospect_weekday(r.visit_day)=extract(dow from work_day)
      and not exists(select 1 from own_trials p where p.store_id=s.id)
      and case lower(trim(s.visit_frequency)) when 'ocasional' then false when 'mensual' then extract(day from work_day)<=7
        when 'quincenal' then case when s.visit_cycle_start_date is not null then work_day>=s.visit_cycle_start_date
          and ((date_trunc('week',work_day)::date-date_trunc('week',s.visit_cycle_start_date)::date)/7)%2=0
          else ceil(((work_day-make_date(extract(year from work_day)::integer,1,1))+
            extract(dow from make_date(extract(year from work_day)::integer,1,1))+1)/7.0)::integer%2=0 end else true end
    union all
    select s.id,'prospect',0,coalesce(p.next_due::text,'')||coalesce(p.commercial_name,p.name,'')
    from trial_calendar p join public.stores s on s.id=p.store_id join public.routes r on r.id=route_key
    where s.deleted_at is null and coalesce(s.operative_status,'activa')<>'inactiva' and s.owner_operator_id=r.owner_operator_id
      and sync_private.prospect_weekday(r.visit_day)=extract(dow from work_day)
      and (p.next_due<=work_day or p.first_visit=work_day or p.second_visit=work_day or exists(
        select 1 from public.visits v where v.seller_id=seller_key and v.store_id=s.id and v.route_id=route_key
          and v.deleted_at is null and v.status in ('pendiente','en_curso','reenviada_al_final')
          and v.idempotency_key like 'admin-extra-visit:%' and (v.created_at at time zone 'America/Mexico_City')::date=work_day))
  ) select e.store_id,e.kind,row_number() over(order by case e.kind when 'route' then 0 else 1 end,e.sort_order,e.name,e.store_id) from eligible e
$$;
revoke all on function sync_private.prospector_day_stores(uuid,uuid,date) from public,anon;
grant execute on function sync_private.prospector_day_stores(uuid,uuid,date) to authenticated;

create function sync_private.guard_prospector_itinerary()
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
    if new.store_ids=old.store_ids then return old; end if;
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
revoke all on function sync_private.guard_prospector_itinerary() from public,anon,authenticated;
create trigger guard_prospector_itinerary before insert or update on public.prospector_day_itineraries
  for each row execute function sync_private.guard_prospector_itinerary();

create function sync_private.guard_prospector_route_control()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.route_id::text,527));
  if not sync_private.can_supervise(new.operator_id) or not sync_private.owns_prospector_route(new.route_id,new.seller_id,new.operator_id) then
    raise exception 'Se requiere administracion del operador y una ruta propia del prospectista.' using errcode='42501';
  end if;
  if tg_op='UPDATE' and (new.route_id<>old.route_id or new.seller_id<>old.seller_id or new.operator_id<>old.operator_id) then
    raise exception 'La identidad del permiso no puede cambiar.' using errcode='23514';
  end if;
  if cardinality(new.pinned_store_ids)>1000 or array_position(new.pinned_store_ids,null) is not null
    or (select count(distinct x) from unnest(new.pinned_store_ids) x)<>cardinality(new.pinned_store_ids)
    or exists(select 1 from unnest(new.pinned_store_ids) x where not exists(
      select 1 from public.route_stores s where s.route_id=new.route_id and s.store_id=x and s.is_active)
      and not exists(select 1 from public.prospects p where p.store_id=x and p.prospectist_user_id=new.seller_id
        and p.suggested_route_id=new.route_id and p.deleted_at is null and p.status='EN_PRUEBA')) then
    raise exception 'Solo puedes fijar tiendas de esta ruta o sus prospectos.' using errcode='23514';
  end if;
  new.updated_by:=auth.uid();new.updated_at:=clock_timestamp(); return new;
end $$;
revoke all on function sync_private.guard_prospector_route_control() from public,anon,authenticated;
create trigger guard_prospector_route_control before insert or update on public.prospector_route_controls
  for each row execute function sync_private.guard_prospector_route_control();

-- The private audit writer is privileged only to append trigger-derived rows;
-- clients have no INSERT, UPDATE or DELETE path into the audit ledger.
create function sync_private.audit_prospector_itinerary()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null then raise exception 'Sesion requerida.' using errcode='42501'; end if;
  if tg_op='UPDATE' and to_jsonb(new)=to_jsonb(old) then return new; end if;
  insert into public.prospector_itinerary_audit(route_id,seller_id,operator_id,actor_id,source_table,previous_value,confirmed_value)
    values(new.route_id,new.seller_id,new.operator_id,auth.uid(),tg_table_name,case when tg_op='UPDATE' then to_jsonb(old) end,to_jsonb(new));
  return new;
end $$;
revoke all on function sync_private.audit_prospector_itinerary() from public,anon,authenticated;
create trigger audit_prospector_itinerary after insert or update on public.prospector_day_itineraries for each row execute function sync_private.audit_prospector_itinerary();
create trigger audit_prospector_control after insert or update on public.prospector_route_controls for each row execute function sync_private.audit_prospector_itinerary();
notify pgrst,'reload schema';
commit;
