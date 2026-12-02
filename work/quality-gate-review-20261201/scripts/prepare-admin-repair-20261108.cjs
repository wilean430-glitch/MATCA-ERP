const fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const out='outputs/admin-sync-repair-20261108',b=JSON.parse(fs.readFileSync(out+'/pending-packet.json','utf8')),before=JSON.parse(fs.readFileSync(out+'/server-before.json','utf8'));
const oldVisit='dfffcea8-6667-4687-b8d8-ad69029098ab',oldSale='0c860471-0626-472b-baf1-9fd410af0244',operator='9eb71413-8d16-4f6a-84cc-19dd6588f7bc';
const uuid=name=>{const bytes=crypto.createHash('sha256').update('matca-admin-repair-20261108:'+name).digest().subarray(0,16);bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;const h=bytes.toString('hex');return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;};
const remoteId=r=>{if(/^[0-9a-f-]{36}$/i.test(r.payload.id))return r.payload.id;const ns=Buffer.from('6ba7b8109dad11d180b400c04fd430c8'.match(/../g).map(x=>parseInt(x,16)));const bytes=crypto.createHash('sha1').update(Buffer.concat([ns,Buffer.from(`matca:${r.tableName}:${r.localId}`)])).digest().subarray(0,16);bytes[6]=(bytes[6]&15)|80;bytes[8]=(bytes[8]&63)|128;const h=bytes.toString('hex');return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;};
const pick=(r,keys)=>Object.fromEntries(keys.split(' ').filter(k=>r[k]!==undefined).map(k=>[k,r[k]]));
const visitKeys='id store_id seller_id operator_id route_id status arrival_at departure_at domain_state final_outcome no_sale_reason tendero_ausente_reason closed_store_photo_id attempts';
const saleKeys='id visit_id store_id seller_id seller_operator_id subtotal discount_total total sale_type sold_at seller_flow_remission_printed_at seller_flow_remission_hash seller_flow_receipt_printed_at seller_flow_receipt_print_channel';
const itemKeys='id sale_id product_id quantity unit_price discount_amount subtotal owner_operator_id custodian_operator_id commercial_agreement_id';
const payKeys='id visit_id store_id seller_id amount payment_method_id reference status paid_at seller_payment_method seller_cash_received seller_cash_change';
const invKeys='id visit_id store_id seller_id product_id quantity reason notes created_at';
const whKeys='id batch_id product_id operator_id delta actor_user_id reason notes';
const newVisit=uuid('visit-2junio'),newSale=uuid('sale-2junio'),natural='89f12f3c-2b18-4297-9b0a-9b8351409a1a',plnat='9a301975-de6a-46b6-9484-41ba20885d35';
const groupVisits=[oldVisit,'ad0297b3-a693-412b-84b9-13089e278ad0','9778d5e5-fab0-4d33-b36e-e11c35411f72'];
const header=b.records.find(r=>r.entityName==='sale'&&r.localId===oldSale),firstTime=header.createdAt;
const newHeader={...pick(header.payload,saleKeys),id:newSale,visit_id:newVisit,status:'capturada',sold_at:firstTime,client_uuid:newSale,idempotency_key:'admin-recovery:'+newSale};
const items=b.records.filter(r=>r.entityName==='sale_item').map(r=>({...pick(r.payload,itemKeys),id:remoteId(r),sale_id:newSale}));
assert.equal(items.reduce((s,i)=>s+i.subtotal,0),468);assert.equal(items.length,6);
const newAuditId=uuid('correct-natural-outflow');
const groups=groupVisits.map((vid,index)=>{
 const records=b.records.filter(r=>r.localId===vid||r.payload.visit_id===vid||index===0&&(r.localId===oldSale||r.payload.sale_id===oldSale)||r.entityName==='warehouse_movement'&&b.records.some(a=>a.entityName==='inventory'&&a.payload.visit_id===vid&&a.localId===r.localId));
 const closed=b.tables.visits.find(v=>v.local_id===vid),targetVisit=index===0?newVisit:vid;
 const visit={...pick(closed,visitKeys),id:targetVisit};
 if(index===0){visit.arrival_at=firstTime;visit.attempts=[{id:uuid('attempt-2junio'),visitId:newVisit,attemptNumber:1,startedAt:firstTime,arrivalLocation:null}];}
 else if(typeof visit.attempts==='string')visit.attempts=JSON.parse(visit.attempts);
 const audits=records.filter(r=>r.entityName==='inventory').map(r=>({...pick(r.payload,invKeys),visit_id:targetVisit,
  ...(index===0?{notes:String(r.payload.notes).replaceAll(oldSale,newSale)}:{}),
  ...(index===0&&r.payload.product_id===natural?{id:newAuditId,quantity:-3}:{} )}));
 const warehouse=records.filter(r=>r.entityName==='warehouse_movement').map(r=>pick(r.payload,whKeys));
 const localTable={sale:'sales',sale_item:'saleItems',payment:'payments',visit:'visits',warehouse_movement:'warehouseMovements'};
 const specs=[];
 for(const record of records){const table=localTable[record.entityName];if(!table)continue;
  let id=remoteId(record);if(index===0&&record.entityName==='sale')id=oldSale; // restore the historical header locally
  if(index===0&&record.entityName==='visit')id=oldVisit; // and its unmodified original visit
  const expected=b.tables[table].find(row=>row.local_id===record.localId);assert(expected);
  specs.push({table,localId:record.localId,expected,remoteTable:record.tableName,remoteId:id,
   ...(index===0&&record.entityName==='sale'?{extra:{inventory_applied_at:null,inventory_movement_ids:[],seller_flow_changes_confirmed_at:null,seller_flow_payment_started_at:null,seller_flow_payment_registered_at:null,document_evidence_synced_signature:null}}:{})});
 }
 if(index===0){
  specs.push({table:'sales',localId:newSale,expected:null,remoteTable:'sales',remoteId:newSale,extra:{inventory_applied_at:closed.departure_at,inventory_movement_ids:audits.map(a=>a.id)}});
  specs.push({table:'visits',localId:newVisit,expected:null,remoteTable:'visits',remoteId:newVisit});
 }
 return {key:'admin-sync-20261108-'+index,records,visit,audits,warehouse,specs};
});
assert.deepEqual(groups.map(g=>g.records.length),[15,5,11]);
const payRecord=groups[0].records.find(r=>r.entityName==='payment'),payment={...pick(payRecord.payload,payKeys),id:remoteId(payRecord),visit_id:newVisit,status:'capturado'};
const corrections=[{id:uuid('reverse-mixed-natural'),batch_id:uuid('natural-compensation'),product_id:natural,operator_id:operator,delta:7,actor_user_id:b.actor,reason:'AJUSTE_CONCILIACION',notes:'Reversion auditada del descuento mezclado de 7 piezas en 2 de junio; se registran aparte las 3 piezas reales. Venta antigua de 52 pesos intacta.'},
 {id:newAuditId,batch_id:uuid('natural-corrected-batch'),product_id:natural,operator_id:operator,delta:-3,actor_user_id:b.actor,reason:'SALIDA_VENTA_DIRECTA',notes:'Salida correcta de 3 piezas para la venta nueva de 468 pesos; compensa el descuento mezclado, sin repetir cobros.'}];
