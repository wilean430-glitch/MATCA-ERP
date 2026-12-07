-- Prepared locally for review; no application or data backfill is performed by preparation.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';
-- Refuse unknown contracts instead of regex-rewriting production functions.
-- Renaming preserves the original implementation and its owner/security settings.
do $compat$
declare actual text;
begin
  if to_regclass('sync_private.route_combinations') is null
    or to_regprocedure('sync_private.combination_person(uuid,uuid)') is null then
    raise exception 'Falta el contrato de rutas combinadas. No se aplicó Reprogramaciones.';
  end if;
  select md5(prosrc) into actual from pg_proc where oid=coalesce(
    to_regprocedure('sync_private.recovery_previous_day_stores(uuid,uuid,date)'),
    to_regprocedure('sync_private.prospector_day_stores(uuid,uuid,date)'));
  if actual is distinct from '63eb983d48edaea2b62347eba9616990' then
    raise exception 'El lector de rutas cambió desde la revisión. Revisa la compatibilidad antes de aplicar.';
  end if;
  select md5(prosrc) into actual from pg_proc where oid=coalesce(
    to_regprocedure('sync_private.recovery_previous_trial_date(public.visits)'),
    to_regprocedure('sync_private.trial_visit_date(public.visits)'));
  if actual is distinct from 'f638538438e319c6a943cef8a3d8bae6' then
    raise exception 'El calendario de pruebas cambió desde la revisión. Revisa la compatibilidad antes de aplicar.';
  end if;
  if to_regprocedure('sync_private.recovery_previous_day_stores(uuid,uuid,date)') is null then
    alter function sync_private.prospector_day_stores(uuid,uuid,date) rename to recovery_previous_day_stores;
  end if;
  if to_regprocedure('sync_private.recovery_previous_trial_date(public.visits)') is null then
    alter function sync_private.trial_visit_date(public.visits) rename to recovery_previous_trial_date;
  end if;
end $compat$;
revoke all on function sync_private.recovery_previous_day_stores(uuid,uuid,date),
  sync_private.recovery_previous_trial_date(public.visits) from public,anon;
grant execute on function sync_private.recovery_previous_day_stores(uuid,uuid,date),
  sync_private.recovery_previous_trial_date(public.visits) to authenticated;

-- Only this narrow reader needs elevated access to the existing private table.
-- It never returns another worker's combination to a prospectist or other operator's to a supervisor.
create or replace function sync_private.recovery_combined_routes()
returns table(route_id uuid,seller_id uuid,operator_id uuid,work_date date)
language sql stable security definer set search_path='' as $$
  select c.primary_route_id,c.seller_id,c.operator_id,c.work_date
  from sync_private.route_combinations c join public.routes r on r.id=c.primary_route_id
  where auth.uid() is not null and c.status='confirmed' and r.is_active and r.deleted_at is null
    and r.owner_operator_id=c.operator_id
    and c.work_date between (statement_timestamp() at time zone 'America/Mexico_City')::date-90
      and (statement_timestamp() at time zone 'America/Mexico_City')::date+90
    and sync_private.combination_person(c.seller_id,c.operator_id)
    and (sync_private.can_supervise(c.operator_id) or c.seller_id=auth.uid()
      and sync_private.is_member(c.operator_id) and sync_private.has_role(array['Prospector']))
$$;
revoke all on function sync_private.recovery_combined_routes() from public,anon;
grant execute on function sync_private.recovery_combined_routes() to authenticated;

create or replace function sync_private.recovery_route_on_day(route_key uuid,seller_key uuid,operator_key uuid,day_key date)
returns boolean language sql stable security invoker set search_path='' as $$
  select auth.uid() is not null
    and (sync_private.can_supervise(operator_key) or seller_key=auth.uid()
      and sync_private.is_member(operator_key) and sync_private.has_role(array['Prospector']))
    and exists(select 1 from public.routes rt where rt.id=route_key and rt.owner_operator_id=operator_key
      and rt.deleted_at is null and rt.is_active)
    and case when exists(select 1 from sync_private.recovery_combined_routes() c
      where c.seller_id=seller_key and c.operator_id=operator_key and c.work_date=day_key)
    then exists(select 1 from sync_private.recovery_combined_routes() c where c.route_id=route_key
      and c.seller_id=seller_key and c.operator_id=operator_key and c.work_date=day_key)
    else sync_private.owns_prospector_route(route_key,seller_key,operator_key)
      and exists(select 1 from public.routes rt where rt.id=route_key
        and sync_private.prospect_weekday(rt.visit_day)=extract(dow from day_key)) end
