begin;

-- Offline clients may coalesce intermediate states; the complete inventory packet is still required.
create or replace function public.commit_warehouse_order(p_order jsonb,p_movements jsonb,p_expected_version timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare incoming public.warehouse_orders%rowtype; old public.warehouse_orders%rowtype; accepted jsonb;
  previous_status text; next_status text;
begin
  incoming := jsonb_populate_record(null::public.warehouse_orders,p_order);
  if auth.uid() is null or incoming.id is null or incoming.operator_id is null
    or incoming.created_by is null or incoming.kind not in ('purchase','production')
    or jsonb_typeof(incoming.document) is distinct from 'object'
    or incoming.document->>'id' is distinct from incoming.id::text
    or not sync_private.can_warehouse(incoming.operator_id) then
    raise exception 'Invalid or unauthorized warehouse order' using errcode='42501';
  end if;
  if jsonb_typeof(p_movements) is distinct from 'array' then raise exception 'Movement list required' using errcode='23514'; end if;
  if incoming.kind='purchase' and (jsonb_typeof(incoming.document->'items') is distinct from 'array'
    or jsonb_array_length(incoming.document->'items')=0
    or exists(select 1 from jsonb_array_elements(incoming.document->'items') x where x->>'productId' is null
      or x->>'quantity' is null or (x->>'quantity')::numeric not between 0.000000001 and 999999999.99
      or x->>'unitCost' is null or (x->>'unitCost')::numeric not between 0 and 999999999.99
      or round((x->>'subtotal')::numeric,2) is distinct from round((x->>'quantity')::numeric*(x->>'unitCost')::numeric,2))) then
    raise exception 'Invalid purchase detail' using errcode='23514';
  end if;
  if incoming.kind='production' and (incoming.document->>'productId' is null or incoming.document->>'quantity' is null
    or (incoming.document->>'quantity')::numeric not between 0.000000001 and 999999999.99) then
    raise exception 'Invalid production detail' using errcode='23514';
  end if;
  if incoming.document->>'status' in ('received','completed') then
    if jsonb_typeof(incoming.document->'inventoryMovementIds') is distinct from 'array'
      or jsonb_array_length(incoming.document->'inventoryMovementIds')<>jsonb_array_length(p_movements)
      or jsonb_array_length(p_movements)=0 or exists(select 1 from jsonb_array_elements(p_movements) x
        where not (incoming.document->'inventoryMovementIds' ? (x->>'id'))) then
      raise exception 'Completed order requires every inventory movement' using errcode='23514';
    end if;
    if incoming.kind='purchase' and (exists(select 1 from jsonb_array_elements(p_movements) x
      where (x->>'delta')::numeric<=0 or x->>'reason' is distinct from 'ENTRADA_COMPRA')
      or exists(select 1 from
        (select (x->>'productId')::uuid product,sum((x->>'quantity')::numeric) quantity from jsonb_array_elements(incoming.document->'items') x group by 1) d
        full join (select (x->>'product_id')::uuid product,sum((x->>'delta')::numeric) quantity from jsonb_array_elements(p_movements) x group by 1) m using(product)
        where d.quantity is distinct from m.quantity)) then
      raise exception 'Purchase quantities do not match inventory' using errcode='23514';
    end if;
    if incoming.kind='production' and (select coalesce(sum((x->>'delta')::numeric),0) from jsonb_array_elements(p_movements) x
      where x->>'product_id'=incoming.document->>'productId' and x->>'reason'='ENTRADA_PRODUCCION')
      is distinct from (incoming.document->>'quantity')::numeric then
      raise exception 'Produced quantity does not match inventory' using errcode='23514';
    end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(incoming.id::text,0));
  select * into old from public.warehouse_orders where id=incoming.id for update;
  next_status := incoming.document->>'status';
  if (incoming.kind='purchase' and next_status not in ('pending','received','cancelled'))
    or (incoming.kind='production' and next_status not in ('pending','in_progress','completed','cancelled'))
    or next_status is null then raise exception 'Invalid order status' using errcode='23514'; end if;
  if old.id is not null then
    if old.operator_id is distinct from incoming.operator_id or old.kind is distinct from incoming.kind
      or old.created_by is distinct from incoming.created_by then
      raise exception 'Order identity cannot change' using errcode='23514';
    end if;
    if old.document=incoming.document then
      if exists(select 1 from jsonb_array_elements(p_movements) x where not exists(select 1 from public.warehouse_movements m
        where m.id=(x->>'id')::uuid and m.batch_id=incoming.id and m.product_id=(x->>'product_id')::uuid
          and m.operator_id=incoming.operator_id and m.delta=(x->>'delta')::numeric and m.reason=x->>'reason'
          and m.actor_user_id=(x->>'actor_user_id')::uuid)) then
        raise exception 'Replayed order movements differ' using errcode='23514';
      end if;
      return jsonb_build_object('id',old.id,'updated_at',old.updated_at,'movements',p_movements);
    end if;
    previous_status:=old.document->>'status';
    if p_expected_version is null or old.updated_at is distinct from p_expected_version then
      raise exception 'Order changed on another device' using errcode='40001';
    end if;
    if previous_status in ('received','completed','cancelled') then
      raise exception 'Invalid terminal-state transition' using errcode='23514';
    end if;
  elsif incoming.created_by is distinct from auth.uid() then
    raise exception 'Order creator must match the session' using errcode='42501';
  end if;
  if jsonb_typeof(p_movements) is distinct from 'array' then raise exception 'Movement list required' using errcode='23514'; end if;
  if jsonb_array_length(p_movements)>0 then
    if next_status not in ('received','completed') or exists(select 1 from jsonb_array_elements(p_movements) x
      where (x->>'batch_id')::uuid is distinct from incoming.id or (x->>'operator_id')::uuid is distinct from incoming.operator_id) then
      raise exception 'Movements do not match completed order' using errcode='23514';
    end if;
    accepted := public.apply_warehouse_batch(p_movements);
  end if;
  insert into public.warehouse_orders(id,kind,operator_id,created_by,document)
    values(incoming.id,incoming.kind,incoming.operator_id,incoming.created_by,incoming.document)
    on conflict(id) do update set document=excluded.document,updated_at=clock_timestamp()
    returning * into old;
  return jsonb_build_object('id',old.id,'updated_at',old.updated_at,'movements',coalesce(accepted->'movements','[]'::jsonb));
end; $$;
revoke all on function public.commit_warehouse_order(jsonb,jsonb,timestamptz) from public,anon;
grant execute on function public.commit_warehouse_order(jsonb,jsonb,timestamptz) to authenticated;

commit;
