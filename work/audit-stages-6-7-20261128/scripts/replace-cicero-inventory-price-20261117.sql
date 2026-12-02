-- Exact vehicle count authorized in chat; audited balance correction, not a new warehouse load.
begin;
set local lock_timeout='3s';
set local statement_timeout='20s';
lock table public.movements,public.seller_loads,public.seller_load_items,public.route_receptions,public.route_reception_items,public.route_closures,public.products in share row exclusive mode;
select set_config('request.jwt.claims','{"sub":"d098f850-9555-4012-8c57-be46a7ee9f6e","role":"authenticated"}',true);
do $adjust$
declare r record; protected_before jsonb; protected_after jsonb; checked int=0; changed int; total numeric=0;
begin
 perform pg_advisory_xact_lock(hashtextextended('b414788b-c1a5-456a-8e85-ed1cff616d9c',471));
 if exists(select 1 from public.movements where notes like '%batch=cicero-vehicle-20261117-220-price14%') then raise exception 'Este ajuste ya se aplicó; no se repetirá.';end if;
 if (select count(*) from public.products where owner_operator_id='9eb71413-8d16-4f6a-84cc-19dd6588f7bc' and is_active and is_sellable and deleted_at is null and sku in('PAP-NAT-50','PAP-JAL-50','PAP-PIC-50','PAP-QUE-50','PLA-NAT-65','PLA-CHL-65') and sale_price=13)<>6 then raise exception 'Revisar catálogo: se esperaban los seis productos a $13.';end if;
 select jsonb_build_object('sales',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.sales t where seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c'),'payments',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.payments t where seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c'),'closures',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.route_closures t where seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c'),'warehouse',(select md5(coalesce(jsonb_agg(to_jsonb(w) order by id)::text,'[]')) from public.warehouse_movements w),'operator_stock',(select md5(coalesce(jsonb_agg(to_jsonb(s) order by id)::text,'[]')) from public.operator_inventory_stock s),'old_movements',(select md5(coalesce(jsonb_agg(to_jsonb(m) order by id)::text,'[]')) from public.movements m where seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c')) into protected_before;
 for r in
 with cutoffs as(select i.product_id,max(rr.inventory_closed_through_at) cutoff from public.route_receptions rr join public.route_closures c on c.id=rr.route_closure_id join public.route_reception_items i on i.route_reception_id=rr.id where c.seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c' and rr.inventory_returned_at is not null group by i.product_id),
 loads as(select * from public.seller_loads where seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c' and received_at is not null and deleted_at is null),
 contributions as(select i.product_id,i.received_quantity quantity from loads l join public.seller_load_items i on i.seller_load_id=l.id left join cutoffs c on c.product_id=i.product_id where i.deleted_at is null and i.received_quantity>0 and (c.cutoff is null or l.received_at>c.cutoff) and not exists(select 1 from public.movements m where m.seller_id=l.seller_id and m.product_id=i.product_id and m.quantity>0 and m.notes like '%carga_id='||l.id::text||'%')
 union all select m.product_id,m.quantity from public.movements m left join cutoffs c on c.product_id=m.product_id where m.seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c' and (c.cutoff is null or m.created_at>c.cutoff) and m.created_at>=coalesce((select min(received_at) from loads),'-infinity'::timestamptz))
 select p.id,p.sku,coalesce(sum(c.quantity),0) quantity,case p.sku when 'PAP-NAT-50' then 50 when 'PAP-JAL-50' then 30 when 'PAP-PIC-50' then 30 when 'PAP-QUE-50' then 30 when 'PLA-NAT-65' then 50 when 'PLA-CHL-65' then 30 else 0 end target
 from public.products p left join contributions c on c.product_id=p.id where p.owner_operator_id='9eb71413-8d16-4f6a-84cc-19dd6588f7bc' and p.deleted_at is null and p.is_active and p.is_sellable group by p.id
 loop
  total:=total+r.target;if r.target>0 then checked:=checked+1;end if;
  if r.quantity=r.target then continue;end if;
  execute 'set local role authenticated';
  insert into public.movements(id,seller_id,product_id,quantity,reason,notes,store_id,visit_id)
  values(md5('cicero-vehicle-20261117-220-price14:'||r.sku)::uuid,'b414788b-c1a5-456a-8e85-ed1cff616d9c',r.id,r.target-r.quantity,'AJUSTE_SALDO_VENDEDOR',format('batch=cicero-vehicle-20261117-220-price14 | Reemplazo total autorizado en chat: papa natural=50, jalapeno=30, picante=30, queso=30, platanito natural=50, chilito-limon=30; total 220. stock_anterior=%s | stock_objetivo=%s. Solo saldo fisico del vehiculo; conservar historial y almacen.',r.quantity,r.target),null,null);
  execute 'reset role';
 end loop;
 if checked<>6 or total<>220 then raise exception 'Faltan productos del conteo.';end if;
 execute 'set local role authenticated';
 update public.products set sale_price=14,updated_at=statement_timestamp() where owner_operator_id='9eb71413-8d16-4f6a-84cc-19dd6588f7bc' and deleted_at is null and is_active and is_sellable and sku in('PAP-NAT-50','PAP-JAL-50','PAP-PIC-50','PAP-QUE-50','PLA-NAT-65','PLA-CHL-65') and sale_price=13;
 get diagnostics changed=row_count;execute 'reset role';if changed<>6 then raise exception 'No se actualizaron los seis precios.';end if;
 select jsonb_build_object('sales',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.sales t where seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c'),'payments',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.payments t where seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c'),'closures',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.route_closures t where seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c'),'warehouse',(select md5(coalesce(jsonb_agg(to_jsonb(w) order by id)::text,'[]')) from public.warehouse_movements w),'operator_stock',(select md5(coalesce(jsonb_agg(to_jsonb(s) order by id)::text,'[]')) from public.operator_inventory_stock s),'old_movements',(select md5(coalesce(jsonb_agg(to_jsonb(m) order by id)::text,'[]')) from public.movements m where seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c' and coalesce(notes,'') not like '%batch=cicero-vehicle-20261117-220-price14%')) into protected_after;
 if protected_before is distinct from protected_after then raise exception 'Cambió un registro protegido.';end if;
end $adjust$;
commit;
