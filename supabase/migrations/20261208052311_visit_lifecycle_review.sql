begin;
set local lock_timeout='3s';
set local statement_timeout='30s';

-- Metadata only. Existing sales, payments, changes and movements are never rewritten.
alter table public.visits add column repeat_of_visit_id uuid references public.visits(id),
  add column administrative_closed_at timestamptz,
  add column administrative_closed_by uuid,
  add column administrative_close_reason text;
alter table public.visits add constraint visits_administrative_close_complete check (
  administrative_closed_at is null and administrative_closed_by is null and administrative_close_reason is null
  or administrative_closed_at is not null and administrative_closed_by is not null
    and length(btrim(administrative_close_reason)) between 10 and 500
    and status='cerrada' and domain_state='FINALIZADA');
create unique index visits_repeat_parent_once on public.visits(repeat_of_visit_id) where repeat_of_visit_id is not null;
create index visits_open_lifecycle_lookup on public.visits(seller_id,operator_id,store_id,arrival_at)
  where deleted_at is null and status in ('en_curso','reenviada_al_final','pendiente');

create table public.visit_administrative_closures(
  id uuid primary key default gen_random_uuid(), visit_id uuid not null unique references public.visits(id),
  seller_id uuid not null,operator_id uuid not null,store_id uuid not null,
  closed_by uuid not null,closed_at timestamptz not null,reason text not null check(length(btrim(reason)) between 10 and 500),
  origin_device_confirmed boolean not null check(origin_device_confirmed),
  before_visit jsonb not null,after_visit jsonb not null,evidence jsonb not null
);
alter table public.visit_administrative_closures enable row level security;
revoke all on public.visit_administrative_closures from public,anon,authenticated;
grant select on public.visit_administrative_closures to authenticated;
create policy visit_administrative_closures_read on public.visit_administrative_closures for select to authenticated
  using(sync_private.has_role(array['Administrador','Supervisor']) and sync_private.can_supervise(operator_id));

create function sync_private.visit_review_evidence(p_visit uuid) returns jsonb
language sql stable security definer set search_path='' as $$
select jsonb_build_object(
 'visit',(select to_jsonb(v) from public.visits v where v.id=p_visit),
 'sales',coalesce((select jsonb_agg(to_jsonb(s) order by s.id) from public.sales s where s.visit_id=p_visit),'[]'),
 'sale_items',coalesce((select jsonb_agg(to_jsonb(i) order by i.id) from public.sale_items i join public.sales s on s.id=i.sale_id where s.visit_id=p_visit),'[]'),
 'payments',coalesce((select jsonb_agg(to_jsonb(p) order by p.id) from public.payments p where p.visit_id=p_visit),'[]'),
 'movements',coalesce((select jsonb_agg(to_jsonb(m) order by m.id) from public.movements m where m.visit_id=p_visit),'[]'),
 'changes',coalesce((select jsonb_agg(to_jsonb(c) order by c.id) from public.change_headers c where c.visit_id=p_visit),'[]'),
 'change_items',coalesce((select jsonb_agg(to_jsonb(i) order by i.id) from public.change_items i join public.change_headers c on c.id=i.change_id where c.visit_id=p_visit),'[]'))
$$;
revoke all on function sync_private.visit_review_evidence(uuid) from public,anon,authenticated;

