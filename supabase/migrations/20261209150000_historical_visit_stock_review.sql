begin;
set local lock_timeout='3s';
set local statement_timeout='30s';

-- Classify only the specific missing/partial sale-stock evidence gap. Money,
-- identities, details and excess/foreign movements retain the normal rejection.
create function sync_private.visit_stock_review(v public.visits) returns jsonb
language plpgsql security definer set search_path='' as $$
declare probe public.visits%rowtype; target_sale_id uuid; problem text;
begin
 if not exists(select 1 from public.sales s where s.visit_id=v.id and s.deleted_at is null and s.superseded_by is null and s.status<>'cancelada') then
  return jsonb_build_object('code','none');end if;
 probe:=v;probe.final_outcome:='VENTA_REALIZADA';
 begin perform sync_private.validate_visit_completion(probe,null);
 exception when check_violation then
  get stacked diagnostics problem=message_text;
  if problem<>'Completed visit sale movements do not match product quantities' then return jsonb_build_object('code','blocked');end if;
  select s.id into target_sale_id from public.sales s where s.visit_id=v.id and s.deleted_at is null and s.superseded_by is null;
  if exists(select 1 from public.movements m where m.visit_id=v.id and m.reason='SALIDA_VENTA_VENDEDOR'
    and (m.seller_id is distinct from v.seller_id or m.store_id is distinct from v.store_id or m.product_id is null or m.quantity is null or m.quantity>=0))
   or exists(select 1 from public.movements m where m.visit_id=v.id and m.reason='SALIDA_VENTA_VENDEDOR'
     group by m.product_id having -sum(m.quantity)>coalesce((select sum(i.quantity) from public.sale_items i where i.sale_id=target_sale_id
       and i.product_id=m.product_id and i.deleted_at is null and i.superseded_by is null),0)) then
   return jsonb_build_object('code','blocked');end if;
  return jsonb_build_object('code','missing_sale_movements','message','Faltan salidas antiguas de producto. Se conservará este faltante en el historial, sin crear movimientos ni ajustar inventario.');
 end;
 return jsonb_build_object('code','none');
end $$;
revoke all on function sync_private.visit_stock_review(public.visits) from public,anon,authenticated;

do $patch$ declare body text;needle text;replacement text;begin
 body:=replace(pg_get_functiondef('public.visit_review_command(text,jsonb)'::regprocedure),chr(13)||chr(10),chr(10));
 needle:=$n$'review_token',md5(sync_private.visit_review_evidence(x.id)::text)$n$;
 if (length(body)-length(replace(body,needle,'')))/length(needle)<>1 then raise exception 'Cambió la lectura de revisión; revisar compatibilidad.';end if;
 body:=replace(body,needle,needle||', ''stock_review'',sync_private.visit_stock_review(x)');
 needle:=$n$begin perform sync_private.validate_visit_completion(probe,null);
  exception when others then raise exception 'Los datos de la venta no están completos o no coinciden. No se cerró la visita; revisa su venta, cobro y productos.' using errcode='PT409',detail=sqlerrm;end;$n$;
 replacement:=$r$if sync_private.visit_stock_review(v)->>'code'='missing_sale_movements' then
   if p_body->'stock_gap_confirmed' is distinct from 'true'::jsonb then raise exception 'Confirma el faltante histórico de salidas antes de cerrar. No se creará mercancía.' using errcode='PT409';end if;
   e:=e||jsonb_build_object('stock_review',sync_private.visit_stock_review(v),'stock_gap_confirmed',true);
  else
   begin perform sync_private.validate_visit_completion(probe,null);
   exception when others then raise exception 'Los datos de la venta no están completos o no coinciden. No se cerró la visita; revisa su venta, cobro y productos.' using errcode='PT409',detail=sqlerrm;end;
  end if;$r$;
 if (length(body)-length(replace(body,needle,'')))/length(needle)<>1 then raise exception 'Cambió el cierre de revisión; revisar compatibilidad.';end if;
 body:=replace(body,needle,replacement);
 needle:=' select * into v from public.visits where id=requested_visit for update;';
 if (length(body)-length(replace(body,needle,'')))/length(needle)<>1 then raise exception 'Cambió el bloqueo de revisión; revisar compatibilidad.';end if;
 replacement:=$locks$ select * into v from public.visits where id=requested_visit;
 if not found or not sync_private.can_supervise(v.operator_id) then raise exception 'No puedes revisar esta visita.' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtextextended(v.seller_id::text,711));
 perform pg_advisory_xact_lock(hashtextextended(v.seller_id::text,471));
 select * into v from public.visits where id=requested_visit for update;$locks$;
 execute replace(body,needle,replacement);