$$;
revoke all on function sync_private.recovery_route_on_day(uuid,uuid,uuid,date) from public,anon;
grant execute on function sync_private.recovery_route_on_day(uuid,uuid,uuid,date) to authenticated;

set local lock_timeout='3s';
set local statement_timeout='30s';

create table if not exists public.visit_recoveries (
  id uuid primary key default gen_random_uuid(), seller_id uuid not null references auth.users(id),
  operator_id uuid not null references public.operators(id), store_id uuid not null references public.stores(id),
  prospect_id uuid references public.prospects(id), source_route_id uuid not null references public.routes(id),
  source_date date not null, calendar_date date not null, source_visit_id uuid references public.visits(id),
  reason text not null check(reason in ('not_reached','temporarily_closed','shopkeeper_absent')), proposed_date date not null,
  status text not null default 'pending' check(status in ('pending','approved','cancelled')),
  target_date date, target_route_id uuid references public.routes(id), note text not null default '', review_note text not null default '',
  revision integer not null default 1, expected_revision integer not null default 0,
  created_by uuid not null default auth.uid() references auth.users(id), created_at timestamptz not null default clock_timestamp(),
  reviewed_by uuid references auth.users(id), reviewed_at timestamptz,
  unique(seller_id,store_id,source_date), check(proposed_date>source_date),
  check(status<>'approved' or target_date>source_date and target_route_id is not null),
  check(length(note)<=1000 and length(review_note)<=1000)
);
create index if not exists visit_recoveries_operator on public.visit_recoveries(operator_id,status,target_date);
create index if not exists visit_recoveries_target on public.visit_recoveries(seller_id,target_route_id,target_date) where status='approved';
create index if not exists visit_recoveries_visit on public.visit_recoveries(source_visit_id);
create index if not exists visit_recoveries_prospect on public.visit_recoveries(prospect_id);
alter table public.visit_recoveries enable row level security;
revoke all on public.visit_recoveries from public,anon,authenticated;
grant select,insert,update on public.visit_recoveries to authenticated;
drop policy if exists recovery_read on public.visit_recoveries;
create policy recovery_read on public.visit_recoveries for select to authenticated using (
  sync_private.can_supervise(operator_id) or seller_id=(select auth.uid()) and sync_private.is_member(operator_id)
    and sync_private.has_role(array['Prospector']));
drop policy if exists recovery_insert on public.visit_recoveries;
create policy recovery_insert on public.visit_recoveries for insert to authenticated with check (
  sync_private.can_supervise(operator_id) or seller_id=(select auth.uid()) and sync_private.is_member(operator_id)
    and sync_private.has_role(array['Prospector']));
drop policy if exists recovery_review on public.visit_recoveries;
create policy recovery_review on public.visit_recoveries for update to authenticated
  using(sync_private.can_supervise(operator_id)) with check(sync_private.can_supervise(operator_id));

create or replace function sync_private.recovery_completed_visit(r public.visit_recoveries)
returns uuid language sql stable security invoker set search_path='' as $$
  select v.id from public.visits v where r.status='approved' and v.id is distinct from r.source_visit_id
    and v.seller_id=r.seller_id and v.store_id=r.store_id and v.operator_id=r.operator_id and v.route_id=r.target_route_id
    and v.deleted_at is null and v.departure_at is not null and v.status in ('cerrada','completada','completed','closed','FINALIZADA')
    and coalesce(v.final_outcome,'') not in ('TIENDA_CERRADA','TENDERO_AUSENTE','NO_ESTABA_TENDERO')
    and coalesce(v.arrival_at,v.created_at)<=statement_timestamp()
    and coalesce(v.arrival_at,v.created_at)>=r.reviewed_at
    and (coalesce(v.arrival_at,v.created_at) at time zone 'America/Mexico_City')::date=r.target_date
    order by coalesce(v.arrival_at,v.created_at),v.id limit 1