create function sync_private.guard_visit_lifecycle() returns trigger
language plpgsql security definer set search_path='' as $$
declare parent public.visits%rowtype; boundary timestamptz;
begin
 if current_setting('role',true) in ('anon','authenticated') and (auth.uid() is null
   or not coalesce(sync_private.can_sell(new.operator_id,new.seller_id) or sync_private.can_supervise(new.operator_id),false)) then
  raise exception 'No tienes permiso para operar esta visita.' using errcode='42501';end if;
 if tg_op='UPDATE' then
  if new.repeat_of_visit_id is distinct from old.repeat_of_visit_id then raise exception 'La visita anterior de referencia no puede cambiar.' using errcode='23514';end if;
  if old.administrative_closed_at is not null and to_jsonb(new)-array['updated_at','sync_status'] is distinct from to_jsonb(old)-array['updated_at','sync_status'] then
   raise exception 'Esta visita antigua ya fue regularizada. Sincroniza para ver su cierre; no se puede reabrir.' using errcode='PT409';end if;
 end if;
 if new.administrative_closed_at is not null and (tg_op='INSERT' or old.administrative_closed_at is null) then
  if not exists(select 1 from public.visit_administrative_closures a where a.visit_id=new.id
   and a.closed_by=new.administrative_closed_by and a.closed_at=new.administrative_closed_at and a.reason=new.administrative_close_reason
   and a.after_visit-array['updated_at','sync_status']=to_jsonb(new)-array['updated_at','sync_status']) then raise exception 'El cierre antiguo requiere revisión administrativa auditada.' using errcode='42501';end if;
 end if;
 if new.repeat_of_visit_id is not null then
  select * into parent from public.visits where id=new.repeat_of_visit_id for share;
  if not found or parent.deleted_at is not null or parent.administrative_closed_at is not null
   or parent.seller_id is distinct from new.seller_id or parent.operator_id is distinct from new.operator_id or parent.store_id is distinct from new.store_id
   or parent.id=new.id or not (parent.status in ('cerrada','completada','cancelada') or parent.domain_state='FINALIZADA')
   or (coalesce(parent.arrival_at,parent.created_at) at time zone 'America/Mexico_City')::date is distinct from (coalesce(new.arrival_at,new.created_at) at time zone 'America/Mexico_City')::date
   or coalesce(new.arrival_at,new.created_at)<coalesce(parent.departure_at,parent.created_at) then
    raise exception 'Otra visita requiere una visita anterior terminada, del mismo día, tienda, cuenta y operador.' using errcode='23514';
  end if;
 end if;
 if new.deleted_at is null and new.status in ('en_curso','pendiente','reenviada_al_final') and new.domain_state is distinct from 'FINALIZADA'
   and (tg_op='INSERT' or old.status is distinct from new.status or old.arrival_at is distinct from new.arrival_at or old.deleted_at is distinct from new.deleted_at) then
  perform pg_advisory_xact_lock(hashtextextended(new.seller_id::text||':'||coalesce(new.operator_id::text,'')||':'||new.store_id::text,0));
  select j.started_at into boundary from public.seller_journeys j where j.seller_id=new.seller_id and j.operator_id is not distinct from new.operator_id
    and j.status='active' and j.deleted_at is null and j.started_at<=coalesce(new.arrival_at,new.created_at) order by j.started_at desc limit 1;
  if tg_op='INSERT' and new.repeat_of_visit_id is null
    and (coalesce(new.arrival_at,new.created_at) at time zone 'America/Mexico_City')::date=(clock_timestamp() at time zone 'America/Mexico_City')::date
    and exists(select 1 from public.visits v where v.id<>new.id and v.seller_id=new.seller_id
    and v.operator_id is not distinct from new.operator_id and v.store_id=new.store_id and v.deleted_at is null
    and (v.status in ('cerrada','completada','cancelada') or v.domain_state='FINALIZADA')
    and (coalesce(v.arrival_at,v.created_at) at time zone 'America/Mexico_City')::date=(coalesce(new.arrival_at,new.created_at) at time zone 'America/Mexico_City')::date
    and (boundary is null or coalesce(v.arrival_at,v.created_at)>=boundary))
    and not (sync_private.can_supervise(new.operator_id) and exists(select 1 from public.visits p
      where new.idempotency_key='admin-extra-visit:'||p.id::text and p.seller_id=new.seller_id and p.operator_id is not distinct from new.operator_id
      and p.store_id=new.store_id and p.deleted_at is null and (p.status in ('cerrada','completada') or p.domain_state='FINALIZADA'))) then
    raise exception 'La tienda ya tiene una visita terminada hoy. Abre su resumen y elige iniciar otra visita.' using errcode='PT409';end if;
  if exists(select 1 from public.visits v where v.id<>new.id and v.seller_id=new.seller_id and v.operator_id is not distinct from new.operator_id
    and v.store_id=new.store_id and v.deleted_at is null and v.administrative_closed_at is null and v.status in ('en_curso','pendiente','reenviada_al_final')
    and v.domain_state is distinct from 'FINALIZADA'
    and (coalesce(v.arrival_at,v.created_at) at time zone 'America/Mexico_City')::date=(coalesce(new.arrival_at,new.created_at) at time zone 'America/Mexico_City')::date
    and (boundary is null or coalesce(v.arrival_at,v.created_at)>=boundary)) then
    raise exception 'Ya hay una visita actual abierta en esta tienda. Sincroniza para continuarla.' using errcode='PT409';end if;
 end if;
 return new;
