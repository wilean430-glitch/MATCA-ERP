begin;
set local lock_timeout='3s';
set local statement_timeout='30s';
alter table public.routes add column if not exists first_visit_date date;
alter table public.route_stores add column if not exists visit_cycle_start_date date;

create or replace function sync_private.next_route_date(day_name text,not_before date)
returns date language sql immutable strict set search_path='' as $$
  select not_before+((sync_private.prospect_weekday(day_name)-extract(dow from not_before)::integer+7)%7)
$$;
create or replace function sync_private.route_store_due(frequency text,anchor date,work_day date)
returns boolean language plpgsql immutable set search_path='' as $$
declare f text:=lower(trim(coalesce(frequency,''))); target date; candidate date; offset_month integer;
begin
  if anchor is not null and work_day<anchor then return false; end if;
  if f='quincenal' then
    if anchor is not null then return ((date_trunc('week',work_day::timestamp)::date-date_trunc('week',anchor::timestamp)::date)/7)%2=0; end if;
    return ceil(((work_day-make_date(extract(year from work_day)::integer,1,1))+extract(dow from make_date(extract(year from work_day)::integer,1,1))+1)/7.0)::integer%2=0;
  elsif f='mensual' then
    if anchor is null then return extract(day from work_day)<=7; end if;
    for offset_month in -1..0 loop
      target:=((anchor+make_interval(months=>((extract(year from work_day)::integer-extract(year from anchor)::integer)*12
        +extract(month from work_day)::integer-extract(month from anchor)::integer+offset_month)))::date);
      candidate:=target+((extract(dow from anchor)::integer-extract(dow from target)::integer+7)%7);
      if candidate>=anchor and date_trunc('week',candidate::timestamp)=date_trunc('week',work_day::timestamp) then return true; end if;
    end loop;
    return false;
  elsif f='ocasional' then return anchor is not null and date_trunc('week',anchor::timestamp)=date_trunc('week',work_day::timestamp);
  end if;
  return true;
end $$;
revoke all on function sync_private.next_route_date(text,date),sync_private.route_store_due(text,date,date) from public,anon;
grant execute on function sync_private.next_route_date(text,date),sync_private.route_store_due(text,date,date) to authenticated;

create table public.route_visit_calendar_audit (
  id bigint generated always as identity primary key, operator_id uuid not null, actor_id uuid not null,
  entity_name text not null, entity_id uuid not null, previous_value jsonb, confirmed_value jsonb not null,
  created_at timestamptz not null default clock_timestamp()
);
alter table public.route_visit_calendar_audit enable row level security;
revoke all on public.route_visit_calendar_audit from public,anon,authenticated;
grant select on public.route_visit_calendar_audit to authenticated;
create index route_visit_calendar_audit_operator on public.route_visit_calendar_audit(operator_id);
create policy calendar_audit_read on public.route_visit_calendar_audit for select to authenticated
  using(sync_private.can_supervise(operator_id) and sync_private.is_member(operator_id));

create function sync_private.guard_route_visit_calendar()
returns trigger language plpgsql security invoker set search_path='' as $$
declare op uuid; route_day text; preferred date; chosen date;
  today date:=(clock_timestamp() at time zone 'America/Mexico_City')::date; managed boolean;
