-- Review only. Apply after load_delivery_review.sql and only after publication approval.
begin;
alter table public.seller_loads add column vehicle_settlement_id uuid references public.route_receptions(id);
create index vehicle_load_unsettled on public.seller_loads(seller_id,operator_id,received_at) where vehicle_settlement_id is null and deleted_at is null;

alter function sync_private.return_liquidated_inventory(uuid) rename to return_liquidated_inventory_legacy;
revoke all on function sync_private.return_liquidated_inventory_legacy(uuid) from public,anon,authenticated;
create function sync_private.return_liquidated_inventory(p_closure_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c public.route_closures%rowtype; receipt public.route_receptions%rowtype;
  previous_cutoff timestamptz; boundary timestamptz; result jsonb; selected_ids uuid[];
  expected_deliveries jsonb; submitted_deliveries jsonb; reviewed jsonb;
begin
  select * into c from public.route_closures where id=p_closure_id;
  if not found or auth.uid() is null or not sync_private.can_supervise(c.operator_id) then
    raise exception 'No tienes permiso para liquidar este inventario.' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(c.seller_id::text||':'||c.operator_id::text,7));
  select * into c from public.route_closures where id=p_closure_id for update;
  select * into receipt from public.route_receptions where id=c.reception_id and route_closure_id=c.id for update;
  if not found then raise exception 'Falta la recepción de la liquidación.' using errcode='23514'; end if;
  if receipt.inventory_returned_at is not null then
    return jsonb_build_object('id',receipt.id,'replayed',true,'inventory_returned_at',receipt.inventory_returned_at); end if;
  select coalesce(j.finished_at,c.closed_at) into boundary from public.seller_journeys j where j.id=c.journey_id;
  boundary:=coalesce(boundary,c.closed_at);
  if boundary is null then raise exception 'Falta la fecha de cierre.' using errcode='23514'; end if;
  select max(r.inventory_closed_through_at) into previous_cutoff from public.route_receptions r
    join public.route_closures older on older.id=r.route_closure_id
    where older.seller_id=c.seller_id and older.operator_id=c.operator_id and older.id<>c.id and r.inventory_returned_at is not null;
  -- Earlier daily closes must never clear stock belonging to a later settlement.
  if previous_cutoff is not null and previous_cutoff>=boundary then
    raise exception 'Este periodo de inventario ya quedó cubierto por otra liquidación. Revisa el historial antes de continuar.' using errcode='23514'; end if;
  perform 1 from public.seller_loads where seller_id=c.seller_id and operator_id=c.operator_id
    and deleted_at is null and received_at<=boundary and (previous_cutoff is null or received_at>previous_cutoff)
    and vehicle_settlement_id is null order by id for update;
  select array_agg(id) into selected_ids from public.seller_loads where seller_id=c.seller_id and operator_id=c.operator_id
    and deleted_at is null and received_at<=boundary and (previous_cutoff is null or received_at>previous_cutoff)
    and vehicle_settlement_id is null;
  if exists(select 1 from public.seller_loads where id=any(selected_ids) and delivery_review->>'contract'='vehicle-delivery-v1') then
    reviewed:=c.daily_closure_snapshot->'merchandise'->'deliveries';
    if c.daily_closure_snapshot->'merchandise'->>'stockBasis' is distinct from 'vehicle-deliveries-v1'
      or jsonb_typeof(reviewed) is distinct from 'array' then
      raise exception 'Falta revisar la carga inicial y todas las recargas. Actualiza la liquidación.' using errcode='23514'; end if;
    select jsonb_agg(jsonb_build_array(l.id,
      (select sum(i.received_quantity) from public.seller_load_items i where i.seller_load_id=l.id and i.deleted_at is null),
      (select jsonb_agg(jsonb_build_array(i.product_id,i.received_quantity) order by i.product_id)
        from public.seller_load_items i where i.seller_load_id=l.id and i.deleted_at is null)) order by l.id)
      into expected_deliveries from public.seller_loads l where l.id=any(selected_ids);
    select jsonb_agg(jsonb_build_array((d->>'id')::uuid,(d->>'pieces')::numeric,
      (select jsonb_agg(jsonb_build_array((i->>'productId')::uuid,(i->>'quantity')::numeric) order by (i->>'productId')::uuid)
        from jsonb_array_elements(d->'items') i)) order by (d->>'id')::uuid)
      into submitted_deliveries from jsonb_array_elements(reviewed) d;
    if expected_deliveries is distinct from submitted_deliveries then
      raise exception 'Las cargas o recargas cambiaron. Sincroniza y revisa todas las entregas antes de liquidar.' using errcode='40001'; end if;
  end if;
  -- Reuse the existing physical-count validation and warehouse return. It is
  -- responsible for the only stock increment; marking deliveries adds none.
  result:=sync_private.return_liquidated_inventory_legacy(p_closure_id);
  if exists(select 1 from public.seller_loads where id=any(selected_ids) and delivery_review->>'contract'='vehicle-delivery-v1') then
    update public.seller_load_items set current_quantity=0,updated_at=clock_timestamp()
      where seller_load_id=any(selected_ids) and deleted_at is null;
    update public.seller_loads set vehicle_settlement_id=receipt.id,status='cerrada',
      closed_at=greatest(boundary,coalesce(started_at,boundary)),updated_at=clock_timestamp()
      where id=any(selected_ids);
  end if;
  return result||jsonb_build_object('delivery_ids',coalesce(to_jsonb(selected_ids),'[]'::jsonb));
end; $$;
revoke all on function sync_private.return_liquidated_inventory(uuid) from public,anon;
grant execute on function sync_private.return_liquidated_inventory(uuid) to authenticated;
create or replace function public.return_route_inventory(p_closure_id uuid) returns jsonb
language sql security invoker set search_path='' as $$ select sync_private.return_liquidated_inventory(p_closure_id) $$;
revoke all on function public.return_route_inventory(uuid) from public,anon;
grant execute on function public.return_route_inventory(uuid) to authenticated;
create or replace function sync_private.return_inventory_on_close() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if new.daily_closure_status='closed' then perform sync_private.return_liquidated_inventory(new.id); end if;
  return new;
end; $$;
revoke all on function sync_private.return_inventory_on_close() from public,anon;
notify pgrst,'reload schema';
commit;
