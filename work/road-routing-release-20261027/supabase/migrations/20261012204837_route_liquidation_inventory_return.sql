begin;
alter table public.route_receptions
  add column inventory_returned_at timestamptz,
  add column inventory_closed_through_at timestamptz;

create or replace function sync_private.return_liquidated_inventory(p_closure_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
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
end; $$;
revoke all on function sync_private.return_liquidated_inventory(uuid) from public,anon;
grant execute on function sync_private.return_liquidated_inventory(uuid) to authenticated;

create or replace function public.return_route_inventory(p_closure_id uuid)
returns jsonb language sql security invoker set search_path='' as $$
  select sync_private.return_liquidated_inventory(p_closure_id);
$$;
revoke all on function public.return_route_inventory(uuid) from public,anon;
grant execute on function public.return_route_inventory(uuid) to authenticated;

create or replace function sync_private.return_inventory_on_close()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if new.daily_closure_status='closed' then perform sync_private.return_liquidated_inventory(new.id); end if;
  return new;
end; $$;
revoke all on function sync_private.return_inventory_on_close() from public,anon;
create trigger sync_return_inventory_on_close after insert or update on public.route_closures
  for each row
  execute function sync_private.return_inventory_on_close();
notify pgrst,'reload schema';
commit;