end $patch$;
alter function public.visit_review_command(text,jsonb) set lock_timeout='3s';
alter function public.visit_review_command(text,jsonb) set statement_timeout='15s';

-- Administrative end is NOT liquidation, cash receipt, stock return or a seal.
create table public.journey_administrative_endings(
 journey_id uuid primary key references public.seller_journeys(id),seller_id uuid not null,operator_id uuid not null,
 recorded_by uuid not null,recorded_at timestamptz not null,reason text not null check(length(btrim(reason)) between 10 and 500),
 origin_device_confirmed boolean not null check(origin_device_confirmed),pending_reconciliation_confirmed boolean not null check(pending_reconciliation_confirmed),
 review_token text not null,before_journey jsonb not null,after_journey jsonb not null,evidence jsonb not null
);
alter table public.journey_administrative_endings enable row level security;
revoke all on public.journey_administrative_endings from public,anon,authenticated;
grant select on public.journey_administrative_endings to authenticated;
create policy journey_administrative_endings_read on public.journey_administrative_endings for select to authenticated
 using(sync_private.has_role(array['Administrador','Supervisor']) and sync_private.can_supervise(operator_id));
create trigger journey_administrative_endings_immutable before update or delete on public.journey_administrative_endings
 for each row execute function sync_private.guard_historical_liquidation_immutable();

