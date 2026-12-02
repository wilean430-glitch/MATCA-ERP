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
$$;
revoke all on function sync_private.validate_liquidation_physical_packet(uuid,jsonb,jsonb,jsonb) from public,anon;
grant execute on function sync_private.validate_liquidation_physical_packet(uuid,jsonb,jsonb,jsonb) to authenticated;

notify pgrst,'reload schema';
commit;
