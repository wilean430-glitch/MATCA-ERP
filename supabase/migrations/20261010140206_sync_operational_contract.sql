begin;

create or replace function sync_private.is_member(p_operator uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and exists(select 1 from public.user_operator_memberships m
    join public.operators o on o.id=m.operator_id where m.user_id=auth.uid() and m.active and o.active and m.operator_id=p_operator)
$$;
create or replace function sync_private.can_warehouse(p_operator uuid)
returns boolean language sql stable security invoker set search_path='' as $$
  select sync_private.has_role(array['Administrador']) or
    (sync_private.is_member(p_operator) and sync_private.has_role(array['Supervisor','Produccion','Socio']))
$$;
revoke all on function sync_private.is_member(uuid),sync_private.can_warehouse(uuid) from public,anon;
grant execute on function sync_private.is_member(uuid),sync_private.can_warehouse(uuid) to authenticated;

-- Documents preserve the UI fields without pretending legacy numeric folios are equivalent.
create table public.warehouse_orders (
  id uuid primary key, kind text not null check(kind in ('purchase','production')),
  operator_id uuid not null references public.operators(id), created_by uuid not null references auth.users(id),
  document jsonb not null check(jsonb_typeof(document)='object'),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index warehouse_orders_operator on public.warehouse_orders(operator_id,created_at);
alter table public.warehouse_orders enable row level security;
create policy warehouse_orders_read on public.warehouse_orders for select to authenticated
  using(sync_private.can_warehouse(operator_id));
revoke all on public.warehouse_orders from public,anon,authenticated;
grant select on public.warehouse_orders to authenticated;

create table public.warehouse_movements (
  id uuid primary key, batch_id uuid not null, product_id uuid not null references public.products(id),
  operator_id uuid not null references public.operators(id), delta numeric not null check(delta <> 0 and abs(delta)<=999999999.99),
  actor_user_id uuid not null references auth.users(id), reason text not null,
  created_at timestamptz not null default now()
);
create index warehouse_movements_batch on public.warehouse_movements(batch_id);
alter table public.warehouse_movements enable row level security;
create policy warehouse_movements_read on public.warehouse_movements for select to authenticated
  using(sync_private.can_warehouse(operator_id));
revoke all on public.warehouse_movements from public,anon,authenticated;
grant select on public.warehouse_movements to authenticated;

create or replace function public.apply_warehouse_batch(p_movements jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare x jsonb; old public.warehouse_movements%rowtype; p public.products%rowtype;
  row public.warehouse_movements%rowtype; accepted jsonb := '[]';
begin
  if auth.uid() is null or jsonb_typeof(p_movements) is distinct from 'array'
    or jsonb_array_length(p_movements) not between 1 and 500 then
    raise exception 'A session and complete movements are required' using errcode='23514';
  end if;
  if exists(select 1 from jsonb_array_elements(p_movements) a group by a->>'id' having count(*)>1) then
    raise exception 'Duplicate movement identities' using errcode='23514';
  end if;
  -- A deterministic product-lock order protects simultaneous batches and avoids opposite transfers deadlocking.
  perform 1 from public.products where id in
    (select (a->>'product_id')::uuid from jsonb_array_elements(p_movements) a) order by id for update;
  for x in select value from jsonb_array_elements(p_movements) order by value->>'id' loop
    row := jsonb_populate_record(null::public.warehouse_movements,x);
    if row.id is null or row.batch_id is null or row.product_id is null or row.operator_id is null
      or row.actor_user_id is distinct from auth.uid() or row.delta is null
      or abs(row.delta) not between 0.000000001 and 999999999.99 or row.reason is null
      or not sync_private.can_warehouse(row.operator_id) then
      raise exception 'Invalid or unauthorized warehouse movement' using errcode='42501';
    end if;
    select * into p from public.products where id=row.product_id;
    if not found or p.owner_operator_id is distinct from row.operator_id then
      raise exception 'Product does not belong to this warehouse' using errcode='23514';
    end if;
    select * into old from public.warehouse_movements where id=row.id;
    if found then
      if old.batch_id is distinct from row.batch_id or old.product_id is distinct from row.product_id
        or old.operator_id is distinct from row.operator_id or old.delta is distinct from row.delta
        or old.actor_user_id is distinct from row.actor_user_id or old.reason is distinct from row.reason then
        raise exception 'Confirmed movement differs' using errcode='23514';
      end if;
    else
      if coalesce(p.current_stock,0)+row.delta < 0 then
        raise exception 'Insufficient warehouse stock' using errcode='23514';
      end if;
      insert into public.warehouse_movements(id,batch_id,product_id,operator_id,delta,actor_user_id,reason)
        values(row.id,row.batch_id,row.product_id,row.operator_id,row.delta,row.actor_user_id,row.reason);
      update public.products set current_stock=coalesce(current_stock,0)+row.delta where id=row.product_id;
      insert into public.operator_inventory_movements(id,product_id,owner_operator_id,custodian_operator_id,
        quantity,direction,movement_type,reference_type,reference_id,actor_user_id)
        values(row.id,row.product_id,row.operator_id,row.operator_id,abs(row.delta),
          case when row.delta>0 then 'IN' else 'OUT' end,'AUTHORIZED_ADJUSTMENT','warehouse_batch',row.batch_id,auth.uid());
    end if;
    accepted := accepted || jsonb_build_array(jsonb_build_object('id',row.id));
  end loop;
  return jsonb_build_object('movements',accepted);
end; $$;
revoke all on function public.apply_warehouse_batch(jsonb) from public,anon;
grant execute on function public.apply_warehouse_batch(jsonb) to authenticated;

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
      or (x->>'subtotal')::numeric is distinct from (x->>'quantity')::numeric*(x->>'unitCost')::numeric)) then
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
    if previous_status in ('received','completed','cancelled') or
      (incoming.kind='production' and previous_status='pending' and next_status='completed') then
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

create or replace function public.confirm_operator_transfer(p_transfer jsonb,p_out jsonb,p_in jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t public.operator_inventory_transfers%rowtype; old public.operator_inventory_transfers%rowtype;
  outgoing public.operator_inventory_movements%rowtype; incoming public.operator_inventory_movements%rowtype;
begin
  t := jsonb_populate_record(null::public.operator_inventory_transfers,p_transfer);
  outgoing := jsonb_populate_record(null::public.operator_inventory_movements,p_out);
  incoming := jsonb_populate_record(null::public.operator_inventory_movements,p_in);
  if auth.uid() is null or t.id is null or t.quantity is null or t.quantity not between 0.000000001 and 999999999.99
    or t.status is distinct from 'CONFIRMED' or t.requested_by is distinct from auth.uid()
    or t.confirmed_by is distinct from auth.uid() or t.source_operator_id=t.target_operator_id
    or not sync_private.can_warehouse(t.source_operator_id) then
    raise exception 'Invalid or unauthorized transfer' using errcode='42501';
  end if;
  if outgoing.id is null or incoming.id is null or outgoing.id=incoming.id
    or outgoing.direction is distinct from 'OUT' or incoming.direction is distinct from 'IN'
    or outgoing.movement_type is distinct from 'TRANSFER_OUT' or incoming.movement_type is distinct from 'TRANSFER_IN'
    or outgoing.custodian_operator_id is distinct from t.source_operator_id
    or incoming.custodian_operator_id is distinct from t.target_operator_id
    or exists(select 1 from jsonb_array_elements(jsonb_build_array(p_out,p_in)) x where
      (x->>'product_id')::uuid is distinct from t.product_id or (x->>'owner_operator_id')::uuid is distinct from t.owner_operator_id
      or (x->>'reference_id')::uuid is distinct from t.id or x->>'reference_type' is distinct from 'operator_inventory_transfer'
      or (x->>'quantity')::numeric is distinct from t.quantity or (x->>'actor_user_id')::uuid is distinct from auth.uid()
      or (x->>'source_operator_id')::uuid is distinct from t.source_operator_id
      or (x->>'target_operator_id')::uuid is distinct from t.target_operator_id) then
    raise exception 'Transfer requires matching OUT and IN movements' using errcode='23514';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(t.id::text,1));
  -- Serialize transfers of the same product; the existing trigger enforces available stock.
  perform 1 from public.products where id=t.product_id for update;
  if not exists(select 1 from public.products where id=t.product_id and owner_operator_id=t.owner_operator_id)
    or not exists(select 1 from public.operators where id=t.target_operator_id and active) then
    raise exception 'Invalid product owner or target operator' using errcode='23514';
  end if;
  select * into old from public.operator_inventory_transfers where id=t.id;
  if found then
    if old.product_id is distinct from t.product_id or old.owner_operator_id is distinct from t.owner_operator_id
      or old.source_operator_id is distinct from t.source_operator_id or old.target_operator_id is distinct from t.target_operator_id
      or old.quantity is distinct from t.quantity or old.status is distinct from 'CONFIRMED'
      or not exists(select 1 from public.operator_inventory_movements where id=outgoing.id and reference_id=t.id and direction='OUT'
        and quantity=t.quantity and product_id=t.product_id and custodian_operator_id=t.source_operator_id)
      or not exists(select 1 from public.operator_inventory_movements where id=incoming.id and reference_id=t.id and direction='IN'
        and quantity=t.quantity and product_id=t.product_id and custodian_operator_id=t.target_operator_id) then
      raise exception 'Existing transfer differs or is incomplete; requires reconciliation' using errcode='23514';
    end if;
    return jsonb_build_object('id',old.id,'updated_at',old.updated_at);
  end if;
  t.created_at:=coalesce(t.created_at,clock_timestamp());
  t.updated_at:=clock_timestamp();
  t.confirmed_at:=coalesce(t.confirmed_at,t.updated_at);
  outgoing.created_at:=coalesce(outgoing.created_at,t.updated_at);
  incoming.created_at:=coalesce(incoming.created_at,t.updated_at);
  outgoing.occurred_at:=coalesce(outgoing.occurred_at,t.updated_at);
  incoming.occurred_at:=coalesce(incoming.occurred_at,t.updated_at);
  insert into public.operator_inventory_transfers select t.*;
  insert into public.operator_inventory_movements select outgoing.*;
  insert into public.operator_inventory_movements select incoming.*;
  return jsonb_build_object('id',t.id,'updated_at',t.updated_at);
end; $$;
revoke all on function public.confirm_operator_transfer(jsonb,jsonb,jsonb) from public,anon;
grant execute on function public.confirm_operator_transfer(jsonb,jsonb,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
