import {offlineDb}from'@/lib/offline/db';
import{assertSyncIdentity,getSyncIdentity}from'@/lib/offline/syncIdentity';
import{confirmedFirstSale,type DenueOnboarding,type SaleEvidence}from'./onboarding';
import{denueRequest,type WorkspaceData}from'./api';
import type{ExtraPlan,Worker}from'./model';
export function assertReviewDatabase(){if(!['127.0.0.1','localhost'].includes(location.hostname)||offlineDb.name!=='matca-denue-review-v1')throw Error('Esta prueba solo puede usar su base local aislada.');}
export async function prepareReviewSale(lead:DenueOnboarding,products:Record<string,unknown>[]){
 assertReviewDatabase();const identity=getSyncIdentity();if(identity.userId!==lead.ownerId)throw Error('Cambió el perfil. Vuelve a abrir la ficha.');
 await offlineDb.transaction('rw',[offlineDb.stores,offlineDb.products,offlineDb.inventory,offlineDb.visits],async()=>{
  const now=new Date().toISOString();
  await offlineDb.products.bulkPut(products.map(p=>({...p,local_id:String(p.id),remote_id:String(p.id),sync_status:'synced' as const,created_offline_at:now,updated_offline_at:now})));
  for(const p of products){const key=`denue-review-stock:${lead.ownerId}:${p.id}`;if(!await offlineDb.inventory.get(key))await offlineDb.inventory.put({local_id:key,product_id:p.id,seller_id:lead.ownerId,operator_id:lead.operatorId,quantity:20,sync_status:'synced',created_offline_at:now,updated_offline_at:now});}
  // Staging row, never sent to Sync or the real store directory.
  await offlineDb.stores.put({local_id:lead.storeId,id:lead.storeId,name:lead.fields.commercial_name,commercial_name:lead.fields.commercial_name,responsible:lead.fields.responsible,phone:lead.fields.phone,address:lead.fields.address,reference:lead.fields.reference,observations:lead.fields.notes,owner_operator_id:lead.operatorId,operative_status:'activa',denue_pending_first_sale:true,denue_id:lead.businessId,store_locations:[{latitude:lead.fields.latitude,longitude:lead.fields.longitude,is_primary:true}],sync_status:'synced',created_offline_at:now,updated_offline_at:now});
  const visits=(await offlineDb.visits.where('store_id').equals(lead.storeId).toArray()).filter(v=>v.seller_id===lead.ownerId&&!v.deleted_at).sort((a,b)=>Date.parse(String(b.arrival_at))-Date.parse(String(a.arrival_at)));
  if(visits.length&&visits[0].status==='cerrada'&&visits[0].final_outcome!=='VENTA_REALIZADA'){
   const id=crypto.randomUUID();await offlineDb.visits.put({id,local_id:id,store_id:lead.storeId,seller_id:lead.ownerId,operator_id:lead.operatorId,prospect_id:lead.prospectId,route_id:null,status:'en_curso',domain_state:'EN_PRIMER_INTENTO',arrival_at:now,created_at:now,created_offline_at:now,updated_offline_at:now,sync_status:'pending'});
  }
  assertSyncIdentity(identity);
 });
}
export async function findReviewSaleEvidence(lead:DenueOnboarding):Promise<SaleEvidence|null>{
 assertReviewDatabase();const identity=getSyncIdentity();if(identity.userId!==lead.ownerId)return null;
 const visits=(await offlineDb.visits.where('store_id').equals(lead.storeId).toArray()).filter(v=>v.seller_id===lead.ownerId&&v.operator_id===lead.operatorId&&v.status==='cerrada'&&v.final_outcome==='VENTA_REALIZADA'&&!v.deleted_at);
 const sales=(await offlineDb.sales.where('store_id').equals(lead.storeId).toArray()).filter(s=>s.seller_id===lead.ownerId&&s.status==='cobrada'&&!s.deleted_at).sort((a,b)=>Date.parse(String(a.sold_at))-Date.parse(String(b.sold_at)));
 for(const sale of sales){const visit=visits.find(v=>String(v.local_id??v.id)===sale.visit_id);if(!visit)continue;const [payments,items]=await Promise.all([offlineDb.payments.where('visit_id').equals(String(sale.visit_id)).toArray(),offlineDb.saleItems.toArray()]);assertSyncIdentity(identity);return{sale,visit,payments,items:items.filter(i=>[sale.id,sale.local_id,sale.remote_id].includes(String(i.sale_id)))};}
 return null;
}
export async function reconcileReviewSales(data:WorkspaceData,actor:Worker):Promise<WorkspaceData>{
 assertReviewDatabase();const identity=getSyncIdentity();let plans=data.plans;
 for(const p of plans){for(const lead of Object.values(p.onboardings??{})){if(lead.ownerId!==actor.id||!['sale_pending','trial'].includes(lead.status))continue;const fresh=plans.find(plan=>plan.id===p.id)!;let saved=fresh;if(lead.status==='sale_pending'){const evidence=await findReviewSaleEvidence(lead);if(!evidence)continue;confirmedFirstSale(lead,evidence,actor);assertSyncIdentity(identity);saved=await denueRequest<ExtraPlan>('first-sale',{planId:p.id,businessId:lead.businessId,version:fresh.version,evidence},true);assertSyncIdentity(identity);}plans=plans.map(plan=>plan.id===saved.id?saved:plan);
  // Populate the isolated trial workspace only after the complete sale exists.
  const linked=saved.onboardings![lead.businessId],now=new Date().toISOString();await offlineDb.transaction('rw',[offlineDb.prospects,offlineDb.prospectFollowups],async()=>{const previous=await offlineDb.prospects.get(linked.prospectId);if(!previous?.first_sale_id)await offlineDb.prospects.put({local_id:linked.prospectId,id:linked.prospectId,prospectist_user_id:actor.id,store_id:linked.storeId,status:'EN_PRUEBA',...linked.fields,first_sale_id:linked.firstSaleId,first_sale_at:linked.firstSaleAt,trial_started_at:linked.firstSaleAt,trial_ends_at:linked.trialEnd,follow_up_due_at:linked.nextVisit,suggested_route_id:linked.suggestedRouteId,denue_id:linked.businessId,sync_status:'synced',created_offline_at:now,updated_offline_at:now});if(!await offlineDb.prospectFollowups.get(`denue-followup:${linked.prospectId}`))await offlineDb.prospectFollowups.put({local_id:`denue-followup:${linked.prospectId}`,prospect_id:linked.prospectId,assigned_user_id:actor.id,status:'PENDIENTE',due_at:linked.nextVisit,sync_status:'synced',created_offline_at:now,updated_offline_at:now});assertSyncIdentity(identity);});
 }}return{...data,plans};
}
