begin;
set local lock_timeout='3s';
set local statement_timeout='30s';
create table public.additional_journey_requests (
 id uuid primary key default gen_random_uuid(), seller_id uuid not null references auth.users(id),
 operator_id uuid not null references public.operators(id), work_date date not null,
 source_journey_id uuid not null references public.seller_journeys(id),
 reason text not null check(length(trim(reason)) between 3 and 240),
 status text not null default 'pending' check(status in ('pending','approved','rejected','consumed')),
 route_id uuid references public.routes(id), reviewed_by uuid references auth.users(id),
 review_note text not null default '' check(length(review_note)<=240), reviewed_at timestamptz,
 used_journey_id uuid unique references public.seller_journeys(id),
 created_at timestamptz not null default clock_timestamp(), updated_at timestamptz not null default clock_timestamp()
);
create unique index additional_journey_open_request on public.additional_journey_requests(seller_id,operator_id,work_date) where status in ('pending','approved');
create index additional_journey_operator on public.additional_journey_requests(operator_id,work_date);
create index additional_journey_seller_date on public.additional_journey_requests(seller_id,work_date desc);
create index additional_journey_source on public.additional_journey_requests(source_journey_id);
alter table public.seller_journeys add column additional_request_id uuid unique references public.additional_journey_requests(id),
 add column void_reason text, add column voided_by uuid references auth.users(id);
create table public.journey_control_audit (
 id bigint generated always as identity primary key, seller_id uuid not null, operator_id uuid,
 actor_id uuid, journey_id uuid, request_id uuid, action text not null,
 before_value jsonb, after_value jsonb not null, created_at timestamptz not null default clock_timestamp()
);
create index journey_control_audit_scope on public.journey_control_audit(operator_id,seller_id,created_at);
alter table public.additional_journey_requests enable row level security;
alter table public.journey_control_audit enable row level security;
revoke all on public.additional_journey_requests,public.journey_control_audit from public,anon,authenticated;
grant select on public.additional_journey_requests,public.journey_control_audit to authenticated;
create policy additional_journey_read on public.additional_journey_requests for select to authenticated using (
 sync_private.can_supervise(operator_id) or seller_id=(select auth.uid()) and sync_private.is_member(operator_id));
create policy journey_control_audit_read on public.journey_control_audit for select to authenticated using (
 sync_private.can_supervise(operator_id) or seller_id=(select auth.uid()) and sync_private.is_member(operator_id));

create function sync_private.journey_route_allowed(route_key uuid,seller_key uuid,operator_key uuid,day_key date)
returns boolean language sql stable security invoker set search_path='' as $$
 select sync_private.owns_prospector_route(route_key,seller_key,operator_key) and exists(
 select 1 from public.routes r where r.id=route_key and r.is_active and r.deleted_at is null
 and r.owner_operator_id=operator_key and (sync_private.prospect_weekday(r.visit_day)=extract(dow from day_key)::integer
 or exists(select 1 from public.route_assignments a where a.route_id=r.id and a.user_id=seller_key and a.is_active and a.assigned_date=day_key)))
$$;
revoke all on function sync_private.journey_route_allowed(uuid,uuid,uuid,date) from public,anon;
grant execute on function sync_private.journey_route_allowed(uuid,uuid,uuid,date) to authenticated;

create function sync_private.assert_empty_journey(j public.seller_journeys)
returns void language plpgsql security invoker set search_path='' as $$
begin
 if j.status<>'active' or j.finished_at is not null or j.deleted_at is not null
 or exists(select 1 from public.visits v where v.seller_id=j.seller_id and coalesce(v.arrival_at,v.created_at)>=j.started_at)
 or exists(select 1 from public.sales s where s.seller_id=j.seller_id and coalesce(s.sold_at,s.created_at)>=j.started_at)
 or exists(select 1 from public.payments p where p.seller_id=j.seller_id and coalesce(p.paid_at,p.created_at)>=j.started_at)
 or exists(select 1 from public.change_headers c where c.seller_id=j.seller_id and c.created_at>=j.started_at)
 or exists(select 1 from public.movements m where m.seller_id=j.seller_id and m.created_at>=j.started_at)
 or exists(select 1 from public.route_executions e where e.seller_id=j.seller_id and e.started_at>=j.started_at)
 or exists(select 1 from public.route_closures c where c.journey_id=j.id)
 then raise exception 'La jornada tiene actividad o ya terminó. No puede anularse como inicio accidental.' using errcode='PT409'; end if;
