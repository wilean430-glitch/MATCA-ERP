create or replace function sync_private.prospect_default_cycle(
  p_store_id uuid,p_seller_id uuid,p_visit_day text,p_first_sale_at timestamptz
) returns date language plpgsql stable security invoker set search_path='' as $$
declare base date; chosen date; weekday integer;
  today date:=(now() at time zone 'America/Mexico_City')::date;
begin
  weekday:=sync_private.prospect_weekday(p_visit_day);
  if weekday is null or p_first_sale_at is null then return null; end if;
  select greatest((p_first_sale_at at time zone 'America/Mexico_City')::date,
    max((v.arrival_at at time zone 'America/Mexico_City')::date)) into base
  from public.visits v where v.store_id=p_store_id and v.seller_id=p_seller_id
    and v.deleted_at is null and v.departure_at is not null
    and v.status in('cerrada','completada','completed','closed')
    and (v.arrival_at at time zone 'America/Mexico_City')::date<=today
    and extract(dow from v.arrival_at at time zone 'America/Mexico_City')=weekday;
  chosen:=base+14;
  chosen:=chosen+((weekday-extract(dow from chosen)::integer+7)%7);
  if chosen<today then chosen:=chosen+(((today-chosen+13)/14)*14); end if;
  return chosen;
end $$;
revoke all on function sync_private.prospect_default_cycle(uuid,uuid,text,timestamptz) from public,anon;
grant execute on function sync_private.prospect_default_cycle(uuid,uuid,text,timestamptz) to authenticated;

CREATE OR REPLACE FUNCTION sync_private.guard_store_visit_calendar()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare managed boolean;
begin
  if tg_op='UPDATE' and new.visit_day is not distinct from old.visit_day and new.visit_frequency is not distinct from old.visit_frequency
    and new.visit_cycle_start_date is not distinct from old.visit_cycle_start_date then return new; end if;
  if tg_op='INSERT' and new.visit_day is null and new.visit_frequency is null and new.visit_cycle_start_date is null then return new; end if;
  managed:=coalesce(sync_private.has_role(array['Administrador','Supervisor']) and sync_private.is_member(new.owner_operator_id),false);
  if not managed then
    -- Only the authenticated owner's validated trial decision may fill a missing default.
    -- Direct date/frequency edits still require administration or supervision.
    if tg_op='UPDATE' and pg_trigger_depth()>1
      and nullif(btrim(old.visit_frequency),'') is null and new.visit_frequency='Quincenal'
      and new.owner_operator_id=old.owner_operator_id
      and sync_private.has_role(array['Prospector'])
      and sync_private.is_member(new.owner_operator_id) and exists(
        select 1 from public.prospects p where p.store_id=new.id and p.prospectist_user_id=auth.uid()
          and p.status='EN_PRUEBA' and p.deleted_at is null
          and sync_private.prospect_weekday(p.visit_day)=sync_private.prospect_weekday(new.visit_day)
          and new.visit_cycle_start_date=coalesce(old.visit_cycle_start_date,
            sync_private.prospect_default_cycle(p.store_id,p.prospectist_user_id,p.visit_day,p.first_sale_at))
      ) then return new; end if;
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
end $function$
;
CREATE OR REPLACE FUNCTION sync_private.guard_prospect_trial_review()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  sale_at timestamptz;
  first_due date;
  first_followup date;
  second_followup date;
  expected_day integer;
  business_today date := (now() at time zone 'America/Mexico_City')::date;
  selected_route public.routes%rowtype;
  selected_store public.stores%rowtype;
  existing_stop uuid;
  active_count integer;