const packet={actor:b.actor,operator,plnat,physicalCount:80,remainingNatural:34,newSale,newVisit,newHeader,items,payment,groups,corrections,before,backupChecksum:b.checksum};
fs.writeFileSync(out+'/repair-packet.json',JSON.stringify(packet,null,2));
const sql=`begin;
set local lock_timeout='3s';set local statement_timeout='30s';
select set_config('request.jwt.claims','{"sub":"${b.actor}","role":"authenticated"}',true);
do $repair$
declare p jsonb:=$packet$${JSON.stringify(packet)}$packet$::jsonb;
 rid text:='admin-sync-20261108';g jsonb;x jsonb;spec jsonb;source jsonb;result jsonb;receipt jsonb;rows jsonb;intents jsonb;
 row_id uuid;v public.visits;pay public.payments;m public.movements;balance numeric;before_product numeric;protected_before jsonb;protected_after jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended(rid,901));
 if exists(select 1 from matca_repair.snapshots where repair_id=rid and (data->>'completed')::boolean) then return; end if;
 perform 1 from public.products where id in (select (value->>'id')::uuid from jsonb_array_elements((select jsonb_agg(to_jsonb(a)) from public.products a where owner_operator_id=(p->>'operator')::uuid))) order by id for update;
 perform 1 from public.operator_inventory_stock where owner_operator_id=(p->>'operator')::uuid and custodian_operator_id=(p->>'operator')::uuid order by product_id for update;
 select jsonb_build_object('sales',(select jsonb_agg(to_jsonb(s) order by id) from sales s where id in ('${oldSale}','6d42d3e2-f061-5f60-b9a3-68c81a38043d','1f0c2a06-531b-5342-ae9c-736a48f971de')),
  'items',(select jsonb_agg(to_jsonb(i) order by id) from sale_items i where sale_id in ('${oldSale}','6d42d3e2-f061-5f60-b9a3-68c81a38043d','1f0c2a06-531b-5342-ae9c-736a48f971de')),
  'payments',(select jsonb_agg(to_jsonb(a) order by id) from payments a where visit_id in ('${oldVisit}','ad0297b3-a693-412b-84b9-13089e278ad0','9778d5e5-fab0-4d33-b36e-e11c35411f72')),
  'oldVisit',(select to_jsonb(a) from visits a where id='${oldVisit}')) into protected_before;
 if (select to_jsonb(s) from sales s where id='${oldSale}') is distinct from (select value from jsonb_array_elements(p->'before'->'sales') where value->>'id'='${oldSale}') then raise exception 'Historical sale changed; stop for review';end if;
 insert into matca_repair.snapshots(repair_id,data) values(rid,jsonb_build_object('completed',false,'backupChecksum',p->'backupChecksum','userConfirmed',jsonb_build_object('newSale',468,'paidSales',jsonb_build_array(624,273),'physicalPlatanitoNatural',80),'before',protected_before,'stockBefore',(select jsonb_agg(to_jsonb(s)) from operator_inventory_stock s where owner_operator_id=(p->>'operator')::uuid),'warehouseBefore',p->'before'->'warehouse'));
 select quantity into strict balance from operator_inventory_stock where product_id=(p->>'plnat')::uuid and owner_operator_id=(p->>'operator')::uuid and custodian_operator_id=(p->>'operator')::uuid;
 select current_stock into strict before_product from products where id=(p->>'plnat')::uuid;
 if balance<>4 or before_product<>50 then raise exception 'Warehouse changed since reviewed count; stop';end if;
 insert into operator_inventory_movements(id,product_id,owner_operator_id,custodian_operator_id,quantity,direction,movement_type,reference_type,reference_id,actor_user_id,notes)
 values('${uuid('count-adjustment')}',(p->>'plnat')::uuid,(p->>'operator')::uuid,(p->>'operator')::uuid,110,'IN','AUTHORIZED_ADJUSTMENT','admin_sync_reconciliation','${uuid('count-reference')}',(p->>'actor')::uuid,'Conteo fisico confirmado por administrador: 80 piezas restantes. Salidas entregadas pendientes: 34. Saldo previo del libro: 4; catalogo: 50. Ajuste de conciliacion: +110 al libro; despues de aplicar 34 salidas debe quedar 80. No es compra ni produccion.');
 update products set current_stock=114 where id=(p->>'plnat')::uuid;
 perform public.apply_warehouse_batch(p->'corrections');
 for g in select value from jsonb_array_elements(p->'groups') loop
  if jsonb_array_length(g->'warehouse')>0 then perform public.apply_warehouse_batch(g->'warehouse');end if;
 end loop;
 g:=p->'groups'->0;
 perform public.sync_visit((g->'visit')||jsonb_build_object('status','en_curso','domain_state','EN_PRIMER_INTENTO','final_outcome',null,'departure_at',null),null);
 perform public.create_sale_with_items(p->'newHeader',p->'items');
 pay:=jsonb_populate_record(null::public.payments,p->'payment');
 if exists(select 1 from payments where id=pay.id) then raise exception 'Payment identity already exists; stop for review';end if;
 insert into payments(id,visit_id,store_id,seller_id,payment_method_id,amount,reference,status,paid_at,seller_payment_method,seller_cash_received,seller_cash_change)
 values(pay.id,pay.visit_id,pay.store_id,pay.seller_id,pay.payment_method_id,pay.amount,pay.reference,pay.status,pay.paid_at,pay.seller_payment_method,pay.seller_cash_received,pay.seller_cash_change);
 for g in select value from jsonb_array_elements(p->'groups') loop
  for x in select value from jsonb_array_elements(g->'audits') loop
   m:=jsonb_populate_record(null::public.movements,x);
   if exists(select 1 from movements where id=m.id) then raise exception 'Audit already exists; stop for review';end if;
   insert into movements(id,visit_id,store_id,seller_id,product_id,quantity,reason,notes,created_at) values(m.id,m.visit_id,m.store_id,m.seller_id,m.product_id,m.quantity,m.reason,m.notes,m.created_at);
  end loop;
  select * into strict v from visits where id=(g->'visit'->>'id')::uuid for update;
  perform public.sync_visit((g->'visit')||jsonb_build_object('completion_movement_ids',(select jsonb_agg(value->>'id') from jsonb_array_elements(g->'audits'))),v.updated_at);
  rows:='[]';intents:='[]';
  for spec in select value from jsonb_array_elements(g->'specs') loop
   execute format('select to_jsonb(t) from public.%I t where id=$1',spec->>'remoteTable') into strict source using (spec->>'remoteId')::uuid;
   if source is null then raise exception 'Missing confirmation row';end if;
   rows:=rows||jsonb_build_array(jsonb_build_object('table',spec->>'table','localId',spec->>'localId','expected',spec->'expected','confirmed',coalesce(nullif(spec->'expected','null'::jsonb),'{}'::jsonb)||source||coalesce(spec->'extra','{}'::jsonb)||jsonb_build_object('id',spec->>'localId','local_id',spec->>'localId','remote_id',source->>'id','server_updated_at',source->'updated_at','sync_status','synced','sync_error',null)));
  end loop;
  for x in select value from jsonb_array_elements(g->'records') loop
   row_id:=(x->'payload'->>'id')::text::uuid;
   if x->>'entityName'='payment' and g->>'key'='admin-sync-20261108-0' then row_id:=(p->'payment'->>'id')::uuid;end if;
   if x->>'entityName'='inventory' and x->'payload'->>'product_id'='${natural}' and g->>'key'='admin-sync-20261108-0' then row_id:='${newAuditId}';end if;
   execute format('select to_jsonb(t) from public.%I t where id=$1',x->>'tableName') into source using row_id;
   if source is null then raise exception 'No server acknowledgement for %',x->>'localId';end if;
   intents:=intents||jsonb_build_array(jsonb_build_object('entityName',x->>'entityName','localId',x->>'localId','payload',x->'payload','revision',coalesce(x->'revision','0'::jsonb),'confirmedPayload',source||jsonb_build_object('remote_id',source->>'id','server_updated_at',source->'updated_at')));
  end loop;
  insert into sync_repair_receipts(actor_user_id,repair_key,packet) values((p->>'actor')::uuid,g->>'key',jsonb_build_object('intents',intents,'rows',rows));
 end loop;
 select jsonb_build_object('sales',(select jsonb_agg(to_jsonb(s) order by id) from sales s where id in ('${oldSale}','6d42d3e2-f061-5f60-b9a3-68c81a38043d','1f0c2a06-531b-5342-ae9c-736a48f971de')),
  'items',(select jsonb_agg(to_jsonb(i) order by id) from sale_items i where sale_id in ('${oldSale}','6d42d3e2-f061-5f60-b9a3-68c81a38043d','1f0c2a06-531b-5342-ae9c-736a48f971de')),
  'payments',(select jsonb_agg(to_jsonb(a) order by id) from payments a where visit_id in ('${oldVisit}','ad0297b3-a693-412b-84b9-13089e278ad0','9778d5e5-fab0-4d33-b36e-e11c35411f72')),
  'oldVisit',(select to_jsonb(a) from visits a where id='${oldVisit}')) into protected_after;
 if protected_before is distinct from protected_after then raise exception 'Protected financial history changed';end if;
 if (select quantity from operator_inventory_stock where product_id=(p->>'plnat')::uuid and owner_operator_id=(p->>'operator')::uuid and custodian_operator_id=(p->>'operator')::uuid)<>80 or (select current_stock from products where id=(p->>'plnat')::uuid)<>80 then raise exception 'Final physical count differs';end if;
 update matca_repair.snapshots set data=data||jsonb_build_object('completed',true,'newSale',p->>'newSale','newVisit',p->>'newVisit','protectedUnchanged',true,'acknowledgedIntents',31,'physicalPlatanitoNatural',80) where repair_id=rid;
end $repair$;
commit;
`;
// Synthetic payment IDs need conversion before the generic UUID cast.
const fixed=sql.replace("row_id:=(x->'payload'->>'id')::text::uuid;","row_id:=case when x->>'entityName'='payment' and g->>'key'='admin-sync-20261108-0' then (p->'payment'->>'id')::uuid else (x->'payload'->>'id')::uuid end;");
fs.writeFileSync(out+'/repair.sql',fixed);console.log(JSON.stringify({prepared:true,newSale,newVisit,payment:payment.id,groups:groups.map(g=>g.records.length),physicalPlatanitoNatural:80,pendingNatural:34,naturalPotatoCompensation:4}));
