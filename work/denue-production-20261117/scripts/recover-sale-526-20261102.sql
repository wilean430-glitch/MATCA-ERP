begin;
set local lock_timeout='3s';
set local statement_timeout='30s';
select set_config('request.jwt.claims','{"sub":"d098f850-9555-4012-8c57-be46a7ee9f6e","role":"authenticated"}',true);
do $$
declare packet jsonb:=$recovery${"sale": {"p_sale": {"id": "6715c086-a93e-533c-a403-c6e97347d7de", "visit_id": "75c2cdad-eec1-4940-8579-370b9e02aba8", "store_id": "cc47f092-cce6-428a-9790-72773eb3fdeb", "seller_id": "b414788b-c1a5-456a-8e85-ed1cff616d9c", "subtotal": 91, "discount_total": 0, "total": 91, "status": "capturada", "updated_at": "2026-10-27T22:19:34.222Z", "client_uuid": "6715c086-a93e-533c-a403-c6e97347d7de", "idempotency_key": "sale:sale:75c2cdad-eec1-4940-8579-370b9e02aba8", "sale_type": "contado", "sold_at": "2026-10-27T22:16:24.461+00:00", "deleted_at": null, "sale_number": 526, "superseded_by": null, "seller_flow_remission_hash": "{\"sale\":[{\"productId\":\"89f12f3c-2b18-4297-9b0a-9b8351409a1a\",\"quantity\":2,\"unitPrice\":13,\"discountAmount\":0,\"subtotal\":26},{\"productId\":\"9a301975-de6a-46b6-9484-41ba20885d35\",\"quantity\":1,\"unitPrice\":13,\"discountAmount\":0,\"subtotal\":13},{\"productId\":\"de4ca29b-9e60-43b4-8f62-d0eaceca2234\",\"quantity\":2,\"unitPrice\":13,\"discountAmount\":0,\"subtotal\":26},{\"productId\":\"c2b5563c-0ee7-4d58-98cb-2fc3d6e4aa21\",\"quantity\":2,\"unitPrice\":13,\"discountAmount\":0,\"subtotal\":26}],\"changes\":[{\"reason\":\"PRODUCTO_VENCIDO\",\"receivedItems\":[{\"productId\":\"c2b5563c-0ee7-4d58-98cb-2fc3d6e4aa21\",\"quantity\":1}],\"deliveredItems\":[{\"productId\":\"c2b5563c-0ee7-4d58-98cb-2fc3d6e4aa21\",\"quantity\":1}]}],\"total\":91}", "seller_flow_receipt_printed_at": "2026-10-27T22:20:52.744Z", "seller_flow_remission_printed_at": "2026-10-27T22:20:04.965Z", "seller_flow_receipt_print_channel": "rawbt"}, "p_items": [{"id": "09910be4-28f7-5ad7-8fbe-8b79bde8c81a", "sale_id": "6715c086-a93e-533c-a403-c6e97347d7de", "product_id": "c2b5563c-0ee7-4d58-98cb-2fc3d6e4aa21", "owner_operator_id": "9eb71413-8d16-4f6a-84cc-19dd6588f7bc", "custodian_operator_id": "9eb71413-8d16-4f6a-84cc-19dd6588f7bc", "commercial_agreement_id": null, "settlement_status": "pending", "quantity": 2, "unit_price": 13, "discount_amount": 0, "subtotal": 26, "deleted_at": null, "updated_at": "2026-10-27T22:17:43.131303+00:00", "superseded_by": null}, {"id": "a4534e5a-0407-570a-bcea-0b12f28119f0", "sale_id": "6715c086-a93e-533c-a403-c6e97347d7de", "product_id": "de4ca29b-9e60-43b4-8f62-d0eaceca2234", "owner_operator_id": "9eb71413-8d16-4f6a-84cc-19dd6588f7bc", "custodian_operator_id": "9eb71413-8d16-4f6a-84cc-19dd6588f7bc", "commercial_agreement_id": null, "settlement_status": "pending", "quantity": 2, "unit_price": 13, "discount_amount": 0, "subtotal": 26, "deleted_at": null, "updated_at": "2026-10-27T22:17:43.131303+00:00", "superseded_by": null}, {"id": "09f3800c-fc79-5c0a-8b1c-1e846a2df2a9", "sale_id": "6715c086-a93e-533c-a403-c6e97347d7de", "product_id": "9a301975-de6a-46b6-9484-41ba20885d35", "owner_operator_id": "9eb71413-8d16-4f6a-84cc-19dd6588f7bc", "custodian_operator_id": "9eb71413-8d16-4f6a-84cc-19dd6588f7bc", "commercial_agreement_id": null, "settlement_status": "pending", "quantity": 1, "unit_price": 13, "discount_amount": 0, "subtotal": 13, "deleted_at": null, "updated_at": "2026-10-27T22:17:43.131303+00:00", "superseded_by": null}, {"id": "4cbdba7d-f7db-5475-9844-c72d12768f55", "sale_id": "6715c086-a93e-533c-a403-c6e97347d7de", "product_id": "89f12f3c-2b18-4297-9b0a-9b8351409a1a", "owner_operator_id": "9eb71413-8d16-4f6a-84cc-19dd6588f7bc", "custodian_operator_id": "9eb71413-8d16-4f6a-84cc-19dd6588f7bc", "commercial_agreement_id": null, "settlement_status": "pending", "quantity": 2, "unit_price": 13, "discount_amount": 0, "subtotal": 26}], "p_expected_version": "2026-10-27T22:17:43.131303+00:00", "p_expected_items": [{"id": "7c635663-bf4c-5ce6-b52f-f17cb6f02371", "updated_at": "2026-10-27T22:17:43.131303+00:00"}, {"id": "09910be4-28f7-5ad7-8fbe-8b79bde8c81a", "updated_at": "2026-10-27T22:17:43.131303+00:00"}, {"id": "a4534e5a-0407-570a-bcea-0b12f28119f0", "updated_at": "2026-10-27T22:17:43.131303+00:00"}, {"id": "09f3800c-fc79-5c0a-8b1c-1e846a2df2a9", "updated_at": "2026-10-27T22:17:43.131303+00:00"}]}, "visit": {"p_visit": {"id": "75c2cdad-eec1-4940-8579-370b9e02aba8", "store_id": "cc47f092-cce6-428a-9790-72773eb3fdeb", "seller_id": "b414788b-c1a5-456a-8e85-ed1cff616d9c", "status": "cerrada", "domain_state": "FINALIZADA", "final_outcome": "VENTA_REALIZADA", "no_sale_reason": null, "tendero_ausente_reason": null, "closed_store_photo_id": null, "attempts": [{"id": "6de1479e-7237-4204-a2d1-c887845cfbf2", "visitId": "75c2cdad-eec1-4940-8579-370b9e02aba8", "startedAt": "2026-10-27T22:13:16.716Z", "attemptNumber": 1, "arrivalLocation": {"accuracy": 23.200000762939453, "latitude": 20.930205, "longitude": -89.615465}}], "arrival_at": "2026-10-27T22:13:16.716+00:00", "departure_at": "2026-10-27T22:21:06.050Z", "updated_at": "2026-10-27T22:21:06.051Z", "operator_id": "9eb71413-8d16-4f6a-84cc-19dd6588f7bc", "completion_movement_ids": ["39fbe03e-c42a-492c-b0bd-72c401d2e495", "3a232a68-c97e-4bc0-9026-1753a7e54cb0", "a8dcf3a5-8e5e-4c88-9321-1a04be71751a", "5bb7e40b-99e1-4960-a6c1-08380d90004e"]}, "p_expected_version": "2026-10-27T22:13:25.052973+00:00"}, "payment": {"id": "e7cb6176-d5d5-5e09-b7a5-ec3b465f5591", "visit_id": "75c2cdad-eec1-4940-8579-370b9e02aba8", "store_id": "cc47f092-cce6-428a-9790-72773eb3fdeb", "seller_id": "b414788b-c1a5-456a-8e85-ed1cff616d9c", "amount": 91, "reference": "EFECTIVO recibido=101.00 cambio=10.00", "status": "capturado", "paid_at": "2026-10-27T22:20:45.049Z", "seller_payment_method": "EFECTIVO", "seller_cash_received": 101, "seller_cash_change": 10}, "movements": [{"id": "39fbe03e-c42a-492c-b0bd-72c401d2e495", "store_id": "cc47f092-cce6-428a-9790-72773eb3fdeb", "visit_id": "75c2cdad-eec1-4940-8579-370b9e02aba8", "seller_id": "b414788b-c1a5-456a-8e85-ed1cff616d9c", "product_id": "89f12f3c-2b18-4297-9b0a-9b8351409a1a", "quantity": -2, "reason": "SALIDA_VENTA_VENDEDOR", "notes": "usuario=b414788b-c1a5-456a-8e85-ed1cff616d9c | venta=526 | venta_id=sale:75c2cdad-eec1-4940-8579-370b9e02aba8 | tienda=cc47f092-cce6-428a-9790-72773eb3fdeb | articulo=Papa Natural 50g | sku=PAP-NAT-50 | unidad=Pieza | stock_anterior=28 | stock_nuevo=26", "created_at": "2026-10-27T22:21:06.085Z"}, {"id": "3a232a68-c97e-4bc0-9026-1753a7e54cb0", "store_id": "cc47f092-cce6-428a-9790-72773eb3fdeb", "visit_id": "75c2cdad-eec1-4940-8579-370b9e02aba8", "seller_id": "b414788b-c1a5-456a-8e85-ed1cff616d9c", "product_id": "9a301975-de6a-46b6-9484-41ba20885d35", "quantity": -1, "reason": "SALIDA_VENTA_VENDEDOR", "notes": "usuario=b414788b-c1a5-456a-8e85-ed1cff616d9c | venta=526 | venta_id=sale:75c2cdad-eec1-4940-8579-370b9e02aba8 | tienda=cc47f092-cce6-428a-9790-72773eb3fdeb | articulo=Platanitos Natural 65g | sku=PLA-NAT-65 | unidad=Pieza | stock_anterior=28 | stock_nuevo=27", "created_at": "2026-10-27T22:21:06.085Z"}, {"id": "a8dcf3a5-8e5e-4c88-9321-1a04be71751a", "store_id": "cc47f092-cce6-428a-9790-72773eb3fdeb", "visit_id": "75c2cdad-eec1-4940-8579-370b9e02aba8", "seller_id": "b414788b-c1a5-456a-8e85-ed1cff616d9c", "product_id": "c2b5563c-0ee7-4d58-98cb-2fc3d6e4aa21", "quantity": -2, "reason": "SALIDA_VENTA_VENDEDOR", "notes": "usuario=b414788b-c1a5-456a-8e85-ed1cff616d9c | venta=526 | venta_id=sale:75c2cdad-eec1-4940-8579-370b9e02aba8 | tienda=cc47f092-cce6-428a-9790-72773eb3fdeb | articulo=Papa Queso 50g | sku=PAP-QUE-50 | unidad=Pieza | stock_anterior=11 | stock_nuevo=9", "created_at": "2026-10-27T22:21:06.085Z"}, {"id": "5bb7e40b-99e1-4960-a6c1-08380d90004e", "store_id": "cc47f092-cce6-428a-9790-72773eb3fdeb", "visit_id": "75c2cdad-eec1-4940-8579-370b9e02aba8", "seller_id": "b414788b-c1a5-456a-8e85-ed1cff616d9c", "product_id": "de4ca29b-9e60-43b4-8f62-d0eaceca2234", "quantity": -2, "reason": "SALIDA_VENTA_VENDEDOR", "notes": "usuario=b414788b-c1a5-456a-8e85-ed1cff616d9c | venta=526 | venta_id=sale:75c2cdad-eec1-4940-8579-370b9e02aba8 | tienda=cc47f092-cce6-428a-9790-72773eb3fdeb | articulo=Papa Picante 50g | sku=PAP-PIC-50 | unidad=Pieza | stock_anterior=16 | stock_nuevo=14", "created_at": "2026-10-27T22:21:06.085Z"}], "backupSha256": "4140c539e57b88298a48b9cbb68159fe852aa30c88480f9c34c2759940a5f6e4"}$recovery$::jsonb;
 sid uuid:='6715c086-a93e-533c-a403-c6e97347d7de';vid uuid:='75c2cdad-eec1-4940-8579-370b9e02aba8';
 saved public.sales; x jsonb; detail public.sale_items; pay public.payments; movement public.movements;
 before_data jsonb; proof_before jsonb; proof_after jsonb; result jsonb;
 rid text:='sale-526-zero-item-recovery-20261102';
