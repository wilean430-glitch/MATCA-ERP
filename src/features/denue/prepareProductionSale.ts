import{offlineDb}from'@/lib/offline/db';
import{saveLocalVisit}from'@/lib/offline/localVisitRepository';
import{getSyncIdentity,assertSyncIdentity}from'@/lib/offline/syncIdentity';
import{businessDateKey}from'@/domain/seller-operation/journeyPeriod';
import{prepareVisitStart}from'@/lib/offline/visitPreparation';
import type{DenueOnboarding}from'./onboarding';
export async function prepareProductionSale(lead:DenueOnboarding){
 const identity=getSyncIdentity();if(identity.userId!==lead.ownerId||lead.status!=='sale_pending'||lead.pendingSync)throw Error('Esta primera venta no está disponible para tu perfil.');
 const now=new Date().toISOString();await offlineDb.stores.put({id:lead.storeId,local_id:lead.storeId,remote_id:lead.storeId,name:lead.fields.commercial_name,commercial_name:lead.fields.commercial_name,responsible:lead.fields.responsible,phone:lead.fields.phone,address:lead.fields.address,reference:lead.fields.reference,observations:lead.fields.notes,owner_operator_id:lead.operatorId,operative_status:'activa',commercial_status:'trial',store_locations:[{latitude:lead.fields.latitude,longitude:lead.fields.longitude,address:lead.fields.address,is_primary:true}],sync_status:'synced',created_offline_at:now,updated_offline_at:now});assertSyncIdentity(identity);
 const visits=(await offlineDb.visits.where('store_id').equals(lead.storeId).toArray()).filter(v=>v.seller_id===lead.ownerId&&v.operator_id===lead.operatorId&&!v.deleted_at).sort((a,b)=>Date.parse(String(b.arrival_at??b.created_at))-Date.parse(String(a.arrival_at??a.created_at)));
 const last=visits[0];if(!last||last.status!=='cerrada'||businessDateKey(String(last.arrival_at??last.created_at))!==businessDateKey())return;
 const payments=await offlineDb.payments.where('visit_id').equals(String(last.id??last.local_id)).toArray();if(last.final_outcome==='VENTA_REALIZADA'||payments.some(p=>!p.deleted_at&&Number(p.amount)>0))throw Error('Esta visita ya tiene cobro. Sincroniza para confirmar su primera venta; no se abrirá otra.');
 const auth=await offlineDb.authProfiles.get(identity.userId);assertSyncIdentity(identity);if(auth?.user_id!==identity.userId||auth.profile?.user_id!==identity.userId||auth.profile?.is_active!==true||!Array.isArray(auth.roles))throw Error('Actualiza la sesión para confirmar el perfil de esta primera venta.');
 const preparation=await prepareVisitStart(lead.ownerId,lead.operatorId,null,auth.roles.includes('Administrador'));
 const id=crypto.randomUUID();assertSyncIdentity(identity);await saveLocalVisit({id,local_id:id,store_id:lead.storeId,seller_id:lead.ownerId,operator_id:lead.operatorId,route_id:null,status:'en_curso',domain_state:'EN_PRIMER_INTENTO',arrival_at:now,attempts:JSON.stringify([{id:crypto.randomUUID(),visitId:id,attemptNumber:1,startedAt:now,arrivalLocation:null}]),idempotency_key:`denue-first-sale:${lead.businessId}:${id}`},preparation);assertSyncIdentity(identity);
}
