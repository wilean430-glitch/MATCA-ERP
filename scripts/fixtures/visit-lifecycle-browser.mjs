import path from 'node:path';
import {createServer} from '../compiled-browser-fixture.mjs';
export const ids={seller:'11111111-1111-4111-8111-111111111111',operator:'22222222-2222-4222-8222-222222222222',store:'33333333-3333-4333-8333-333333333333',route:'44444444-4444-4444-8444-444444444444',old:'55555555-5555-4555-8555-555555555555',parent:'66666666-6666-4666-8666-666666666666',sale:'77777777-7777-4777-8777-777777777777',admin:'88888888-8888-4888-8888-888888888888',product:'99999999-9999-4999-8999-999999999999'};
const main=`import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {BrowserRouter,Routes,Route} from 'react-router-dom';
import {VisitPage} from '@/pages/VisitPage';import {VisitReviewPanel} from '@/features/visits/VisitReviewPanel';import {offlineDb as db} from '@/lib/offline/db';import {setSyncIdentity} from '@/lib/offline/syncIdentity';import {businessDateKey} from '@/domain/seller-operation/journeyPeriod';
import '@/styles/globals.css';import '@/styles/mobile-workspace.css';
const ids=${JSON.stringify(ids)};const admin=location.pathname==='/admin',mode=new URLSearchParams(location.search).get('case')||'repeat';
// The interactive preview must have the same isolated connection model as the tests.
// Field operations use local example data; only the simulated review RPC is online.
Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>location.pathname==='/admin'?!window.qaOffline:false});
setSyncIdentity(admin?ids.admin:ids.seller);await db.open();window.qaDb=db;window.qaIds=ids;
const stamp=new Date().toISOString(),floor=Date.parse(businessDateKey()+'T00:00:00-06:00'),earlier=n=>new Date(Math.max(floor,Date.now()-n)).toISOString();
const old={id:ids.old,local_id:ids.old,remote_id:ids.old,seller_id:ids.seller,operator_id:ids.operator,store_id:ids.store,route_id:ids.route,status:'en_curso',domain_state:'EN_PRIMER_INTENTO',arrival_at:'2020-01-02T12:00:00Z',created_at:'2020-01-02T12:00:00Z',sync_status:'synced'};
const parent={...old,id:ids.parent,local_id:ids.parent,remote_id:ids.parent,status:'cerrada',domain_state:'FINALIZADA',final_outcome:'VENTA_REALIZADA',arrival_at:earlier(4000),created_at:earlier(4000),departure_at:earlier(2000)};
if(!localStorage.getItem('qa-lifecycle-seeded')){
 await db.stores.put({id:ids.store,local_id:ids.store,name:'Frutería de ejemplo',owner_operator_id:ids.operator});
 await db.products.put({id:ids.product,local_id:ids.product,name:'Papa Natural',owner_operator_id:ids.operator,is_sellable:true,is_active:true,sale_price:14});
 await db.inventory.put({local_id:'stock-example',seller_id:ids.seller,product_id:ids.product,quantity:30});
 await db.routeStops.put({id:'stop-example',local_id:'stop-example',route_id:ids.route,store_id:ids.store,sequence:1,is_active:true,stores:{id:ids.store,name:'Frutería de ejemplo',owner_operator_id:ids.operator}});
 await db.sellerJourneys.put({id:'journey-example',local_id:'journey-example',seller_id:ids.seller,operator_id:ids.operator,route_id:ids.route,status:'active',started_at:mode==='stock-gap'?'2020-01-01T12:00:00Z':earlier(6000)});
 await db.routeExecutions.put({id:'execution-example',local_id:'execution-example',seller_id:ids.seller,operator_id:ids.operator,route_id:ids.route,status:'active',started_at:earlier(6000)});
 await db.visits.put(old);if(mode!=='past')await db.visits.put(parent);
 const sale=(id,visit)=>({id,local_id:id,remote_id:id,store_id:ids.store,visit_id:visit,seller_id:ids.seller,seller_operator_id:ids.operator,status:'cobrada',sale_type:'contado',subtotal:140,discount_total:0,total:140,sync_status:'synced',created_at:stamp,sold_at:stamp});
 const sales=[sale('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',ids.old),...(mode==='past'?[]:[sale(ids.sale,ids.parent)])];
 await db.sales.bulkPut(sales);for(const s of sales){await db.saleItems.put({id:s.id+'-item',local_id:s.id+'-item',sale_id:s.id,product_id:ids.product,quantity:10,unit_price:14,subtotal:140});await db.payments.put({id:s.id+'-payment',local_id:s.id+'-payment',visit_id:s.visit_id,store_id:ids.store,seller_id:ids.seller,amount:140,status:'capturado',paid_at:stamp});}
 localStorage.setItem('qa-lifecycle-seeded','1');
}
if(['payment-gap','detail-gap'].includes(mode)){
 const oldSale=(await db.sales.toArray()).find(s=>s.visit_id===ids.old);await db.sales.update(oldSale.id,{status:'capturada',subtotal:mode==='detail-gap'?26:39,total:mode==='detail-gap'?26:39});
 const oldItems=(await db.saleItems.toArray()).filter(i=>i.sale_id===oldSale.id);for(const item of oldItems)await db.saleItems.update(item.local_id,{quantity:mode==='detail-gap'?1:3,unit_price:13,subtotal:mode==='detail-gap'?13:39});
 const oldPay=(await db.payments.toArray()).filter(p=>p.visit_id===ids.old);for(const p of oldPay)await db.payments.delete(p.local_id);
}
const oldSales=(await db.sales.toArray()).filter(s=>s.visit_id===ids.old),oldPayments=(await db.payments.toArray()).filter(p=>p.visit_id===ids.old);
window.qaReviewSeed={visit:old,store_name:'Frutería de ejemplo',review_token:'fixture-review-token',evidence:{visit:old,sales:oldSales,sale_items:[],payments:oldPayments,movements:[{id:'movement-example',product_id:ids.product,quantity:-10,reason:'SALIDA_VENTA_VENDEDOR'}],changes:[],change_items:[]}};
if(mode==='stock-gap'){window.qaReviewSeed.stock_review={code:'missing_sale_movements'};window.qaReviewSeed.evidence.movements=[];}
if(['payment-gap','detail-gap'].includes(mode)){window.qaReviewSeed.stock_review={code:'blocked'};window.qaReviewSeed.historical_review={code:'historical_gaps',missing_payment:39,recorded_payment:0,missing_sale_movements:true};window.qaReviewSeed.evidence.movements=[];}
if(mode==='detail-gap')window.qaReviewSeed.historical_review={code:'historical_gaps',missing_payment:26,recorded_payment:0,missing_sale_movements:true,recorded_items_total:13,missing_sale_items_amount:13};
const saved=localStorage.getItem('qa-lifecycle-review');window.qaReviews=saved?JSON.parse(saved):{rows:[window.qaReviewSeed],history:[]};window.qaReviewWrites=0;
if(mode==='legacy-operator'&&!saved){const v={...old,id:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbc',operator_id:null};window.qaReviews.rows.unshift({...window.qaReviewSeed,visit:v,store_name:'Registro antiguo sin operador',evidence:{...window.qaReviewSeed.evidence,visit:v}});}
function Admin(){const [person,setPerson]=useState(ids.seller);return <main style={{padding:16,maxWidth:850,margin:'auto'}}><h1>Revisión de visitas antiguas</h1><p>{person===ids.seller?'Cicero · ejemplo':'Otro colaborador · ejemplo'}</p>
<button type='button' onClick={()=>setPerson(p=>p===ids.seller?'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb':ids.seller)}>Cambiar colaborador de ejemplo</button><VisitReviewPanel sellerId={person} expanded/></main>}
createRoot(document.getElementById('root')).render(<BrowserRouter><header style={{background:'#1f2d36',color:'white',padding:18}}><small style={{color:'#7de2c5'}}>MATCA · REVISIÓN LOCAL</small><h2>Visitas independientes</h2></header>
<aside style={{padding:14,background:'#e9f7f2'}}>Datos ficticios · No usa Supabase ni registra operaciones reales.<nav style={{display:'flex',gap:16,flexWrap:'wrap',paddingTop:12}}><a href='/admin'>Administración</a><a href={'/visits/'+ids.store+'?routeId='+ids.route+'&case=repeat'}>Prospectista · otra visita</a></nav></aside>
<Routes><Route path='/admin' element={<Admin/>}/><Route path='/visits/:storeId' element={<VisitPage/>}/></Routes></BrowserRouter>);`;
const mockRpc=`import {getSyncIdentity} from '@/lib/offline/syncIdentity';import {offlineDb as db} from '@/lib/offline/db';
const wait=(ms,signal)=>new Promise((resolve,reject)=>{const t=setTimeout(resolve,ms);signal?.addEventListener('abort',()=>{clearTimeout(t);reject(new Error('aborted'));},{once:true});});
export const supabase={from(){throw Error('Hosted data access forbidden in this local fixture');},rpc(name,args){if(!['visit_review_command','historical_journey_review'].includes(name))throw Error('Unexpected fixture RPC');
 return {abortSignal:async signal=>{const actor=getSyncIdentity().userId;if(actor!=='${ids.admin}')return {data:null,error:{code:'42501',message:'No tienes permiso para esta revisión.'}};
 const body=args.p_body||{};
 if(name==='historical_journey_review'){
  const history=JSON.parse(localStorage.getItem('qa-journey-endings')||'[]'),all=await db.sellerJourneys.toArray();
  if(args.p_command==='snapshot')return {data:{protocol:1,actor_id:actor,history,rows:all.filter(j=>j.status==='active'&&j.started_at.startsWith('2020')&&(!body.seller_id||j.seller_id===body.seller_id)).map(j=>({journey:j,review_token:'journey-token',evidence:{visits:window.qaReviews.rows}}))},error:null};
  if(window.qaReviews.rows.length)return {data:null,error:{message:'Primero revisa y cierra las visitas antiguas pendientes.'}};
  const j=all.find(j=>j.id===body.journey_id),recorded=new Date().toISOString();const result={journey_id:j.id,seller_id:j.seller_id,operator_id:j.operator_id,recorded_by:actor,recorded_at:recorded,reason:body.reason,review_token:body.review_token,pending_reconciliation_confirmed:true,after_journey:{...j,status:'completed',finished_at:recorded}};
  await db.sellerJourneys.update(j.id,result.after_journey);history.push(result);localStorage.setItem('qa-journey-endings',JSON.stringify(history));return {data:{protocol:1,actor_id:actor,ending:result},error:null};
 }
 const initial=structuredClone(window.qaReviews);await wait(args.p_command==='snapshot'?(window.qaReadDelay||40):(window.qaCloseDelay||100),signal);
 if(args.p_command==='snapshot'){
  if(window.qaReadError)return {data:null,error:{message:'No se pudo actualizar. Se conserva la última revisión confirmada.'}};
  return {data:{protocol:1,actor_id:actor,rows:initial.rows.filter(r=>!body.seller_id||r.visit.seller_id===body.seller_id),history:initial.history.filter(r=>!body.seller_id||r.seller_id===body.seller_id)},error:null};
 }
 if(window.qaCloseError)return {data:null,error:{message:'Llegaron datos nuevos. Actualiza y revisa otra vez antes de cerrar.'}};
 let result=window.qaReviews.history.find(h=>h.visit_id===body.visit_id);
 if(!result){const row=window.qaReviews.rows.find(r=>r.visit.id===body.visit_id);if(!row)return {data:null,error:{message:'Actualiza la revisión.'}};
 if(row.historical_review?.code==='historical_gaps'&&!body.historical_gap_confirmed)return {data:null,error:{message:'Confirma los cobros registrados faltantes antes de cerrar administrativamente.'}};
 if(row.stock_review?.code==='missing_sale_movements'&&!body.stock_gap_confirmed)return {data:null,error:{message:'Confirma el faltante histórico de salidas.'}};
 result={id:'fixture-closure',visit_id:row.visit.id,seller_id:row.visit.seller_id,operator_id:row.visit.operator_id,store_id:row.visit.store_id,closed_by:actor,closed_at:new Date().toISOString(),reason:body.reason,before_visit:row.visit,after_visit:{...row.visit,status:'cerrada',domain_state:'FINALIZADA'},evidence:{...row.evidence,...(row.stock_review?{stock_review:row.stock_review}: {}),...(row.historical_review?{historical_review:row.historical_review}: {})},store_name:row.store_name,closed_by_name:'Administración de ejemplo'};
 result.after_visit={...result.after_visit,administrative_closed_at:result.closed_at,administrative_closed_by:actor,administrative_close_reason:body.reason};
 window.qaReviews.rows=window.qaReviews.rows.filter(r=>r.visit.id!==body.visit_id);window.qaReviews.history.unshift(result);window.qaReviewWrites++;
 await db.visits.update(body.visit_id,{status:'cerrada',domain_state:'FINALIZADA',administrative_closed_at:result.closed_at,administrative_closed_by:actor,administrative_close_reason:body.reason});
 localStorage.setItem('qa-lifecycle-review',JSON.stringify(window.qaReviews));}
 if(window.qaLostAck){window.qaLostAck=false;return {data:null,error:{message:'No se recibió confirmación. Actualiza el historial antes de reintentar.'}};}
 return {data:{protocol:1,actor_id:actor,closure:result},error:null};
 }};}};`;