begin
 perform pg_advisory_xact_lock(hashtextextended(sid::text,763));
 if exists(select 1 from matca_repair.snapshots where repair_id=rid) then return; end if;
 perform 1 from public.visits where id=vid for update;
 select * into strict saved from public.sales where id=sid for update;
 perform 1 from public.sale_items where sale_id=sid for update;
 if saved.seller_id<>'b414788b-c1a5-456a-8e85-ed1cff616d9c' or saved.total<>78
  or saved.updated_at<>(packet->'sale'->>'p_expected_version')::timestamptz
  or saved.deleted_at is not null or saved.superseded_by is not null
  or exists(select 1 from public.payments where visit_id=vid)
  or exists(select 1 from public.movements where visit_id=vid)
  or (select count(*) from public.sale_items where sale_id=sid and deleted_at is null and superseded_by is null)<>4
  or exists(select 1 from public.sale_items i where sale_id=sid and not exists(
   select 1 from jsonb_array_elements(packet->'sale'->'p_expected_items') a
   where (a->>'id')::uuid=i.id and (a->>'updated_at')::timestamptz=i.updated_at)) then
  raise exception 'Server changed: stop recovery and review'; end if;
 before_data:=jsonb_build_object('sale',to_jsonb(saved),'items',(select jsonb_agg(to_jsonb(i)) from public.sale_items i where sale_id=sid),
  'visit',(select to_jsonb(v) from public.visits v where id=vid),'packet',packet,
  'authorization','User requested general patch and recovery from supplied phone backup on 2026-11-02. Final receipt 91; removed jalapeno, seven sold pieces. Journey already finished, so audited admin reconciliation is required.');
 proof_before:=jsonb_build_object('warehouse',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.warehouse_movements t),
  'operator_stock',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.operator_inventory_stock t),
  'products',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.products t),
  'journeys',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.seller_journeys t),
  'closures',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.route_closures t));
 insert into matca_repair.snapshots(repair_id,data) values(rid,before_data);
 -- Reconcile only the exact backed-up sale; retain the retired row as history.
 for x in select value from jsonb_array_elements(packet->'sale'->'p_items') loop
  detail:=jsonb_populate_record(null::public.sale_items,x);
  insert into public.sale_items(id,sale_id,product_id,quantity,unit_price,discount_amount,subtotal,owner_operator_id,custodian_operator_id,commercial_agreement_id)
   values(detail.id,sid,detail.product_id,detail.quantity,detail.unit_price,detail.discount_amount,detail.subtotal,detail.owner_operator_id,detail.custodian_operator_id,detail.commercial_agreement_id)
   on conflict(id) do update set quantity=excluded.quantity,unit_price=excluded.unit_price,discount_amount=excluded.discount_amount,subtotal=excluded.subtotal;
 end loop;
 update public.sale_items set deleted_at=clock_timestamp(),updated_at=clock_timestamp() where sale_id=sid
  and id not in(select (a->>'id')::uuid from jsonb_array_elements(packet->'sale'->'p_items') a) and deleted_at is null;
 update public.sales set subtotal=91,total=91,discount_total=0,
  seller_flow_remission_printed_at=(packet->'sale'->'p_sale'->>'seller_flow_remission_printed_at')::timestamptz,
  seller_flow_remission_hash=packet->'sale'->'p_sale'->>'seller_flow_remission_hash',
  seller_flow_receipt_printed_at=(packet->'sale'->'p_sale'->>'seller_flow_receipt_printed_at')::timestamptz,
  seller_flow_receipt_print_channel=packet->'sale'->'p_sale'->>'seller_flow_receipt_print_channel',updated_at=clock_timestamp() where id=sid;
 -- The ordinary authenticated packet must now acknowledge the phone's replay.
 execute 'set local role authenticated';
 result:=public.update_sale_with_items(packet->'sale'->'p_sale',packet->'sale'->'p_items',
  (packet->'sale'->>'p_expected_version')::timestamptz,packet->'sale'->'p_expected_items');
 pay:=jsonb_populate_record(null::public.payments,packet->'payment');
 insert into public.payments(id,visit_id,store_id,seller_id,amount,reference,status,paid_at,seller_payment_method,seller_cash_received,seller_cash_change)
  values(pay.id,pay.visit_id,pay.store_id,pay.seller_id,pay.amount,pay.reference,pay.status,pay.paid_at,pay.seller_payment_method,pay.seller_cash_received,pay.seller_cash_change);
 for x in select value from jsonb_array_elements(packet->'movements') loop
  movement:=jsonb_populate_record(null::public.movements,x);
  insert into public.movements(id,store_id,visit_id,seller_id,product_id,quantity,reason,notes,created_at)
   values(movement.id,movement.store_id,movement.visit_id,movement.seller_id,movement.product_id,movement.quantity,movement.reason,movement.notes,movement.created_at);
 end loop;
 result:=public.sync_visit(packet->'visit'->'p_visit',(select updated_at from public.visits where id=vid));
 -- Exact replay also validates the complete visit, payment and movement evidence.
 perform public.sync_visit(packet->'visit'->'p_visit',(packet->'visit'->>'p_expected_version')::timestamptz);
 execute 'reset role';
 if (select total from public.sales where id=sid)<>91 or (select sum(amount) from public.payments where visit_id=vid)<>91
  or (select count(*) from public.payments where visit_id=vid)<>1
  or (select count(*) from public.movements where visit_id=vid)<>4
  or (select sum(quantity) from public.movements where visit_id=vid)<>-7
  or (select status from public.visits where id=vid)<>'cerrada' then raise exception 'Recovery result mismatch'; end if;
 proof_after:=jsonb_build_object('warehouse',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.warehouse_movements t),
  'operator_stock',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.operator_inventory_stock t),
  'products',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.products t),
  'journeys',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.seller_journeys t),
  'closures',(select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,'[]')) from public.route_closures t));
 if proof_before is distinct from proof_after then raise exception 'Protected warehouse/journey/closure data changed'; end if;
 update matca_repair.snapshots set data=data||jsonb_build_object('completed',true,'result',result,'protectedUnchanged',true) where repair_id=rid;
end $$;
commit;
