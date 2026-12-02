-- Authorized physical balance replacement: 190 pieces, not an additional 190.
-- Existing movements, warehouse stock and financial history are preserved.
begin;
set local lock_timeout='3s';
set local statement_timeout='20s';
lock table public.movements,public.seller_loads,public.seller_load_items,
  public.route_receptions,public.route_reception_items,public.route_closures in share row exclusive mode;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"d098f850-9555-4012-8c57-be46a7ee9f6e","role":"authenticated"}',true);
do $$
declare
  seller uuid:='b414788b-c1a5-456a-8e85-ed1cff616d9c';
  owner_id uuid:='9eb71413-8d16-4f6a-84cc-19dd6588f7bc';
  batch text:='d9c8d120-a151-4078-a8b5-6268c7831e26';
  packet jsonb; protected_before jsonb; protected_after jsonb; old_movements text;
  inserted integer; existing_count integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(seller::text,471));
  select count(*) into existing_count from public.movements
    where seller_id=seller and reason='AJUSTE_SALDO_VENDEDOR' and notes like '%batch='||batch||'%';
  if existing_count>0 then
    if existing_count<>6 then raise exception 'Incomplete existing batch; manual review required'; end if;
    return;
  end if;
  with targets(sku,target) as (values ('PAP-PIC-50',30),('PAP-QUE-50',20),('PAP-JAL-50',30),
    ('PAP-NAT-50',35),('PLA-NAT-65',45),('PLA-CHL-65',30)),
  cutoffs as (
    select i.product_id,max(r.inventory_closed_through_at) cutoff
    from public.route_receptions r join public.route_closures c on c.id=r.route_closure_id
    join public.route_reception_items i on i.route_reception_id=r.id
    where c.seller_id=seller and r.inventory_returned_at is not null group by i.product_id
  ), first_load as (
    select min(received_at) receipt from public.seller_loads
    where seller_id=seller and received_at is not null and deleted_at is null
  ), credits as (
    select i.product_id,sum(i.received_quantity) qty from public.seller_loads l
    join public.seller_load_items i on i.seller_load_id=l.id left join cutoffs c on c.product_id=i.product_id
    where l.seller_id=seller and l.deleted_at is null and l.received_at is not null
      and l.received_at>coalesce(c.cutoff,'-infinity'::timestamptz) and i.received_quantity>0
      and not exists(select 1 from public.movements m where m.seller_id=l.seller_id and m.product_id=i.product_id
        and m.quantity>0 and position('carga_id='||l.id::text in coalesce(m.notes,''))>0)
    group by i.product_id
  ), deltas as (
    select m.product_id,sum(m.quantity) qty from public.movements m
    left join cutoffs c on c.product_id=m.product_id cross join first_load f
    where m.seller_id=seller and m.created_at>coalesce(c.cutoff,'-infinity'::timestamptz)
      and m.created_at>=coalesce(f.receipt,'-infinity'::timestamptz) group by m.product_id
  )
  select jsonb_agg(jsonb_build_object('id',gen_random_uuid(),'product_id',p.id,'sku',p.sku,
    'before',coalesce(c.qty,0)+coalesce(d.qty,0),'target',t.target,
    'delta',t.target-coalesce(c.qty,0)-coalesce(d.qty,0)) order by p.sku) into packet
  from targets t join public.products p on p.sku=t.sku and p.owner_operator_id=owner_id
    and p.deleted_at is null and p.is_active and p.is_sellable
  left join credits c on c.product_id=p.id left join deltas d on d.product_id=p.id;
  if jsonb_array_length(packet) is distinct from 6
    or (select sum((x->>'target')::integer) from jsonb_array_elements(packet) x)<>190
    or exists(select 1 from jsonb_array_elements(packet) x where (x->>'delta')::numeric=0) then
    raise exception 'Product catalog or expected six nonzero adjustments changed; review before applying';
  end if;
  select md5(coalesce(jsonb_agg(to_jsonb(m) order by id)::text,'[]')) into old_movements
    from public.movements m where seller_id=seller;
  protected_before:=jsonb_build_object(
    'products',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.products t),
    'warehouse',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.warehouse_movements t),
    'operator_stock',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.operator_inventory_stock t),
    'operator_movements',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.operator_inventory_movements t),
    'sales',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.sales t),
    'sale_items',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.sale_items t),
    'payments',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.payments t),
    'closures',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.route_closures t),
    'closure_items',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.route_closure_items t),
    'returns',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.route_receptions t),
    'return_items',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.route_reception_items t),
    'loads',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.seller_loads t),
    'load_items',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.seller_load_items t)
  );
  insert into public.movements(id,seller_id,product_id,quantity,reason,notes,store_id,visit_id)
    select p.id,seller,p.product_id,p.delta,'AJUSTE_SALDO_VENDEDOR',
      format('batch=%s | Conteo fisico autorizado en chat 2026-10-21. Reemplazar inventario del vehiculo de Cicero con 190 piezas, no sumar objetivo. sku=%s | stock_anterior=%s | stock_objetivo=%s | ajuste=%s | Sin descontar almacen ni modificar ventas, cobros o liquidaciones.',
        batch,p.sku,p.before,p.target,p.delta),null,null
    from jsonb_to_recordset(packet) p(id uuid,product_id uuid,sku text,before numeric,target integer,delta numeric);
  get diagnostics inserted=row_count;
  if inserted<>6 then raise exception 'Incomplete adjustment'; end if;
  if old_movements is distinct from (
    select md5(coalesce(jsonb_agg(to_jsonb(m) order by id)::text,'[]')) from public.movements m
    where seller_id=seller and id not in(select (x->>'id')::uuid from jsonb_array_elements(packet) x)
  ) then raise exception 'Existing movements changed'; end if;
  protected_after:=jsonb_build_object(
    'products',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.products t),
    'warehouse',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.warehouse_movements t),
    'operator_stock',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.operator_inventory_stock t),
    'operator_movements',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.operator_inventory_movements t),
    'sales',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.sales t),
    'sale_items',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.sale_items t),
    'payments',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.payments t),
    'closures',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.route_closures t),
    'closure_items',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.route_closure_items t),
    'returns',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.route_receptions t),
    'return_items',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.route_reception_items t),
    'loads',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.seller_loads t),
    'load_items',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.seller_load_items t)
  );
  if protected_before is distinct from protected_after then raise exception 'Protected warehouse or financial data changed'; end if;
end $$;
commit;
