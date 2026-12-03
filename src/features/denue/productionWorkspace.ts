import{offlineDb}from'@/lib/offline/db';
import{getSyncIdentity,assertSyncIdentity}from'@/lib/offline/syncIdentity';
import{assertDenueScope,type DenueScope,type WorkspaceData}from'./api';
import{recordContact,type ExtraPlan,type Outcome}from'./model';
import{confirmedFirstSale}from'./onboarding';
import{parseDenueRecoverySnapshot}from'@/lib/offline/denueRecoverySnapshot';
const cacheKey=(s:DenueScope)=>`denue:workspace:${s.userId}:${s.operatorId}`;
const revisions=new Map<string,number>();
const reads=new Map<string,number>();
const eventPrefix=(s:DenueScope)=>`denue:contact:${s.userId}:${s.operatorId}:`;
async function read(s:DenueScope){assertDenueScope(s);const row=await offlineDb.recoverySnapshots.get(cacheKey(s));assertDenueScope(s);if(!row||row.userId!==s.userId)return null;try{const d=JSON.parse(row.value) as WorkspaceData;if(d.context.operator_id!==s.operatorId)return null;if(!s.roles.some(r=>['Administrador','Supervisor'].includes(r))){d.catalog=[];d.context.stores=[];d.context.prospects=[];d.context.stops=[];d.context.workers=d.context.workers.filter(w=>w.id===s.userId);d.plans=d.plans.filter(p=>p.assignee===s.userId);}return d;}catch{return null;}}
async function write(s:DenueScope,d:WorkspaceData){assertDenueScope(s);await offlineDb.recoverySnapshots.put({key:cacheKey(s),userId:s.userId,value:JSON.stringify(d)});assertDenueScope(s);}
const replace=(d:WorkspaceData,p:ExtraPlan)=>({...d,plans:d.plans.map(old=>old.id===p.id?p:old)});
export async function loadWorkspace(s:DenueScope,fetchContext:()=>Promise<WorkspaceData>,upload:(body:Record<string,unknown>)=>Promise<ExtraPlan>,confirmSale?:(body:Record<string,unknown>)=>Promise<ExtraPlan>){
 const readKey=cacheKey(s),readGeneration=(reads.get(readKey)??0)+1;reads.set(readKey,readGeneration);
 const startedRevision=revisions.get(cacheKey(s))??0;
 const cached=await read(s);let data:WorkspaceData;
 try{if(!navigator.onLine)throw Error('Sin conexión');data=await fetchContext();assertDenueScope(s);}catch(e){if(!cached||[401,403].includes(Number((e as{status?:number}).status)))throw e;data={...cached,warning:'Sin conexión con el servidor. Se muestra el recorrido guardado en este dispositivo.'};}
 const acknowledged=new Map<string,{planId:string;eventId:string}>(),confirmedPlans=new Map<string,ExtraPlan>();
 const rows=(await offlineDb.recoverySnapshots.where('userId').equals(s.userId).toArray()).filter(e=>e.key.startsWith(eventPrefix(s)));
 const events=rows.flatMap(row=>{const parsed=parseDenueRecoverySnapshot(row,s.userId);if(!parsed||parsed.kind!=='contact'){data.warning='Hay un resultado de recorrido extra que necesita revisión. Se conservó en este dispositivo.';return [];}return[{row,body:parsed.data}];}).sort((a,b)=>String(a.body.occurredAt).localeCompare(String(b.body.occurredAt))||a.row.key.localeCompare(b.row.key));
 for(const {row,body} of events){if(navigator.onLine){try{const plan=data.plans.find(p=>p.id===body.planId);if(!plan)throw Error('La asignación cambió. Los resultados locales se conservan para revisión.');const result=await upload({...body,version:plan.version});assertDenueScope(s);if(result.id!==plan.id||result.operatorId!==s.operatorId||!result.contacts.some(c=>c.eventId===body.eventId&&c.id===body.id&&c.outcome===body.outcome&&c.actor===s.userId&&c.note===String(body.note??'').trim()&&c.followUp===(body.followUp??null)))throw Error('El servidor no confirmó este resultado. Se conserva pendiente.');data=replace(data,result);confirmedPlans.set(result.id,result);acknowledged.set(row.key,{planId:result.id,eventId:String(body.eventId)});continue;}catch(e){if([401,403].includes(Number((e as{status?:number}).status)))throw e;data.warning='Hay resultados guardados en este dispositivo pendientes de sincronizar. '+(e as Error).message;}}
  const plan=data.plans.find(p=>p.id===body.planId),actor=data.context.workers.find(w=>w.id===s.userId);if(plan&&actor&&!plan.contacts.some(c=>c.eventId===body.eventId)){try{data=replace(data,recordContact(plan,body as unknown as Parameters<typeof recordContact>[1],data.context,actor));}catch{/* Conflicts remain stored for review, never overwrite a server result. */}}
 }
 for(const plan of data.plans)for(const lead of Object.values(plan.onboardings??{})){if(lead.ownerId!==s.userId||lead.status!=='sale_pending')continue;
  const visits=await offlineDb.visits.where('store_id').equals(lead.storeId).toArray();const closed=visits.filter(v=>v.seller_id===s.userId&&v.operator_id===s.operatorId&&v.status==='cerrada'&&v.final_outcome==='VENTA_REALIZADA'&&!v.deleted_at);
  const sales=await offlineDb.sales.where('store_id').equals(lead.storeId).toArray();for(const sale of sales){const visit=closed.find(v=>String(v.local_id??v.id)===sale.visit_id);if(!visit)continue;const [payments,items]=await Promise.all([offlineDb.payments.where('visit_id').equals(String(sale.visit_id)).toArray(),offlineDb.saleItems.toArray()]);try{const actor=data.context.workers.find(w=>w.id===s.userId);if(!actor)continue;confirmedFirstSale(lead,{sale,visit,payments,items:items.filter(i=>[sale.id,sale.local_id,sale.remote_id].includes(String(i.sale_id)))},actor);}catch{continue;/* Partial/cancelled sales never start a trial. */}
   lead.pendingSync=true;
   if(navigator.onLine&&confirmSale){try{const result=await confirmSale({planId:plan.id,businessId:lead.businessId,version:plan.version});assertDenueScope(s);const confirmed=result.onboardings?.[lead.businessId];if(result.id!==plan.id||result.operatorId!==s.operatorId||confirmed?.status!=='trial'||![sale.id,sale.local_id,sale.remote_id].includes(String(confirmed.firstSaleId)))throw Error('La primera venta aún no está confirmada por el servidor.');data=replace(data,result);confirmedPlans.set(result.id,result);}catch(e){if([401,403].includes(Number((e as{status?:number}).status)))throw e;data.warning='La primera venta está guardada y espera confirmación del servidor. '+(e as Error).message;}}
   break;
  }
 }
 assertDenueScope(s);return offlineDb.transaction('rw',offlineDb.recoverySnapshots,async()=>{
  const latest=await read(s);if(((revisions.get(readKey)??0)!==startedRevision||reads.get(readKey)!==readGeneration)&&latest)data=latest;
  // A late context response cannot undo confirmed contacts. Only preserve plans
  // still returned by the server; a removed assignment must stay removed.
  if(latest){const prior=new Map(latest.plans.map(p=>[p.id,p]));data={...data,plans:data.plans.map(p=>{const previous=prior.get(p.id);return previous&&previous.version>p.version?previous:p;})};}
  data={...data,plans:data.plans.map(p=>{const confirmed=confirmedPlans.get(p.id);return confirmed&&confirmed.version>p.version?confirmed:p;})};
  await write(s,data);
  for(const [key,ack] of acknowledged){if(data.plans.some(p=>p.id===ack.planId&&p.contacts.some(c=>c.eventId===ack.eventId)))await offlineDb.recoverySnapshots.delete(key);}
  assertDenueScope(s);return data;
 });
}
export async function saveContact(s:DenueScope,body:Record<string,unknown>,upload:(body:Record<string,unknown>)=>Promise<ExtraPlan>){
 assertDenueScope(s);if(navigator.onLine){try{const result=await upload(body);await storePlan(s,result);return result;}catch(e){if((e as{status?:number}).status&&Number((e as{status?:number}).status)<500)throw e;}}
 const identity=getSyncIdentity();return offlineDb.transaction('rw',offlineDb.recoverySnapshots,async()=>{const data=await read(s),plan=data?.plans.find(p=>p.id===body.planId),actor=data?.context.workers.find(w=>w.id===s.userId);if(!data||!plan||!actor)throw Error('Abre el recorrido con conexión antes de registrar visitas sin señal.');const result=recordContact(plan,{id:String(body.id),outcome:body.outcome as Outcome,note:String(body.note??''),followUp:typeof body.followUp==='string'?body.followUp:null,eventId:String(body.eventId)},data.context,actor);await offlineDb.recoverySnapshots.put({key:eventPrefix(s)+String(body.eventId),userId:s.userId,value:JSON.stringify({...body,occurredAt:result.contacts.at(-1)?.at,version:plan.version})});await write(s,{...replace(data,result),warning:'Resultado guardado en este dispositivo. Se enviará al recuperar conexión.'});assertSyncIdentity(identity);assertDenueScope(s);revisions.set(cacheKey(s),(revisions.get(cacheKey(s))??0)+1);return result;});
}

export async function storePlan(s:DenueScope,p:ExtraPlan){assertDenueScope(s);if(p.operatorId!==s.operatorId)throw Error('El recorrido pertenece a otro operador.');await offlineDb.transaction('rw',offlineDb.recoverySnapshots,async()=>{const d=await read(s);if(d){const current=d.plans.find(old=>old.id===p.id);if(current&&current.version>p.version)return;await write(s,{...d,plans:[p,...d.plans.filter(old=>old.id!==p.id)]});revisions.set(cacheKey(s),(revisions.get(cacheKey(s))??0)+1);}});}
