begin;
create function public.commit_smart_production(p_order jsonb,p_items jsonb,p_movements jsonb,p_versions jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare incoming public.smart_production_orders%rowtype; previous public.smart_production_orders%rowtype;
  item public.smart_production_order_items%rowtype; stored public.smart_production_order_items%rowtype;
  x jsonb; changed boolean:=false; accepted jsonb; stamp timestamptz:=clock_timestamp();
begin
  incoming:=jsonb_populate_record(null::public.smart_production_orders,p_order);
  incoming.operator_id:=coalesce(incoming.operator_id,sync_private.current_warehouse_operator());
  if auth.uid() is null or incoming.id is null or not sync_private.can_warehouse(incoming.operator_id)
    or jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 500
    or jsonb_typeof(p_movements) is distinct from 'array' or jsonb_typeof(p_versions) is distinct from 'object'
    or incoming.status is null or incoming.status not in ('pending','in_progress','completed','cancelled') then
    raise exception 'Session, warehouse permission and complete production required' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(incoming.id::text,3));
  select * into previous from public.smart_production_orders where id=incoming.id for update;
  if previous.id is not null then
    if previous.operator_id is distinct from incoming.operator_id or previous.order_number is distinct from incoming.order_number
      or previous.date is distinct from incoming.date or previous.created_by is distinct from incoming.created_by then
      raise exception 'Production identity cannot change' using errcode='23514';
    end if;
    changed:=exists(select 1 from jsonb_each(p_order) f where f.key not in ('updated_at','created_at','created_by_user')
      and to_jsonb(incoming)->f.key is distinct from to_jsonb(previous)->f.key);
    if jsonb_array_length(p_items)<>(select count(*) from public.smart_production_order_items where production_order_id=previous.id) then
      raise exception 'Production requires every original product' using errcode='23514';
    end if;
  elsif p_order ? 'created_by_user' and (p_order->>'created_by_user')::uuid is distinct from auth.uid() then
    raise exception 'Production creator differs from session' using errcode='42501';
  end if;
  if exists(select 1 from jsonb_array_elements(p_items) a group by a->>'id' having count(*)>1)
    or exists(select 1 from jsonb_array_elements(p_items) a group by a->>'product_id' having count(*)>1) then
    raise exception 'Duplicate production products' using errcode='23514';
  end if;
  for x in select value from jsonb_array_elements(p_items) loop
    item:=jsonb_populate_record(null::public.smart_production_order_items,x);
    if item.id is null or item.production_order_id is distinct from incoming.id
      or not exists(select 1 from public.products where id=item.product_id and owner_operator_id=incoming.operator_id)
      or item.produced_quantity is null or item.produced_quantity<0 then
      raise exception 'Invalid production product' using errcode='23514';
    end if;
    select * into stored from public.smart_production_order_items where id=item.id for update;
    if stored.id is not null then
      if stored.production_order_id is distinct from incoming.id or stored.product_id is distinct from item.product_id then
        raise exception 'Production product identity cannot change' using errcode='23514';
      end if;
      if exists(select 1 from jsonb_each(x) f where f.key not in ('created_at','updated_at')
        and to_jsonb(item)->f.key is distinct from to_jsonb(stored)->f.key) then
        changed:=true;
        if stored.updated_at is distinct from (p_versions->>item.id::text)::timestamptz then
          raise exception 'Production product changed on another device' using errcode='40001';
        end if;
      end if;
    elsif previous.id is not null then
      raise exception 'Production product is missing or replaced' using errcode='23514';
    end if;
  end loop;
  if previous.id is not null and changed then
    if previous.updated_at is distinct from (p_versions->>incoming.id::text)::timestamptz then
      raise exception 'Production changed on another device' using errcode='40001';
    end if;
    if previous.status in ('completed','cancelled') or (previous.status='in_progress' and incoming.status='pending') then
      raise exception 'Production cannot be reopened or rewound' using errcode='23514';
    end if;
  end if;
  if incoming.status='completed' then
    if exists(select 1 from jsonb_array_elements(p_items) a where
      ((a->>'produced_quantity')::integer>0 and (a->>'inventory_applied_at' is null
        or jsonb_typeof(a->'inventory_movement_ids') is distinct from 'array' or jsonb_array_length(a->'inventory_movement_ids')<>1
        or not exists(select 1 from jsonb_array_elements(p_movements) m where m->>'id'=a->'inventory_movement_ids'->>0
          and m->>'product_id'=a->>'product_id' and (m->>'delta')::numeric=(a->>'produced_quantity')::integer)))
      or ((a->>'produced_quantity')::integer=0 and coalesce(jsonb_array_length(a->'inventory_movement_ids'),0)<>0))
      or jsonb_array_length(p_movements)<>(select count(*) from jsonb_array_elements(p_items) a where (a->>'produced_quantity')::integer>0)
      or exists(select 1 from jsonb_array_elements(p_movements) m where m->>'reason' is distinct from 'ENTRADA_PRODUCCION'
        or (m->>'batch_id')::uuid is distinct from incoming.id or (m->>'operator_id')::uuid is distinct from incoming.operator_id
        or (m->>'actor_user_id')::uuid is distinct from auth.uid()) then
      raise exception 'Completed production must match every inventory entry' using errcode='23514';
    end if;
  elsif jsonb_array_length(p_movements)>0 or exists(select 1 from jsonb_array_elements(p_items) a
    where a->>'inventory_applied_at' is not null or coalesce(jsonb_array_length(a->'inventory_movement_ids'),0)>0) then
    raise exception 'Unfinished production cannot change inventory' using errcode='23514';
  end if;
  if previous.id is not null and not changed then
    if exists(select 1 from jsonb_array_elements(p_movements) m where not exists(select 1 from public.warehouse_movements w
      where w.id=(m->>'id')::uuid and w.batch_id=incoming.id and w.product_id=(m->>'product_id')::uuid
        and w.operator_id=incoming.operator_id and w.actor_user_id=auth.uid() and w.delta=(m->>'delta')::numeric and w.reason=m->>'reason')) then
      raise exception 'Production replay differs from inventory' using errcode='23514';
    end if;
  else
    if jsonb_array_length(p_movements)>0 then accepted:=public.apply_warehouse_batch(p_movements); end if;
    insert into public.smart_production_orders(id,operator_id,order_number,date,status,responsible,created_by,created_by_user,
      started_by,finished_by,cancelled_by,started_at,finished_at,cancelled_at,observations,created_at,updated_at)
      values(incoming.id,incoming.operator_id,incoming.order_number,incoming.date,incoming.status,incoming.responsible,incoming.created_by,
        coalesce(previous.created_by_user,auth.uid()),incoming.started_by,incoming.finished_by,incoming.cancelled_by,
        incoming.started_at,incoming.finished_at,incoming.cancelled_at,coalesce(incoming.observations,''),coalesce(previous.created_at,incoming.created_at,stamp),stamp)
      on conflict(id) do update set status=excluded.status,responsible=excluded.responsible,started_by=excluded.started_by,
        finished_by=excluded.finished_by,cancelled_by=excluded.cancelled_by,started_at=excluded.started_at,finished_at=excluded.finished_at,
        cancelled_at=excluded.cancelled_at,observations=excluded.observations,updated_at=stamp;
    for x in select value from jsonb_array_elements(p_items) loop
      item:=jsonb_populate_record(null::public.smart_production_order_items,x);
      insert into public.smart_production_order_items(id,production_order_id,product_id,product_name,product_sku,suggested_quantity,
        demand_suggested_quantity,stock_at_planning,produced_quantity,inventory_applied_at,inventory_movement_ids,updated_at)
        values(item.id,incoming.id,item.product_id,item.product_name,coalesce(item.product_sku,''),item.suggested_quantity,
          item.demand_suggested_quantity,item.stock_at_planning,item.produced_quantity,item.inventory_applied_at,coalesce(item.inventory_movement_ids,'[]'),stamp)
        on conflict(id) do update set product_name=excluded.product_name,product_sku=excluded.product_sku,
          suggested_quantity=excluded.suggested_quantity,demand_suggested_quantity=excluded.demand_suggested_quantity,
          stock_at_planning=excluded.stock_at_planning,produced_quantity=excluded.produced_quantity,
          inventory_applied_at=excluded.inventory_applied_at,inventory_movement_ids=excluded.inventory_movement_ids,updated_at=stamp;
    end loop;
  end if;
  return jsonb_build_object('id',incoming.id,'updated_at',(select updated_at from public.smart_production_orders where id=incoming.id),
    'operator_id',incoming.operator_id,'item_ids',(select jsonb_agg(jsonb_build_object('id',id,'product_id',product_id,'updated_at',updated_at))
      from public.smart_production_order_items where production_order_id=incoming.id),'movements',coalesce(accepted->'movements',p_movements));
end; $$;
revoke all on function public.commit_smart_production(jsonb,jsonb,jsonb,jsonb) from public,anon;
grant execute on function public.commit_smart_production(jsonb,jsonb,jsonb,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