$$;
revoke all on function sync_private.recovery_completed_visit(public.visit_recoveries) from public,anon;
grant execute on function sync_private.recovery_completed_visit(public.visit_recoveries) to authenticated;

create or replace function sync_private.guard_visit_recovery() returns trigger
language plpgsql security invoker set search_path='' as $$
declare today date:=(clock_timestamp() at time zone 'America/Mexico_City')::date; p uuid; v public.visits;
begin
  if auth.uid() is null
    or not (sync_private.can_supervise(new.operator_id) or new.seller_id=auth.uid() and sync_private.is_member(new.operator_id) and sync_private.has_role(array['Prospector']))
    or (tg_op='INSERT' and not (sync_private.owns_prospector_route(new.source_route_id,new.seller_id,new.operator_id) or exists(select 1 from sync_private.recovery_combined_routes() c where c.route_id=new.source_route_id and c.seller_id=new.seller_id and c.operator_id=new.operator_id and c.work_date=new.source_date)))
    or ((tg_op='INSERT' or new.status='approved') and not exists(select 1 from public.stores s where s.id=new.store_id and s.owner_operator_id=new.operator_id
      and s.deleted_at is null and coalesce(s.operative_status,'activa')<>'inactiva')) then
    raise exception 'Tienda, ruta o prospectista fuera del equipo autorizado.' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(new.seller_id::text||':'||new.store_id::text,803));
  if tg_op='INSERT' then
    if new.source_date>today or new.source_date<today-90 or new.proposed_date<today or new.proposed_date>today+90
      or new.status<>'pending' or new.target_date is not null or new.target_route_id is not null then
      raise exception 'La propuesta requiere un pendiente reciente y una fecha futura, sin autorización anticipada.' using errcode='23514';
    end if;
    select pr.id into p from public.prospects pr where pr.store_id=new.store_id and pr.prospectist_user_id=new.seller_id
      and pr.deleted_at is null and pr.status='EN_PRUEBA' and pr.trial_decision is null order by pr.id limit 1;
    new.prospect_id:=p;
    -- Obtain the original calendar slot using the preserved combined-route reader.
    -- This synthetic composite is only a function argument; no visit is inserted.
    v:=jsonb_populate_record(null::public.visits,jsonb_build_object('seller_id',new.seller_id,
      'operator_id',new.operator_id,'store_id',new.store_id,'route_id',new.source_route_id,
      'arrival_at',(new.source_date+time '12:00') at time zone 'America/Mexico_City'));
    new.calendar_date:=coalesce(sync_private.recovery_previous_trial_date(v),new.source_date);
    select coalesce(min(parent.calendar_date),new.calendar_date) into new.calendar_date from public.visit_recoveries parent
      where parent.seller_id=new.seller_id and parent.store_id=new.store_id and parent.target_route_id=new.source_route_id
        and parent.target_date=new.source_date and parent.status='approved';
    if new.source_visit_id is not null then
      select * into v from public.visits where id=new.source_visit_id and deleted_at is null;
      if not found or v.seller_id<>new.seller_id or v.store_id<>new.store_id or v.operator_id<>new.operator_id
        or v.route_id is distinct from new.source_route_id
        or (coalesce(v.arrival_at,v.created_at) at time zone 'America/Mexico_City')::date<>new.source_date
        or v.departure_at is null or v.status not in ('cerrada','completada','completed','closed','FINALIZADA')
        or coalesce(v.final_outcome,'') not in ('TIENDA_CERRADA','TENDERO_AUSENTE','NO_ESTABA_TENDERO') or new.reason is distinct from (case when v.final_outcome='TIENDA_CERRADA' then 'temporarily_closed' else 'shopkeeper_absent' end) then
        raise exception 'Sincroniza primero el intento cerrado. No se puede reprogramar una venta ni una visita en curso.' using errcode='23514';
      end if;
    else
      if new.reason<>'not_reached' or not exists(select 1 from sync_private.prospector_day_stores(new.source_route_id,new.seller_id,new.source_date) d where d.store_id=new.store_id)
        or exists(select 1 from public.visits v2 where v2.seller_id=new.seller_id and v2.store_id=new.store_id and v2.deleted_at is null
          and (v2.status='en_curso' or ((coalesce(v2.arrival_at,v2.created_at) at time zone 'America/Mexico_City')::date=new.source_date
            and (v2.arrival_at is not null or v2.departure_at is not null)))) then
        raise exception 'No coincide con una parada sin visitar. Actualiza y revisa su intento.' using errcode='23514';
      end if;
    end if;
    new.created_by:=auth.uid(); new.created_at:=clock_timestamp(); new.revision:=1;
    new.reviewed_by:=null; new.reviewed_at:=null; new.review_note:='';
  else
    if not sync_private.can_supervise(new.operator_id) then raise exception 'Solo administración o supervisión autoriza.' using errcode='42501'; end if;
    if (to_jsonb(new)-array['target_date','target_route_id','status','review_note','expected_revision','revision','reviewed_by','reviewed_at'])
      is distinct from (to_jsonb(old)-array['target_date','target_route_id','status','review_note','expected_revision','revision','reviewed_by','reviewed_at']) then
      raise exception 'El origen y su autor son inmutables.' using errcode='23514';
    end if;
    if new.expected_revision<>old.revision or old.status='cancelled' or sync_private.recovery_completed_visit(old) is not null then
      raise exception 'La solicitud cambió o ya fue atendida. Actualiza antes de decidir.' using errcode='PT409';
    end if;
    if exists(select 1 from public.visits live where live.seller_id=old.seller_id and live.store_id=old.store_id
      and live.deleted_at is null and live.status='en_curso') then
      raise exception 'La tienda tiene una visita en curso; no se puede mover.' using errcode='PT409';
    end if;
    if new.status not in ('approved','cancelled') then raise exception 'Decisión inválida.' using errcode='23514'; end if;
    if new.status='approved' then
      perform pg_advisory_xact_lock(hashtextextended(new.seller_id::text||':'||new.target_date::text,804));
      if new.target_date is null or new.target_date<today or new.target_date>today+90 or new.target_date<=new.source_date
        or sync_private.recovery_route_on_day(new.target_route_id,new.seller_id,new.operator_id,new.target_date) is not true then
        raise exception 'Elige una ruta del prospectista que corresponda a la fecha autorizada.' using errcode='23514';
      end if;
      if exists(select 1 from public.visit_recoveries r where r.id<>new.id and r.seller_id=new.seller_id
        and r.status='approved' and r.target_date=new.target_date and r.target_route_id<>new.target_route_id) then
        raise exception 'Ya hay recuperaciones autorizadas en otra ruta de esa persona para ese día. Usa el mismo recorrido.' using errcode='PT409';
      end if;
      if exists(select 1 from public.route_executions e where e.seller_id=new.seller_id and e.deleted_at is null and e.status='active'
        and (e.started_at at time zone 'America/Mexico_City')::date=new.target_date and e.route_id<>new.target_route_id) then
        raise exception 'Usa el recorrido que ya está trabajando hoy el prospectista.' using errcode='PT409';
      end if;
      if (select e.status from public.route_executions e where e.seller_id=new.seller_id and e.route_id=new.target_route_id
        and e.deleted_at is null and (e.started_at at time zone 'America/Mexico_City')::date=new.target_date
        order by e.started_at desc limit 1)='completed' then
        raise exception 'Ese recorrido ya terminó. Elige otra fecha para no reabrir su liquidación.' using errcode='PT409';
      end if;
      if exists(select 1 from public.visits done where done.seller_id=new.seller_id and done.store_id=new.store_id and done.deleted_at is null
        and done.departure_at is not null and coalesce(done.final_outcome,'') not in ('TIENDA_CERRADA','TENDERO_AUSENTE','NO_ESTABA_TENDERO')
        and (coalesce(done.arrival_at,done.created_at) at time zone 'America/Mexico_City')::date=new.target_date) then
        raise exception 'La tienda ya fue atendida ese día; no se crea otra visita.' using errcode='PT409';
      end if;
    else new.target_date:=null; new.target_route_id:=null; end if;
    new.reviewed_by:=auth.uid(); new.reviewed_at:=clock_timestamp(); new.revision:=old.revision+1;
  end if;
  return new;