export function createVisitLifecycleBrowser({preview=false}={}){return createServer({cacheDir:preview?'outputs/visit-lifecycle/preview-cache':'outputs/visit-lifecycle/browser-cache',resolve:{alias:{'@':path.resolve('src')}},plugins:[{name:'isolated-visit-lifecycle',enforce:'pre',transform(code,id){
 const file=id.replaceAll('\\','/').split('?')[0];
 if(file.endsWith('/src/main.tsx'))return main;
 if(file.endsWith('/src/app/providers/AuthProvider.tsx'))return `const admin=location.pathname==='/admin';const value={user:{id:admin?'${ids.admin}':'${ids.seller}'},profile:{display_name:admin?'Administración de ejemplo':'Cicero de ejemplo'},primaryRole:admin?'Administrador':'Prospector',currentOperator:{id:'${ids.operator}'},currentMembership:{operator_id:'${ids.operator}'},operatorContext:{memberships:[]}};export const useAuth=()=>value;`;
 if(file.endsWith('/src/lib/offline/syncProcessor.ts'))return 'export const getIsSyncRunning=()=>false;export const processSyncQueue=async()=>({started:false,uploaded:0});export const startAutoSync=()=>()=>{};';
 if(file.endsWith('/src/lib/gps/location.ts'))return 'export const getCurrentPosition=async()=>null;';
 if(file.endsWith('/src/lib/supabase/client.ts'))return mockRpc;
 if(file.endsWith('/src/features/routes/combinations/api.ts'))return `export const withCombinedTrialDates=async r=>r;export const readCombinationDay=async()=>null;export const beginCombinationIfPresent=async()=>null;`;
 return null;
}}]});}
