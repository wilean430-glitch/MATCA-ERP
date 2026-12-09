-- UNAPPLIED REVIEW PATCH. Execute only in an isolated PostgreSQL/PGlite database.
-- No data backfill, role changes, historical reconciliation or Supabase deployment.
begin;

-- Legacy returns may cover only some products. Never erase unrelated balances.
create or replace function sync_private.liquidation_product_frontier(seller uuid,operator uuid,product uuid,excluded uuid)
returns timestamptz language sql stable security definer set search_path='' as $$
 select max(r.inventory_closed_through_at) from public.route_receptions r
 join public.route_closures c on c.id=r.route_closure_id
 join public.route_reception_items i on i.route_reception_id=r.id
 where c.seller_id=seller and c.operator_id=operator and c.id<>excluded
   and i.product_id=product and r.inventory_returned_at is not null
$$;
revoke all on function sync_private.liquidation_product_frontier(uuid,uuid,uuid,uuid) from public,anon,authenticated;

create or replace function sync_private.liquidation_evidence(p_closure_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 c public.route_closures%rowtype; j public.seller_journeys%rowtype;
 actual jsonb; issues jsonb:='[]'; stock jsonb:='[]'; ledger jsonb:='[]'; diffs jsonb; stock_message text;
 k text; label text; ec integer; ac integer; frontier timestamptz; range_status text:='eligible';
 cash numeric:=0; confirmed boolean; receipt jsonb; expected_manifest jsonb;
 visit_row public.visits%rowtype; store_label text;
 related jsonb:='[]';
begin
 select * into c from public.route_closures where id=p_closure_id and deleted_at is null;
 if not found or auth.uid() is null or sync_private.can_supervise(c.operator_id) is not true then
   raise exception 'No permission to preview this liquidation' using errcode='42501';
 end if;
 confirmed:=c.daily_closure_status='closed';
 select * into j from public.seller_journeys where id=c.journey_id and deleted_at is null;
 if not found or j.seller_id is distinct from c.seller_id or j.operator_id is distinct from c.operator_id
   or j.status is distinct from 'completed' or j.finished_at is null or j.started_at is null
   or j.started_at>j.finished_at or j.finished_at>statement_timestamp()+interval '5 minutes'
   or c.started_at is distinct from j.started_at or c.closed_at is distinct from j.finished_at then
   issues:=issues||jsonb_build_array(jsonb_build_object('code','INVALID_PERIOD','message','Falta la jornada completa y su periodo confirmado.'));
   range_status:='invalid';
 end if;
 select to_jsonb(r) into receipt from public.route_receptions r where r.route_closure_id=c.id;
 select max(r.inventory_closed_through_at) into frontier
   from public.route_receptions r join public.route_closures x on x.id=r.route_closure_id
   where x.seller_id=c.seller_id and x.operator_id=c.operator_id and x.id<>c.id
     and r.inventory_returned_at is not null;
 -- One blocker set drives both the blocking issues and the comparison links.
 -- Do not filter deleted historical closures whose physical return is evidence.
 with blockers as (
   select x.id,r.id receipt_id,'RETURN_RANGE_REVIEW'::text reason
     from public.route_receptions r join public.route_closures x on x.id=r.route_closure_id
     where x.seller_id=c.seller_id and x.operator_id=c.operator_id and x.id<>c.id and r.inventory_returned_at is not null
       and receipt->>'inventory_returned_at' is null
       and (r.inventory_closed_through_at is null or r.inventory_closed_through_at>=c.closed_at
         or r.inventory_closed_through_at>=c.started_at or r.inventory_returned_at>c.closed_at)
   union all
   select x.id,r.id receipt_id,'PENDING_HISTORICAL_RETURN'::text reason
     from public.route_closures x left join public.route_receptions r on r.route_closure_id=x.id
     where x.id<>c.id and x.seller_id=c.seller_id and x.operator_id=c.operator_id
       and x.deleted_at is null and x.closed_at<c.closed_at
       and x.closed_at>coalesce(frontier,'-infinity'::timestamptz)
       and not exists(select 1 from public.route_receptions previous where previous.route_closure_id=x.id and previous.inventory_returned_at is not null)
 )
 select coalesce(jsonb_agg(jsonb_build_object('closureId',x.id,'journeyId',x.journey_id,'sellerId',x.seller_id,'operatorId',x.operator_id,
   'routeName',coalesce(nullif(btrim(route.name),''),'Jornada sin ruta fija'),'startedAt',x.started_at,'finishedAt',x.closed_at,
   'receivedAt',r.received_at,'confirmed',r.inventory_returned_at is not null,'reason',b.reason,
   'archived',x.deleted_at is not null,'receiptId',r.id,
   'cashExpected',case when b.reason='RETURN_RANGE_REVIEW' then r.cash_expected else pending_cash.amount end,
   'cashReceived',r.cash_received,'products',product_rows.items) order by x.closed_at,x.id,b.reason),'[]') into related
 from blockers b join public.route_closures x on x.id=b.id
 left join public.route_receptions r on r.id=b.receipt_id
 left join public.routes route on route.id=x.route_id and route.owner_operator_id=c.operator_id
 cross join lateral (
   -- A total collected alone cannot distinguish cash from credit/card/transfer.
   -- Unknown or partial original payment evidence stays NULL, never inferred zero.
   select case when jsonb_typeof(x.sync_manifest->'payments')='array' and not exists(
     select 1 from jsonb_array_elements(case when jsonb_typeof(x.sync_manifest->'payments')='array' then x.sync_manifest->'payments' else '[]'::jsonb end) p where
       case when jsonb_typeof(p->3)='number' then (p->>3)::numeric<0 else true end
       or (coalesce(p->>7,'') not in ('EFECTIVO','CASH','TRANSFERENCIA','TRANSFER','TARJETA','CARD')
         and not(coalesce(p->>7,'')='' and p->>6 is null and (p->>5 is null or p->>5 ~* '^EFECTIVO([[:space:]]|$)')))
   ) and x.total_collected is not distinct from
     (select coalesce(sum(case when jsonb_typeof(p->3)='number' then (p->>3)::numeric end),0)
       from jsonb_array_elements(case when jsonb_typeof(x.sync_manifest->'payments')='array' then x.sync_manifest->'payments' else '[]'::jsonb end) p)
   then (select coalesce(sum((p->>3)::numeric),0) from jsonb_array_elements(x.sync_manifest->'payments') p
       where coalesce(p->>7,'') in ('EFECTIVO','CASH','')) end amount
 ) pending_cash
 cross join lateral (
   select coalesce(jsonb_agg(jsonb_build_object('productId',i.product_id,'productName',coalesce(nullif(btrim(p.name),''),'Producto sin nombre'),
     'expectedQuantity',i.expected_quantity,'receivedQuantity',i.received_quantity) order by i.product_id),'[]') items
   from (
     select ri.product_id,ri.expected_quantity,ri.received_quantity from public.route_reception_items ri
       where b.reason='RETURN_RANGE_REVIEW' and ri.route_reception_id=r.id
     union all
     select ci.product_id,ci.expected_quantity,ri.received_quantity from public.route_closure_items ci
       left join public.route_reception_items ri on ri.route_reception_id=r.id and ri.product_id=ci.product_id
       where b.reason='PENDING_HISTORICAL_RETURN' and ci.route_closure_id=x.id and ci.deleted_at is null
     union all
     select ri.product_id,null::numeric,ri.received_quantity from public.route_reception_items ri
       where b.reason='PENDING_HISTORICAL_RETURN' and ri.route_reception_id=r.id
         and not exists(select 1 from public.route_closure_items ci where ci.route_closure_id=x.id and ci.deleted_at is null and ci.product_id=ri.product_id)
   ) i left join public.products p on p.id=i.product_id
 ) product_rows;
 if receipt->>'inventory_returned_at' is not null then range_status:='already_returned';
 elsif exists(select 1 from jsonb_array_elements(related) x where x->>'reason'='RETURN_RANGE_REVIEW') then
   range_status:='overlap';
   issues:=issues||jsonb_build_array(jsonb_build_object('code','RETURN_RANGE_REVIEW','message','Una devolucion ya registrada alcanza este periodo o fue confirmada despues de su corte. Requiere revision manual; no se repetira la devolucion.'));
 end if;
 if exists(select 1 from jsonb_array_elements(related) x where x->>'reason'='PENDING_HISTORICAL_RETURN') then
   issues:=issues||jsonb_build_array(jsonb_build_object('code','PENDING_HISTORICAL_RETURN','message','Hay cierres anteriores sin devolucion confirmada dentro del saldo acumulado. Requiere revision manual antes de devolver este periodo.'));
 end if;
 if range_status<>'invalid' then
   begin actual:=public.read_journey_manifest(c.id);
   exception when sqlstate '42501' then raise;
     when others then issues:=issues||jsonb_build_array(jsonb_build_object('code','MANIFEST_UNAVAILABLE','message',sqlerrm));
   end;
 end if;
 expected_manifest:=c.sync_manifest;
 if expected_manifest is null or actual is null or expected_manifest-array['visits','sales','saleItems','payments','changes','changeItems','movements']
   is distinct from actual-array['visits','sales','saleItems','payments','changes','changeItems','movements'] then
   issues:=issues||jsonb_build_array(jsonb_build_object('code','MANIFEST_PERIOD_MISMATCH','message','El manifiesto original y el periodo del servidor no coinciden.'));
 end if;
 foreach k in array array['visits','sales','saleItems','payments','changes','changeItems','movements'] loop
   label:=case k when 'visits' then 'visitas' when 'sales' then 'ventas' when 'saleItems' then 'productos vendidos'
     when 'payments' then 'cobros' when 'changes' then 'cambios' when 'changeItems' then 'productos de cambios' else 'movimientos de inventario' end;
   if jsonb_typeof(expected_manifest->k) is distinct from 'array' or jsonb_typeof(actual->k) is distinct from 'array' then
     issues:=issues||jsonb_build_array(jsonb_build_object('code','MANIFEST_INVALID','collection',k,'message','Falta la coleccion completa de '||label||' del manifiesto original.'));
   else
     ec:=jsonb_array_length(expected_manifest->k); ac:=jsonb_array_length(actual->k);
     if exists((select value from jsonb_array_elements(expected_manifest->k) except all select value from jsonb_array_elements(actual->k))
       union all (select value from jsonb_array_elements(actual->k) except all select value from jsonb_array_elements(expected_manifest->k))) then
       issues:=issues||jsonb_build_array(jsonb_build_object('code','MANIFEST_MISMATCH','collection',k,'expectedCount',ec,'actualCount',ac,
         'message','El manifiesto original no coincide con el servidor en '||label||' (original: '||ec||', servidor: '||ac||'). Revisa el contenido completo aunque las cantidades sean iguales.'));
     end if;
   end if;
 end loop;
 if actual is not null then
   if c.sales_count is distinct from jsonb_array_length(actual->'sales')
     or c.total_sold is distinct from (select coalesce(sum((x->>6)::numeric),0) from jsonb_array_elements(actual->'sales') x)
     or c.pieces_sold is distinct from (select coalesce(sum((x->>2)::numeric),0) from jsonb_array_elements(actual->'saleItems') x)
     or c.total_collected is distinct from (select coalesce(sum((x->>3)::numeric),0) from jsonb_array_elements(actual->'payments') x) then
     issues:=issues||jsonb_build_array(jsonb_build_object('code','ORIGINAL_TOTALS_MISMATCH','message','Los totales originales del cierre no coinciden con la jornada sincronizada.'));
   end if;
   if exists(select 1 from jsonb_array_elements(actual->'visits') x where x->>2 not in ('cerrada','completada') or x->>3 is distinct from 'FINALIZADA') then
     issues:=issues||jsonb_build_array(jsonb_build_object('code','INCOMPLETE_VISITS','message','Hay visitas iniciadas sin cierre confirmado.'));
   end if;
   -- Same read-only business validator used by the final seal. Convert failures
   -- into actionable preflight issues without exposing SQL exception contents.
   for visit_row in select v.* from jsonb_array_elements(actual->'visits') entry
     join public.visits v on v.id=(entry->>0)::uuid where v.final_outcome='VENTA_REALIZADA' loop
     select nullif(btrim(s.name),'') into store_label from public.stores s where s.id=visit_row.store_id;
     store_label:=coalesce(store_label,'Tienda sin nombre');
     begin
       perform sync_private.validate_visit_completion(visit_row,null);
     exception when others then
       issues:=issues||jsonb_build_array(jsonb_build_object('code','VISIT_EVIDENCE_INCOMPLETE','storeName',store_label,
         'message',store_label||': la visita con venta no tiene completos o validos su venta, productos, cobros o movimientos. Revisa que los cobros de una venta de contado cubran su total y que todos los registros esten sincronizados antes de liquidar.'));
     end;
   end loop;
   if exists(select 1 from jsonb_array_elements(actual->'payments') p where coalesce(p->>7,'') not in ('EFECTIVO','CASH','TRANSFERENCIA','TRANSFER','TARJETA','CARD')
     and not(coalesce(p->>7,'')='' and p->>6 is null and (p->>5 is null or p->>5 ~* '^EFECTIVO([[:space:]]|$)'))) then
     issues:=issues||jsonb_build_array(jsonb_build_object('code','PAYMENT_METHOD_MISSING','message','Falta identificar la forma de pago de un cobro.'));
   end if;
   select coalesce(sum((p->>3)::numeric),0) into cash from jsonb_array_elements(actual->'payments') p where coalesce(p->>7,'') in ('EFECTIVO','CASH','');
 end if;
 if c.seller_load_id is not null and not exists(select 1 from public.seller_loads l where l.id=c.seller_load_id
   and l.seller_id=c.seller_id and l.operator_id=c.operator_id and l.deleted_at is null and l.received_at<=c.closed_at
   and exists(select 1 from public.seller_load_items i where i.seller_load_id=l.id and i.deleted_at is null)) then
   issues:=issues||jsonb_build_array(jsonb_build_object('code','INVALID_LOAD','message','La carga vinculada no pertenece al vendedor, operador y corte recibidos.'));
 end if;
 if exists(select 1 from public.route_closure_items i left join public.products p on p.id=i.product_id
   where i.route_closure_id=c.id and i.deleted_at is null and (i.expected_quantity is null or i.expected_quantity<0 or p.owner_operator_id is distinct from c.operator_id))
   or exists(select 1 from public.route_closure_items i where i.route_closure_id=c.id and i.deleted_at is null group by product_id having count(*)>1) then
   issues:=issues||jsonb_build_array(jsonb_build_object('code','INVALID_SUBMITTED_STOCK','message','El inventario original contiene cantidades, productos o propietarios invalidos.'));
 end if;
 if exists(select 1 from public.movements m left join public.products p on p.id=m.product_id
   where m.seller_id=c.seller_id and m.created_at<=c.closed_at
     and (p.id is null or p.owner_operator_id=c.operator_id and (m.quantity is null or m.quantity<>trunc(m.quantity))))
   or exists(select 1 from public.seller_loads l join public.seller_load_items i on i.seller_load_id=l.id
     where l.seller_id=c.seller_id and l.operator_id=c.operator_id and l.deleted_at is null and i.deleted_at is null
       and l.received_at<=c.closed_at group by l.id,i.product_id having count(*)>1) then
   issues:=issues||jsonb_build_array(jsonb_build_object('code','INVALID_LEDGER_QUANTITY','message','El historial contiene cantidades no validas o productos repetidos. Requiere revision manual.'));
 end if;
 -- The legacy client treats ANY positive carga_id-tagged entry as replacement ingress.
 -- Only the canonical reason has an unambiguous meaning here. Do not silently
 -- count an unknown tagged entry as both a load and another vehicle movement.
 if exists(select 1 from public.movements m join public.products p on p.id=m.product_id
   where m.seller_id=c.seller_id and p.owner_operator_id=c.operator_id and m.created_at<=c.closed_at
     and m.created_at>coalesce(sync_private.liquidation_product_frontier(c.seller_id,c.operator_id,m.product_id,c.id),'-infinity'::timestamptz)
     and m.quantity>0 and position('carga_id=' in coalesce(m.notes,''))>0
     and m.reason is distinct from 'ENTRADA_VENDEDOR_CARGA') then
   issues:=issues||jsonb_build_array(jsonb_build_object('code','LEGACY_LOAD_ENTRY_REVIEW',
     'message','Hay entradas antiguas vinculadas a cargas cuyo tipo no permite distinguir una copia de una recarga. Requiere revision manual antes de confirmar; no se sumaran ni sustituiran cantidades automaticamente.'));
 end if;
 -- Received loads are the authoritative ingress. Legacy mirrored ingress is validated, then excluded once.
 if exists(select 1 from public.movements m join public.products p on p.id=m.product_id
   where m.seller_id=c.seller_id and p.owner_operator_id=c.operator_id and m.created_at<=c.closed_at
     and m.created_at>coalesce(sync_private.liquidation_product_frontier(c.seller_id,c.operator_id,m.product_id,c.id),'-infinity'::timestamptz) and m.reason='ENTRADA_VENDEDOR_CARGA'
     and not exists(select 1 from public.seller_loads l join public.seller_load_items i on i.seller_load_id=l.id
       where l.seller_id=c.seller_id and l.operator_id=c.operator_id and l.deleted_at is null and i.deleted_at is null
         and l.received_at<=c.closed_at and l.received_at>coalesce(sync_private.liquidation_product_frontier(c.seller_id,c.operator_id,i.product_id,c.id),'-infinity'::timestamptz)
         and i.product_id=m.product_id and i.received_quantity=m.quantity and position('carga_id='||l.id::text in coalesce(m.notes,''))>0))
   or exists(select 1 from public.seller_loads l join public.seller_load_items i on i.seller_load_id=l.id
     left join public.products p on p.id=i.product_id where l.seller_id=c.seller_id and l.operator_id=c.operator_id
       and l.deleted_at is null and i.deleted_at is null and l.received_at<=c.closed_at
       and (i.received_quantity is null or i.received_quantity<0 or p.owner_operator_id is distinct from c.operator_id)) then
   issues:=issues||jsonb_build_array(jsonb_build_object('code','INVALID_LEDGER_EVIDENCE','message','Una carga recibida o su entrada duplicada no tiene evidencia valida. Requiere revision manual.'));
 end if;
 with entries as (
   select i.product_id,i.received_quantity::numeric quantity from public.seller_loads l join public.seller_load_items i on i.seller_load_id=l.id
   where l.seller_id=c.seller_id and l.operator_id=c.operator_id and l.deleted_at is null and i.deleted_at is null
     and l.received_at<=c.closed_at and l.received_at>coalesce(sync_private.liquidation_product_frontier(c.seller_id,c.operator_id,i.product_id,c.id),'-infinity'::timestamptz)
   union all select m.product_id,m.quantity from public.movements m join public.products p on p.id=m.product_id
   where m.seller_id=c.seller_id and p.owner_operator_id=c.operator_id and m.created_at<=c.closed_at
     and m.created_at>coalesce(sync_private.liquidation_product_frontier(c.seller_id,c.operator_id,m.product_id,c.id),'-infinity'::timestamptz) and m.reason is distinct from 'ENTRADA_VENDEDOR_CARGA'
 ), balances as (select product_id,sum(quantity) quantity from entries group by product_id),
 submitted as (select product_id,expected_quantity quantity from public.route_closure_items where route_closure_id=c.id and deleted_at is null)
 select coalesce(jsonb_agg(jsonb_build_object('productId',coalesce(b.product_id,s.product_id),'submittedQuantity',s.quantity,'ledgerQuantity',coalesce(b.quantity,0)) order by coalesce(b.product_id,s.product_id))
   filter(where coalesce(b.quantity,0) is distinct from coalesce(s.quantity,0) or b.quantity<0),'[]') into diffs
 from balances b full join submitted s using(product_id);
 if diffs<>'[]'::jsonb then
   select string_agg(coalesce(nullif(btrim(p.name),''),'Producto sin nombre')||': cierre '||coalesce(x->>'submittedQuantity','0')||
     ' piezas, historial '||(x->>'ledgerQuantity')||' piezas.',' ' order by coalesce(nullif(btrim(p.name),''),'Producto sin nombre'),x->>'productId')
     into stock_message from jsonb_array_elements(diffs) x left join public.products p on p.id=(x->>'productId')::uuid;
   issues:=issues||jsonb_build_array(jsonb_build_object('code','STOCK_LEDGER_MISMATCH','products',diffs,
     'message','El inventario original del cierre no coincide con el historial del servidor. '||stock_message));
 end if;
 if confirmed is true then issues:=issues||jsonb_build_array(jsonb_build_object('code','ALREADY_CONFIRMED','message','Esta liquidacion ya fue confirmada.')); end if;
 if jsonb_array_length(issues)=0 then
   select coalesce(jsonb_agg(jsonb_build_object('productId',product_id,'quantity',expected_quantity) order by product_id),'[]') into stock
   from public.route_closure_items where route_closure_id=c.id and deleted_at is null;
 end if;
 return jsonb_build_object('contract','liquidation-preview-v1','closureId',c.id,'journeyId',c.journey_id,'sellerId',c.seller_id,'operatorId',c.operator_id,
   'version',c.updated_at,'startedAt',c.started_at,'finishedAt',c.closed_at,'ready',jsonb_array_length(issues)=0,'issues',issues,
   'manifest',actual,'expectedStock',stock,'cashExpected',cash,'alreadyConfirmed',coalesce(confirmed,false),'receipt',receipt,'relatedLiquidations',related,
   'returnRange',jsonb_build_object('status',range_status,'returnedThroughAt',frontier,'cutoffAt',c.closed_at));
end $$;
revoke all on function sync_private.liquidation_evidence(uuid) from public,anon;
grant execute on function sync_private.liquidation_evidence(uuid) to authenticated;

create or replace function public.preview_route_liquidation(p_closure_id uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
 select sync_private.liquidation_evidence(p_closure_id)
$$;
revoke all on function public.preview_route_liquidation(uuid) from public,anon;
grant execute on function public.preview_route_liquidation(uuid) to authenticated;

CREATE OR REPLACE FUNCTION sync_private.validate_liquidation_physical_packet(p_closure_id uuid, p_receipt jsonb, p_items jsonb, p_close jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  closure public.route_closures%rowtype;
  receipt public.route_receptions%rowtype;
  invalid_packet boolean;
  snapshot jsonb;
  counted_signature jsonb;
  snapshot_signature jsonb;
  difference_units numeric;
  evidence jsonb;
begin
  select * into closure from public.route_closures where id=p_closure_id for update;
  if not found or auth.uid() is null or not sync_private.can_supervise(closure.operator_id) then
    raise exception 'No permission to confirm this liquidation' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(closure.seller_id::text,471));
  evidence:=sync_private.liquidation_evidence(p_closure_id);
  if exists(select 1 from jsonb_array_elements(evidence->'issues') x where x->>'code'<>'ALREADY_CONFIRMED') then
    raise exception '%',evidence->'issues' using errcode='PT409';
  end if;
  receipt := jsonb_populate_record(null::public.route_receptions,p_receipt);
  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'Falta el detalle del conteo' using errcode='23514';
  end if;
  if receipt.route_closure_id is distinct from p_closure_id or receipt.supervisor_id is distinct from auth.uid()
    or receipt.received_by is distinct from auth.uid() or receipt.received_at is null
    or receipt.cash_expected is null or receipt.cash_received is null
    or receipt.cash_expected not between 0 and 9999999999.99 or receipt.cash_received not between 0 and 9999999999.99
    or (p_close->>'daily_closure_closed_by')::uuid is distinct from auth.uid() or p_close->>'daily_closure_closed_at' is null
    or (p_close->>'daily_closure_received_cash')::numeric is distinct from receipt.cash_received
    or (p_close->>'daily_closure_cash_difference')::numeric is distinct from receipt.cash_received-receipt.cash_expected
    or exists(select 1 from jsonb_array_elements(p_items) x where x->>'id' is null or x->>'product_id' is null
      or (x->>'route_reception_id')::uuid is distinct from receipt.id
      or x->>'expected_quantity' is null or x->>'received_quantity' is null
      or (x->>'expected_quantity')::numeric not between 0 and 9999999999.99
      or (x->>'received_quantity')::numeric not between 0 and 9999999999.99)
    or exists(select 1 from jsonb_array_elements(p_items) x group by (x->>'product_id')::uuid having count(*)>1)
    or receipt.total_expected_units is distinct from (select coalesce(sum((x->>'expected_quantity')::numeric),0) from jsonb_array_elements(p_items) x)
    or receipt.total_received_units is distinct from (select coalesce(sum((x->>'received_quantity')::numeric),0) from jsonb_array_elements(p_items) x) then
    raise exception 'El comprobante esta incompleto o sus totales no coinciden' using errcode='23514';
  end if;
  if p_close->'daily_closure_snapshot'->>'inventoryContract' is not null
    and p_close->'daily_closure_snapshot'->>'inventoryContract' not in ('physical-count-v2','physical-count-v3') then
    raise exception 'Actualiza MATCA y revisa el conteo antes de confirmar esta liquidacion' using errcode = '23514';
  end if;
  if exists(select 1 from jsonb_array_elements(p_items) x
      where (x->>'expected_quantity')::numeric <> trunc((x->>'expected_quantity')::numeric)
         or (x->>'received_quantity')::numeric <> trunc((x->>'received_quantity')::numeric))
    or exists(select 1 from jsonb_array_elements(p_items) x group by x->>'id' having count(*) > 1) then
    raise exception 'El conteo requiere piezas enteras e identificadores unicos' using errcode = '23514';
  end if;
  perform 1 from public.route_closure_items where route_closure_id=p_closure_id and deleted_at is null for share;
  if exists(select 1 from public.route_closure_items where route_closure_id=p_closure_id and deleted_at is null
      group by product_id having count(*)>1) then
    raise exception 'El cierre contiene productos repetidos; revisa su origen' using errcode = '23514';
  end if;
  if closure.seller_load_id is not null and not exists(
    select 1 from public.seller_loads l join public.seller_load_items i on i.seller_load_id=l.id and i.deleted_at is null
    where l.id=closure.seller_load_id and l.seller_id=closure.seller_id and l.operator_id=closure.operator_id and l.deleted_at is null
  ) then
    raise exception 'Falta la carga de esta jornada; no se confirmo la liquidacion' using errcode = '23514';
  end if;
  with expected as (
    select product_id, expected_quantity from public.route_closure_items where route_closure_id=p_closure_id and deleted_at is null

  ), counted as (
    select (x->>'product_id')::uuid product_id,(x->>'expected_quantity')::numeric expected_quantity
    from jsonb_array_elements(p_items) x
  )
  select exists(select 1 from expected e full join counted c using(product_id)
    where e.product_id is null or c.product_id is null or e.expected_quantity is distinct from c.expected_quantity)
    into invalid_packet;
  if invalid_packet then
    raise exception 'Faltan productos o cambio el inventario esperado. Sincroniza y revisa el conteo completo' using errcode = '23514';
  end if;
  if exists(select 1 from jsonb_array_elements(p_items) x left join public.products p on p.id=(x->>'product_id')::uuid
    where p.id is null or p.owner_operator_id is distinct from closure.operator_id) then
    raise exception 'Un producto no pertenece al operador de esta jornada' using errcode = '23514';
  end if;
  if exists(select 1 from jsonb_array_elements(p_close->'daily_closure_snapshot'->'differences') x
    where x->>'code' in ('PAYMENT_WITHOUT_SALE','LOAD_NOT_RECEIVED','INCOMPLETE_CLOSURE')) then
    raise exception 'Datos incompletos: sincroniza y revisa el origen antes de cerrar' using errcode='23514';
  end if;
  snapshot := p_close->'daily_closure_snapshot';
  if jsonb_typeof(snapshot->'merchandise'->'finalStock') is distinct from 'array'
    or jsonb_typeof(snapshot->'merchandise'->'expectedFinalStock') is distinct from 'array'
    or jsonb_typeof(snapshot->'differences') is distinct from 'array'
    or jsonb_typeof(snapshot->'merchandise'->'differences') is distinct from 'array' then
    raise exception 'El resumen del conteo esta incompleto' using errcode = '23514';
  end if;
  select coalesce(jsonb_agg(jsonb_build_array((x->>'product_id')::uuid,(x->>'received_quantity')::numeric)
      order by (x->>'product_id')::uuid),'[]') into counted_signature from jsonb_array_elements(p_items) x;
  select coalesce(jsonb_agg(jsonb_build_array((x->>'productId')::uuid,(x->>'quantity')::numeric)
      order by (x->>'productId')::uuid),'[]') into snapshot_signature from jsonb_array_elements(snapshot->'merchandise'->'finalStock') x;
  if counted_signature is distinct from snapshot_signature then
    raise exception 'El comprobante y el resumen no tienen el mismo conteo' using errcode = '23514';
  end if;
  select coalesce(jsonb_agg(jsonb_build_array((x->>'product_id')::uuid,(x->>'expected_quantity')::numeric)
      order by (x->>'product_id')::uuid),'[]') into counted_signature from jsonb_array_elements(p_items) x;
  select coalesce(jsonb_agg(jsonb_build_array((x->>'productId')::uuid,(x->>'quantity')::numeric)
      order by (x->>'productId')::uuid),'[]') into snapshot_signature from jsonb_array_elements(snapshot->'merchandise'->'expectedFinalStock') x;
  if counted_signature is distinct from snapshot_signature then
    raise exception 'El resumen no coincide con la existencia esperada del cierre' using errcode = '23514';
  end if;
  select coalesce(sum(abs((x->>'received_quantity')::numeric-(x->>'expected_quantity')::numeric)),0),
    coalesce(jsonb_agg(jsonb_build_array((x->>'product_id')::uuid,(x->>'received_quantity')::numeric-(x->>'expected_quantity')::numeric)
      order by (x->>'product_id')::uuid) filter(where (x->>'received_quantity')::numeric<>(x->>'expected_quantity')::numeric),'[]')
    into difference_units,counted_signature from jsonb_array_elements(p_items) x;
  select coalesce(jsonb_agg(jsonb_build_array((x->>'productId')::uuid,(x->>'quantityDifference')::numeric)
      order by (x->>'productId')::uuid),'[]') into snapshot_signature
    from jsonb_array_elements(snapshot->'differences') x where x->>'type'='inventory';
  if counted_signature is distinct from snapshot_signature
    or (snapshot->'totals'->>'inventoryDifferenceUnits')::numeric is distinct from difference_units
    or (snapshot->>'receivedCash')::numeric is distinct from receipt.cash_received
    or (snapshot->'money'->>'expectedCash')::numeric is distinct from receipt.cash_expected
    or (snapshot->'money'->>'receivedCash')::numeric is distinct from receipt.cash_received
    or (snapshot->'money'->>'difference')::numeric is distinct from receipt.cash_received-receipt.cash_expected
    or snapshot->'justification' is distinct from p_close->'daily_closure_justification'
    or snapshot->'merchandise'->'differences' is distinct from
      (select coalesce(jsonb_agg(x),'[]') from jsonb_array_elements(snapshot->'differences') x where x->>'type'='inventory') then
    raise exception 'Las diferencias o el dinero del resumen no coinciden con el comprobante' using errcode = '23514';
  end if;
  if (select coalesce(jsonb_agg((x->>'amountDifference')::numeric),'[]')
      from jsonb_array_elements(snapshot->'differences') x where x->>'type'='cash')
    is distinct from (case when receipt.cash_received=receipt.cash_expected then '[]'::jsonb
      else jsonb_build_array(receipt.cash_received-receipt.cash_expected) end) then
    raise exception 'La diferencia de efectivo no coincide con el comprobante' using errcode='23514';
  end if;
  if (difference_units<>0 or receipt.cash_received<>receipt.cash_expected or exists(
      select 1 from jsonb_array_elements(snapshot->'differences') x where x->>'code'='PENDING_VISITS'))
    and (nullif(btrim(p_close->'daily_closure_justification'->>'reason'),'') is null
      or nullif(btrim(p_close->'daily_closure_justification'->>'observations'),'') is null
      or (p_close->'daily_closure_justification'->>'userId')::uuid is distinct from auth.uid()
      or (p_close->'daily_closure_justification'->>'quantityDifference')::numeric is distinct from difference_units
      or (p_close->'daily_closure_justification'->>'amountDifference')::numeric is distinct from receipt.cash_received-receipt.cash_expected) then
    raise exception 'Para cerrar con diferencias registra el motivo y las observaciones del supervisor' using errcode = '23514';
  end if;

end;
$function$
;

CREATE OR REPLACE FUNCTION sync_private.return_liquidated_inventory(p_closure_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c public.route_closures%rowtype; r public.route_receptions%rowtype;
  cutoff timestamptz; packet jsonb; expected numeric; received numeric; evidence jsonb;
begin
  select * into c from public.route_closures where id=p_closure_id for update;
  if not found or auth.uid() is null or not sync_private.can_supervise(c.operator_id) then
    raise exception 'No permission to return this seller inventory' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(c.seller_id::text,471));
  if c.daily_closure_status is distinct from 'closed' or c.reception_id is null then
    raise exception 'Liquidation must be confirmed before inventory returns' using errcode='23514';
  end if;
  select * into r from public.route_receptions where id=c.reception_id and route_closure_id=c.id for update;
  if not found then raise exception 'Confirmed reception missing' using errcode='23514'; end if;
  if r.inventory_returned_at is not null then
    return jsonb_build_object('id',r.id,'inventory_returned_at',r.inventory_returned_at,'replayed',true);
  end if;
  select coalesce(j.finished_at,c.closed_at) into cutoff from public.seller_journeys j where j.id=c.journey_id;
  cutoff:=coalesce(cutoff,c.closed_at);
  if cutoff is null or c.daily_closure_closed_at is null or cutoff>c.daily_closure_closed_at then
    raise exception 'Finished journey boundary missing or invalid' using errcode='23514';
  end if;
  evidence:=sync_private.liquidation_evidence(p_closure_id);
  if exists(select 1 from jsonb_array_elements(evidence->'issues') x where x->>'code'<>'ALREADY_CONFIRMED') then
    raise exception '%',evidence->'issues' using errcode='PT409';
  end if;
  if exists(select 1 from public.route_reception_items i left join public.products p on p.id=i.product_id
    where i.route_reception_id=r.id and (p.id is null or p.owner_operator_id is distinct from c.operator_id
      or i.received_quantity is null or i.received_quantity<0 or i.received_quantity<>trunc(i.received_quantity)
      or i.expected_quantity is null or i.expected_quantity<0 or i.expected_quantity<>trunc(i.expected_quantity))) then
    raise exception 'Invalid warehouse ownership or received inventory' using errcode='23514';
  end if;
  select coalesce(sum(expected_quantity),0),coalesce(sum(received_quantity),0) into expected,received
    from public.route_reception_items where route_reception_id=r.id;
  if expected is distinct from r.total_expected_units or received is distinct from r.total_received_units then
    raise exception 'Reception inventory totals differ' using errcode='23514';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',md5('liquidation-return:'||r.id::text||':'||i.product_id::text)::uuid,
    'batch_id',r.id,'product_id',i.product_id,'operator_id',c.operator_id,
    'delta',i.received_quantity,'actor_user_id',auth.uid(),'reason','DEVOLUCION_LIQUIDACION',
    'notes','Recepcion '||r.id::text||' | vendedor='||c.seller_id::text) order by i.product_id),'[]')
    into packet from public.route_reception_items i where i.route_reception_id=r.id and i.received_quantity>0;
  if jsonb_array_length(packet)>0 then perform public.apply_warehouse_batch(packet); end if;
  -- Marker and warehouse journal commit with the financial close, or roll back together.
  update public.route_receptions set inventory_returned_at=clock_timestamp(),inventory_closed_through_at=cutoff
    where id=r.id returning * into r;
  -- Retire all received sources covered by this frontier; later receipts retain every quantity.
  -- These current_quantity fields are a legacy projection, not the ledger source.
  update public.seller_load_items i set current_quantity=0,updated_at=clock_timestamp()
    from public.seller_loads l where l.id=i.seller_load_id and l.seller_id=c.seller_id
      and l.operator_id=c.operator_id and l.received_at<=cutoff and l.deleted_at is null and i.deleted_at is null;
  update public.seller_loads set status='cerrada',closed_at=greatest(cutoff,coalesce(started_at,cutoff)),updated_at=clock_timestamp()
    where seller_id=c.seller_id and operator_id=c.operator_id and received_at<=cutoff and deleted_at is null;
  return jsonb_build_object('id',r.id,'inventory_returned_at',r.inventory_returned_at,'returned_units',received);