end $$;
revoke all on function sync_private.guard_visit_recovery() from public,anon,authenticated;
drop trigger if exists guard_visit_recovery on public.visit_recoveries;
create trigger guard_visit_recovery before insert or update on public.visit_recoveries for each row execute function sync_private.guard_visit_recovery();

create table if not exists public.visit_recovery_audit (
  id bigint generated always as identity primary key, recovery_id uuid not null references public.visit_recoveries(id),
  operator_id uuid not null references public.operators(id), actor_id uuid not null references auth.users(id),
  previous_value jsonb, confirmed_value jsonb not null, created_at timestamptz not null default clock_timestamp()
);
create index if not exists visit_recovery_audit_operator on public.visit_recovery_audit(operator_id,recovery_id);
alter table public.visit_recovery_audit enable row level security;
revoke all on public.visit_recovery_audit from public,anon,authenticated;
grant select,insert on public.visit_recovery_audit to authenticated;
grant usage,select on sequence public.visit_recovery_audit_id_seq to authenticated;
drop policy if exists recovery_audit_read on public.visit_recovery_audit;
create policy recovery_audit_read on public.visit_recovery_audit for select to authenticated using(sync_private.can_supervise(operator_id));
drop policy if exists recovery_audit_insert on public.visit_recovery_audit;
create policy recovery_audit_insert on public.visit_recovery_audit for insert to authenticated with check(actor_id=(select auth.uid()) and (
  sync_private.can_supervise(operator_id) or exists(select 1 from public.visit_recoveries r where r.id=recovery_id
    and r.operator_id=visit_recovery_audit.operator_id and r.created_by=auth.uid() and r.seller_id=auth.uid())));