end $$;
revoke all on function sync_private.assert_empty_journey(public.seller_journeys) from public,anon,authenticated;

create function sync_private.guard_controlled_journey() returns trigger language plpgsql security definer set search_path='' as $$
declare approval public.additional_journey_requests%rowtype;
begin
 perform pg_advisory_xact_lock(hashtextextended(new.seller_id::text,711));
 if tg_op='UPDATE' then
  if old.status='completed' and (new.status<>'completed' or new.finished_at is distinct from old.finished_at) then raise exception 'La jornada terminada conserva su cierre.' using errcode='23514'; end if;
  if old.deleted_at is not null and new is distinct from old then raise exception 'La jornada fue anulada. Sincroniza el equipo.' using errcode='PT409'; end if;
  if new.seller_id is distinct from old.seller_id or new.operator_id is distinct from old.operator_id
   or new.started_at is distinct from old.started_at or new.additional_request_id is distinct from old.additional_request_id
   or old.route_id is not null and new.route_id is distinct from old.route_id then
   raise exception 'No se puede cambiar la identidad de una jornada.' using errcode='23514'; end if;
  if new.deleted_at is distinct from old.deleted_at then
   if not sync_private.can_supervise(old.operator_id) or new.voided_by is distinct from auth.uid()
    or length(trim(coalesce(new.void_reason,''))) not between 3 and 240 then
    raise exception 'Solo administración o supervisión puede anular un inicio vacío, con motivo.' using errcode='42501'; end if;
   perform sync_private.assert_empty_journey(old);
  elsif new.void_reason is distinct from old.void_reason or new.voided_by is distinct from old.voided_by then
   raise exception 'La anulación requiere una operación completa.' using errcode='23514'; end if;
  return new;
 end if;
 if new.deleted_at is not null or new.void_reason is not null or new.voided_by is not null then raise exception 'No se puede crear una jornada anulada.' using errcode='23514'; end if;
 if new.started_at>clock_timestamp()+interval '5 minutes' or exists(select 1 from public.seller_journeys j where j.seller_id=new.seller_id and j.deleted_at is null and j.status='completed' and j.finished_at>=new.started_at) then
  raise exception 'El inicio no puede anteceder al cierre anterior ni estar en el futuro. Revisa la fecha del equipo.' using errcode='PT409'; end if;
 if exists(select 1 from public.seller_journeys j where j.seller_id=new.seller_id and j.deleted_at is null and j.status='completed'
  and (j.started_at at time zone 'America/Mexico_City')::date=(new.started_at at time zone 'America/Mexico_City')::date) then
  select * into approval from public.additional_journey_requests where id=new.additional_request_id for update;
  if not found or new.status<>'active' or approval.status<>'approved' or approval.seller_id<>new.seller_id or approval.operator_id is distinct from new.operator_id
   or approval.route_id is distinct from new.route_id or approval.work_date<>(new.started_at at time zone 'America/Mexico_City')::date
   or approval.work_date<>(clock_timestamp() at time zone 'America/Mexico_City')::date
   or not sync_private.journey_route_allowed(new.route_id,new.seller_id,new.operator_id,approval.work_date) then
   raise exception 'Tu jornada de ese día ya terminó. Solicita y espera autorización para una jornada adicional.' using errcode='PT409'; end if;
 elsif new.additional_request_id is not null then raise exception 'La autorización no corresponde a una jornada adicional.' using errcode='PT409'; end if;
 return new;