end $$;
revoke all on function sync_private.guard_visit_lifecycle() from public,anon,authenticated;
create trigger zz_visit_lifecycle before insert or update on public.visits for each row execute function sync_private.guard_visit_lifecycle();

create function public.visit_review_command(p_command text,p_body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid();v public.visits%rowtype;before_row jsonb;e jsonb;a public.visit_administrative_closures%rowtype;
 requested_seller uuid:=(p_body->>'seller_id')::uuid;requested_visit uuid:=(p_body->>'visit_id')::uuid;rows jsonb;history jsonb;
 reason text:=btrim(p_body->>'reason');finished timestamptz;probe public.visits%rowtype;n bigint;
begin
 if actor is null or not sync_private.has_role(array['Administrador','Supervisor']) then raise exception 'Solo Administración o Supervisión puede revisar visitas antiguas.' using errcode='42501';end if;
 if p_command='snapshot' then
  select coalesce(jsonb_agg(jsonb_build_object('visit',to_jsonb(x),'store_name',s.name,'evidence',sync_private.visit_review_evidence(x.id),
   'review_token',md5(sync_private.visit_review_evidence(x.id)::text)) order by x.created_at),'[]') into rows
   from (select candidate.* from public.visits candidate where candidate.deleted_at is null and candidate.administrative_closed_at is null
     and candidate.status in ('en_curso','pendiente','reenviada_al_final') and candidate.domain_state is distinct from 'FINALIZADA'
     and (coalesce(candidate.arrival_at,candidate.created_at) at time zone 'America/Mexico_City')::date<(clock_timestamp() at time zone 'America/Mexico_City')::date
     and sync_private.can_supervise(candidate.operator_id) and (requested_seller is null or candidate.seller_id=requested_seller)
     and (requested_visit is null or candidate.id=requested_visit) order by candidate.created_at limit 200) x left join public.stores s on s.id=x.store_id;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.closed_at desc),'[]') into history from
   (select audit_record.*,s.name store_name,(select coalesce(to_jsonb(u)->>'display_name',to_jsonb(u)->>'full_name',to_jsonb(u)->>'name','Administración o supervisión')
      from public.user_profiles u where to_jsonb(u)->>'user_id'=audit_record.closed_by::text or to_jsonb(u)->>'id'=audit_record.closed_by::text limit 1) closed_by_name
    from public.visit_administrative_closures audit_record left join public.stores s on s.id=audit_record.store_id
    where sync_private.can_supervise(audit_record.operator_id) and (requested_seller is null or audit_record.seller_id=requested_seller) order by audit_record.closed_at desc limit 30) x;
  return jsonb_build_object('protocol',1,'actor_id',actor,'rows',rows,'history',history);
 elsif p_command<>'close' then raise exception 'Operación de revisión no válida.';end if;
 select * into v from public.visits where id=requested_visit for update;
 if not found or not sync_private.can_supervise(v.operator_id) then raise exception 'No puedes revisar esta visita.' using errcode='42501';end if;
 if length(coalesce(reason,'')) not between 10 and 500 or (p_body->>'origin_device_confirmed')::boolean is distinct from true then
   raise exception 'Confirma la sincronización del equipo de origen y escribe un motivo de 10 a 500 caracteres.' using errcode='23514';end if;
 if v.administrative_closed_at is not null then
  select * into a from public.visit_administrative_closures where visit_id=v.id;
  if a.closed_by=actor and a.reason=reason then return jsonb_build_object('protocol',1,'actor_id',actor,'closure',to_jsonb(a));end if;
  raise exception 'Otra revisión ya cerró esta visita. Actualiza para ver el historial.' using errcode='PT409';
 end if;
 if v.deleted_at is not null or v.status not in ('en_curso','pendiente','reenviada_al_final') or v.domain_state='FINALIZADA'
   or (coalesce(v.arrival_at,v.created_at) at time zone 'America/Mexico_City')::date>=(clock_timestamp() at time zone 'America/Mexico_City')::date then
   raise exception 'Este cierre es solo para visitas antiguas pendientes; la visita de hoy se termina normalmente.' using errcode='PT409';end if;
 -- Serialize review with edits to existing children as well as FK-protected inserts.
 perform 1 from public.sales where visit_id=v.id for update;
 perform 1 from public.sale_items i join public.sales s on s.id=i.sale_id where s.visit_id=v.id for update of i;
 perform 1 from public.payments where visit_id=v.id for update;
 perform 1 from public.movements where visit_id=v.id for update;
 perform 1 from public.change_headers where visit_id=v.id for update;
 perform 1 from public.change_items i join public.change_headers c on c.id=i.change_id where c.visit_id=v.id for update of i;
 e:=sync_private.visit_review_evidence(v.id);
 if md5(e::text) is distinct from p_body->>'review_token' then raise exception 'Llegaron datos nuevos. Actualiza y revisa otra vez antes de cerrar.' using errcode='PT409';end if;
 select count(*) into n from public.sales s where s.visit_id=v.id and s.deleted_at is null and s.superseded_by is null and s.status<>'cancelada';
 if n>0 then
  probe:=v;probe.final_outcome:='VENTA_REALIZADA';
  begin perform sync_private.validate_visit_completion(probe,null);
  exception when others then raise exception 'Los datos de la venta no están completos o no coinciden. No se cerró la visita; revisa su venta, cobro y productos.' using errcode='PT409',detail=sqlerrm;end;
 elsif exists(select 1 from public.payments p where p.visit_id=v.id and p.deleted_at is null and p.status in ('capturado','registrado','confirmado'))
   or exists(select 1 from public.movements m where m.visit_id=v.id and m.reason='SALIDA_VENTA_VENDEDOR') then
  raise exception 'Hay cobros o salidas de venta sin una venta completa. Deben revisarse antes de regularizar.' using errcode='PT409';end if;
 before_row:=to_jsonb(v);finished:=clock_timestamp();
 -- Administrative review time is not a fabricated physical departure time.
 v.status:='cerrada';v.domain_state:='FINALIZADA';
 v.administrative_closed_at:=finished;v.administrative_closed_by:=actor;v.administrative_close_reason:=reason;v.updated_at:=finished;
 insert into public.visit_administrative_closures(visit_id,seller_id,operator_id,store_id,closed_by,closed_at,reason,origin_device_confirmed,before_visit,after_visit,evidence)
  values(v.id,v.seller_id,v.operator_id,v.store_id,actor,finished,reason,true,before_row,to_jsonb(v),e) returning * into a;
 update public.visits set status=v.status,domain_state=v.domain_state,administrative_closed_at=v.administrative_closed_at,
  administrative_closed_by=v.administrative_closed_by,administrative_close_reason=v.administrative_close_reason,updated_at=v.updated_at where id=v.id;
 return jsonb_build_object('protocol',1,'actor_id',actor,'closure',to_jsonb(a));