end; $function$
;

-- Serialize ingress, corrections and manifest reads with the existing seller seal lock.
-- Receipt rows (including soft-deleted historical closures) remain evidence forever.
create or replace function sync_private.guard_liquidation_source_boundary()
returns trigger language plpgsql security definer set search_path='' as $$
declare row_data jsonb; seller uuid; op uuid; occurred timestamptz; boundary timestamptz; sid uuid;
begin
 for sid in select distinct x from unnest(array[
   case when tg_op<>'INSERT' then (to_jsonb(old)->>'seller_id')::uuid end,
   case when tg_op<>'DELETE' then (to_jsonb(new)->>'seller_id')::uuid end]) x where x is not null order by x loop
   perform pg_advisory_xact_lock(hashtextextended(sid::text,471));
 end loop;
 for row_data in select value from jsonb_array_elements(case when tg_op='INSERT' then jsonb_build_array(to_jsonb(new))
   when tg_op='DELETE' then jsonb_build_array(to_jsonb(old)) else jsonb_build_array(to_jsonb(old),to_jsonb(new)) end) loop
   if tg_table_name='seller_load_items' then
     select seller_id,operator_id,received_at into seller,op,occurred from public.seller_loads where id=(row_data->>'seller_load_id')::uuid;
   elsif tg_table_name='seller_loads' then
     seller:=(row_data->>'seller_id')::uuid; op:=(row_data->>'operator_id')::uuid; occurred:=(row_data->>'received_at')::timestamptz;
   else
     seller:=(row_data->>'seller_id')::uuid; occurred:=(row_data->>'created_at')::timestamptz;
     select owner_operator_id into op from public.products where id=(row_data->>'product_id')::uuid;
   end if;
   if seller is null then continue; end if;
   perform pg_advisory_xact_lock(hashtextextended(seller::text,471));
   select max(r.inventory_closed_through_at) into boundary from public.route_receptions r
     join public.route_closures c on c.id=r.route_closure_id
     where c.seller_id=seller and c.operator_id=op and r.inventory_returned_at is not null;
   if occurred<=boundary then
     -- Return projection updates do not rewrite received physical quantities.
     if tg_op='UPDATE' and tg_table_name='seller_load_items'
       and to_jsonb(old)-array['current_quantity','updated_at']=to_jsonb(new)-array['current_quantity','updated_at'] then continue; end if;
     if tg_op='UPDATE' and tg_table_name='seller_loads'
       and to_jsonb(old)-array['status','closed_at','updated_at']=to_jsonb(new)-array['status','closed_at','updated_at'] then continue; end if;
     raise exception 'El inventario de este periodo ya fue devuelto. La correccion requiere revision manual; no se puede reescribir su evidencia.' using errcode='PT409';
   end if;
 end loop;
 if tg_op='DELETE' then return old; else return new; end if;
