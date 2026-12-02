-- Offline test baseline: function definitions captured by read-only catalog queries.
-- No production rows, credentials, API keys, access tokens or connection strings.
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
    'reception_id',existing.id,'server_seal',closure.daily_closure_snapshot->'serverSeal');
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
    'reception_id',existing.id,'server_seal',closure.daily_closure_snapshot->'serverSeal');
end;
$function$
;
CREATE OR REPLACE FUNCTION sync_private.guard_journey_liquidation_seal()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
 SET lock_timeout TO '3s'
AS $function$
declare seal jsonb; cash numeric;
begin
  if tg_op='DELETE' then
    if old.sync_manifest is not null then
      raise exception 'El manifiesto original no puede eliminarse.' using errcode='PT409';
    end if;
    return old;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(new.seller_id::text,471));
  if tg_op='UPDATE' and old.sync_manifest is not null and new.sync_manifest is distinct from old.sync_manifest then
    raise exception 'El manifiesto original es inmutable. Requiere conciliacion.' using errcode='PT409';
  end if;
  if tg_op='UPDATE' and old.sync_manifest is not null
    and (new.id is distinct from old.id or new.seller_id is distinct from old.seller_id
      or new.operator_id is distinct from old.operator_id or new.journey_id is distinct from old.journey_id
      or new.started_at is distinct from old.started_at or new.closed_at is distinct from old.closed_at
      or new.deleted_at is distinct from old.deleted_at) then
    raise exception 'El periodo e identidad del manifiesto son inmutables.' using errcode='PT409';
  end if;
  if new.sync_manifest is not null and (tg_op='INSERT' or old.sync_manifest is null) and auth.uid() is distinct from new.seller_id then
    raise exception 'El manifiesto debe enviarlo la cuenta que realizo la jornada.' using errcode='42501';
  end if;
  if new.sync_manifest is not null and (tg_op='INSERT' or old.sync_manifest is null)
    and not exists(select 1 from public.seller_journeys j where j.id=new.journey_id
      and j.seller_id=new.seller_id and j.operator_id=new.operator_id and j.deleted_at is null
      and j.status='completed' and j.started_at=new.started_at and j.finished_at=new.closed_at) then
    raise exception 'Falta sincronizar el fin de jornada antes del manifiesto.' using errcode='PT409';
  end if;
  if tg_op='UPDATE' and old.daily_closure_status='closed' then return new; end if;
  if new.daily_closure_status is distinct from 'closed' then return new; end if;
  if tg_op='INSERT' then
    raise exception 'Sincroniza primero el cierre de la jornada antes de liquidar.' using errcode='PT409';
  end if;
  if new.sync_manifest is null then
    raise exception 'Falta la lista original de la jornada. Actualiza y sincroniza el celular del vendedor antes de liquidar.' using errcode='PT409';
  end if;
  if new.sync_manifest is distinct from new.daily_closure_snapshot->'journeyManifest' then
    raise exception 'El resumen no corresponde al manifiesto original de la jornada.' using errcode='PT409';
  end if;
  if new.sales_count is distinct from old.sales_count or new.total_sold is distinct from old.total_sold
    or new.pieces_sold is distinct from old.pieces_sold or new.total_collected is distinct from old.total_collected then
    raise exception 'Los totales de la jornada cambiaron durante la confirmacion.' using errcode='PT409';
  end if;
  seal:=sync_private.verify_journey_manifest(new.id,new.sync_manifest);
  if exists(select 1 from jsonb_array_elements(new.sync_manifest->'payments') p
    where coalesce(p->>7,'') not in ('EFECTIVO','CASH','TRANSFERENCIA','TRANSFER','TARJETA','CARD')
      and not(coalesce(p->>7,'')='' and p->>6 is null
        and (p->>5 is null or p->>5 ~* '^EFECTIVO([[:space:]]|$)'))) then
    raise exception 'Falta identificar la forma de pago de un cobro.' using errcode='PT409';
  end if;
  select coalesce(sum((p->>3)::numeric),0) into cash from jsonb_array_elements(new.sync_manifest->'payments') p
    where coalesce(p->>7,'') in ('EFECTIVO','CASH','');
  if (new.daily_closure_snapshot->'money'->>'expectedCash')::numeric is distinct from cash then
    raise exception 'El efectivo esperado no coincide con los cobros completos de la jornada.' using errcode='PT409';
  end if;
  new.daily_closure_snapshot:=jsonb_set(new.daily_closure_snapshot,'{serverSeal}',seal);
  return new;
