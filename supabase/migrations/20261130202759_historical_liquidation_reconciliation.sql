begin;
-- REVIEW ONLY. Not applied. No financial or inventory writes, no backfill.


create table public.liquidation_historical_reconciliations (
 closure_id uuid primary key references public.route_closures(id),
 journey_id uuid not null references public.seller_journeys(id),
 seller_id uuid not null,
 operator_id uuid not null,
 batch_id text not null check (length(batch_id) between 10 and 120),
 recorded_by uuid not null,
 recorded_at timestamptz not null default clock_timestamp(),
 attestation text not null check (length(btrim(attestation)) between 40 and 4000),
 evidence_fingerprint text not null check (evidence_fingerprint ~ '^[a-f0-9]{32}$'),
 original_evidence jsonb not null check (jsonb_typeof(original_evidence)='object'),
 contract text not null default 'historical-reconciliation-v1' check (contract='historical-reconciliation-v1')
);
alter table public.liquidation_historical_reconciliations enable row level security;
revoke all on public.liquidation_historical_reconciliations from public,anon,authenticated;
grant select on public.liquidation_historical_reconciliations to authenticated;
create policy historical_liquidation_read on public.liquidation_historical_reconciliations
 for select to authenticated using (auth.uid() is not null and sync_private.can_supervise(operator_id));

-- Snapshot original closure/items/journey AND current commercial evidence.
-- md5 is only a stale-review token, not an authorization/signature mechanism.
create function sync_private.historical_liquidation_evidence(p_closure uuid)
returns jsonb language sql stable set search_path='' as $$
 with target as (
  select c.*,least(c.started_at,j.started_at) evidence_start
  from public.route_closures c left join public.seller_journeys j on j.id=c.journey_id where c.id=p_closure
 ), period_visits as (
  select v.* from public.visits v cross join target c
  where v.seller_id=c.seller_id and v.operator_id=c.operator_id
    and v.arrival_at>=c.evidence_start and v.arrival_at<=c.closed_at
 )
 select jsonb_build_object(
  'closure',(select to_jsonb(c)-'evidence_start' from target c),
  'items',coalesce((select jsonb_agg(to_jsonb(i) order by i.id) from public.route_closure_items i where i.route_closure_id=p_closure),'[]'::jsonb),
  'journey',(select to_jsonb(j) from public.seller_journeys j join target c on j.id=c.journey_id),
  'visits',coalesce((select jsonb_agg(to_jsonb(v) order by v.id) from period_visits v),'[]'::jsonb),
  'sales',coalesce((select jsonb_agg(to_jsonb(s) order by s.id) from public.sales s where s.visit_id in(select id from period_visits)),'[]'::jsonb),
  'saleItems',coalesce((select jsonb_agg(to_jsonb(i) order by i.id) from public.sale_items i join public.sales s on s.id=i.sale_id where s.visit_id in(select id from period_visits)),'[]'::jsonb),
  'payments',coalesce((select jsonb_agg(to_jsonb(p) order by p.id) from public.payments p where p.visit_id in(select id from period_visits)),'[]'::jsonb),
  'changes',coalesce((select jsonb_agg(to_jsonb(h) order by h.id) from public.change_headers h where h.visit_id in(select id from period_visits)),'[]'::jsonb),
  'changeItems',coalesce((select jsonb_agg(to_jsonb(i) order by i.id) from public.change_items i join public.change_headers h on h.id=i.change_id where h.visit_id in(select id from period_visits)),'[]'::jsonb),
  'movements',coalesce((select jsonb_agg(to_jsonb(m) order by m.id) from public.movements m cross join target c where m.seller_id=c.seller_id and m.created_at>=c.evidence_start and m.created_at<=c.closed_at),'[]'::jsonb)
 )
$$;
revoke all on function sync_private.historical_liquidation_evidence(uuid) from public,anon,authenticated;

-- Deliberately not exposed as a public write RPC. Future execution requires an
-- approved fixed-ID packet and an authenticated administrator transaction.
create function sync_private.record_historical_liquidation(
 p_closure uuid,p_expected_fingerprint text,p_batch text,p_attestation text)
returns uuid language plpgsql security definer set search_path='' as $$
declare c public.route_closures%rowtype; j public.seller_journeys%rowtype;
 evidence jsonb; existing public.liquidation_historical_reconciliations%rowtype;
