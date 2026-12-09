begin;
-- LOCAL REVIEW ONLY. Do not apply or run the prepared data packet without approval.
-- A recovered administrative summary is NOT an inventory return or cash receipt.
create table public.journey_historical_recoveries(
 journey_id uuid primary key references public.seller_journeys(id),
 seller_id uuid not null,operator_id uuid not null,
 batch_id text not null check(length(batch_id) between 10 and 120),
 recorded_by uuid not null,recorded_at timestamptz not null,
 administrative_finish boolean not null,
 original_finished_at timestamptz,administrative_finished_at timestamptz,
 archived_empty_visit_id uuid references public.visits(id),retained_visit_id uuid references public.visits(id),
 attestation text not null check(length(btrim(attestation)) between 40 and 4000),
 evidence_fingerprint text not null check(evidence_fingerprint ~ '^[a-f0-9]{32}$'),
 original_evidence jsonb not null,summary jsonb not null,
 contract text not null default 'journey-historical-recovery-v1' check(contract='journey-historical-recovery-v1'),
 check(administrative_finish=(administrative_finished_at is not null)),
 check((archived_empty_visit_id is null)=(retained_visit_id is null))
);
alter table public.journey_historical_recoveries enable row level security;
revoke all on public.journey_historical_recoveries from public,anon,authenticated;
grant select on public.journey_historical_recoveries to authenticated;
create policy journey_recovery_read on public.journey_historical_recoveries for select to authenticated
 using(auth.uid() is not null and (sync_private.can_supervise(operator_id)
  or auth.uid()=seller_id and sync_private.is_member(operator_id) and sync_private.has_role(array['Prospector','Vendedor'])));
create trigger journey_recovery_immutable before update or delete on public.journey_historical_recoveries
 for each row execute function sync_private.guard_historical_liquidation_immutable();

create function sync_private.journey_recovery_evidence(p_journey uuid)
returns jsonb language sql stable set search_path='' as $$
 with target as(select * from public.seller_journeys where id=p_journey),
 period_visits as(select v.* from public.visits v cross join target j
  where v.seller_id=j.seller_id and v.operator_id=j.operator_id
   and coalesce(v.arrival_at,v.created_at)>=j.started_at
   and coalesce(v.arrival_at,v.created_at)<=coalesce(j.finished_at,'infinity'::timestamptz))
 select jsonb_build_object(
 'journey',(select to_jsonb(j) from target j),
 'route',(select to_jsonb(r) from public.routes r join target j on r.id=j.route_id),
 'sellerName',(select coalesce(to_jsonb(p)->>'display_name',to_jsonb(p)->>'full_name','Vendedor') from public.user_profiles p join target j on p.user_id=j.seller_id limit 1),
 'closures',coalesce((select jsonb_agg(to_jsonb(c) order by c.id) from public.route_closures c where c.journey_id=p_journey),'[]'::jsonb),
 'executions',coalesce((select jsonb_agg(to_jsonb(e) order by e.id) from public.route_executions e cross join target j
   where e.seller_id=j.seller_id and e.operator_id=j.operator_id and e.started_at>=j.started_at
    and e.started_at<=coalesce(j.finished_at,'infinity'::timestamptz)),'[]'::jsonb),
 'visits',coalesce((select jsonb_agg(to_jsonb(v) order by v.id) from period_visits v),'[]'::jsonb),
 'sales',coalesce((select jsonb_agg(to_jsonb(s) order by s.id) from public.sales s where s.visit_id in(select id from period_visits)),'[]'::jsonb),
 'saleItems',coalesce((select jsonb_agg(to_jsonb(i) order by i.id) from public.sale_items i join public.sales s on s.id=i.sale_id where s.visit_id in(select id from period_visits)),'[]'::jsonb),
 'payments',coalesce((select jsonb_agg(to_jsonb(p) order by p.id) from public.payments p where p.visit_id in(select id from period_visits)),'[]'::jsonb),
 'changes',coalesce((select jsonb_agg(to_jsonb(h) order by h.id) from public.change_headers h where h.visit_id in(select id from period_visits)),'[]'::jsonb),
 'changeItems',coalesce((select jsonb_agg(to_jsonb(i) order by i.id) from public.change_items i join public.change_headers h on h.id=i.change_id where h.visit_id in(select id from period_visits)),'[]'::jsonb),
 'movements',coalesce((select jsonb_agg(to_jsonb(m) order by m.id) from public.movements m cross join target j
   where m.seller_id=j.seller_id and m.created_at>=j.started_at and m.created_at<=coalesce(j.finished_at,'infinity'::timestamptz)),'[]'::jsonb)
 )