begin
  if tg_table_name='routes' then
    op:=new.owner_operator_id; route_day:=new.visit_day;
    if tg_op='UPDATE' and new.first_visit_date is not distinct from old.first_visit_date and new.visit_day is not distinct from old.visit_day then return new; end if;
    chosen:=new.first_visit_date;
  else
    select r.owner_operator_id,r.visit_day,r.first_visit_date into op,route_day,preferred from public.routes r where r.id=new.route_id and r.deleted_at is null;
    if tg_op='UPDATE' and new.visit_cycle_start_date is not distinct from old.visit_cycle_start_date and new.route_id=old.route_id then return new; end if;
    chosen:=new.visit_cycle_start_date;
    if tg_op='UPDATE' and new.route_id<>old.route_id and chosen is not distinct from old.visit_cycle_start_date then chosen:=null; end if;
  end if;
  managed:=coalesce(sync_private.has_role(array['Administrador','Supervisor']) and sync_private.is_member(op),false);
  if not managed then
    -- The existing trial-decision workflow may insert a route stop, but it
    -- cannot choose a date or reset an administrative calendar.
    if tg_table_name='route_stores' then
      if tg_op='INSERT' and chosen is null and pg_trigger_depth()>1 and exists(
        select 1 from public.prospects p where p.store_id=new.store_id and p.prospectist_user_id=auth.uid()
          and p.status='EN_PRUEBA' and p.deleted_at is null and p.suggested_route_id=new.route_id) then return new; end if;
    end if;
    raise exception 'Solo administracion o supervision del operador puede programar visitas.' using errcode='42501';
  end if;
  if tg_table_name='routes' then
    if tg_op='UPDATE' and new.visit_day is distinct from old.visit_day then
      if exists(select 1 from public.route_stores where route_id=new.id and is_active) then
        raise exception 'La ruta tiene tiendas. Conserva su dia o trasladalas a una ruta del nuevo dia con fecha explicita.' using errcode='PT409';
      end if;
      if chosen is not distinct from old.first_visit_date then chosen:=null; end if;
    end if;
  end if;
  chosen:=coalesce(chosen,sync_private.next_route_date(route_day,greatest(today,coalesce(preferred,today))));
  if chosen is null or chosen<today or extract(dow from chosen) is distinct from sync_private.prospect_weekday(route_day)::numeric then
    raise exception 'Selecciona hoy o una fecha futura que coincida con el dia de la ruta.' using errcode='23514';
  end if;
  if tg_table_name='routes' then new.first_visit_date:=chosen; else new.visit_cycle_start_date:=chosen; end if;
  if tg_table_name='route_stores' then
  if tg_op='UPDATE' and chosen is distinct from old.visit_cycle_start_date and exists(
    select 1 from public.visits v where v.route_id=new.route_id and v.store_id=new.store_id and v.deleted_at is null
      and (v.status='en_curso' or (coalesce(v.arrival_at,v.created_at) at time zone 'America/Mexico_City')::date=today
        and v.status in ('cerrada','completada','completed','closed','FINALIZADA'))) then
    raise exception 'Esta tienda tiene actividad hoy o una visita en curso. Revisa su cierre antes de reprogramar.' using errcode='PT409';
  end if;
  end if;
  return new;
end $$;
revoke all on function sync_private.guard_route_visit_calendar() from public,anon,authenticated;
create trigger guard_route_visit_calendar before insert or update of first_visit_date,visit_day on public.routes
  for each row execute function sync_private.guard_route_visit_calendar();
create trigger guard_route_stop_calendar before insert or update of visit_cycle_start_date,route_id on public.route_stores
  for each row execute function sync_private.guard_route_visit_calendar();
create policy calendar_stop_delete on public.route_stores as restrictive for delete to authenticated using (
  sync_private.has_role(array['Administrador','Supervisor']) and exists(
    select 1 from public.routes r where r.id=route_stores.route_id and sync_private.is_member(r.owner_operator_id))
);

create function sync_private.guard_store_visit_calendar()
returns trigger language plpgsql security invoker set search_path='' as $$
declare managed boolean;
begin
  if tg_op='UPDATE' and new.visit_day is not distinct from old.visit_day and new.visit_frequency is not distinct from old.visit_frequency
    and new.visit_cycle_start_date is not distinct from old.visit_cycle_start_date then return new; end if;
  if tg_op='INSERT' and new.visit_day is null and new.visit_frequency is null and new.visit_cycle_start_date is null then return new; end if;
  managed:=coalesce(sync_private.has_role(array['Administrador','Supervisor']) and sync_private.is_member(new.owner_operator_id),false);
  if not managed then
    if tg_op='UPDATE' and pg_trigger_depth()>1 and new.visit_frequency is not distinct from old.visit_frequency
      and new.visit_cycle_start_date is not distinct from old.visit_cycle_start_date and exists(
        select 1 from public.prospects p where p.store_id=new.id and p.prospectist_user_id=auth.uid()
          and p.status='EN_PRUEBA' and p.deleted_at is null
          and sync_private.prospect_weekday(p.visit_day)=sync_private.prospect_weekday(new.visit_day)) then return new; end if;
    raise exception 'Solo administracion o supervision puede cambiar dias, frecuencias y fechas de visita.' using errcode='42501';
  end if;
  if new.visit_cycle_start_date is not null then
    if tg_op='INSERT' or new.visit_cycle_start_date is distinct from old.visit_cycle_start_date then
      if new.visit_cycle_start_date<(clock_timestamp() at time zone 'America/Mexico_City')::date
        or extract(dow from new.visit_cycle_start_date) is distinct from sync_private.prospect_weekday(new.visit_day)::numeric then
        raise exception 'La primera visita debe ser actual o futura y coincidir con el dia asignado.' using errcode='23514';
      end if;
    end if;
  end if;
  return new;