end $$;
revoke all on function public.visit_review_command(text,jsonb) from public,anon;
grant execute on function public.visit_review_command(text,jsonb) to authenticated;

-- Retain the existing guarded/CAS visit RPC and all of its validation.
do $$declare body text;needle text:=$n$allowed text[] := array['id','client_uuid'$n$;begin
 body:=pg_get_functiondef('public.sync_visit(jsonb,timestamptz)'::regprocedure);
 if (length(body)-length(replace(body,needle,'')))/length(needle)<>1 then raise exception 'El contrato de sincronización de visitas cambió; revisar antes de aplicar.';end if;
 execute replace(body,needle,$r$allowed text[] := array['repeat_of_visit_id','id','client_uuid'$r$);
end $$;

-- Preserve the existing DENUE and authorized-journey checks; only an explicit,
-- independently validated repeat visit may revisit an already attended store.
do $$declare body text;needle text:='and not (coalesce(new.idempotency_key';begin
 body:=pg_get_functiondef('sync_private.guard_additional_journey_visit()'::regprocedure);
 if (length(body)-length(replace(body,needle,'')))/length(needle)<>1 then raise exception 'El control de jornada adicional cambió; revisar antes de aplicar este parche.';end if;
 execute replace(body,needle,'and new.repeat_of_visit_id is null and not (coalesce(new.idempotency_key');
end $$;
commit;