end $$;
revoke all on function sync_private.guard_controlled_journey() from public,anon,authenticated;
create trigger guard_controlled_journey before insert or update on public.seller_journeys for each row execute function sync_private.guard_controlled_journey();

create function sync_private.audit_controlled_journey() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='INSERT' and new.additional_request_id is not null then
  update public.additional_journey_requests set status='consumed',used_journey_id=new.id,updated_at=clock_timestamp() where id=new.additional_request_id and status='approved';
 end if;
 if tg_op='INSERT' or new.status is distinct from old.status or new.deleted_at is distinct from old.deleted_at then
  insert into public.journey_control_audit(seller_id,operator_id,actor_id,journey_id,request_id,action,before_value,after_value)
  values(new.seller_id,new.operator_id,auth.uid(),new.id,new.additional_request_id,
   case when new.deleted_at is not null then 'annul_empty' when tg_op='INSERT' then 'start' else 'finish' end,
   case when tg_op='UPDATE' then to_jsonb(old) end,to_jsonb(new));
 end if;
 return new;
end $$;
revoke all on function sync_private.audit_controlled_journey() from public,anon,authenticated;
create trigger audit_controlled_journey after insert or update on public.seller_journeys for each row execute function sync_private.audit_controlled_journey();

create function sync_private.journey_control_command(command text,body jsonb) returns jsonb
language plpgsql security definer set search_path='' set lock_timeout='3s' as $$
declare actor uuid:=auth.uid(); day_key date:=(clock_timestamp() at time zone 'America/Mexico_City')::date;
 req public.additional_journey_requests%rowtype; j public.seller_journeys%rowtype; seller uuid; op uuid;
 key uuid; result jsonb; routes jsonb; requests jsonb; journals jsonb;