create or replace function sync_private.audit_visit_recovery() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  insert into public.visit_recovery_audit(recovery_id,operator_id,actor_id,previous_value,confirmed_value)
    values(new.id,new.operator_id,auth.uid(),case when tg_op='UPDATE' then to_jsonb(old) end,to_jsonb(new));
  return new;
end $$;
revoke all on function sync_private.audit_visit_recovery() from public,anon,authenticated;
drop trigger if exists audit_visit_recovery on public.visit_recoveries;
create trigger audit_visit_recovery after insert or update on public.visit_recoveries for each row execute function sync_private.audit_visit_recovery();
create or replace function sync_private.guard_recovery_audit() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if pg_trigger_depth()<2 then raise exception 'La auditoría solo se registra con la operación.' using errcode='42501'; end if;
  return new;
end $$;
revoke all on function sync_private.guard_recovery_audit() from public,anon,authenticated;
drop trigger if exists guard_recovery_audit on public.visit_recovery_audit;
create trigger guard_recovery_audit before insert on public.visit_recovery_audit for each row execute function sync_private.guard_recovery_audit();

create or replace function public.request_visit_recovery(p_request jsonb) returns public.visit_recoveries
language plpgsql security invoker set search_path='' as $$
declare r public.visit_recoveries;
begin
  perform pg_advisory_xact_lock(hashtextextended((p_request->>'seller_id')||':'||(p_request->>'store_id'),803));
  select * into r from public.visit_recoveries where seller_id=(p_request->>'seller_id')::uuid
    and store_id=(p_request->>'store_id')::uuid and source_date=(p_request->>'source_date')::date;
  if r.id is not null then
    if r.operator_id is distinct from (p_request->>'operator_id')::uuid
      or r.source_route_id is distinct from (p_request->>'source_route_id')::uuid
      or r.source_visit_id is distinct from (p_request->>'source_visit_id')::uuid
      or r.reason is distinct from p_request->>'reason'
      or r.proposed_date is distinct from (p_request->>'proposed_date')::date
      or r.note is distinct from coalesce(p_request->>'note','') then
      raise exception 'Ya existe una solicitud diferente para esta tienda y día. Actualiza antes de cambiarla.' using errcode='PT409';
    end if;
    return r;
  end if;
  insert into public.visit_recoveries(seller_id,operator_id,store_id,source_route_id,source_date,source_visit_id,reason,proposed_date,note)
    values((p_request->>'seller_id')::uuid,(p_request->>'operator_id')::uuid,(p_request->>'store_id')::uuid,
      (p_request->>'source_route_id')::uuid,(p_request->>'source_date')::date,(p_request->>'source_visit_id')::uuid,
      p_request->>'reason',(p_request->>'proposed_date')::date,coalesce(p_request->>'note',''))
    on conflict(seller_id,store_id,source_date) do nothing returning * into r;
  if r.id is null then select * into r from public.visit_recoveries where seller_id=(p_request->>'seller_id')::uuid
    and store_id=(p_request->>'store_id')::uuid and source_date=(p_request->>'source_date')::date; end if;
  if r.id is null then raise exception 'Solicitud fuera del equipo autorizado.' using errcode='42501'; end if;
  return r;
