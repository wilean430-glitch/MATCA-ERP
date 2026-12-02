-- Authorized replacement of Cicero vehicle balance, 2026-11-02: 158 pieces.
-- User reports empty physical inventory; replace saved balance with new vehicle count, not an addition.
begin;
set local lock_timeout='3s';
set local statement_timeout='15s';
lock table public.movements,public.seller_loads,public.seller_load_items,public.route_receptions,public.route_reception_items,public.route_closures in share row exclusive mode;
select set_config('request.jwt.claims','{"sub":"d098f850-9555-4012-8c57-be46a7ee9f6e","role":"authenticated"}',true);
do $$
declare row_data record; inserted integer; protected_before jsonb; protected_after jsonb; previous_hash text; checked integer:=0;
begin
 perform pg_advisory_xact_lock(hashtextextended('b414788b-c1a5-456a-8e85-ed1cff616d9c',471));
 if exists(select 1 from public.movements where notes like '%batch=cicero-vehicle-20261102-158%') then
  if (select count(*) from public.movements where notes like '%batch=cicero-vehicle-20261102-158%' and seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c' and reason='AJUSTE_SALDO_VENDEDOR')<>6 then raise exception 'Incomplete existing batch'; end if;
  return;
 end if;
 select jsonb_build_object('sales',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.sales t where seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c'),'payments',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.payments t where seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c'),'closures',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.route_closures t where seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c'),'products',(select md5(coalesce(jsonb_agg(to_jsonb(p) order by id)::text,'[]')) from public.products p),'warehouse',(select md5(coalesce(jsonb_agg(to_jsonb(w) order by id)::text,'[]')) from public.warehouse_movements w),'operator_stock',(select md5(coalesce(jsonb_agg(to_jsonb(s) order by id)::text,'[]')) from public.operator_inventory_stock s)) into protected_before;
 select md5(coalesce(jsonb_agg(to_jsonb(m) order by id)::text,'[]')) into previous_hash from public.movements m where seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c';
 for row_data in with cutoffs as (
select i.product_id,max(r.inventory_closed_through_at) cutoff from public.route_receptions r join public.route_closures c on c.id=r.route_closure_id join public.route_reception_items i on i.route_reception_id=r.id where c.seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c' and r.inventory_returned_at is not null group by i.product_id),
loads as (select l.* from public.seller_loads l where seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c' and received_at is not null and deleted_at is null),
contributions as (
select i.product_id,i.received_quantity quantity from loads l join public.seller_load_items i on i.seller_load_id=l.id left join cutoffs c on c.product_id=i.product_id where i.deleted_at is null and i.received_quantity>0 and (c.cutoff is null or l.received_at>c.cutoff) and not exists(select 1 from public.movements m where m.seller_id=l.seller_id and m.product_id=i.product_id and m.quantity>0 and m.notes like '%carga_id='||l.id::text||'%')
union all select m.product_id,m.quantity from public.movements m left join cutoffs c on c.product_id=m.product_id where m.seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c' and (c.cutoff is null or m.created_at>c.cutoff) and m.created_at>=coalesce((select min(received_at) from loads),'-infinity'::timestamptz)),
balances as (select p.id,p.sku,p.name,coalesce(sum(c.quantity),0) quantity from public.products p left join contributions c on c.product_id=p.id where p.deleted_at is null and p.is_sellable and p.owner_operator_id='9eb71413-8d16-4f6a-84cc-19dd6588f7bc' group by p.id)
 select b.*,t.target,t.expected from balances b join (values ('PAP-JAL-50',20,8),('PAP-NAT-50',23,15),('PAP-PIC-50',20,6),('PAP-QUE-50',20,4),('PLA-CHL-65',30,0),('PLA-NAT-65',45,11)) t(sku,target,expected) on t.sku=b.sku
 loop
  if row_data.quantity<>row_data.expected then raise exception 'Balance changed for %, recalculate',row_data.sku; end if;
  if row_data.target=row_data.quantity then continue; end if;
  execute 'set local role authenticated';
  insert into public.movements(id,seller_id,product_id,quantity,reason,notes,store_id,visit_id)
  values(md5('cicero-vehicle-20261102-158:'||row_data.sku)::uuid,'b414788b-c1a5-456a-8e85-ed1cff616d9c',row_data.id,row_data.target-row_data.quantity,'AJUSTE_SALDO_VENDEDOR',
  format('batch=cicero-vehicle-20261102-158 | Reemplazo autorizado en chat 2026-11-02: inventario fisico total del vehiculo 158 piezas. Usuario confirma inventario fisico vacio y nueva salida: queso=20, jalapeno=20, picante=20, papa natural=23, platanito natural=45, chilito-limon=30; total 158. Se reemplaza saldo guardado. stock_anterior=%s | stock_objetivo=%s | No sumar objetivos, no registrar otra devolucion ni descontar almacen, conservar historia.',row_data.quantity,row_data.target),null,null);
  execute 'reset role';
 end loop;
 select count(*) into inserted from public.movements where notes like '%batch=cicero-vehicle-20261102-158%' and seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c';
 if inserted<>6 then raise exception 'Incomplete adjustment'; end if;
 for row_data in with cutoffs as (
select i.product_id,max(r.inventory_closed_through_at) cutoff from public.route_receptions r join public.route_closures c on c.id=r.route_closure_id join public.route_reception_items i on i.route_reception_id=r.id where c.seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c' and r.inventory_returned_at is not null group by i.product_id),
loads as (select l.* from public.seller_loads l where seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c' and received_at is not null and deleted_at is null),
contributions as (
select i.product_id,i.received_quantity quantity from loads l join public.seller_load_items i on i.seller_load_id=l.id left join cutoffs c on c.product_id=i.product_id where i.deleted_at is null and i.received_quantity>0 and (c.cutoff is null or l.received_at>c.cutoff) and not exists(select 1 from public.movements m where m.seller_id=l.seller_id and m.product_id=i.product_id and m.quantity>0 and m.notes like '%carga_id='||l.id::text||'%')
union all select m.product_id,m.quantity from public.movements m left join cutoffs c on c.product_id=m.product_id where m.seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c' and (c.cutoff is null or m.created_at>c.cutoff) and m.created_at>=coalesce((select min(received_at) from loads),'-infinity'::timestamptz)),
balances as (select p.id,p.sku,p.name,coalesce(sum(c.quantity),0) quantity from public.products p left join contributions c on c.product_id=p.id where p.deleted_at is null and p.is_sellable and p.owner_operator_id='9eb71413-8d16-4f6a-84cc-19dd6588f7bc' group by p.id)
 select b.*,t.target from balances b join (values ('PAP-JAL-50',20),('PAP-NAT-50',23),('PAP-PIC-50',20),('PAP-QUE-50',20),('PLA-CHL-65',30),('PLA-NAT-65',45)) t(sku,target) on t.sku=b.sku
 loop
  checked:=checked+1;
  if row_data.quantity<>row_data.target then raise exception 'Target mismatch for %',row_data.sku; end if;
 end loop;
 select jsonb_build_object('sales',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.sales t where seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c'),'payments',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.payments t where seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c'),'closures',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.route_closures t where seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c'),'products',(select md5(coalesce(jsonb_agg(to_jsonb(p) order by id)::text,'[]')) from public.products p),'warehouse',(select md5(coalesce(jsonb_agg(to_jsonb(w) order by id)::text,'[]')) from public.warehouse_movements w),'operator_stock',(select md5(coalesce(jsonb_agg(to_jsonb(s) order by id)::text,'[]')) from public.operator_inventory_stock s)) into protected_after;
 if checked<>6 then raise exception 'Missing target products'; end if;
 if previous_hash is distinct from (select md5(coalesce(jsonb_agg(to_jsonb(m) order by id)::text,'[]')) from public.movements m where seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c' and coalesce(notes,'') not like '%batch=cicero-vehicle-20261102-158%') then raise exception 'Historical movements changed'; end if;
 if protected_before is distinct from protected_after then raise exception 'Warehouse or catalog changed'; end if;
end $$;
commit;