begin
 if actor is null or not sync_private.has_role(array['Administrador','Supervisor','Prospector']) then raise exception 'Inicia sesión con un perfil autorizado.' using errcode='42501'; end if;
 if command='snapshot' then
  seller:=coalesce(nullif(body->>'seller_id','')::uuid,actor);
  if seller<>actor and not exists(select 1 from public.user_operator_memberships m where m.user_id=seller and m.active and sync_private.can_supervise(m.operator_id)) then raise exception 'No puedes consultar este equipo.' using errcode='42501'; end if;
  select coalesce(jsonb_agg(to_jsonb(r) order by r.created_at desc),'[]') into requests from public.additional_journey_requests r where r.seller_id=seller and r.work_date>=day_key-14
   and (seller=actor and sync_private.is_member(r.operator_id) or sync_private.can_supervise(r.operator_id));
  select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'name',r.name,'operator_id',r.owner_operator_id) order by r.name),'[]') into routes
   from public.routes r where sync_private.journey_route_allowed(r.id,seller,r.owner_operator_id,day_key)
    and (seller=actor and sync_private.is_member(r.owner_operator_id) or sync_private.can_supervise(r.owner_operator_id));
  select coalesce(jsonb_agg(to_jsonb(row_data) order by row_data.started_at desc),'[]') into journals from (
   select sj.* from public.seller_journeys sj where sj.seller_id=seller and (sj.started_at>=clock_timestamp()-interval '30 days' or sj.status='active')
    and (seller=actor and sync_private.is_member(sj.operator_id) or sync_private.can_supervise(sj.operator_id)) order by sj.started_at desc limit 100) row_data;
  return jsonb_build_object('protocol',1,'actor_id',actor,'seller_id',seller,'today',day_key,'requests',requests,'routes',routes,'journeys',journals,
    'manager',seller<>actor and exists(select 1 from public.user_operator_memberships m where m.user_id=seller and m.active and sync_private.can_supervise(m.operator_id)));
 elsif command='request' then
  op:=(body->>'operator_id')::uuid; seller:=actor;
  if not sync_private.has_role(array['Prospector']) or not sync_private.is_member(op) or length(trim(coalesce(body->>'reason',''))) not between 3 and 240 then raise exception 'Indica un motivo y un operador autorizado.' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(seller::text,711));
  if exists(select 1 from public.seller_journeys where seller_id=seller and status='active' and deleted_at is null) then raise exception 'Primero termina o revisa la jornada activa.' using errcode='PT409'; end if;
  select * into j from public.seller_journeys where seller_id=seller and operator_id=op and status='completed' and deleted_at is null
    and (started_at at time zone 'America/Mexico_City')::date=day_key order by started_at desc limit 1;
  if not found then raise exception 'No hay una jornada terminada hoy para solicitar otra.' using errcode='PT409'; end if;
  insert into public.additional_journey_requests(seller_id,operator_id,work_date,source_journey_id,reason) values(seller,op,day_key,j.id,trim(body->>'reason'))
    on conflict(seller_id,operator_id,work_date) where status in ('pending','approved') do update set reason=public.additional_journey_requests.reason returning * into req;
  return to_jsonb(req);
 elsif command in ('approve','reject','start') then
  key:=(body->>'request_id')::uuid;
  select seller_id into seller from public.additional_journey_requests where id=key;
  if seller is null then raise exception 'Solicitud no disponible.' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(seller::text,711));
  select * into req from public.additional_journey_requests where id=key for update;
  if req.work_date<>day_key then raise exception 'La solicitud corresponde a otro día. Debe revisarse de nuevo.' using errcode='PT409'; end if;
  if command='start' then
   if actor<>req.seller_id or not sync_private.has_role(array['Prospector']) or not sync_private.is_member(req.operator_id) then raise exception 'Solo el prospectista puede iniciar su jornada autorizada.' using errcode='42501'; end if;
   if req.status='consumed' then select * into j from public.seller_journeys where id=req.used_journey_id and deleted_at is null; if not found or j.status<>'active' then raise exception 'La autorización ya fue usada y esa jornada terminó.' using errcode='PT409'; end if; return to_jsonb(j); end if;
   if req.status<>'approved' then raise exception 'Espera la autorización antes de iniciar.' using errcode='PT409'; end if;
   if exists(select 1 from public.seller_journeys where seller_id=seller and status='active' and deleted_at is null) then raise exception 'Ya existe una jornada activa.' using errcode='PT409'; end if;
   insert into public.seller_journeys(seller_id,operator_id,route_id,additional_request_id,started_at,status)
    values(req.seller_id,req.operator_id,req.route_id,req.id,clock_timestamp(),'active') returning * into j;
   return to_jsonb(j);
  end if;
  if not sync_private.can_supervise(req.operator_id) or actor=req.seller_id then raise exception 'Solo administración o un supervisor del operador puede autorizar.' using errcode='42501'; end if;
  if req.status<>'pending' then raise exception 'La solicitud ya fue revisada. Actualiza la pantalla.' using errcode='PT409'; end if;
  if length(coalesce(body->>'note',''))>240 or command='reject' and length(trim(coalesce(body->>'note','')))<3 then raise exception 'Indica el motivo de la decisión.' using errcode='23514'; end if;
  if command='approve' and not sync_private.journey_route_allowed((body->>'route_id')::uuid,req.seller_id,req.operator_id,day_key) then raise exception 'Elige una ruta de hoy asignada a este prospectista y operador.' using errcode='42501'; end if;
  update public.additional_journey_requests set status=case when command='approve' then 'approved' else 'rejected' end,
    route_id=case when command='approve' then (body->>'route_id')::uuid end,reviewed_by=actor,reviewed_at=clock_timestamp(),review_note=coalesce(body->>'note',''),updated_at=clock_timestamp() where id=key returning * into req;
  return to_jsonb(req);
 elsif command='annul' then
  select * into j from public.seller_journeys where id=(body->>'journey_id')::uuid;
  if not found or not sync_private.can_supervise(j.operator_id) then raise exception 'No tienes permiso para revisar esta jornada.' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(j.seller_id::text,711));
  select * into j from public.seller_journeys where id=j.id for update;
  if j.deleted_at is not null then return to_jsonb(j); end if;
  if length(trim(coalesce(body->>'reason',''))) not between 3 and 240 then raise exception 'Indica el motivo de anulación.' using errcode='23514'; end if;
  perform sync_private.assert_empty_journey(j);
  update public.seller_journeys set deleted_at=clock_timestamp(),void_reason=trim(body->>'reason'),voided_by=actor,updated_at=clock_timestamp() where id=j.id returning * into j;
  return to_jsonb(j);
 end if;
 raise exception 'Operación de jornada no disponible.' using errcode='23514';