end $$;
create or replace function public.review_visit_recovery(p_id uuid,p_revision integer,p_decision text,p_date date,p_route uuid,p_note text)
returns public.visit_recoveries language plpgsql security invoker set search_path='' as $$
declare r public.visit_recoveries;
begin
  select * into r from public.visit_recoveries where id=p_id for update;
  if r.id is null or sync_private.can_supervise(r.operator_id) is not true then
    raise exception 'Solo administración o supervisión de este equipo autoriza.' using errcode='42501';
  end if;
  -- A lost response can be retried without a second review or audit entry.
  if r.revision=p_revision+1 and r.reviewed_by=auth.uid() and r.status=p_decision
    and r.target_date is not distinct from (case when p_decision='approved' then p_date end)
    and r.target_route_id is not distinct from (case when p_decision='approved' then p_route end)
    and r.review_note=coalesce(p_note,'') then return r; end if;
  update public.visit_recoveries set status=p_decision,target_date=p_date,target_route_id=p_route,review_note=coalesce(p_note,''),expected_revision=p_revision
    where id=p_id and revision=p_revision returning * into r;
  if r.id is null then raise exception 'La solicitud cambió o no tienes permiso. Actualiza.' using errcode='PT409'; end if;
  return r;
end $$;
create or replace function public.visit_recovery_snapshot() returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare items jsonb; routes_data jsonb;
begin
  if auth.uid() is null then raise exception 'Inicia sesión.' using errcode='42501'; end if;
  if (select count(*) from public.visit_recoveries)>10000 then raise exception 'Consulta demasiado grande; requiere paginación.'; end if;
  select coalesce(jsonb_agg(to_jsonb(r)||jsonb_build_object('completed_visit_id',sync_private.recovery_completed_visit(r),
    'continued_by_id',(select child.id from public.visit_recoveries child where r.status='approved' and child.id<>r.id
      and child.seller_id=r.seller_id and child.store_id=r.store_id and child.source_date=r.target_date
      and child.source_route_id=r.target_route_id and child.calendar_date=r.calendar_date and child.status<>'cancelled'
      and child.created_at>=r.reviewed_at order by child.created_at desc limit 1),
    'store',jsonb_build_object('id',s.id,'name',s.name,'code',s.code,'operative_status',s.operative_status,
      'owner_operator_id',s.owner_operator_id,'store_locations',coalesce((select jsonb_agg(to_jsonb(l)) from public.store_locations l where l.store_id=s.id and l.deleted_at is null),'[]'::jsonb)),
    'seller_name',(select coalesce(u.display_name,u.full_name) from public.user_profiles u where u.user_id=r.seller_id and u.deleted_at is null limit 1))
    order by r.source_date desc,r.id),'[]') into items from public.visit_recoveries r join public.stores s on s.id=r.store_id where s.deleted_at is null;
  select coalesce(jsonb_agg(d.value order by d.value->>'seller_id',d.value->>'id',d.value->>'work_date'),'[]') into routes_data from (
    select to_jsonb(r)||jsonb_build_object('seller_id',m.user_id) value
    from public.routes r join public.user_operator_memberships m on m.operator_id=r.owner_operator_id and m.active
    where r.deleted_at is null and r.is_active and (sync_private.can_supervise(r.owner_operator_id) or m.user_id=auth.uid())
      and sync_private.owns_prospector_route(r.id,m.user_id,r.owner_operator_id)
    union
    select to_jsonb(r)||jsonb_build_object('seller_id',c.seller_id,'work_date',c.work_date)
    from sync_private.recovery_combined_routes() c join public.routes r on r.id=c.route_id
  ) d;
  return jsonb_build_object('protocol',1,'actor_id',auth.uid(),'snapshot_at',statement_timestamp(),'requests',items,'routes',routes_data);
