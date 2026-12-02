begin;
create or replace function sync_private.validate_liquidation_physical_packet(
  p_closure_id uuid,p_receipt jsonb,p_items jsonb,p_close jsonb
) returns void language plpgsql security invoker set search_path='' as $$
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
      select 1 from jsonb_array_elements(snapshot->'differences') x where x->>'type'='documents' or x->>'code'='PENDING_VISITS'))
    and (nullif(btrim(p_close->'daily_closure_justification'->>'reason'),'') is null
      or nullif(btrim(p_close->'daily_closure_justification'->>'observations'),'') is null
      or (p_close->'daily_closure_justification'->>'userId')::uuid is distinct from auth.uid()
      or (p_close->'daily_closure_justification'->>'quantityDifference')::numeric is distinct from difference_units
      or (p_close->'daily_closure_justification'->>'amountDifference')::numeric is distinct from receipt.cash_received-receipt.cash_expected) then
    raise exception 'Para cerrar con diferencias registra el motivo y las observaciones del supervisor' using errcode = '23514';
  end if;

end;
$$;
revoke all on function sync_private.validate_liquidation_physical_packet(uuid,jsonb,jsonb,jsonb) from public,anon;
grant execute on function sync_private.validate_liquidation_physical_packet(uuid,jsonb,jsonb,jsonb) to authenticated;
create or replace function public.confirm_route_liquidation(
  p_closure_id uuid, p_receipt jsonb, p_items jsonb, p_close jsonb,
  p_expected_version timestamptz default null
) returns jsonb language plpgsql security invoker set search_path = '' as $$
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
      return jsonb_build_object('id',closure.id,'updated_at',closure.updated_at,'reception_id',existing.id);
    end if;
  end if;
  if closure.daily_closure_status = 'closed' or p_expected_version is null
    or closure.updated_at is distinct from p_expected_version then
    raise exception 'Journey changed; refresh before confirmation' using errcode = '40001';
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
  return jsonb_build_object('id',closure.id,'updated_at',closure.updated_at,'reception_id',existing.id);
end;
$$;
revoke all on function public.confirm_route_liquidation(uuid,jsonb,jsonb,jsonb,timestamptz) from anon, public;
grant execute on function public.confirm_route_liquidation(uuid,jsonb,jsonb,jsonb,timestamptz) to authenticated;


-- Validate direct table writes too, not just the RPC used by the current app.
create or replace function sync_private.guard_liquidation_physical_packet()
returns trigger language plpgsql security invoker set search_path='' as $$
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
$$;
revoke all on function sync_private.guard_liquidation_physical_packet() from public,anon,authenticated;
drop trigger if exists guard_liquidation_physical_packet on public.route_closures;
create trigger guard_liquidation_physical_packet before insert or update on public.route_closures
for each row execute function sync_private.guard_liquidation_physical_packet();

notify pgrst, 'reload schema';
commit;