end $$;
revoke all on function sync_private.journey_control_command(text,jsonb) from public,anon;
grant execute on function sync_private.journey_control_command(text,jsonb) to authenticated;
create function public.journey_control_command(p_command text,p_body jsonb default '{}') returns jsonb
language sql security invoker set search_path='' as $$ select sync_private.journey_control_command(p_command,p_body) $$;
revoke all on function public.journey_control_command(text,jsonb) from public,anon;
grant execute on function public.journey_control_command(text,jsonb) to authenticated;

create function sync_private.audit_additional_request() returns trigger language plpgsql security definer set search_path='' as $$ begin
 if tg_op='INSERT' or new.status is distinct from old.status then
 insert into public.journey_control_audit(seller_id,operator_id,actor_id,request_id,action,before_value,after_value)
 values(new.seller_id,new.operator_id,auth.uid(),new.id,'request_'||new.status,case when tg_op='UPDATE' then to_jsonb(old) end,to_jsonb(new)); end if; return new;
end $$;
revoke all on function sync_private.audit_additional_request() from public,anon,authenticated;
create trigger audit_additional_request after insert or update on public.additional_journey_requests for each row execute function sync_private.audit_additional_request();
create function sync_private.guard_additional_journey_visit() returns trigger language plpgsql security definer set search_path='' as $$
declare j public.seller_journeys%rowtype;
begin
 select * into j from public.seller_journeys where seller_id=new.seller_id and status='active' and deleted_at is null and additional_request_id is not null order by started_at desc limit 1;
 if not found or coalesce(new.arrival_at,new.created_at)<j.started_at then return new; end if;
 if new.route_id is distinct from j.route_id or new.operator_id is distinct from j.operator_id then raise exception 'La jornada adicional solo permite el recorrido autorizado.' using errcode='42501'; end if;
 if exists(select 1 from public.visits v where v.id<>new.id and v.seller_id=new.seller_id and v.store_id=new.store_id and v.deleted_at is null
  and v.status in ('cerrada','completada','FINALIZADA') and coalesce(v.arrival_at,v.created_at)<j.started_at
  and (coalesce(v.arrival_at,v.created_at) at time zone 'America/Mexico_City')::date=(j.started_at at time zone 'America/Mexico_City')::date)
  and not (coalesce(new.idempotency_key,'') like 'admin-extra-visit:%' and (sync_private.can_supervise(j.operator_id) or tg_op='UPDATE' and old.idempotency_key=new.idempotency_key)) then
  raise exception 'Esta tienda ya fue atendida hoy. La jornada adicional conserva solo las pendientes.' using errcode='PT409'; end if;
 if not exists(select 1 from sync_private.prospector_day_stores(j.route_id,j.seller_id,(j.started_at at time zone 'America/Mexico_City')::date) d where d.store_id=new.store_id) then raise exception 'La tienda no pertenece a las visitas pendientes del recorrido autorizado.' using errcode='PT409'; end if;
 return new;
end $$;
revoke all on function sync_private.guard_additional_journey_visit() from public,anon,authenticated;
create trigger guard_additional_journey_visit before insert or update on public.visits for each row execute function sync_private.guard_additional_journey_visit();
notify pgrst,'reload schema';
commit;