begin
 if auth.uid() is null or sync_private.has_role(array['Administrador']) is not true then
  raise exception 'Solo Administracion puede conciliar entregas historicas.' using errcode='42501';
 end if;
 -- Same seller serialization key as a concurrent historical reconciliation.
 select * into c from public.route_closures where id=p_closure;
 if not found then raise exception 'Cierre no encontrado.' using errcode='PT409'; end if;
 perform pg_advisory_xact_lock(hashtextextended(c.seller_id::text,0));
 select * into c from public.route_closures where id=p_closure for update;
 select * into existing from public.liquidation_historical_reconciliations where closure_id=p_closure;
 if found then
  if existing.batch_id is distinct from p_batch or existing.attestation is distinct from p_attestation
    or existing.evidence_fingerprint is distinct from p_expected_fingerprint then
   raise exception 'Esta conciliacion ya tiene otro comprobante.' using errcode='PT409';
  end if;
  return existing.closure_id;
 end if;
 select * into j from public.seller_journeys where id=c.journey_id for update;
 if not found or j.status is distinct from 'completed' or j.deleted_at is not null
  or j.seller_id is distinct from c.seller_id or j.operator_id is distinct from c.operator_id
  or j.finished_at is distinct from c.closed_at or c.started_at is null or c.closed_at<=c.started_at
  or c.closed_at>statement_timestamp()-interval '1 day' or c.deleted_at is not null
  or c.daily_closure_status='closed' or exists(select 1 from public.route_receptions r where r.route_closure_id=c.id) then
  raise exception 'Solo cierres antiguos terminados y sin recepcion; revisar este caso por separado.' using errcode='PT409';
 end if;
 evidence:=sync_private.historical_liquidation_evidence(c.id);
 if p_expected_fingerprint is null or md5(evidence::text) is distinct from p_expected_fingerprint then
  raise exception 'Los registros cambiaron desde la revision. No se aplico esta conciliacion.' using errcode='PT409';
 end if;
 insert into public.liquidation_historical_reconciliations
  (closure_id,journey_id,seller_id,operator_id,batch_id,recorded_by,attestation,evidence_fingerprint,original_evidence)
 values(c.id,c.journey_id,c.seller_id,c.operator_id,p_batch,auth.uid(),p_attestation,p_expected_fingerprint,evidence);
 -- No UPDATE of closure/journey; no receipts, money, stock or return markers.
 return c.id;
end $$;
revoke all on function sync_private.record_historical_liquidation(uuid,text,text,text) from public,anon,authenticated;

create function sync_private.guard_historical_liquidation_immutable()
returns trigger language plpgsql set search_path='' as $$
begin raise exception 'La conciliacion historica se conserva como comprobante inmutable.' using errcode='PT409'; end $$;
revoke all on function sync_private.guard_historical_liquidation_immutable() from public,anon,authenticated;
create trigger historical_liquidation_immutable before update or delete on public.liquidation_historical_reconciliations
 for each row execute function sync_private.guard_historical_liquidation_immutable();

-- Compact read API. Does not expose the full commercial snapshot to the client.
create function public.read_historical_liquidations(p_closure_ids uuid[])
returns jsonb language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('closureId',h.closure_id,'sellerId',h.seller_id,'operatorId',h.operator_id,
  'recordedAt',h.recorded_at,'recordedBy',h.recorded_by,'attestation',h.attestation,'batchId',h.batch_id,
  'contract',h.contract) order by h.closure_id),'[]'::jsonb)
 from public.liquidation_historical_reconciliations h where h.closure_id=any(p_closure_ids)
$$;
revoke all on function public.read_historical_liquidations(uuid[]) from public,anon;
grant execute on function public.read_historical_liquidations(uuid[]) to authenticated;

-- REVIEW ONLY. Apply AFTER historical_liquidation_reconciliation.sql.
-- Keep all original evidence/ledger rules; only explicitly reconciled pending
-- closures cease blocking later closures. NO product frontier reset.

do $patch$
declare definition text; old_clause text; new_clause text;
begin
 definition:=pg_get_functiondef('sync_private.liquidation_evidence(uuid)'::regprocedure);
 if position('HISTORICALLY_RECONCILED' in definition)>0 then return; end if;
 old_clause:='and x.closed_at>coalesce(frontier,''-infinity''::timestamptz)';
 new_clause:=old_clause||' and not exists(select 1 from public.liquidation_historical_reconciliations h where h.closure_id=x.id)';
 if position(old_clause in definition)=0 then raise exception 'La función cambió; revisar antes de instalar.'; end if;
 definition:=replace(definition,old_clause,new_clause);
 old_clause:='if confirmed is true then';
 new_clause:='if exists(select 1 from public.liquidation_historical_reconciliations h where h.closure_id=c.id) then
   issues:=issues||jsonb_build_array(jsonb_build_object(''code'',''HISTORICALLY_RECONCILED'',''message'',''Entrega histórica conciliada por Administración. No registrar otra recepción ni devolución.''));
 end if;
 if confirmed is true then';
 if position(old_clause in definition)=0 then raise exception 'Falta el guardado esperado de confirmación.'; end if;
 definition:=replace(definition,old_clause,new_clause);
 execute definition;
end $patch$;

commit;;