begin
  if tg_op = 'UPDATE' and old.trial_decision is not null then
    if new.trial_decision is not null and new.trial_decision <> old.trial_decision then
      raise exception using errcode='23514', message='La decision ya fue confirmada.';
    end if;
    new.trial_decision := old.trial_decision;
    new.trial_decided_at := old.trial_decided_at;
    new.trial_decided_by := old.trial_decided_by;
    new.trial_decision_evidence := old.trial_decision_evidence;
    new.first_sale_at := old.first_sale_at;
    new.trial_started_at := old.trial_started_at;
    new.trial_ends_at := old.trial_ends_at;
    if new.prospectist_user_id is distinct from old.prospectist_user_id
      or new.store_id is distinct from old.store_id or new.visit_day is distinct from old.visit_day
      or new.first_sale_id is distinct from old.first_sale_id then
      raise exception using errcode='23514', message='No se puede cambiar la identidad de una prueba evaluada.';
    end if;
    if old.trial_decision='seller' and new.status='CONSOLIDADO' and old.status='ESPERA_RUTA'
      and sync_private.has_role(array['Administrador','Supervisor']) and exists(
        select 1 from public.route_stores rs join public.routes r on r.id=rs.route_id
        join public.stores s on s.id=rs.store_id
        join public.user_roles ur on ur.user_id=r.default_seller_id and ur.deleted_at is null
        join public.roles role on role.id=ur.role_id and role.name='Vendedor'
        join public.user_profiles profile on profile.user_id=r.default_seller_id and profile.is_active and profile.deleted_at is null
        where rs.store_id=new.store_id and rs.is_active and r.deleted_at is null
          and r.owner_operator_id=s.owner_operator_id
          and sync_private.prospect_weekday(r.visit_day)=sync_private.prospect_weekday(new.visit_day)) then
      return new;
    end if;
    if new.status <> 'PERDIDO' then
      new.status := case when old.status = 'CONSOLIDADO' then 'CONSOLIDADO' else 'ESPERA_RUTA' end;
    end if;
    return new;
  end if;
  new.trial_decided_at := null;
  new.trial_decided_by := null;
  new.trial_decision_evidence := null;
  if new.trial_decision is null and new.status <> 'EN_PRUEBA' then
    if tg_op = 'UPDATE' and old.status='EN_PRUEBA' and new.status in ('CONSOLIDADO','ESPERA_RUTA') then
      raise exception using errcode='23514', message='La prueba requiere la decision del prospectista.';
    end if;
    return new;
  end if;
  expected_day := sync_private.prospect_weekday(new.visit_day);
  select coalesce(s.sold_at,s.created_at) into sale_at from public.sales s
    where s.id=new.first_sale_id and s.seller_id=new.prospectist_user_id
      and s.store_id=new.store_id and s.deleted_at is null and s.total>0
      and s.status not in ('cancelada','cancelado','cancelled','canceled','anulada');
  if expected_day is null or sale_at is null then
    raise exception using errcode='23514', message='La prueba requiere primera venta valida y dia asignado.';
  end if;
  first_due := (sale_at at time zone 'America/Mexico_City')::date + 14;
  first_due := first_due + ((expected_day-extract(dow from first_due)::integer+7)%7);
  new.first_sale_at := sale_at;
  new.trial_started_at := sale_at;
  new.trial_ends_at := (first_due+14+time '12:00') at time zone 'America/Mexico_City';
  select min((v.arrival_at at time zone 'America/Mexico_City')::date) into first_followup
    from public.visits v where v.seller_id=new.prospectist_user_id and v.store_id=new.store_id
      and v.deleted_at is null and v.status in ('cerrada','completada','completed','closed')
      and v.departure_at is not null
      and extract(dow from v.arrival_at at time zone 'America/Mexico_City')=expected_day
      and (v.arrival_at at time zone 'America/Mexico_City')::date between first_due and business_today;
  select min((v.arrival_at at time zone 'America/Mexico_City')::date) into second_followup
    from public.visits v where v.seller_id=new.prospectist_user_id and v.store_id=new.store_id
      and v.deleted_at is null and v.status in ('cerrada','completada','completed','closed')
      and v.departure_at is not null
      and extract(dow from v.arrival_at at time zone 'America/Mexico_City')=expected_day
      and (v.arrival_at at time zone 'America/Mexico_City')::date between greatest(first_due+14,first_followup+14) and business_today
      and first_followup is not null;
  new.follow_up_due_at := case when second_followup is not null then null
    else (coalesce(first_followup+14,first_due)+time '12:00') at time zone 'America/Mexico_City' end;
  if new.trial_decision is null then return new; end if;
  if auth.uid() is null or auth.uid() <> new.prospectist_user_id
    or not sync_private.has_role(array['Prospector']) then
    raise exception using errcode='42501', message='Solo el prospectista activo puede decidir sobre su prueba.';
  end if;
  if tg_op <> 'UPDATE' or old.status <> 'EN_PRUEBA' or second_followup is null then
    raise exception using errcode='23514', message='Faltan las dos visitas quincenales cerradas.';
  end if;
  select * into selected_store from public.stores where id=new.store_id and deleted_at is null;
  if not found or not exists(select 1 from public.user_operator_memberships m
    where m.user_id=auth.uid() and m.operator_id=selected_store.owner_operator_id and m.active) then
    raise exception using errcode='42501', message='La tienda no pertenece a tu operador activo.';
  end if;
  if new.trial_decision='keep' then
    select * into selected_route from public.routes where id=new.suggested_route_id and deleted_at is null for update;
    if not found or selected_route.owner_operator_id is distinct from selected_store.owner_operator_id
      or sync_private.prospect_weekday(selected_route.visit_day) is distinct from expected_day
      or (selected_route.default_seller_id is distinct from auth.uid() and not exists(
        select 1 from public.route_assignments a where a.route_id=selected_route.id and a.user_id=auth.uid() and a.is_active)) then
      raise exception using errcode='23514', message='No hay una ruta propia asignada para ese dia. Solicita revision al administrador.';
    end if;
    select id into existing_stop from public.route_stores where route_id=selected_route.id and store_id=new.store_id
      order by is_active desc nulls last limit 1 for update;
    select count(*) into active_count from public.route_stores where route_id=selected_route.id and is_active and store_id<>new.store_id;
    if selected_route.max_stores is not null and selected_route.max_stores>0 and active_count>=selected_route.max_stores then
      raise exception using errcode='23514', message='La ruta esta llena. Solicita revision al administrador.';
    end if;
    if existing_stop is not null then update public.route_stores set is_active=true where id=existing_stop;
    else insert into public.route_stores(route_id,store_id,sequence,is_active)
      select selected_route.id,new.store_id,coalesce(max(sequence),0)+1,true from public.route_stores where route_id=selected_route.id;
    end if;
    update public.stores set commercial_status='active',visit_day=initcap(new.visit_day),
      visit_frequency=coalesce(nullif(btrim(visit_frequency),''),'Quincenal'),
      visit_cycle_start_date=case when nullif(btrim(visit_frequency),'') is null
        then coalesce(visit_cycle_start_date,sync_private.prospect_default_cycle(new.store_id,new.prospectist_user_id,new.visit_day,new.first_sale_at))
        else visit_cycle_start_date end
      where id=new.store_id;
    new.status := 'CONSOLIDADO';
    new.route_waiting_since := null;
    new.route_waiting_reason := null;
  elsif new.trial_decision='seller' then
    new.status := 'ESPERA_RUTA';
    new.route_waiting_since := now();
    new.route_waiting_reason := 'Asignar a vendedor';
    update public.stores set commercial_status='trial',visit_day=initcap(new.visit_day) where id=new.store_id;
    update public.route_stores rs set is_active=false from public.routes r
      where rs.route_id=r.id and rs.store_id=new.store_id and r.default_seller_id=auth.uid() and rs.is_active;
  else raise exception using errcode='23514', message='Decision invalida.';
  end if;
  new.trial_decided_by := auth.uid();
  new.trial_decided_at := now();
  new.trial_decision_evidence := jsonb_build_object('first_sale_id',new.first_sale_id,'first_followup',first_followup,
    'second_followup',second_followup,'visit_day',new.visit_day,'route_id',new.suggested_route_id);
  return new;
end;
$function$
;

;
