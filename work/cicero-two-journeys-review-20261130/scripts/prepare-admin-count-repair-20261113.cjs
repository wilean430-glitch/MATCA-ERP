const fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const dir='outputs/admin-sync-repair-20261113',server=JSON.parse(fs.readFileSync(dir+'/server-before.json','utf8'));
const b=JSON.parse(fs.readFileSync('C:/Users/Leonardo/.codex/attachments/6889bf20-f3e3-43de-aeb9-af35b239d2a3/Texto pegado.txt','utf8').replace(/^\uFEFF/,'').trim());
const actor=b.userId,op='9eb71413-8d16-4f6a-84cc-19dd6588f7bc';
const uid=name=>{const v=crypto.createHash('sha256').update('matca-admin-20261113:'+name).digest().subarray(0,16);v[6]=(v[6]&15)|64;v[8]=(v[8]&63)|128;return [...v.toString('hex').matchAll(/.{1,8}/g)].map(x=>x[0]).join('').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,'$1-$2-$3-$4-$5');};
const flows=b.tables.recoverySnapshots.filter(s=>s.key.includes('visit-flow')).map(s=>JSON.parse(s.value));
const missingConfirmed=new Set(['f2873c5b-0aef-4216-ace9-a5bbeaaa444e','2939ec72-b300-4f67-8dd6-3fd2c82aeb42','cd7cbfa1-16d0-48a6-9ad2-f5a418bd48b6','fbc8c57d-bbe3-489a-8bff-7f1e294ff44c']);
const groups=[];const specs=[];
function spec(table,localId,remoteTable,remoteId,extra={}){const old=b.tables[table].find(r=>r.local_id===localId)??null;specs.push({table,localId,expected:old,remoteTable,remoteId,extra});}
for(const visit of server.visits.filter(v=>v.status==='en_curso')){
 const sale=server.sales.find(s=>s.visit_id===visit.id),flow=flows.find(f=>f.visitId===visit.id);assert(sale&&flow);
 const paid=server.payments.filter(p=>p.visit_id===visit.id).reduce((n,p)=>n+Number(p.amount),0);assert(paid===Number(sale.total)||missingConfirmed.has(visit.id));
 const localSale=b.tables.sales.find(s=>s.remote_id===sale.id||s.id===sale.id);assert(localSale);
 const items=server.items.filter(i=>i.sale_id===sale.id),batch=uid('batch:'+visit.id);
 const wh=[],audits=[];
 for(const item of items){const pending=b.records.find(r=>r.entityName==='inventory'&&r.payload.visit_id===visit.id&&r.payload.product_id===item.product_id);
  const id=pending?.payload.id??uid('out:'+visit.id+':'+item.product_id);
  const queuedWarehouse=b.tables.warehouseMovements.find(w=>w.id===id);
  const w=queuedWarehouse?Object.fromEntries(['id','batch_id','product_id','operator_id','delta','actor_user_id','reason','notes'].filter(k=>queuedWarehouse[k]!==undefined).map(k=>[k,queuedWarehouse[k]])):{id,batch_id:batch,product_id:item.product_id,operator_id:op,actor_user_id:actor,delta:-item.quantity,reason:'SALIDA_VENTA_DIRECTA',notes:'Salida conciliada de venta entregada; cobros existentes conservados.'};
  if(server.warehouse.some(x=>x.id===id))throw Error('Outflow already confirmed; review before repair');
  wh.push(w);audits.push(pending?pending.payload:{id,visit_id:visit.id,store_id:visit.store_id,seller_id:null,product_id:item.product_id,quantity:-item.quantity,reason:'SALIDA_VENTA_DIRECTA',notes:'Venta entregada conciliada por administrador. Venta='+sale.id,created_at:sale.sold_at});
  spec('warehouseMovements',queuedWarehouse?.local_id??id,'warehouse_movements',id);
 }
 const payment=paid?null:{id:uid('payment:'+visit.id),visit_id:visit.id,store_id:visit.store_id,seller_id:actor,amount:Number(sale.total),status:'capturado',reference:'Entrega y cobro confirmados por administrador el 13 de noviembre. Registro de conciliacion; no es un segundo cobro.'};
 if(payment)spec('payments','payment:'+visit.id+':cash','payments',payment.id);
 const close=Boolean(flow.receiptPrinted&&flow.paymentRegistered);
 const packet={id:visit.id,store_id:visit.store_id,seller_id:actor,operator_id:op,route_id:null,status:'cerrada',domain_state:'FINALIZADA',final_outcome:'VENTA_REALIZADA',arrival_at:visit.arrival_at,departure_at:flow.updatedAt,attempts:visit.attempts,completion_movement_ids:audits.map(a=>a.id)};
 spec('sales',localSale.local_id,'sales',sale.id,{inventory_applied_at:b.exportedAt,inventory_movement_ids:audits.map(a=>a.id),seller_flow_payment_registered_at:localSale.seller_flow_payment_registered_at??b.exportedAt});
 const localVisit=b.tables.visits.find(v=>v.remote_id===visit.id||v.id===visit.id);spec('visits',localVisit.local_id,'visits',visit.id);
 groups.push({visit,sale,flow,wh,audits,payment,close,packet,proof:{seller_flow_receipt_printed_at:localSale.seller_flow_receipt_printed_at??null,seller_flow_receipt_print_channel:localSale.seller_flow_receipt_print_channel??null}});
}
assert.equal(groups.filter(g=>g.payment).length,4);
const mini=server.products.find(p=>p.sku==='MATCAmini01'),six=server.products.filter(p=>p.is_sellable&&!p.is_raw_material&&/^(Papa |Platanitos )/.test(p.name));assert.equal(six.length,6);
const counts=six.map(p=>({id:p.id,name:p.name,expectedVersion:p.updated_at,baseline:20+groups.flatMap(g=>g.wh).filter(w=>w.product_id===p.id).reduce((s,w)=>s-w.delta,0)}));
counts.push({id:mini.id,name:mini.name,expectedVersion:mini.updated_at,baseline:400});
for(const p of [...six,mini])spec('products',p.id,'products',p.id);
const records=b.records.filter(r=>r.status!=='synced'&&r.id>=555);
assert.equal(records.length,8);
for(const r of records.filter(r=>r.entityName==='product'))spec('products',r.localId,'products',mini.id,{is_active:false,superseded_by:mini.id});
const packet={actor,op,exportedAt:b.exportedAt,checksum:b.checksum,groups,specs,counts,records,miniId:mini.id,sixIds:six.map(p=>p.id)};
fs.writeFileSync(dir+'/count-repair-packet.json',JSON.stringify(packet,null,2));
const sql=`begin;set local lock_timeout='3s';set local statement_timeout='40s';
select set_config('request.jwt.claims','{"sub":"${actor}","role":"authenticated"}',true);
do $repair$
declare p jsonb:=$packet$${JSON.stringify(packet)}$packet$::jsonb; rid text:='admin-count-20261113';c jsonb;g jsonb;x jsonb;spec jsonb;s jsonb;rows jsonb:='[]';intents jsonb:='[]';v public.visits;pay public.payments;m public.movements;expected timestamptz;before_money jsonb;after_money jsonb;result jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended(rid,901));
 if exists(select 1 from matca_repair.snapshots where repair_id=rid and (data->>'completed')::boolean)then return;end if;
 perform 1 from products where owner_operator_id=(p->>'op')::uuid order by id for update;
 select jsonb_build_object('sales',(select jsonb_agg(to_jsonb(a)-array['seller_flow_receipt_printed_at','seller_flow_receipt_print_channel','updated_at'] order by id) from sales a where seller_id=(p->>'actor')::uuid),'payments',(select jsonb_agg(to_jsonb(a) order by id) from payments a where seller_id=(p->>'actor')::uuid)) into before_money;
 insert into matca_repair.snapshots(repair_id,data) values(rid,jsonb_build_object('completed',false,'backupChecksum',p->'checksum','userConfirmed','20 piezas de cada uno de los seis productos al terminar las ventas del respaldo; cuatro entregas/cobros confirmados','moneyBefore',before_money,'productsBefore',(select jsonb_agg(to_jsonb(a)) from products a where owner_operator_id=(p->>'op')::uuid),'stockBefore',(select jsonb_agg(to_jsonb(a)) from operator_inventory_stock a where owner_operator_id=(p->>'op')::uuid)));
 for c in select value from jsonb_array_elements(p->'counts') loop
  select updated_at into strict expected from products where id=(c->>'id')::uuid;
  if expected is distinct from (c->>'expectedVersion')::timestamptz then raise exception 'Product changed after backup review: %',c->>'name';end if;
  perform public.save_product_with_inventory(jsonb_build_object('id',c->>'id','current_stock',c->'baseline'),expected);
 end loop;
 for g in select value from jsonb_array_elements(p->'groups') loop
  if (select to_jsonb(a) from sales a where id=(g->'sale'->>'id')::uuid) is distinct from g->'sale' then raise exception 'Sale changed; stop for review';end if;
  if g->'payment'<>'null'::jsonb then
   pay:=jsonb_populate_record(null::payments,g->'payment');
   if exists(select 1 from payments where visit_id=pay.visit_id and deleted_at is null)then raise exception 'Payment appeared; do not charge twice';end if;
   insert into payments(id,visit_id,store_id,seller_id,amount,status,reference,paid_at)values(pay.id,pay.visit_id,pay.store_id,pay.seller_id,pay.amount,pay.status,pay.reference,clock_timestamp());
  end if;
  perform public.apply_warehouse_batch(g->'wh');
  for x in select value from jsonb_array_elements(g->'audits') loop
   m:=jsonb_populate_record(null::movements,x);
   insert into movements(id,visit_id,store_id,seller_id,product_id,quantity,reason,notes,created_at)values(m.id,m.visit_id,m.store_id,m.seller_id,m.product_id,m.quantity,m.reason,m.notes,m.created_at);
  end loop;
  if (g->>'close')::boolean then
   update sales set seller_flow_receipt_printed_at=coalesce(seller_flow_receipt_printed_at,(g->'proof'->>'seller_flow_receipt_printed_at')::timestamptz),seller_flow_receipt_print_channel=coalesce(seller_flow_receipt_print_channel,g->'proof'->>'seller_flow_receipt_print_channel') where id=(g->'sale'->>'id')::uuid;
   select * into strict v from visits where id=(g->'visit'->>'id')::uuid;
   perform public.sync_visit(g->'packet',v.updated_at);
  end if;
 end loop;
 for spec in select value from jsonb_array_elements(p->'specs') loop
  execute format('select to_jsonb(t) from public.%I t where id=$1',spec->>'remoteTable') into s using (spec->>'remoteId')::uuid;
  if s is null then raise exception 'Missing acknowledgement';end if;
  rows:=rows||jsonb_build_array(jsonb_build_object('table',spec->>'table','localId',spec->>'localId','expected',spec->'expected','confirmed',coalesce(nullif(spec->'expected','null'::jsonb),'{}')||s||coalesce(spec->'extra','{}')||jsonb_build_object('id',spec->>'localId','local_id',spec->>'localId','remote_id',s->>'id','server_updated_at',s->'updated_at','sync_status','synced','sync_error',null)));
 end loop;
 for x in select value from jsonb_array_elements(p->'records') loop
  if x->>'entityName'='product' then select to_jsonb(a) into s from products a where id=(p->>'miniId')::uuid;
  else execute format('select to_jsonb(a) from public.%I a where id=$1',x->>'tableName') into s using (x->'payload'->>'id')::uuid;end if;
  if s is null then raise exception 'Unconfirmed old intent';end if;
  intents:=intents||jsonb_build_array(jsonb_build_object('entityName',x->>'entityName','localId',x->>'localId','payload',x->'payload','revision',coalesce(x->'revision','0'::jsonb),'confirmedPayload',s||jsonb_build_object('remote_id',s->>'id','server_updated_at',s->'updated_at')));
 end loop;
 insert into sync_repair_receipts(actor_user_id,repair_key,packet)values((p->>'actor')::uuid,rid,jsonb_build_object('intents',intents,'rows',rows));
 if exists(select 1 from products where id in(select value::text::uuid from jsonb_array_elements_text(p->'sixIds')) and current_stock<>20)or exists(select 1 from operator_inventory_stock where product_id in(select value::text::uuid from jsonb_array_elements_text(p->'sixIds')) and owner_operator_id=(p->>'op')::uuid and custodian_operator_id=(p->>'op')::uuid and quantity<>20) then raise exception 'Physical count not reconciled';end if;
 if (select count(*) from payments where id in(select (value->>'id')::uuid from jsonb_array_elements(before_money->'payments')))<>jsonb_array_length(before_money->'payments') then raise exception 'Existing payment missing';end if;
 if exists(select 1 from jsonb_array_elements(before_money->'payments') a where a is distinct from(select to_jsonb(t) from payments t where t.id=(a->>'id')::uuid))then raise exception 'Existing payment changed';end if;
 if exists(select 1 from jsonb_array_elements(before_money->'sales') a where a is distinct from(select to_jsonb(t)-array['seller_flow_receipt_printed_at','seller_flow_receipt_print_channel','updated_at'] from sales t where t.id=(a->>'id')::uuid))then raise exception 'Sale money changed';end if;
 update matca_repair.snapshots set data=data||jsonb_build_object('completed',true,'newPayments',4,'preservedExistingPayments',true,'preservedSaleAmounts',true,'sixFinalCounts',20,'openingMini',400,'miniFinal',0,'acknowledgedIntents',8)where repair_id=rid;
end $repair$;
commit;`;
fs.writeFileSync(dir+'/count-repair.sql',sql);console.log(JSON.stringify({groups:groups.length,close:groups.filter(g=>g.close).length,awaitActualReceipt:groups.filter(g=>!g.close).length,newPayments:groups.filter(g=>g.payment).map(g=>g.payment.amount),counts:counts.map(c=>({name:c.name,baseline:c.baseline})),rows:specs.length}));