end $$;
revoke all on function sync_private.guard_store_visit_calendar() from public,anon,authenticated;
create trigger guard_store_visit_calendar before insert or update of visit_day,visit_frequency,visit_cycle_start_date on public.stores
  for each row execute function sync_private.guard_store_visit_calendar();

create function sync_private.audit_route_visit_calendar()
returns trigger language plpgsql security definer set search_path='' as $$
declare op uuid; before_data jsonb; after_data jsonb;
begin
  if auth.uid() is null then return new; end if;
  if tg_table_name='routes' then
    op:=new.owner_operator_id; after_data:=jsonb_build_object('first_visit_date',new.first_visit_date,'visit_day',new.visit_day);
    if tg_op='UPDATE' then before_data:=jsonb_build_object('first_visit_date',old.first_visit_date,'visit_day',old.visit_day); end if;
  elsif tg_table_name='route_stores' then
    select owner_operator_id into op from public.routes where id=new.route_id;
    after_data:=jsonb_build_object('route_id',new.route_id,'store_id',new.store_id,'first_visit_date',new.visit_cycle_start_date);
    if tg_op='UPDATE' then before_data:=jsonb_build_object('route_id',old.route_id,'store_id',old.store_id,'first_visit_date',old.visit_cycle_start_date); end if;
  else
    op:=new.owner_operator_id; after_data:=jsonb_build_object('visit_day',new.visit_day,'visit_frequency',new.visit_frequency,'visit_cycle_start_date',new.visit_cycle_start_date);
    if tg_op='UPDATE' then before_data:=jsonb_build_object('visit_day',old.visit_day,'visit_frequency',old.visit_frequency,'visit_cycle_start_date',old.visit_cycle_start_date); end if;
  end if;
  if before_data is not distinct from after_data then return new; end if;
  insert into public.route_visit_calendar_audit(operator_id,actor_id,entity_name,entity_id,previous_value,confirmed_value)
    values(op,auth.uid(),tg_table_name,new.id,before_data,after_data); return new;
end $$;
revoke all on function sync_private.audit_route_visit_calendar() from public,anon,authenticated;
create trigger audit_route_visit_calendar after insert or update on public.routes for each row execute function sync_private.audit_route_visit_calendar();
create trigger audit_route_stop_calendar after insert or update on public.route_stores for each row execute function sync_private.audit_route_visit_calendar();
create trigger audit_store_visit_calendar after insert or update on public.stores for each row execute function sync_private.audit_route_visit_calendar();

