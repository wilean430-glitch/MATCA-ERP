-- Authorized replacement of Cicero vehicle balance, 2026-10-26: 145 pieces.
-- Prior inventory physically returned per user; do not post another warehouse return.
begin;
set local lock_timeout='3s';
set local statement_timeout='15s';
lock table public.movements,public.seller_loads,public.seller_load_items,public.route_receptions,public.route_reception_items,public.route_closures in share row exclusive mode;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"d098f850-9555-4012-8c57-be46a7ee9f6e","role":"authenticated"}',true);
do $$
declare row_data record; inserted integer; protected_before jsonb; protected_after jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended('b414788b-c1a5-456a-8e85-ed1cff616d9c',471));
 if exists(select 1 from public.movements where notes like '%batch=cicero-vehicle-20261026-145%') then
  if (select count(*) from public.movements where notes like '%batch=cicero-vehicle-20261026-145%' and seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c' and reason='AJUSTE_SALDO_VENDEDOR')<>6 then raise exception 'Incomplete existing batch'; end if;
  return;
 end if;
 select jsonb_build_object('products',(select md5(coalesce(jsonb_agg(to_jsonb(p) order by id)::text,'[]')) from public.products p),'warehouse',(select md5(coalesce(jsonb_agg(to_jsonb(w) order by id)::text,'[]')) from public.warehouse_movements w),'operator_stock',(select md5(coalesce(jsonb_agg(to_jsonb(s) order by id)::text,'[]')) from public.operator_inventory_stock s)) into protected_before;
 for row_data in with cutoffs as (
select i.product_id,max(r.inventory_closed_through_at) cutoff from public.route_receptions r join public.route_closures c on c.id=r.route_closure_id join public.route_reception_items i on i.route_reception_id=r.id where c.seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c' and r.inventory_returned_at is not null group by i.product_id),
loads as (select l.* from public.seller_loads l where seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c' and received_at is not null and deleted_at is null),
contributions as (
select i.product_id,i.received_quantity quantity from loads l join public.seller_load_items i on i.seller_load_id=l.id left join cutoffs c on c.product_id=i.product_id where i.deleted_at is null and i.received_quantity>0 and (c.cutoff is null or l.received_at>c.cutoff) and not exists(select 1 from public.movements m where m.seller_id=l.seller_id and m.product_id=i.product_id and m.quantity>0 and m.notes like '%carga_id='||l.id::text||'%')
union all select m.product_id,m.quantity from public.movements m left join cutoffs c on c.product_id=m.product_id where m.seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c' and (c.cutoff is null or m.created_at>c.cutoff) and m.created_at>=coalesce((select min(received_at) from loads),'-infinity'::timestamptz)),
balances as (select p.id,p.sku,p.name,coalesce(sum(c.quantity),0) quantity from public.products p left join contributions c on c.product_id=p.id where p.deleted_at is null and p.is_sellable group by p.id)
 select b.*,t.target,t.expected from balances b join (values ('PAP-JAL-50',25,11),('PAP-NAT-50',30,13),('PAP-PIC-50',30,9),('PAP-QUE-50',0,4),('PLA-CHL-65',25,0),('PLA-NAT-65',35,1)) t(sku,target,expected) on t.sku=b.sku
 loop
  if row_data.quantity<>row_data.expected then raise exception 'Balance changed for %, recalculate',row_data.sku; end if;
  insert into public.movements(id,seller_id,product_id,quantity,reason,notes,store_id,visit_id)
  values(md5('cicero-vehicle-20261026-145:'||row_data.sku)::uuid,'b414788b-c1a5-456a-8e85-ed1cff616d9c',row_data.id,row_data.target-row_data.quantity,'AJUSTE_SALDO_VENDEDOR',
  format('batch=cicero-vehicle-20261026-145 | Reemplazo autorizado en chat 2026-10-26: inventario fisico total del vehiculo 145 piezas. Anterior ya regreso a bodega segun administrador. stock_anterior=%s | stock_objetivo=%s | No sumar objetivos, no registrar otra devolucion ni descontar almacen, conservar historia.',row_data.quantity,row_data.target),null,null);
 end loop;
 select count(*) into inserted from public.movements where notes like '%batch=cicero-vehicle-20261026-145%' and seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c';
 if inserted<>6 then raise exception 'Incomplete adjustment'; end if;
 for row_data in with cutoffs as (
select i.product_id,max(r.inventory_closed_through_at) cutoff from public.route_receptions r join public.route_closures c on c.id=r.route_closure_id join public.route_reception_items i on i.route_reception_id=r.id where c.seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c' and r.inventory_returned_at is not null group by i.product_id),
loads as (select l.* from public.seller_loads l where seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c' and received_at is not null and deleted_at is null),
contributions as (
select i.product_id,i.received_quantity quantity from loads l join public.seller_load_items i on i.seller_load_id=l.id left join cutoffs c on c.product_id=i.product_id where i.deleted_at is null and i.received_quantity>0 and (c.cutoff is null or l.received_at>c.cutoff) and not exists(select 1 from public.movements m where m.seller_id=l.seller_id and m.product_id=i.product_id and m.quantity>0 and m.notes like '%carga_id='||l.id::text||'%')
union all select m.product_id,m.quantity from public.movements m left join cutoffs c on c.product_id=m.product_id where m.seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c' and (c.cutoff is null or m.created_at>c.cutoff) and m.created_at>=coalesce((select min(received_at) from loads),'-infinity'::timestamptz)),
balances as (select p.id,p.sku,p.name,coalesce(sum(c.quantity),0) quantity from public.products p left join contributions c on c.product_id=p.id where p.deleted_at is null and p.is_sellable group by p.id)
 select b.*,t.target from balances b join (values ('PAP-JAL-50',25),('PAP-NAT-50',30),('PAP-PIC-50',30),('PAP-QUE-50',0),('PLA-CHL-65',25),('PLA-NAT-65',35)) t(sku,target) on t.sku=b.sku
 loop
  if row_data.quantity<>row_data.target then raise exception 'Target mismatch for %',row_data.sku; end if;
 end loop;
 select jsonb_build_object('products',(select md5(coalesce(jsonb_agg(to_jsonb(p) order by id)::text,'[]')) from public.products p),'warehouse',(select md5(coalesce(jsonb_agg(to_jsonb(w) order by id)::text,'[]')) from public.warehouse_movements w),'operator_stock',(select md5(coalesce(jsonb_agg(to_jsonb(s) order by id)::text,'[]')) from public.operator_inventory_stock s)) into protected_after;
 if protected_before is distinct from protected_after then raise exception 'Warehouse or catalog changed'; end if;
end $$;
commit;