end $function$
;
CREATE OR REPLACE FUNCTION sync_private.guard_liquidation_physical_packet()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare receipt jsonb; items jsonb;
begin
  if new.daily_closure_status is distinct from 'closed' then return new; end if;
  if tg_op='UPDATE' then
    if old.daily_closure_status='closed' then return new; end if;
  end if;
  if auth.uid() is null or not sync_private.can_supervise(new.operator_id) then
    raise exception 'No permission to confirm this liquidation' using errcode='42501';
  end if;
  select to_jsonb(r) into receipt from public.route_receptions r
    where r.id=new.reception_id and r.route_closure_id=new.id;
  select coalesce(jsonb_agg(to_jsonb(i)),'[]') into items from public.route_reception_items i
    where i.route_reception_id=new.reception_id;
  if receipt is null
    or (receipt->>'cash_received')::numeric is distinct from new.daily_closure_received_cash
    or (receipt->>'cash_received')::numeric-(receipt->>'cash_expected')::numeric is distinct from new.daily_closure_cash_difference then
    raise exception 'Falta el comprobante completo de la liquidacion' using errcode='23514';
  end if;
  perform sync_private.validate_liquidation_physical_packet(new.id,receipt,items,to_jsonb(new));
  return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.read_journey_manifest(p_closure_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
 SET lock_timeout TO '3s'
AS $function$
declare c public.route_closures%rowtype; j public.seller_journeys%rowtype; result jsonb;
begin
  select * into c from public.route_closures where id=p_closure_id and deleted_at is null;
  if auth.uid() is null or not found or not (c.seller_id=auth.uid() or sync_private.can_supervise(c.operator_id)) then
    raise exception 'No permission to verify this journey' using errcode='42501';
  end if;
  select * into j from public.seller_journeys where id=c.journey_id and deleted_at is null;
  if not found or j.seller_id is distinct from c.seller_id or j.operator_id is distinct from c.operator_id
    or j.status is distinct from 'completed' or j.finished_at is null or c.closed_at is distinct from j.finished_at
    or c.started_at is distinct from j.started_at then
    raise exception 'Falta la jornada completa y su periodo confirmado. Sincroniza el celular de origen.' using errcode='PT409';
  end if;
  with v as (select * from public.visits where seller_id=c.seller_id and operator_id=c.operator_id
      and deleted_at is null and coalesce(arrival_at,created_at) between j.started_at and j.finished_at
      and coalesce(lower(status),'') not in ('cancelada','cancelado','cancelled','canceled','anulada','anulado','anulado_por_admin')),
    s as (select * from public.sales where seller_id=c.seller_id and visit_id in(select id from v)
      and (seller_operator_id is null or seller_operator_id=c.operator_id) and deleted_at is null and superseded_by is null
      and coalesce(lower(status),'') not in ('cancelada','cancelado','cancelled','canceled','anulada','anulado','anulado_por_admin') and coalesce(sold_at,created_at) between j.started_at and j.finished_at),
    ch as (select * from public.change_headers where seller_id=c.seller_id and visit_id in(select id from v))
  select jsonb_build_object('contract','journey-v1','sellerId',c.seller_id,'operatorId',c.operator_id,
    'startedAt',sync_private.manifest_time(j.started_at),'finishedAt',sync_private.manifest_time(j.finished_at),
    'visits',(select coalesce(jsonb_agg(jsonb_build_array(id,store_id,status,domain_state,final_outcome,
      sync_private.manifest_time(arrival_at),sync_private.manifest_time(departure_at)) order by id),'[]') from v),
    'sales',(select coalesce(jsonb_agg(jsonb_build_array(visit_id,store_id,sale_type,status,subtotal,discount_total,total,
      sync_private.manifest_time(sold_at)) order by visit_id),'[]') from s),
    'saleItems',(select coalesce(jsonb_agg(jsonb_build_array(s.visit_id,i.product_id,i.quantity,i.unit_price,i.discount_amount,i.subtotal)
      order by s.visit_id,i.product_id),'[]') from public.sale_items i join s on s.id=i.sale_id where i.deleted_at is null and i.superseded_by is null),
    'payments',(select coalesce(jsonb_agg(jsonb_build_array(p.visit_id,p.store_id,p.status,p.amount,sync_private.manifest_time(p.paid_at),nullif(p.reference,''),p.payment_method_id,
      p.seller_payment_method,p.seller_cash_received,p.seller_cash_change)
      order by p.id),'[]') from public.payments p where p.seller_id=c.seller_id and p.deleted_at is null
      and coalesce(lower(p.status),'') not in ('cancelada','cancelado','cancelled','canceled','anulada','anulado','anulado_por_admin')
      and exists(select 1 from public.visits pv where pv.id=p.visit_id and pv.seller_id=c.seller_id
        and pv.operator_id=c.operator_id and pv.deleted_at is null)
      and coalesce(p.paid_at,p.created_at) between j.started_at and j.finished_at),
    'changes',(select coalesce(jsonb_agg(jsonb_build_array(id,visit_id,store_id,change_type) order by id),'[]') from ch),
    'changeItems',(select coalesce(jsonb_agg(jsonb_build_array(i.change_id,i.product_id,i.direction,i.quantity) order by i.id),'[]')
      from public.change_items i join ch on ch.id=i.change_id),
    'movements',(select coalesce(jsonb_agg(jsonb_build_array(m.id,m.visit_id,m.product_id,m.quantity,nullif(m.reason,''),m.seller_id) order by m.id),'[]')
      from public.movements m where m.visit_id in(select id from v))) into result;
  return result;
end $function$
;
CREATE OR REPLACE FUNCTION sync_private.return_liquidated_inventory(p_closure_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c public.route_closures%rowtype; r public.route_receptions%rowtype;
  cutoff timestamptz; packet jsonb; expected numeric; received numeric;
begin
  select * into c from public.route_closures where id=p_closure_id for update;
  if not found or auth.uid() is null or not sync_private.can_supervise(c.operator_id) then
    raise exception 'No permission to return this seller inventory' using errcode='42501';
  end if;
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
  if c.seller_load_id is not null then
    perform 1 from public.seller_loads where id=c.seller_load_id and seller_id=c.seller_id
      and operator_id=c.operator_id and received_at<=cutoff for update;
    if not found then raise exception 'Seller load does not belong to the liquidated journey' using errcode='23514'; end if;
    if exists(select 1 from public.route_closures previous join public.route_receptions receipt
      on receipt.id=previous.reception_id where previous.seller_load_id=c.seller_load_id
      and previous.id<>c.id and receipt.inventory_returned_at is not null) then
      raise exception 'Seller load already returned by another liquidation' using errcode='23514';
    end if;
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
  if c.seller_load_id is not null then
    update public.seller_load_items set current_quantity=0,updated_at=clock_timestamp()
      where seller_load_id=c.seller_load_id;
    update public.seller_loads set status='cerrada',closed_at=greatest(cutoff,coalesce(started_at,cutoff)),updated_at=clock_timestamp()
      where id=c.seller_load_id and seller_id=c.seller_id and operator_id=c.operator_id;
  end if;
  return jsonb_build_object('id',r.id,'inventory_returned_at',r.inventory_returned_at,'returned_units',received);
end; $function$
;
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
begin
  select * into closure from public.route_closures where id=p_closure_id for update;
  if not found or auth.uid() is null or not sync_private.can_supervise(closure.operator_id) then
    raise exception 'No permission to confirm this liquidation' using errcode='42501';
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
    and p_close->'daily_closure_snapshot'->>'inventoryContract' <> 'physical-count-v2' then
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
    union all
    select distinct i.product_id, 0::numeric from public.seller_load_items i
    where i.seller_load_id=closure.seller_load_id and i.deleted_at is null
      and not exists(select 1 from public.route_closure_items c where c.route_closure_id=p_closure_id and c.product_id=i.product_id and c.deleted_at is null)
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
CREATE OR REPLACE FUNCTION sync_private.verify_journey_manifest(p_closure_id uuid, expected jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
 SET lock_timeout TO '3s'
AS $function$
declare actual jsonb; key text; c public.route_closures%rowtype; entry jsonb; v public.visits%rowtype;
begin
  select * into c from public.route_closures where id=p_closure_id;
  if auth.uid() is null or not found or not sync_private.can_supervise(c.operator_id) then
    raise exception 'No permission to seal this journey' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(c.seller_id::text,471));
  if jsonb_typeof(expected) is distinct from 'object' or octet_length(expected::text)>20000000 then
    raise exception 'Invalid or oversized journey manifest' using errcode='23514';
  end if;
  -- Keep these functions VOLATILE: the read after a waited writer lock needs a fresh snapshot.
  actual:=public.read_journey_manifest(p_closure_id);
  if expected->>'contract' is distinct from 'journey-v1'
    or expected-array['visits','sales','saleItems','payments','changes','changeItems','movements']
      is distinct from actual-array['visits','sales','saleItems','payments','changes','changeItems','movements'] then
    raise exception 'Falta el manifiesto del celular de origen o su periodo no coincide. No se confirmo la liquidacion.' using errcode='PT409';
  end if;
  foreach key in array array['visits','sales','saleItems','payments','changes','changeItems','movements'] loop
    if jsonb_typeof(expected->key) is distinct from 'array' or jsonb_array_length(expected->key)>50000 then
      raise exception 'Invalid journey manifest collection' using errcode='23514';
    end if;
    if exists((select value from jsonb_array_elements(expected->key) except all select value from jsonb_array_elements(actual->key))
      union all (select value from jsonb_array_elements(actual->key) except all select value from jsonb_array_elements(expected->key))) then
      raise exception 'La jornada no esta completa en servidor: %. Sincroniza y revisa el origen; no se confirmo la liquidacion.',
        case key when 'visits' then 'visitas' when 'sales' then 'ventas' when 'saleItems' then 'productos vendidos'
          when 'payments' then 'cobros' when 'changes' then 'cambios' when 'changeItems' then 'productos de cambios'
          else 'movimientos de inventario' end using errcode='PT409';
    end if;
  end loop;
  if c.sales_count is distinct from jsonb_array_length(actual->'sales')
    or c.total_sold is distinct from (select coalesce(sum((x->>6)::numeric),0) from jsonb_array_elements(actual->'sales') x)
    or c.pieces_sold is distinct from (select coalesce(sum((x->>2)::numeric),0) from jsonb_array_elements(actual->'saleItems') x)
    or c.total_collected is distinct from (select coalesce(sum((x->>3)::numeric),0) from jsonb_array_elements(actual->'payments') x) then
    raise exception 'Los totales del cierre no coinciden con la jornada sincronizada.' using errcode='PT409';
  end if;
  for entry in select value from jsonb_array_elements(actual->'visits') loop
    if entry->>2 not in ('cerrada','completada') or entry->>3 is distinct from 'FINALIZADA' then
      raise exception 'Hay visitas iniciadas sin cierre confirmado.' using errcode='PT409';
    end if;
    select * into v from public.visits where id=(entry->>0)::uuid;
    if v.final_outcome='VENTA_REALIZADA' then perform sync_private.validate_visit_completion(v,null); end if;
  end loop;
  return jsonb_build_object('contract','journey-v1','hash',md5(actual::text),'verifiedAt',clock_timestamp(),
    'visits',jsonb_array_length(actual->'visits'),'sales',jsonb_array_length(actual->'sales'),
    'payments',jsonb_array_length(actual->'payments'),'movements',jsonb_array_length(actual->'movements'));
end $function$
;