end $$;
revoke all on function sync_private.guard_liquidation_source_boundary() from public,anon,authenticated;
create trigger guard_liquidation_source_boundary before insert or update or delete on public.seller_loads
 for each row execute function sync_private.guard_liquidation_source_boundary();
create trigger guard_liquidation_source_boundary before insert or update or delete on public.seller_load_items
 for each row execute function sync_private.guard_liquidation_source_boundary();
create trigger guard_liquidation_source_boundary before insert or update or delete on public.movements
 for each row execute function sync_private.guard_liquidation_source_boundary();

-- Existing confirm_route_liquidation signature and replay behavior are unchanged.
create or replace function sync_private.guard_liquidation_return_marker()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if tg_op='DELETE' then
   if old.inventory_returned_at is not null or old.inventory_closed_through_at is not null then
     raise exception 'La evidencia de una devolucion confirmada no puede eliminarse.' using errcode='PT409';
   end if;
   return old;
 end if;
 if tg_op='UPDATE' and old.inventory_returned_at is not null
   and (new.inventory_returned_at is distinct from old.inventory_returned_at
     or new.inventory_closed_through_at is distinct from old.inventory_closed_through_at
     or new.route_closure_id is distinct from old.route_closure_id or new.id is distinct from old.id) then
   raise exception 'La frontera de una devolucion confirmada es inmutable.' using errcode='PT409';
 end if;
 if (tg_op='INSERT' and (new.inventory_returned_at is not null or new.inventory_closed_through_at is not null))
   or (tg_op='UPDATE' and (new.inventory_returned_at is distinct from old.inventory_returned_at
     or new.inventory_closed_through_at is distinct from old.inventory_closed_through_at)
     and current_user not in ('postgres','service_role')) then
   raise exception 'Solo la devolucion atomica puede registrar su frontera.' using errcode='42501';
 end if;
 return new;
