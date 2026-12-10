const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID:uuid}=require('node:crypto');
const {fixture}=require('./fixtures/seller-stock-postgres.cjs');
async function run(){
 const f=await fixture();const {db,seller,admin,outsider,operator,store,product,actor}=f;
 try{
 // Historical fake ledger is inserted before the new migration, never backfilled by it.
 const historyProduct=uuid(),historyLoad=uuid(),historyVisit=uuid();
 await db.query('insert into products(id,current_stock,owner_operator_id) values($1,0,$2)',[historyProduct,operator]);
 await db.query('insert into visits(id,seller_id,store_id,operator_id,arrival_at) values($1,$2,$3,$4,$5)',[historyVisit,seller,store,operator,'2026-12-08T00:00:00Z']);
 await db.query("insert into seller_loads(id,seller_id,operator_id,received_at,status) values($1,$2,$3,'2026-12-08T00:00:00Z','recibida_conforme')",[historyLoad,seller,operator]);
 await db.query('insert into seller_load_items(id,seller_load_id,product_id,received_quantity,current_quantity) values($1,$2,$3,5,5)',[uuid(),historyLoad,historyProduct]);
 for(const [q,stamp,notes] of [[-50,'2026-12-07T23:00:00Z','old period'],[5,'2026-12-08T00:00:00Z','carga_id='+historyLoad],[-1,'2026-12-08T01:00:00Z','old consumed piece']])await db.query('insert into movements(id,seller_id,visit_id,store_id,product_id,quantity,reason,created_at,notes) values($1,$2,$3,$4,$5,$6,$7,$8,$9)',[uuid(),seller,historyVisit,store,historyProduct,q,q>0?'ENTRADA_CARGA_VENDEDOR':'SALIDA_VENTA_VENDEDOR',stamp,notes]);
 const migration=path.join(__dirname,'../supabase/migrations/20261209060000_seller_stock_atomic_confirmation.sql');
 if(fs.existsSync(migration))await db.exec(fs.readFileSync(migration,'utf8'));
 const packet=async(q=1,who=seller,prod=product)=>{const id=uuid(),visit=uuid();await actor(admin,'postgres');await db.query('insert into visits(id,seller_id,store_id,operator_id) values($1,$2,$3,$4)',[visit,who,store,operator]);await actor(who);return {sale:{id,visit_id:visit,seller_id:who,store_id:store,subtotal:q*13,total:q*13,discount_total:0,status:'confirmada',sale_type:'contado'},items:[{id:uuid(),sale_id:id,product_id:prod,quantity:q,unit_price:13,subtotal:q*13}],movements:[{id:uuid(),visit_id:visit,seller_id:who,store_id:store,product_id:prod,quantity:-q,reason:'SALIDA_VENTA_VENDEDOR',created_at:new Date().toISOString(),notes:'offline sale'}]};};
 const commit=p=>db.query('select public.commit_seller_sale_with_items($1,$2,$3) result',[JSON.stringify(p.sale),JSON.stringify(p.items),JSON.stringify(p.movements)]).then(r=>r.rows[0].result);
 const p=await packet();
 // Missing function must fail RED with 42883, never be mistaken for a stock rejection.
 await assert.rejects(commit(p),e=>{if(e.code==='42883')throw e;return e.code==='23514';});
 const load=async(q,who=seller,prod=product,stamp='2026-12-08T00:00:00Z')=>{await actor(admin,'postgres');const id=uuid();await db.query("insert into seller_loads(id,seller_id,operator_id,received_at,status) values($1,$2,$3,null,'pendiente_recepcion')",[id,who,operator]);await db.query('insert into seller_load_items(id,seller_load_id,product_id,received_quantity,current_quantity) values($1,$2,$3,$4,$4)',[uuid(),id,prod,q]);await db.query('update seller_loads set received_at=$2 where id=$1',[id,stamp]);await actor(who);return id;};
 await load(1);await db.exec('reset role;update products set current_stock=0;set role authenticated');
 const ack=await commit(p);assert.equal(ack.id,p.sale.id);assert.equal(ack.movement_ids[0].id,p.movements[0].id);assert.deepEqual(await commit(p),ack,'lost response exact replay');
 await assert.rejects(commit({...p,movements:[{...p.movements[0],id:uuid()}]}));
 await assert.rejects(commit(await packet()),{code:'23514'});
 assert.equal(Number((await db.query('select count(*) n from sales')).rows[0].n),1,'overdraw rolls back header');
 await assert.rejects(commit(await packet(1,outsider)),{code:'23514'});
 await load(1,outsider);assert.ok((await commit(await packet(1,outsider))).id);
 await load(2);const over=await packet(3);await assert.rejects(commit(over),{code:'23514'});
 const bad=await packet();await assert.rejects(commit({...bad,movements:[]}),{code:'23514'});await assert.rejects(commit({...bad,movements:[{...bad.movements[0],quantity:1}]}),{code:'23514'});
 await actor(null,'anon');await assert.rejects(commit(bad),{code:'42501'});await actor(outsider);await assert.rejects(commit(bad),{code:'42501'});
 await actor(seller);const legacy=await packet();await db.query('select public.create_sale_with_items($1,$2)',[JSON.stringify(legacy.sale),JSON.stringify(legacy.items)]);
 await db.query('insert into movements select * from jsonb_populate_record(null::movements,$1)',[JSON.stringify(legacy.movements[0])]);
 const before=Number((await db.query('select sum(quantity) n from movements where seller_id=$1',[seller])).rows[0].n);await commit(legacy);assert.equal(Number((await db.query('select sum(quantity) n from movements where seller_id=$1',[seller])).rows[0].n),before,'old partially synced packet not debited twice');
 await load(1);const legacyCaptured=await packet();legacyCaptured.sale.status='capturada';
 const capturedAck=(await db.query('select create_sale_with_items($1,$2) result',[JSON.stringify(legacyCaptured.sale),JSON.stringify(legacyCaptured.items)])).rows[0].result;
 await db.query('insert into movements select * from jsonb_populate_record(null::movements,$1)',[JSON.stringify(legacyCaptured.movements[0])]);
 const finalHeader={...legacyCaptured.sale,status:'cobrada'};
 const finalAck=(await db.query('select commit_seller_sale_with_items($1,$2,$3,$4,$5) result',[JSON.stringify(finalHeader),JSON.stringify(legacyCaptured.items),JSON.stringify(legacyCaptured.movements),capturedAck.updated_at,JSON.stringify(capturedAck.item_ids)])).rows[0].result;
 assert.deepEqual(await commit({...legacyCaptured,sale:finalHeader}),finalAck,'NULL-version exact retry after status advancement');
 assert.equal(Number((await db.query('select sum(current_stock) n from products')).rows[0].n),0);
 const balance=async(prod=product)=>Number((await db.query('select sync_private.seller_stock_balance($1,$2,$3) n',[seller,prod,operator])).rows[0].n);
 const insertMovement=m=>db.query('insert into movements select * from jsonb_populate_record(null::movements,$1)',[JSON.stringify(m)]);
 const beforeStock=await balance();
 // Existing draft RPCs still permit quantity changes without consuming stock.
 const draft=await packet(10);draft.sale.status='capturada';const draftAck=(await db.query('select create_sale_with_items($1,$2) result',[JSON.stringify(draft.sale),JSON.stringify(draft.items)])).rows[0].result;
 const edit={...draft,sale:{...draft.sale,subtotal:143,total:143},items:draft.items.map(i=>({...i,quantity:11,subtotal:143}))};
 await db.query('select update_sale_with_items($1,$2,$3,$4)',[JSON.stringify(edit.sale),JSON.stringify(edit.items),draftAck.updated_at,JSON.stringify(draftAck.item_ids)]);
 assert.equal(await balance(),beforeStock,'draft edit has no consumption');
 await assert.rejects(commit({...edit,sale:{...edit.sale,status:'cancelada'}}),{code:'23514'});
 // Committed stock freezes money/items even via the existing update RPC and raw owner writes.
 await assert.rejects(db.query('select update_sale_with_items($1,$2,$3,$4)',[JSON.stringify({...p.sale,subtotal:14,total:14}),JSON.stringify(p.items.map(i=>({...i,unit_price:14,subtotal:14}))),ack.updated_at,JSON.stringify(ack.item_ids)]),{code:'23514'});
 await actor(admin,'postgres');
 await assert.rejects(db.query('update movements set quantity=quantity-1 where id=$1',[p.movements[0].id]),{code:'23514'});
 await assert.rejects(db.query('delete from movements where id=$1',[p.movements[0].id]),{code:'23514'});
 await assert.rejects(db.query('update sale_items set quantity=quantity+1 where id=$1',[p.items[0].id]),{code:'23514'});
 await assert.rejects(db.query('delete from sales where id=$1',[p.sale.id]),{code:'23514'});
 const lrow=(await db.query('select id,seller_load_id from seller_load_items limit 1')).rows[0];
 await assert.rejects(db.query('update seller_load_items set received_quantity=999 where id=$1',[lrow.id]),{code:'23514'});
 await assert.rejects(db.query('delete from seller_load_items where id=$1',[lrow.id]),{code:'23514'});
 await assert.rejects(db.query('update seller_loads set deleted_at=now() where id=$1',[lrow.seller_load_id]),{code:'23514'});
 await db.query('update seller_load_items set current_quantity=0,updated_at=now() where id=$1',[lrow.id]);
 await actor(seller);assert.equal(await balance(),beforeStock,'legacy current_quantity is only a projection');
 await assert.rejects(insertMovement({...bad.movements[0],id:uuid(),quantity:50,reason:'ENTRADA_CARGA_VENDEDOR'}),{code:'23514'});
 await assert.rejects(insertMovement({...bad.movements[0],id:uuid(),quantity:50,reason:'ENTRADA_CAMBIO_VENDEDOR'}),{code:'23514'});
 await assert.rejects(insertMovement({...bad.movements[0],id:uuid(),quantity:50,reason:'AJUSTE_SALDO_VENDEDOR',visit_id:null,store_id:null,notes:'fabricated stock adjustment'}),{code:'42501'});
 // Real physical receipt RPC: stock leaves warehouse once and becomes seller stock.
 await actor(admin,'postgres');const realLoad=uuid(),realItem=uuid(),wm=uuid();
 await db.query('update products set current_stock=2 where id=$1',[f.secondProduct]);
 await db.query("insert into seller_loads(id,seller_id,operator_id,status,created_at,updated_at) values($1,$2,$3,'pendiente_recepcion','2026-12-08',now())",[realLoad,seller,operator]);
 await db.query('insert into seller_load_items(id,seller_load_id,product_id,expected_quantity,received_quantity,current_quantity) values($1,$2,$3,2,0,0)',[realItem,realLoad,f.secondProduct]);
 const version=(await db.query('select updated_at from seller_loads where id=$1',[realLoad])).rows[0].updated_at;
 await actor(seller);
 const receiptPacket=[{id:wm,batch_id:realLoad,product_id:f.secondProduct,operator_id:operator,actor_user_id:seller,delta:-2,reason:'SALIDA_ALMACEN_CARGA'}];
 await db.query('select receive_seller_load($1,$2,$3,$4)',[realLoad,JSON.stringify(receiptPacket),version,new Date().toISOString()]);
 assert.equal(await balance(f.secondProduct),2);assert.equal(Number((await db.query('select current_stock from products where id=$1',[f.secondProduct])).rows[0].current_stock),0);
 await commit(await packet(1,seller,f.secondProduct));assert.equal(await balance(f.secondProduct),1);
 // Genuine change received pieces need exact CAMBIO_SABOR source and immutable identity.
 const cp=await packet(1,seller,f.secondProduct),ch=uuid();
 await db.query("insert into change_headers(id,visit_id,seller_id,store_id,change_type) values($1,$2,$3,$4,'CAMBIO_SABOR')",[ch,cp.sale.visit_id,seller,store]);
 const ci=uuid();await db.query("insert into change_items(id,change_id,product_id,direction,quantity) values($1,$2,$3,'received',2)",[ci,ch,f.secondProduct]);
 const entry={...cp.movements[0],quantity:2,reason:'ENTRADA_CAMBIO_VENDEDOR',notes:'cambio_id='+ch};await insertMovement(entry);assert.equal(await balance(f.secondProduct),3);
 await assert.rejects(insertMovement({...entry,id:uuid()}),{code:'23514'});
 await assert.rejects(db.query('update change_items set quantity=99 where id=$1',[ci]),{code:'23514'});
 await assert.rejects(db.query("update change_headers set change_type='PRODUCTO_DANADO' where id=$1",[ch]),{code:'23514'});
 const outItem=uuid();await db.query("insert into change_items(id,change_id,product_id,direction,quantity) values($1,$2,$3,'delivered',4)",[outItem,ch,product]).then(()=>assert.fail('consumed change source must be frozen'),e=>assert.equal(e.code,'23514'));
 // Admin adjustment is permitted, stamped by existing guard, and never touches warehouse.
 await actor(admin);await insertMovement({id:uuid(),seller_id:seller,product_id:product,quantity:3,reason:'AJUSTE_SALDO_VENDEDOR',notes:'Conteo fisico autorizado',created_at:new Date().toISOString()});await actor(seller);assert.equal(await balance(),beforeStock+3);
 // Finalized visit and existing closed-journey guards still reject new consumption.
 const finalized=await packet();await actor(admin,'postgres');await db.query("update visits set domain_state='FINALIZADA' where id=$1",[finalized.sale.visit_id]);await actor(seller);await assert.rejects(commit(finalized),{code:'23514'});assert.equal(Number((await db.query('select count(*) n from sales where id=$1',[finalized.sale.id])).rows[0].n),0);
 const closed=await packet();await actor(admin,'postgres');const closure=uuid();await db.query(`insert into route_closures(id,seller_id,operator_id,daily_closure_status,daily_closure_snapshot,started_at,closed_at) values($1,$2,$3,'closed','{"serverSeal":{"contract":"journey-v1"}}','2026-12-01','2027-01-01')`,[closure,seller,operator]);await actor(seller);await assert.rejects(commit(closed),{code:'PT409'});await actor(admin,'postgres');await db.query('delete from route_closures where id=$1',[closure]);await actor(seller);
 // An authorized administrator may operate a route using their own received stock.
 await actor(admin,'postgres');await db.query('insert into user_operator_memberships values($1,$2,true)',[admin,operator]);await load(1,admin);
 const adminRoute=await packet(1,admin);await commit(adminRoute);
 // Direct warehouse audit uses the existing direct guard, never the seller ledger.
 const directSale=await packet(1,admin);await db.query('select create_sale_with_items($1,$2)',[JSON.stringify(directSale.sale),JSON.stringify(directSale.items)]);
 const directMovement={...directSale.movements[0],seller_id:null,reason:'SALIDA_VENTA_DIRECTA'};
 await db.query("insert into warehouse_movements(id,batch_id,product_id,operator_id,delta,actor_user_id,reason) values($1,$2,$3,$4,-1,$5,'SALIDA_VENTA_DIRECTA')",[directMovement.id,uuid(),product,operator,admin]);
 await insertMovement(directMovement);
 await assert.rejects(insertMovement({...directMovement,id:uuid()}),{code:'23514'},'direct audit still requires confirmed warehouse evidence');
 await assert.rejects(db.query('update movements set quantity=-2 where id=$1',[directMovement.id]),{code:'23514'});
 await db.exec('reset role');await db.query('update sales set total=14,subtotal=14 where id=$1',[directSale.sale.id]);await actor(seller);assert.equal(await balance(),beforeStock+3,'direct financial source never becomes seller consumption');
 // Received-load duplication, first receipt chronology, and product-specific returns.
 assert.equal(await balance(historyProduct),4,'legacy load movement replaces load; pre-opening debit is ignored');
 await load(2,seller,historyProduct,'2026-12-08T18:00:00Z');assert.equal(await balance(historyProduct),6,'recarga is additive');
 const unaffected=await balance(f.secondProduct),frontierClosure=uuid(),frontierReceipt=uuid();
 await actor(admin,'postgres');await db.query('insert into route_closures(id,seller_id,operator_id) values($1,$2,$3)',[frontierClosure,seller,operator]);
 await db.query('insert into route_receptions(id,route_closure_id) values($1,$2)',[frontierReceipt,frontierClosure]);
 await db.query('insert into route_reception_items(id,route_reception_id,product_id) values($1,$2,$3)',[uuid(),frontierReceipt,historyProduct]);
 await db.query("update route_receptions set inventory_returned_at=now(),inventory_closed_through_at='2026-12-08T12:00:00Z' where id=$1",[frontierReceipt]);
 await actor(seller);assert.equal(await balance(historyProduct),2,'return frontier removes old receipt/movements, preserves later recarga');assert.equal(await balance(f.secondProduct),unaffected,'return frontier is per product');
 const returned=await packet(2,seller,historyProduct);await commit(returned);assert.equal(await balance(historyProduct),0);await assert.rejects(commit(await packet(1,seller,historyProduct)),{code:'23514'});
 const historical=await packet(1,seller,historyProduct);historical.movements[0].created_at='2026-12-08T11:00:00Z';await assert.rejects(commit(historical),{code:'PT409'});
 // Multiple-item packet must roll back earlier successful detail/movement on late failure.
 const multi=await packet(1,seller,f.secondProduct);multi.sale.subtotal=26;multi.sale.total=26;multi.items.push({id:uuid(),sale_id:multi.sale.id,product_id:historyProduct,quantity:1,unit_price:13,subtotal:13});multi.movements.push({...multi.movements[0],id:uuid(),product_id:historyProduct});const beforeMulti=await balance(f.secondProduct);
 await assert.rejects(commit(multi),{code:'23514'});assert.equal(await balance(f.secondProduct),beforeMulti);assert.equal(Number((await db.query('select count(*) n from sale_items where sale_id=$1',[multi.sale.id])).rows[0].n),0);assert.equal(Number((await db.query('select count(*) n from movements where visit_id=$1',[multi.sale.visit_id])).rows[0].n),0);
 // Zero/unreceived/cancelled load projections cannot manufacture received inventory.
 await actor(admin,'postgres');const cancelledLoad=uuid();await db.query("insert into seller_loads(id,seller_id,operator_id,status) values($1,$2,$3,'cancelada')",[cancelledLoad,seller,operator]);await db.query('insert into seller_load_items(id,seller_load_id,product_id,received_quantity,current_quantity) values($1,$2,$3,0,999)',[uuid(),cancelledLoad,historyProduct]);await actor(seller);assert.equal(await balance(historyProduct),0);
 // Legacy direct negative movement ingress cannot overspend or change identity.
 const oldOver=await packet(999,seller,f.secondProduct);await db.query('select create_sale_with_items($1,$2)',[JSON.stringify(oldOver.sale),JSON.stringify(oldOver.items)]);
 await assert.rejects(insertMovement(oldOver.movements[0]),e=>e.code==='23514'&&/Insufficient seller stock/.test(e.message),'legacy exact source also has the stock floor');
 const oldTooMuch={...oldOver.movements[0],quantity:-99};await assert.rejects(insertMovement(oldTooMuch),{code:'23514'});
 await assert.rejects(insertMovement({...oldOver.movements[0],id:uuid(),seller_id:outsider}),{code:'42501'});
 // Delivered change must also have stock; unauthorized return reasons cannot mint pieces.
 const badChange=uuid();await db.query("insert into change_headers(id,visit_id,seller_id,store_id,change_type) values($1,$2,$3,$4,'PRODUCTO_DANADO')",[badChange,oldOver.sale.visit_id,seller,store]);await db.query("insert into change_items(id,change_id,product_id,direction,quantity) values($1,$2,$3,'received',1)",[uuid(),badChange,historyProduct]);await assert.rejects(insertMovement({...oldOver.movements[0],id:uuid(),product_id:historyProduct,quantity:1,reason:'ENTRADA_CAMBIO_VENDEDOR',notes:'cambio_id='+badChange}),{code:'23514'});
 // Supervisors cannot commit new consumption for an inactive seller, even with a load.
 const inactive=await packet();await actor(admin,'postgres');await db.query('update user_profiles set is_active=false where user_id=$1',[seller]);await actor(admin);
 await assert.rejects(commit(inactive),{code:'42501'});
 await actor(admin,'postgres');await db.query('update user_profiles set is_active=true where user_id=$1',[seller]);await actor(seller);
 // Preserve approved role combinations: Socio+Vendedor works; Socio-only remains
 // governed by can_sell (which does not authorize that role by itself).
 await actor(admin,'postgres');const partnerRole=uuid();await db.query("insert into roles(id,name) values($1,'Socio')",[partnerRole]);await db.query('insert into user_roles(user_id,role_id) values($1,$2)',[seller,partnerRole]);await load(1,seller,product,new Date().toISOString());await commit(await packet());
 await actor(admin,'postgres');await db.query('update user_roles set deleted_at=now() where user_id=$1 and role_id=$1',[seller]);await actor(seller);await assert.rejects(commit(bad),{code:'42501'});await actor(admin,'postgres');await db.query('update user_roles set deleted_at=null where user_id=$1 and role_id=$1',[seller]);await actor(seller);
 // Existing negative admin adjustments are valid audited corrections, with a stock floor.
 await actor(admin);await insertMovement({id:uuid(),seller_id:seller,product_id:product,quantity:-1,reason:'AJUSTE_SALDO_VENDEDOR',notes:'Correccion de conteo autorizada',created_at:'2000-01-01'});
 await assert.rejects(insertMovement({id:uuid(),seller_id:seller,product_id:product,quantity:-999,reason:'AJUSTE_SALDO_VENDEDOR',notes:'Correccion que excede el saldo',created_at:'2000-01-01'}),{code:'23514'});await actor(seller);
 // Real Cargas workspace: prepare -> receive -> delivery_review metadata in ONE transaction.
 const workspace=(action,input)=>db.query('select load_delivery_workspace($1,$2) result',[action,JSON.stringify(input)]).then(r=>r.rows[0].result);
 await actor(admin,'postgres');await db.query('update products set current_stock=6 where id=$1',[f.secondProduct]);await actor(admin);
 const delivery=uuid();await workspace('prepare',{id:delivery,operatorId:operator,sellerId:seller,items:[{id:uuid(),productId:f.secondProduct,quantity:2}]});
 await actor(seller);const stockBeforeDelivery=await balance(f.secondProduct);await workspace('receive',{id:delivery,revision:1});
 assert.equal(await balance(f.secondProduct),stockBeforeDelivery+2);
 assert.equal((await db.query('select delivery_review from seller_loads where id=$1',[delivery])).rows[0].delivery_review.state,'received');
 assert.equal(Number((await db.query('select current_stock from products where id=$1',[f.secondProduct])).rows[0].current_stock),4);
 await workspace('receive',{id:delivery,revision:1});assert.equal(await balance(f.secondProduct),stockBeforeDelivery+2,'lost Cargas response never debits twice');
 await assert.rejects(db.query("update seller_loads set delivery_review='{}' where id=$1",[delivery]),{code:'42501'},'existing review guard retains metadata authorization');
 await assert.rejects(db.query("update seller_loads set received_at=now(),delivery_review=delivery_review||'{\"state\":\"received\"}'::jsonb where id=$1",[delivery]),{code:'23514'});
 await actor(admin);const exceptionDelivery=uuid();await workspace('prepare',{id:exceptionDelivery,operatorId:operator,sellerId:seller,items:[{id:uuid(),productId:f.secondProduct,quantity:1}]});
 await workspace('exception',{id:exceptionDelivery,revision:1,handed:true,note:'Entrega fisica confirmada por supervisor'});await actor(seller);assert.equal(await balance(f.secondProduct),stockBeforeDelivery+3);
 // Fresh-snapshot advisory-lock validation requires READ COMMITTED. A caller must
 // not silently reuse a REPEATABLE READ snapshot acquired before another seller debit.
 const isolated=await packet();await db.exec('begin isolation level repeatable read');
 try{await assert.rejects(commit(isolated),{code:'40001'});}finally{await db.exec('rollback');}
 // Legacy packets can be partially delivered across PRODUCTS, not just header/detail.
 await load(2,seller,product,new Date().toISOString());const partial=await packet();
 partial.sale.subtotal=26;partial.sale.total=26;partial.items.push({id:uuid(),sale_id:partial.sale.id,product_id:f.secondProduct,quantity:1,unit_price:13,subtotal:13});partial.movements.push({...partial.movements[0],id:uuid(),product_id:f.secondProduct});
 await db.query('select create_sale_with_items($1,$2)',[JSON.stringify(partial.sale),JSON.stringify(partial.items)]);const firstBalance=await balance(),secondBalance=await balance(f.secondProduct);
 await insertMovement(partial.movements[0]);const partialAck=await commit(partial);assert.equal(partialAck.movement_ids.length,2);assert.equal(await balance(),firstBalance-1);assert.equal(await balance(f.secondProduct),secondBalance-1);assert.deepEqual(await commit(partial),partialAck);
 await assert.rejects(commit({...partial,movements:partial.movements.map((m,i)=>i?{...m,notes:'different immutable evidence'}:m)}),{code:'23514'});
 // A delivered change consumes its exact source once and must respect the same stock floor.
 const changeSale=await packet(),deliveryChange=uuid();await db.query("insert into change_headers(id,visit_id,seller_id,store_id,change_type) values($1,$2,$3,$4,'CAMBIO_SABOR')",[deliveryChange,changeSale.sale.visit_id,seller,store]);await db.query("insert into change_items(id,change_id,product_id,direction,quantity) values($1,$2,$3,'delivered',1)",[uuid(),deliveryChange,f.secondProduct]);const beforeChange=await balance(f.secondProduct);await insertMovement({...changeSale.movements[0],product_id:f.secondProduct,reason:'SALIDA_CAMBIO_VENDEDOR',notes:'cambio_id='+deliveryChange});assert.equal(await balance(f.secondProduct),beforeChange-1);
 const emptyChange=uuid();await db.query("insert into change_headers(id,visit_id,seller_id,store_id,change_type) values($1,$2,$3,$4,'CAMBIO_SABOR')",[emptyChange,changeSale.sale.visit_id,seller,store]);await db.query("insert into change_items(id,change_id,product_id,direction,quantity) values($1,$2,$3,'delivered',1)",[uuid(),emptyChange,historyProduct]);await assert.rejects(insertMovement({...changeSale.movements[0],id:uuid(),product_id:historyProduct,reason:'SALIDA_CAMBIO_VENDEDOR',notes:'cambio_id='+emptyChange}),e=>e.code==='23514'&&/Insufficient seller stock/.test(e.message));
 // Legacy negative ingress is also denied a stale-snapshot isolation level.
 const isolationLegacy=await packet();await db.query('select create_sale_with_items($1,$2)',[JSON.stringify(isolationLegacy.sale),JSON.stringify(isolationLegacy.items)]);await db.exec('begin isolation level repeatable read');try{await assert.rejects(insertMovement(isolationLegacy.movements[0]),{code:'40001'});}finally{await db.exec('rollback');}
 // Legacy delivery can split one product across multiple immutable movement identities.
 await load(6,seller,product,new Date().toISOString());const split=await packet(3);
 split.movements=[{...split.movements[0],quantity:-2},{...split.movements[0],id:uuid(),quantity:-1}];
 const splitBefore=await balance(),splitAck=await commit(split);assert.equal(splitAck.movement_ids.length,2);assert.equal(await balance(),splitBefore-3);assert.deepEqual(await commit(split),splitAck);
 const splitLegacy=await packet(3);splitLegacy.movements=[{...splitLegacy.movements[0],quantity:-2},{...splitLegacy.movements[0],id:uuid(),quantity:-1}];
 await db.query('select create_sale_with_items($1,$2)',[JSON.stringify(splitLegacy.sale),JSON.stringify(splitLegacy.items)]);await insertMovement(splitLegacy.movements[0]);
 const splitLeft=await balance();await commit(splitLegacy);assert.equal(await balance(),splitLeft-1,'only the missing legacy fragment is consumed');
 // UUID identity is case-insensitive in PostgreSQL; aliases must not count as two debits.
 await load(4,seller,product,new Date().toISOString());const uuidAlias=await packet(4);
 const canonicalId='abcdefff-1111-4111-8111-abcdefabcdef';uuidAlias.movements=[{...uuidAlias.movements[0],id:canonicalId,quantity:-2},{...uuidAlias.movements[0],id:canonicalId.toUpperCase(),quantity:-2}];
 await assert.rejects(commit(uuidAlias),{code:'23514'},'same UUID in different spelling is one identity, never a complete two-row packet');
 // RPC packet identity/source validation is independent from the client validation.
 const malformed=await packet();for(const patch of [{reason:'SALIDA_VENTA_DIRECTA'},{reason:'ENTRADA_CAMBIO_VENDEDOR'},{quantity:-0.5},{seller_id:outsider},{visit_id:uuid()},{store_id:uuid()},{product_id:historyProduct}])await assert.rejects(commit({...malformed,movements:[{...malformed.movements[0],...patch}]}),{code:'23514'});
 const rpcMeta=(await db.query("select prosecdef,proconfig from pg_proc where oid='public.commit_seller_sale_with_items(jsonb,jsonb,jsonb,timestamptz,jsonb)'::regprocedure")).rows[0];assert.equal(rpcMeta.prosecdef,false);assert.ok(rpcMeta.proconfig.includes('search_path=""'));assert.ok(rpcMeta.proconfig.includes('lock_timeout=3s'));
 // Balance must obtain a fresh post-lock snapshot, not a STABLE statement snapshot.
 assert.equal((await db.query("select provolatile from pg_proc where oid='sync_private.seller_stock_balance(uuid,uuid,uuid)'::regprocedure")).rows[0].provolatile,'v');
 console.log('PASS seller stock: atomic rollback (header/items/movements), zero warehouse, seller isolation, multi-visit last piece, lost/exact and partial legacy replay, draft/cancelled safety, receipt RPC, source immutability, changes/adjustments, duplicate loads, first receipt chronology, product return frontier/recarga, finalized/closed period and active seller authorization.');
 console.log('PASS compatibility: real Cargas receive/exception + review authorization, direct warehouse audits, admin route, Socio combinations, legacy paid-status advancement and multi-product partial retry, READ COMMITTED isolation gate (RPC and direct ingress).');
 console.log('LIMIT: PGlite is sequential; this is not a multi-session concurrency test.');
 }finally{await db.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