create function sync_private.historical_journey_review_evidence(p_journey uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select sync_private.journey_recovery_evidence(j.id)||jsonb_build_object('prior_visit_evidence',coalesce((
  select jsonb_agg(sync_private.visit_review_evidence(v.id) order by v.id) from public.visits v
  where v.seller_id=j.seller_id and v.operator_id=j.operator_id and v.deleted_at is null and coalesce(v.arrival_at,v.created_at)<j.started_at
   and ((v.administrative_closed_at is null and v.status in('en_curso','pendiente','reenviada_al_final') and v.domain_state is distinct from 'FINALIZADA')
    or exists(select 1 from public.sales x where x.visit_id=v.id and coalesce(x.sold_at,x.created_at)>=j.started_at and coalesce(x.sold_at,x.created_at)<=coalesce(j.finished_at,'infinity'::timestamptz))
    or exists(select 1 from public.payments x where x.visit_id=v.id and coalesce(x.paid_at,x.created_at)>=j.started_at and coalesce(x.paid_at,x.created_at)<=coalesce(j.finished_at,'infinity'::timestamptz)))),'[]'::jsonb))
 from public.seller_journeys j where j.id=p_journey
$$;
revoke all on function sync_private.historical_journey_review_evidence(uuid) from public,anon,authenticated;

create function public.historical_journey_review(p_command text,p_body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' set lock_timeout='3s' set statement_timeout='15s' as $$
declare j public.seller_journeys%rowtype; a public.journey_administrative_endings%rowtype;
 actor uuid:=auth.uid();target uuid:=(p_body->>'journey_id')::uuid;rows jsonb;e jsonb;reason text:=btrim(p_body->>'reason');finished timestamptz;
begin
 if actor is null or not sync_private.has_role(array['Administrador','Supervisor']) then raise exception 'Solo Administración o Supervisión puede revisar la jornada anterior.' using errcode='42501';end if;
 if p_command='snapshot' then
  select coalesce(jsonb_agg(jsonb_build_object('journey',to_jsonb(x),'review_token',md5(sync_private.historical_journey_review_evidence(x.id)::text),
   'evidence',sync_private.historical_journey_review_evidence(x.id)) order by x.started_at),'[]') into rows
   from public.seller_journeys x where x.status='active' and x.deleted_at is null and sync_private.can_supervise(x.operator_id)
    and (x.started_at at time zone 'America/Mexico_City')::date<(clock_timestamp() at time zone 'America/Mexico_City')::date
    and (p_body->>'seller_id' is null or x.seller_id=(p_body->>'seller_id')::uuid);
  return jsonb_build_object('protocol',1,'actor_id',actor,'rows',rows,'history',coalesce((select jsonb_agg(to_jsonb(audit_rows)) from (select x.* from public.journey_administrative_endings x
   where sync_private.can_supervise(x.operator_id) and (p_body->>'seller_id' is null or x.seller_id=(p_body->>'seller_id')::uuid) order by x.recorded_at desc limit 30) audit_rows),'[]'::jsonb));
 elsif p_command<>'close' then raise exception 'Operación no válida.';end if;
 select * into j from public.seller_journeys where id=target;
 if not found or not sync_private.can_supervise(j.operator_id) then raise exception 'No puedes revisar esta jornada.' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtextextended(j.seller_id::text,711));
 perform pg_advisory_xact_lock(hashtextextended(j.seller_id::text,471));
 select * into j from public.seller_journeys where id=target for update;
 if length(coalesce(reason,'')) not between 10 and 500 or p_body->'origin_device_confirmed' is distinct from 'true'::jsonb
   or p_body->'pending_reconciliation_confirmed' is distinct from 'true'::jsonb then raise exception 'Confirma el origen sincronizado y la conciliación pendiente, y escribe el motivo.' using errcode='23514';end if;
 select * into a from public.journey_administrative_endings where journey_id=j.id;
 if found then
  if a.recorded_by=actor and a.reason=reason and a.review_token=p_body->>'review_token' then
   return jsonb_build_object('protocol',1,'actor_id',actor,'ending',to_jsonb(a));end if;
  raise exception 'Ya existe otro cierre administrativo. Actualiza el historial.' using errcode='PT409';end if;
 if j.status<>'active' or j.deleted_at is not null or j.finished_at is not null
   or (j.started_at at time zone 'America/Mexico_City')::date>=(clock_timestamp() at time zone 'America/Mexico_City')::date
   or exists(select 1 from public.seller_journeys x where x.seller_id=j.seller_id and x.id<>j.id and x.deleted_at is null and x.started_at>=j.started_at)
   or exists(select 1 from public.route_closures c where c.journey_id=j.id) then
  raise exception 'Esta jornada requiere revisar su cierre existente. No se reemplazó ni liquidó.' using errcode='PT409';end if;
 perform 1 from public.visits v where v.seller_id=j.seller_id and v.operator_id=j.operator_id and coalesce(v.arrival_at,v.created_at)>=j.started_at for update;
 e:=sync_private.historical_journey_review_evidence(j.id);
 if md5(e::text) is distinct from p_body->>'review_token' then raise exception 'Llegaron datos nuevos. Actualiza la revisión de jornada.' using errcode='PT409';end if;
 if exists(select 1 from jsonb_array_elements(e->'visits') v where v->>'deleted_at' is null and v->>'administrative_closed_at' is null
   and coalesce(v->>'status','') not in('cerrada','completada','cancelada') and v->>'domain_state' is distinct from 'FINALIZADA')
   or exists(select 1 from jsonb_array_elements(e->'prior_visit_evidence') r where r->'visit'->>'administrative_closed_at' is null
    and coalesce(r->'visit'->>'status','') not in('cerrada','completada','cancelada') and r->'visit'->>'domain_state' is distinct from 'FINALIZADA') then
  raise exception 'Primero revisa y cierra las visitas antiguas pendientes. No se inventará su resultado.' using errcode='PT409';end if;
 finished:=clock_timestamp();
 update public.seller_journeys set status='completed',finished_at=finished,updated_at=finished where id=j.id;
 insert into public.journey_administrative_endings values(j.id,j.seller_id,j.operator_id,actor,finished,reason,true,true,p_body->>'review_token',to_jsonb(j),
  (select to_jsonb(x) from public.seller_journeys x where x.id=j.id),e) returning * into a;
 return jsonb_build_object('protocol',1,'actor_id',actor,'ending',to_jsonb(a));
end $$;
revoke all on function public.historical_journey_review(text,jsonb) from public,anon;
grant execute on function public.historical_journey_review(text,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