$$;
revoke all on function sync_private.journey_recovery_evidence(uuid) from public,anon,authenticated;

create function sync_private.recover_journey_without_closure(p_journey uuid,p_expected_fingerprint text,
 p_batch text,p_attestation text,p_empty_visit uuid default null,p_retained_visit uuid default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare j public.seller_journeys%rowtype; empty_visit public.visits%rowtype; retained public.visits%rowtype;
 old_recovery public.journey_historical_recoveries%rowtype;evidence jsonb;summary jsonb;applied_at timestamptz:=clock_timestamp();
 sales_amount numeric;paid_amount numeric;sold_pieces numeric;updated_visit integer;
begin
 if auth.uid() is null or sync_private.has_role(array['Administrador']) is not true then
  raise exception 'Solo Administracion puede recuperar jornadas antiguas.' using errcode='42501';end if;
 select * into j from public.seller_journeys where id=p_journey;
 if not found then raise exception 'Jornada no encontrada.' using errcode='PT409';end if;
 -- Same order as existing journey/financial write guards.
 perform pg_advisory_xact_lock(hashtextextended(j.seller_id::text,711));
 perform pg_advisory_xact_lock(hashtextextended(j.seller_id::text,471));
 select * into j from public.seller_journeys where id=p_journey for update;
 select * into old_recovery from public.journey_historical_recoveries where journey_id=p_journey;
 if found then
  if old_recovery.batch_id is distinct from p_batch or old_recovery.evidence_fingerprint is distinct from p_expected_fingerprint
   or old_recovery.attestation is distinct from p_attestation or old_recovery.archived_empty_visit_id is distinct from p_empty_visit
   or old_recovery.retained_visit_id is distinct from p_retained_visit then
   raise exception 'La jornada ya tiene otra constancia.' using errcode='PT409';end if;
  return j.id;
 end if;
 if j.deleted_at is not null or j.status not in('active','completed') or j.started_at>applied_at-interval '1 day'
  or j.status='completed' and (j.finished_at is null or j.finished_at<j.started_at)
  or exists(select 1 from public.route_closures c where c.journey_id=j.id)
  or j.status='active' and exists(select 1 from public.seller_journeys x where x.seller_id=j.seller_id and x.id<>j.id and x.deleted_at is null and x.started_at>=j.started_at)
 then raise exception 'Esta jornada requiere otra revision; no se recupero.' using errcode='PT409';end if;
 evidence:=sync_private.journey_recovery_evidence(j.id);
 if p_expected_fingerprint is null or md5(evidence::text) is distinct from p_expected_fingerprint then
  raise exception 'Los datos cambiaron desde la revision. No se aplico la recuperacion.' using errcode='PT409';end if;
 if (p_empty_visit is null) is distinct from (p_retained_visit is null) then
  raise exception 'Falta la referencia de la visita original.' using errcode='PT409';end if;
 if p_empty_visit is not null then
  select * into empty_visit from public.visits where id=p_empty_visit for update;
  select * into retained from public.visits where id=p_retained_visit;
  if empty_visit.id is null or retained.id is null or empty_visit.id=retained.id
   or empty_visit.seller_id is distinct from j.seller_id or empty_visit.operator_id is distinct from j.operator_id
   or empty_visit.deleted_at is not null or empty_visit.status is distinct from 'en_curso'
   or empty_visit.final_outcome is not null or empty_visit.departure_at is not null
   or retained.deleted_at is not null or retained.seller_id is distinct from empty_visit.seller_id
   or retained.operator_id is distinct from empty_visit.operator_id or retained.store_id is distinct from empty_visit.store_id
   or retained.status not in('cerrada','completada') or retained.domain_state is distinct from 'FINALIZADA'
   or retained.final_outcome is distinct from 'VENTA_REALIZADA'
   or not (evidence->'visits' @> jsonb_build_array(jsonb_build_object('id',empty_visit.id)))
   or not (evidence->'visits' @> jsonb_build_array(jsonb_build_object('id',retained.id)))
   or not (empty_visit.arrival_at between retained.arrival_at and retained.departure_at)
   or exists(select 1 from public.sales s where s.visit_id=empty_visit.id)
   or exists(select 1 from public.payments p where p.visit_id=empty_visit.id)
   or exists(select 1 from public.movements m where m.visit_id=empty_visit.id)
   or exists(select 1 from public.change_headers h where h.visit_id=empty_visit.id)
   then raise exception 'El inicio no esta vacio o no coincide con la visita conservada.' using errcode='PT409';end if;
 end if;
 if exists(select 1 from jsonb_array_elements(evidence->'visits') v where v->>'deleted_at' is null
  and coalesce(v->>'status','')<>'cancelada' and (p_empty_visit is null or (v->>'id')::uuid<>p_empty_visit)
  and (coalesce(v->>'status','') not in('cerrada','completada') or v->>'domain_state' is distinct from 'FINALIZADA')) then
  raise exception 'Quedan otras visitas abiertas; no se inventara su resultado.' using errcode='PT409';end if;
 select coalesce(sum((s->>'total')::numeric),0) into sales_amount from jsonb_array_elements(evidence->'sales') s
  where s->>'deleted_at' is null and s->>'superseded_by' is null and coalesce(s->>'status','') not in('cancelada','cancelado','anulada','anulado');
 select coalesce(sum((p->>'amount')::numeric),0) into paid_amount from jsonb_array_elements(evidence->'payments') p
  where p->>'deleted_at' is null and coalesce(p->>'status','') not in('cancelada','cancelado','anulada','anulado');
 select coalesce(sum((i->>'quantity')::numeric),0) into sold_pieces from jsonb_array_elements(evidence->'saleItems') i
  where i->>'deleted_at' is null and i->>'superseded_by' is null and exists(
   select 1 from jsonb_array_elements(evidence->'sales') s where s->>'id'=i->>'sale_id' and s->>'deleted_at' is null and s->>'superseded_by' is null and coalesce(s->>'status','') not in('cancelada','cancelado','anulada','anulado'));
 if sales_amount<0 or paid_amount<0 or sold_pieces<0 or sales_amount is distinct from paid_amount then
  raise exception 'Los importes requieren revision antes de recuperar.' using errcode='PT409';end if;
 if exists(
  with vs as(select (v->>'id')::uuid id from jsonb_array_elements(evidence->'visits') v),
  sold as(select s.visit_id,i.product_id,sum(i.quantity) qty from public.sales s join public.sale_items i on i.sale_id=s.id
    where s.visit_id in(select id from vs) and s.deleted_at is null and s.superseded_by is null
     and s.status not in('cancelada','cancelado','anulada','anulado') and i.deleted_at is null and i.superseded_by is null group by s.visit_id,i.product_id),
  moved as(select m.visit_id,m.product_id,-sum(m.quantity) qty from public.movements m
    where m.visit_id in(select id from vs) and m.reason='SALIDA_VENTA_VENDEDOR' group by m.visit_id,m.product_id)
  select 1 from sold s full join moved m using(visit_id,product_id) where coalesce(s.qty,0)<>coalesce(m.qty,0)
 ) then raise exception 'Las salidas de venta necesitan revision; no se crearan otras.' using errcode='PT409';end if;
 summary:=jsonb_build_object('journeyId',j.id,'sellerId',j.seller_id,'operatorId',j.operator_id,
  'sellerName',coalesce(evidence->>'sellerName','Vendedor'),'routeName',coalesce(nullif(evidence->'route'->>'name',''),'Jornada sin ruta fija'),
  'startedAt',j.started_at,'originalFinishedAt',j.finished_at,'administrativeFinish',j.status='active',
  'lastActivityAt',(select max(t) from (
    select (v->>'updated_at')::timestamptz t from jsonb_array_elements(evidence->'visits') v union all
    select (v->>'departure_at')::timestamptz from jsonb_array_elements(evidence->'visits') v union all
    select (m->>'created_at')::timestamptz from jsonb_array_elements(evidence->'movements') m) activity),
  'executionIds',coalesce((select jsonb_agg(e->>'id') from jsonb_array_elements(evidence->'executions') e),'[]'::jsonb),
  'totalSold',sales_amount,'totalCollected',paid_amount,'piecesSold',sold_pieces,
  'completedVisits',(select count(*) from jsonb_array_elements(evidence->'visits') v where v->>'deleted_at' is null and v->>'status' in('cerrada','completada') and v->>'domain_state'='FINALIZADA'),
  'inventoryFinal',null,'physicalDeliveredAt',null,'archivedEmptyVisitId',p_empty_visit,'retainedVisitId',p_retained_visit);
 if p_empty_visit is not null then
  -- Keep attempts/identity and the original snapshot; do not invent SIN_VENTA.
  update public.visits set status='cancelada',domain_state=null,deleted_at=applied_at where id=p_empty_visit;
  get diagnostics updated_visit=row_count;
  if updated_visit<>1 then raise exception 'No se archivo el inicio revisado.';end if;
 end if;
 if j.status='active' then
  -- This is explicitly the administrative closing time, NOT a fabricated Nov25 end time.
  update public.seller_journeys set status='completed',finished_at=applied_at where id=j.id;
 end if;
 insert into public.journey_historical_recoveries(journey_id,seller_id,operator_id,batch_id,recorded_by,recorded_at,
  administrative_finish,original_finished_at,administrative_finished_at,archived_empty_visit_id,retained_visit_id,
  attestation,evidence_fingerprint,original_evidence,summary)
 values(j.id,j.seller_id,j.operator_id,p_batch,auth.uid(),applied_at,j.status='active',j.finished_at,
  case when j.status='active' then applied_at end,p_empty_visit,p_retained_visit,p_attestation,p_expected_fingerprint,evidence,summary);
 return j.id;
end $$;
revoke all on function sync_private.recover_journey_without_closure(uuid,text,text,text,uuid,uuid) from public,anon,authenticated;

create function public.read_recovered_journeys(p_operator uuid default null,p_journey uuid default null)
returns jsonb language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(r.summary||jsonb_build_object('contract',r.contract,'recordedAt',r.recorded_at,'recordedBy',r.recorded_by,
  'batchId',r.batch_id,'attestation',r.attestation,'administrativeFinishedAt',r.administrative_finished_at) order by r.recorded_at),'[]'::jsonb)
 from public.journey_historical_recoveries r where (p_operator is null or r.operator_id=p_operator)
  and (p_journey is null or r.journey_id=p_journey or r.summary->'executionIds' @> jsonb_build_array(p_journey::text))
