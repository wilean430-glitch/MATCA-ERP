begin;

alter table public.prospects
  add column if not exists trial_decision text check (trial_decision in ('keep', 'seller')),
  add column if not exists trial_decided_at timestamptz,
  add column if not exists trial_decided_by uuid,
  add column if not exists trial_decision_evidence jsonb;

create or replace function sync_private.prospect_weekday(value text)
returns integer language sql immutable strict set search_path = '' as $$
  select case lower(translate(trim(value),'áéíóúÁÉÍÓÚ','aeiouAEIOU'))
    when 'domingo' then 0 when 'lunes' then 1 when 'martes' then 2
    when 'miercoles' then 3 when 'jueves' then 4 when 'viernes' then 5 when 'sabado' then 6 end
$$;

-- Old clients and the existing cron retain their endpoint, but cannot promote a trial.
create or replace function public.process_matured_prospect_trials(target_prospectist_id uuid default null)
returns jsonb language plpgsql security invoker set search_path = '' as $$
begin
  return jsonb_build_object('consolidated',0,'waiting',0,'requires_explicit_decision',true);
end;
$$;
revoke all on function public.process_matured_prospect_trials(uuid) from public, anon;
grant execute on function public.process_matured_prospect_trials(uuid) to authenticated;

create or replace function sync_private.guard_prospect_trial_review()
returns trigger language plpgsql security invoker set search_path = '' as $$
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
    update public.stores set commercial_status='active',visit_day=initcap(new.visit_day) where id=new.store_id;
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
$$;
drop trigger if exists guard_prospect_trial_review on public.prospects;
create trigger guard_prospect_trial_review before insert or update on public.prospects
  for each row execute function sync_private.guard_prospect_trial_review();

create or replace function public.decide_prospect_trial(p_prospect_id uuid,p_decision text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare p public.prospects%rowtype;
begin
  if auth.uid() is null or not sync_private.has_role(array['Prospector']) then
    raise exception using errcode='42501', message='Se requiere un perfil prospectista activo.';
  end if;
  if p_decision is null or p_decision not in ('keep','seller') then
    raise exception using errcode='23514', message='Decision invalida.';
  end if;
  select * into p from public.prospects where id=p_prospect_id and prospectist_user_id=auth.uid() and deleted_at is null for update;
  if not found then raise exception using errcode='42501', message='Prospecto no disponible para este usuario.'; end if;
  if p.trial_decision is not null then
    if p.trial_decision<>p_decision then raise exception using errcode='23514',message='La decision ya fue confirmada.'; end if;
    return to_jsonb(p);
  end if;
  update public.prospects set trial_decision=p_decision where id=p.id returning * into p;
  return to_jsonb(p);
end;
$$;
revoke all on function public.decide_prospect_trial(uuid,text) from public, anon;
grant execute on function public.decide_prospect_trial(uuid,text) to authenticated;
revoke all on function sync_private.guard_prospect_trial_review() from public, anon;
revoke all on function sync_private.prospect_weekday(text) from public, anon;
grant execute on function sync_private.guard_prospect_trial_review(),sync_private.prospect_weekday(text) to authenticated;

-- Complete only an administrator's actual same-day seller assignment, never a trial timer.
create or replace function sync_private.complete_trial_seller_assignment()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  p public.prospects%rowtype;
  r public.routes%rowtype;
  store_key uuid;
  route_key uuid;
  active_count integer;
begin
  if tg_table_name='stores' then
    if new.route_id is null or new.route_id is not distinct from old.route_id then return new; end if;
    store_key := new.id; route_key := new.route_id;
  else
    if not new.is_active then return new; end if;
    store_key := new.store_id; route_key := new.route_id;
  end if;
  select * into p from public.prospects where store_id=store_key and trial_decision='seller' and status='ESPERA_RUTA' and deleted_at is null for update;
  if not found then return new; end if;
  if not sync_private.has_role(array['Administrador','Supervisor']) then
    raise exception using errcode='42501',message='La asignacion pendiente requiere administracion.';
  end if;
  select * into r from public.routes where id=route_key and deleted_at is null for update;
  if not found or sync_private.prospect_weekday(r.visit_day) is distinct from sync_private.prospect_weekday(p.visit_day)
    or not exists(select 1 from public.stores s where s.id=store_key and s.owner_operator_id=r.owner_operator_id)
    or not exists(select 1 from public.user_roles ur join public.roles role on role.id=ur.role_id
      join public.user_profiles profile on profile.user_id=ur.user_id
      where ur.user_id=r.default_seller_id and ur.deleted_at is null and role.name='Vendedor' and profile.is_active and profile.deleted_at is null)
    or not exists(select 1 from public.user_operator_memberships m where m.user_id=r.default_seller_id and m.operator_id=r.owner_operator_id and m.active) then
    raise exception using errcode='23514',message='Elige una ruta de vendedor activo del mismo operador y dia.';
  end if;
  select count(*) into active_count from public.route_stores where route_id=route_key and is_active and store_id<>store_key;
  if r.max_stores>0 and active_count>=r.max_stores then
    raise exception using errcode='23514',message='La ruta de vendedor esta llena.';
  end if;
  if tg_table_name='stores' then
    if not exists(select 1 from public.route_stores where route_id=route_key and store_id=store_key and is_active) then
      if exists(select 1 from public.route_stores where route_id=route_key and store_id=store_key) then
        update public.route_stores set is_active=true where route_id=route_key and store_id=store_key;
      else
        insert into public.route_stores(route_id,store_id,sequence,is_active)
          select route_key,store_key,coalesce(max(sequence),0)+1,true from public.route_stores where route_id=route_key;
      end if;
    end if;
  end if;
  update public.prospects set status='CONSOLIDADO' where id=p.id;
  update public.stores set commercial_status='active' where id=store_key;
  return new;
end;
$$;
drop trigger if exists complete_trial_seller_store on public.stores;
create trigger complete_trial_seller_store after update of route_id on public.stores
  for each row execute function sync_private.complete_trial_seller_assignment();
drop trigger if exists complete_trial_seller_stop on public.route_stores;
create trigger complete_trial_seller_stop after insert or update on public.route_stores
  for each row execute function sync_private.complete_trial_seller_assignment();
revoke all on function sync_private.complete_trial_seller_assignment() from public, anon;
grant execute on function sync_private.complete_trial_seller_assignment() to authenticated;
notify pgrst, 'reload schema';
commit;