end $$;
revoke all on function sync_private.guard_liquidation_return_marker() from public,anon,authenticated;
create trigger guard_liquidation_return_marker before insert or update or delete on public.route_receptions
 for each row execute function sync_private.guard_liquidation_return_marker();

create or replace function sync_private.guard_liquidation_confirmed_identity()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if tg_op='DELETE' then
   if old.daily_closure_status='closed' then raise exception 'Una liquidacion confirmada es inmutable.' using errcode='PT409'; end if;
   return old;
 end if;
 if old.daily_closure_status='closed' and to_jsonb(old)-array['updated_at','sync_status'] is distinct from to_jsonb(new)-array['updated_at','sync_status'] then
   raise exception 'Una liquidacion confirmada no puede reabrirse ni cambiar de periodo o comprobante.' using errcode='PT409';
 end if;
 return new;
end $$;
revoke all on function sync_private.guard_liquidation_confirmed_identity() from public,anon,authenticated;
create trigger guard_liquidation_confirmed_identity before update or delete on public.route_closures
 for each row execute function sync_private.guard_liquidation_confirmed_identity();

-- Both its validator and direct-table closing trigger now require the same evidence.
revoke all on function sync_private.return_liquidated_inventory(uuid) from public,anon;
grant execute on function sync_private.return_liquidated_inventory(uuid) to authenticated;
revoke all on function sync_private.validate_liquidation_physical_packet(uuid,jsonb,jsonb,jsonb) from public,anon;
grant execute on function sync_private.validate_liquidation_physical_packet(uuid,jsonb,jsonb,jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.confirm_route_liquidation(p_closure_id uuid, p_receipt jsonb, p_items jsonb, p_close jsonb, p_expected_version timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
 SET lock_timeout TO '3s'
AS $function$
declare
  closure public.route_closures%rowtype;
  receipt public.route_receptions%rowtype;
  existing public.route_receptions%rowtype;
  item jsonb;
  item_signature jsonb;
  existing_signature jsonb;
  expected_units numeric;
  received_units numeric;
begin
  if auth.uid() is null then raise exception 'A session is required' using errcode = '42501'; end if;
  select * into closure from public.route_closures where id = p_closure_id for update;
  if not found or not sync_private.can_supervise(closure.operator_id) then
    raise exception 'No permission to receive this journey' using errcode = '42501';
  end if;
  if jsonb_typeof(p_items) <> 'array' or p_items is null then
    raise exception 'Receipt detail is required' using errcode = '23514';
  end if;
  if p_close->>'daily_closure_status' is distinct from 'closed'
    or (p_close->>'daily_closure_closed_by')::uuid is distinct from auth.uid()
    or p_close->>'daily_closure_closed_at' is null
    or jsonb_typeof(p_close->'daily_closure_snapshot') is distinct from 'object' then
    raise exception 'Financial confirmation is incomplete' using errcode = '23514';
  end if;
  receipt := jsonb_populate_record(null::public.route_receptions, p_receipt);
  if receipt.route_closure_id is distinct from p_closure_id
    or receipt.supervisor_id is distinct from auth.uid() or receipt.received_by is distinct from auth.uid()
    or receipt.cash_received is null or receipt.cash_expected is null
    or receipt.cash_received not between 0 and 9999999999.99
    or receipt.cash_expected not between 0 and 9999999999.99
    or (p_close->>'daily_closure_received_cash')::numeric is distinct from receipt.cash_received
    or (p_close->>'daily_closure_cash_difference')::numeric is distinct from receipt.cash_received - receipt.cash_expected then
    raise exception 'Receipt identity or money is invalid' using errcode = '23514';
  end if;
  if exists(select 1 from jsonb_array_elements(p_items) x
    where (x->>'product_id') is null or (x->>'id') is null
      or (x->>'route_reception_id')::uuid is distinct from receipt.id
      or (x->>'expected_quantity') is null or (x->>'received_quantity') is null
      or (x->>'expected_quantity')::numeric not between 0 and 9999999999.99
      or (x->>'received_quantity')::numeric not between 0 and 9999999999.99)
    or exists(select 1 from jsonb_array_elements(p_items) x group by x->>'product_id' having count(*) > 1) then
    raise exception 'Product counts are invalid or repeated' using errcode = '23514';
  end if;
  select coalesce(sum((x->>'expected_quantity')::numeric),0), coalesce(sum((x->>'received_quantity')::numeric),0),
    coalesce(jsonb_agg(jsonb_build_array((x->>'product_id')::uuid,(x->>'expected_quantity')::numeric,
      (x->>'received_quantity')::numeric,coalesce(x->>'discrepancy_reason','')) order by (x->>'product_id')::uuid),'[]')
    into expected_units, received_units, item_signature from jsonb_array_elements(p_items) x;
  if receipt.total_expected_units is distinct from expected_units or receipt.total_received_units is distinct from received_units then
    raise exception 'Receipt totals do not match its products' using errcode = '23514';
  end if;
  select * into existing from public.route_receptions where route_closure_id = p_closure_id;
  if found then
    select coalesce(jsonb_agg(jsonb_build_array(product_id,expected_quantity,received_quantity,coalesce(discrepancy_reason,''))
      order by product_id),'[]') into existing_signature from public.route_reception_items where route_reception_id = existing.id;
    if existing.cash_expected is distinct from receipt.cash_expected or existing.cash_received is distinct from receipt.cash_received
      or coalesce(existing.notes,'') is distinct from coalesce(receipt.notes,'') or existing_signature is distinct from item_signature then
      raise exception 'Another receipt exists with different money or products' using errcode = '23514';
    end if;
    if closure.daily_closure_status = 'closed' then
      return jsonb_build_object('id',closure.id,'updated_at',closure.updated_at,
    'reception_id',existing.id,'server_seal',closure.daily_closure_snapshot->'serverSeal',
    'inventory_returned_at',(select inventory_returned_at from public.route_receptions where id=existing.id),
    'inventory_closed_through_at',(select inventory_closed_through_at from public.route_receptions where id=existing.id));
    end if;
  end if;
  if closure.daily_closure_status = 'closed' or p_expected_version is null
    or closure.updated_at is distinct from p_expected_version then
    raise exception 'Journey changed; refresh before confirmation' using errcode = 'PT409';
  end if;
  perform sync_private.validate_liquidation_physical_packet(p_closure_id,p_receipt,p_items,p_close);
  if existing.id is null then
    insert into public.route_receptions(id,reception_number,route_closure_id,supervisor_id,received_by,received_at,
      total_expected_units,total_received_units,cash_expected,cash_received,cash_difference,has_discrepancies,notes)
    values(receipt.id,'REC-' || receipt.id::text,p_closure_id,auth.uid(),auth.uid(),receipt.received_at,
      expected_units,received_units,receipt.cash_expected,receipt.cash_received,receipt.cash_received-receipt.cash_expected,
      receipt.cash_received <> receipt.cash_expected or exists(select 1 from jsonb_array_elements(p_items) x
        where (x->>'expected_quantity')::numeric <> (x->>'received_quantity')::numeric),receipt.notes)
    returning * into existing;
    for item in select value from jsonb_array_elements(p_items) loop
      insert into public.route_reception_items(id,route_reception_id,product_id,expected_quantity,received_quantity,discrepancy_quantity,discrepancy_reason)
      values((item->>'id')::uuid,existing.id,(item->>'product_id')::uuid,(item->>'expected_quantity')::numeric,
        (item->>'received_quantity')::numeric,(item->>'received_quantity')::numeric-(item->>'expected_quantity')::numeric,
        item->>'discrepancy_reason');
    end loop;
  end if;
  update public.route_closures set reception_id=existing.id,
    reception_status=case when existing.has_discrepancies then 'received_with_discrepancies' else 'received' end,
    operational_closure_status='closed', daily_closure_status='closed',
    daily_closure_closed_at=(p_close->>'daily_closure_closed_at')::timestamptz,
    daily_closure_closed_by=auth.uid(), daily_closure_closed_by_name=p_close->>'daily_closure_closed_by_name',
    daily_closure_received_cash=receipt.cash_received,
    daily_closure_cash_difference=(p_close->>'daily_closure_cash_difference')::numeric,
    daily_closure_justification=p_close->'daily_closure_justification', daily_closure_snapshot=p_close->'daily_closure_snapshot'
  where id=p_closure_id returning * into closure;
  return jsonb_build_object('id',closure.id,'updated_at',closure.updated_at,
    'reception_id',existing.id,'server_seal',closure.daily_closure_snapshot->'serverSeal',
    'inventory_returned_at',(select inventory_returned_at from public.route_receptions where id=existing.id),
    'inventory_closed_through_at',(select inventory_closed_through_at from public.route_receptions where id=existing.id));
end;
$function$
;

notify pgrst,'reload schema';
commit;

;