$$;
revoke all on function public.read_recovered_journeys(uuid,uuid) from public,anon;
grant execute on function public.read_recovered_journeys(uuid,uuid) to authenticated;

create function sync_private.guard_recovered_journey_closure()
returns trigger language plpgsql set search_path='' as $$
begin
 if exists(select 1 from public.journey_historical_recoveries r where r.journey_id=new.journey_id) then
  raise exception 'Esta jornada tiene recuperacion historica. No crear otra liquidacion ni devolucion.' using errcode='PT409';end if;
 return new;
end $$;
revoke all on function sync_private.guard_recovered_journey_closure() from public,anon,authenticated;
create trigger guard_recovered_journey_closure before insert or update on public.route_closures
 for each row execute function sync_private.guard_recovered_journey_closure();
-- REVIEW ONLY. Install after recover_journeys_without_closure.sql, only after approval.
-- Add the two recovered periods to the existing guard; retain exact sync replays.
do $patch$
declare definition text;marker text;addition text;
begin
 definition:=pg_get_functiondef('sync_private.guard_sealed_journey_write()'::regprocedure);
 if position('RECOVERED_JOURNEY_HISTORY' in definition)>0 then return;end if;
 marker:='elsif tg_table_name=''sale_items'' then';
 if position(marker in definition)=0 then raise exception 'Cambio la clasificacion original de movimientos; revisar.';end if;
 definition:=replace(definition,marker,
  'elsif tg_table_name=''movements'' then seller:=(row_data->>''seller_id'')::uuid; occurred:=(row_data->>''created_at'')::timestamptz; linked_visit:=(row_data->>''visit_id'')::uuid; '||marker);
 marker:='if exists(select 1 from public.route_closures c where c.seller_id=seller and c.daily_closure_status=''closed''';
 if position(marker in definition)=0 then raise exception 'La proteccion original cambio; revisar antes de instalar.';end if;
 addition:='-- RECOVERED_JOURNEY_HISTORY: never rewrite an administrative recovery with a stale client packet.
    if exists(select 1 from public.journey_historical_recoveries r where r.seller_id=seller
      and occurred between (r.summary->>''startedAt'')::timestamptz and coalesce(r.original_finished_at,r.administrative_finished_at)) then
      raise exception ''Esta jornada tiene recuperacion historica. Sus registros requieren revision; no se modificaron.'' using errcode=''PT409'';
    end if;
    ';
 execute replace(definition,marker,addition||marker);
end $patch$;
create index journey_recovery_seller on public.journey_historical_recoveries(seller_id);
commit;;