end $$;
revoke all on function public.request_visit_recovery(jsonb),public.review_visit_recovery(uuid,integer,text,date,uuid,text),public.visit_recovery_snapshot() from public,anon;
grant execute on function public.request_visit_recovery(jsonb),public.review_visit_recovery(uuid,integer,text,date,uuid,text),public.visit_recovery_snapshot() to authenticated;

-- Preserve normal/combined membership and its mixed proximity order. Append only
-- approved date-specific extras; never write assignments, journeys or transactions.
create or replace function sync_private.prospector_day_stores(route_key uuid,seller_key uuid,work_day date)
returns table(store_id uuid,kind text,ordinal bigint)
language sql stable security invoker set search_path='' as $$
  with candidates as (
    select d.store_id,d.kind,d.ordinal
    from sync_private.recovery_previous_day_stores(route_key,seller_key,work_day) d
    where not exists(select 1 from public.visit_recoveries r where r.seller_id=seller_key
      and r.store_id=d.store_id and r.target_date=work_day and r.status='approved' and r.target_route_id<>route_key)
    union all
    select r.store_id,case when r.prospect_id is null then 'route' else 'prospect' end,
      1000000::bigint
    from public.visit_recoveries r join public.stores s on s.id=r.store_id
    where r.seller_id=seller_key and r.target_route_id=route_key and r.target_date=work_day and r.status='approved'
      and s.owner_operator_id=r.operator_id and s.deleted_at is null and coalesce(s.operative_status,'activa')<>'inactiva'
      and sync_private.recovery_route_on_day(route_key,seller_key,r.operator_id,work_day)
  ), unique_stops as (
    select distinct on(c.store_id) c.store_id,c.kind,c.ordinal
    from candidates c order by c.store_id,c.ordinal,c.kind
  ) select d.store_id,d.kind,row_number() over(order by d.ordinal,d.store_id)
    from unique_stops d order by d.ordinal,d.store_id
$$;
revoke all on function sync_private.prospector_day_stores(uuid,uuid,date) from public,anon;
grant execute on function sync_private.prospector_day_stores(uuid,uuid,date) to authenticated;

-- A closed shop is an attempt, not a trial follow-up. An authorized completed
-- recovery uses its original logical slot, otherwise the combined calendar wins.
create or replace function sync_private.trial_visit_date(v public.visits) returns date
language sql stable security invoker set search_path='' as $$
  select case when v.deleted_at is not null or v.departure_at is null
    or coalesce(v.status,'') not in ('cerrada','completada','completed','closed','FINALIZADA')
    or upper(coalesce(v.final_outcome,'')) in ('TIENDA_CERRADA','TENDERO_AUSENTE','NO_ESTABA_TENDERO')
    or coalesce(v.arrival_at,v.created_at)>statement_timestamp() then null
  else coalesce((select min(r.calendar_date) from public.visit_recoveries r
    where r.prospect_id is not null and r.seller_id=v.seller_id and r.store_id=v.store_id
      and sync_private.recovery_completed_visit(r)=v.id),sync_private.recovery_previous_trial_date(v)) end
$$;
revoke all on function sync_private.trial_visit_date(public.visits) from public,anon;
grant execute on function sync_private.trial_visit_date(public.visits) to authenticated;

commit;
