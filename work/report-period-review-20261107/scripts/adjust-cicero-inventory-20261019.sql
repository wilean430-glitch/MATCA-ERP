-- Authorized physical count: replace Cicero available balance with 180 pieces.
-- No warehouse debit, sale, receipt, load, liquidation change or historical deletion.
begin;
set local lock_timeout='3s';
set local statement_timeout='12s';
lock table public.movements,public.seller_loads,public.seller_load_items,public.route_receptions,public.route_reception_items,public.route_closures in share row exclusive mode;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"d098f850-9555-4012-8c57-be46a7ee9f6e","role":"authenticated"}',true);
do $$
declare
 seller uuid:='b414788b-c1a5-456a-8e85-ed1cff616d9c';
 packet jsonb:='[{"id":"d7665fb9-c992-4c22-b84d-65724155dbd2","product_id":"89f12f3c-2b18-4297-9b0a-9b8351409a1a","name":"Papa Natural","before":0,"target":50,"delta":50},{"id":"d483626b-1353-4b6b-9aab-3699d59883b0","product_id":"de4ca29b-9e60-43b4-8f62-d0eaceca2234","name":"Papa Picante","before":0,"target":19,"delta":19},{"id":"671e701c-97c6-4a80-8150-06702bfef034","product_id":"11d997e5-55cc-4c7c-a55e-bf5bed6d5c27","name":"Papa Jalapeno","before":0,"target":21,"delta":21},{"id":"fd9cc98b-d406-42d6-9647-8306fc7dbd77","product_id":"c2b5563c-0ee7-4d58-98cb-2fc3d6e4aa21","name":"Papa Queso","before":0,"target":10,"delta":10},{"id":"e243a775-afd2-4c8e-8e09-6e0b09ad7a82","product_id":"9a301975-de6a-46b6-9484-41ba20885d35","name":"Platanito Natural","before":5,"target":40,"delta":35},{"id":"7ad5a5e2-2fe6-4143-94fe-8e88bb8a33bc","product_id":"fdb601c2-a8ef-4b4a-b68d-ab5c7c83b25e","name":"Platanito Chilito Limon","before":4,"target":40,"delta":36}]';
 baseline jsonb:='{"loads":"b793246ffdf9f8f3cabd4d7f44a522cc","returns":"61bc87adee93cf5163e96649f0a769d5","movements":"20abbcec0c30e71afcf4b9410ee56655","load_items":"9f2685aac9b13066216b912252dcb689","return_items":"b668fcc8731f9445b54739c2a784c2d1"}';
 current_fingerprint jsonb;
 protected_before jsonb;
 protected_after jsonb;
 inserted integer;
begin
 perform pg_advisory_xact_lock(hashtextextended(seller::text,471));
 if exists(select 1 from public.movements where id in(select (x->>'id')::uuid from jsonb_array_elements(packet) x)) then
   if (select count(*) from public.movements m join jsonb_to_recordset(packet) p(id uuid,product_id uuid,delta numeric)
       on m.id=p.id and m.product_id=p.product_id and m.quantity=p.delta and m.seller_id=seller
       where m.reason='AJUSTE_SALDO_VENDEDOR' and m.notes like '%batch=17e4d5b0-81a9-462d-ae12-5cd63c3fbbe4%')<>6 then
     raise exception 'Adjustment identifier collision or incomplete packet';
   end if;
   return;
 end if;
 current_fingerprint:=jsonb_build_object('movements',(select md5(coalesce(jsonb_agg(to_jsonb(m) order by id)::text,'[]')) from public.movements m where seller_id=seller),'loads',(select md5(coalesce(jsonb_agg(to_jsonb(l) order by id)::text,'[]')) from public.seller_loads l where seller_id=seller),'load_items',(select md5(coalesce(jsonb_agg(to_jsonb(i) order by i.id)::text,'[]')) from public.seller_load_items i join public.seller_loads l on l.id=i.seller_load_id where l.seller_id=seller),'returns',(select md5(coalesce(jsonb_agg(to_jsonb(r) order by r.id)::text,'[]')) from public.route_receptions r join public.route_closures c on c.id=r.route_closure_id where c.seller_id=seller),'return_items',(select md5(coalesce(jsonb_agg(to_jsonb(i) order by i.id)::text,'[]')) from public.route_reception_items i join public.route_receptions r on r.id=i.route_reception_id join public.route_closures c on c.id=r.route_closure_id where c.seller_id=seller));
 if current_fingerprint is distinct from baseline then raise exception 'Seller ledger changed; recompute before applying adjustment'; end if;
 protected_before:=jsonb_build_object('products',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.products t),'operator_inventory_stock',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.operator_inventory_stock t),'operator_inventory_movements',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.operator_inventory_movements t),'warehouse_movements',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.warehouse_movements t),'sales',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.sales t),'sale_items',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.sale_items t),'payments',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.payments t),'visits',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.visits t),'seller_journeys',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.seller_journeys t),'route_closures',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.route_closures t),'route_closure_items',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.route_closure_items t),'route_receptions',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.route_receptions t),'route_reception_items',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.route_reception_items t),'seller_loads',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.seller_loads t),'seller_load_items',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.seller_load_items t));
 insert into public.movements(id,seller_id,product_id,quantity,reason,notes,store_id,visit_id)
 select p.id,seller,p.product_id,p.delta,'AJUSTE_SALDO_VENDEDOR',
   format('batch=17e4d5b0-81a9-462d-ae12-5cd63c3fbbe4 | Conteo fisico autorizado por administrador en chat 2026-10-19. Reemplazar saldo, no sumar el objetivo. stock_anterior=%s | stock_objetivo=%s | ajuste=%s | Sin descontar almacen, sin cambiar liquidacion anterior ni borrar historia.',p.before,p.target,p.delta),null,null
 from jsonb_to_recordset(packet) p(id uuid,product_id uuid,before integer,target integer,delta integer);
 get diagnostics inserted=row_count;
 if inserted<>6 then raise exception 'Incomplete inventory adjustment'; end if;
 protected_after:=jsonb_build_object('products',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.products t),'operator_inventory_stock',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.operator_inventory_stock t),'operator_inventory_movements',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.operator_inventory_movements t),'warehouse_movements',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.warehouse_movements t),'sales',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.sales t),'sale_items',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.sale_items t),'payments',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.payments t),'visits',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.visits t),'seller_journeys',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.seller_journeys t),'route_closures',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.route_closures t),'route_closure_items',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.route_closure_items t),'route_receptions',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.route_receptions t),'route_reception_items',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.route_reception_items t),'seller_loads',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.seller_loads t),'seller_load_items',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.seller_load_items t));
 if protected_after is distinct from protected_before then raise exception 'Protected commercial or warehouse data changed; rolled back'; end if;
end $$;
commit;

