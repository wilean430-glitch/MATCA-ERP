begin;
alter table public.warehouse_movements add column notes text;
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
        or old.actor_user_id is distinct from row.actor_user_id or old.reason is distinct from row.reason or old.notes is distinct from row.notes then
        raise exception 'Confirmed movement differs' using errcode='23514';
      end if;
    else
      if coalesce(p.current_stock,0)+row.delta < 0 then
        raise exception 'Insufficient warehouse stock' using errcode='23514';
      end if;
      insert into public.warehouse_movements(id,batch_id,product_id,operator_id,delta,actor_user_id,reason,notes)
        values(row.id,row.batch_id,row.product_id,row.operator_id,row.delta,row.actor_user_id,row.reason,row.notes);
      update public.products set current_stock=coalesce(current_stock,0)+row.delta where id=row.product_id;
      insert into public.operator_inventory_movements(id,product_id,owner_operator_id,custodian_operator_id,
        quantity,direction,movement_type,reference_type,reference_id,actor_user_id,notes)
        values(row.id,row.product_id,row.operator_id,row.operator_id,abs(row.delta),
          case when row.delta>0 then 'IN' else 'OUT' end,case when row.reason='ENTRADA_PRODUCCION' then 'FINISHED_GOODS_ENTRY' else 'AUTHORIZED_ADJUSTMENT' end,'warehouse_batch',row.batch_id,auth.uid(),row.notes);
    end if;
    accepted := accepted || jsonb_build_array(jsonb_build_object('id',row.id));
  end loop;
  return jsonb_build_object('movements',accepted);
end; $$;
revoke all on function public.apply_warehouse_batch(jsonb) from public,anon;
grant execute on function public.apply_warehouse_batch(jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