create function public.schedule_route_store(p_route_id uuid,p_store_id uuid,p_first_date date,p_expected_date date default null,p_existing boolean default false)
returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='3s' as $$
declare r public.routes%rowtype; s public.stores%rowtype; rs public.route_stores%rowtype; stop_count integer;
begin
  if p_existing is null then raise exception 'Indica si la tienda ya pertenece a la ruta.' using errcode='23514'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_route_id::text,527));
  select * into r from public.routes where id=p_route_id and deleted_at is null and is_active for update;
  if not found or not coalesce(sync_private.has_role(array['Administrador','Supervisor']) and sync_private.is_member(r.owner_operator_id),false) then
    raise exception 'Ruta no disponible para este administrador o supervisor.' using errcode='42501'; end if;
  if p_first_date is null or p_first_date<(clock_timestamp() at time zone 'America/Mexico_City')::date
    or p_first_date<>sync_private.next_route_date(r.visit_day,p_first_date) then
    raise exception 'La fecha debe ser actual o futura y coincidir con el dia de la ruta.' using errcode='23514'; end if;
  select * into s from public.stores where id=p_store_id and deleted_at is null for update;
  if not found or s.owner_operator_id is distinct from r.owner_operator_id or s.operative_status='inactiva' then
    raise exception 'La tienda no esta activa en el operador de la ruta.' using errcode='42501'; end if;
  select * into rs from public.route_stores where route_id=r.id and store_id=s.id order by is_active desc nulls last,id limit 1 for update;
  if found and rs.is_active and rs.visit_cycle_start_date=p_first_date then return to_jsonb(rs); end if;
  if p_existing and (rs.id is null or rs.visit_cycle_start_date is distinct from p_expected_date)
    or not p_existing and rs.id is not null and rs.is_active then
    raise exception 'La programacion cambio. Actualiza antes de confirmar.' using errcode='PT409'; end if;
  select count(*) into stop_count from public.route_stores where route_id=r.id and is_active and store_id<>s.id;
  if (rs.id is null or not rs.is_active) and r.max_stores>0 and stop_count>=r.max_stores then raise exception 'La ruta alcanzo su capacidad maxima.' using errcode='PT409'; end if;
  if rs.id is null then
    insert into public.route_stores(route_id,store_id,sequence,is_active,visit_cycle_start_date)
      select r.id,s.id,coalesce(max(sequence),0)+1,true,p_first_date from public.route_stores where route_id=r.id returning * into rs;
  else update public.route_stores set visit_cycle_start_date=p_first_date,is_active=true where id=rs.id returning * into rs; end if;
  return to_jsonb(rs);
end $$;
revoke all on function public.schedule_route_store(uuid,uuid,date,date,boolean) from public,anon;
grant execute on function public.schedule_route_store(uuid,uuid,date,date,boolean) to authenticated;

create function public.schedule_route_visits(p_route_id uuid,p_first_date date,p_stores jsonb)
returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='3s' as $$
declare item jsonb; result jsonb:='[]';
begin
  if jsonb_typeof(p_stores) is distinct from 'array' or jsonb_array_length(p_stores) not between 1 and 1000
    or (select count(distinct e->>'store_id') from jsonb_array_elements(p_stores) e)<>jsonb_array_length(p_stores) then
    raise exception 'Selecciona tiendas distintas de la ruta.' using errcode='23514'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_route_id::text,527));
  for item in select value from jsonb_array_elements(p_stores) loop
    result:=result||jsonb_build_array(public.schedule_route_store(p_route_id,(item->>'store_id')::uuid,p_first_date,(item->>'expected_date')::date,true));
  end loop;
  return result;
end $$;
revoke all on function public.schedule_route_visits(uuid,date,jsonb) from public,anon;
grant execute on function public.schedule_route_visits(uuid,date,jsonb) to authenticated;

-- Preserve the existing scope, trial calendar and order guards; only replace
-- their legacy fixed-store frequency expression with the shared date rule.
do $patch$
declare definition text:=pg_get_functiondef('sync_private.prospector_day_stores(uuid,uuid,date)'::regprocedure);
  old_fragment text:=$old$case lower(trim(s.visit_frequency)) when 'ocasional' then false when 'mensual' then extract(day from work_day)<=7
        when 'quincenal' then case when s.visit_cycle_start_date is not null then work_day>=s.visit_cycle_start_date
          and ((date_trunc('week',work_day)::date-date_trunc('week',s.visit_cycle_start_date)::date)/7)%2=0
          else ceil(((work_day-make_date(extract(year from work_day)::integer,1,1))+
            extract(dow from make_date(extract(year from work_day)::integer,1,1))+1)/7.0)::integer%2=0 end else true end$old$;
begin
  if position(old_fragment in definition)=0 then raise exception 'La regla del calendario cambio; se requiere revision antes de migrar.'; end if;
  execute replace(definition,old_fragment,'sync_private.route_store_due(s.visit_frequency,coalesce(rs.visit_cycle_start_date,s.visit_cycle_start_date),work_day)');
end $patch$;
notify pgrst,'reload schema';
commit;
