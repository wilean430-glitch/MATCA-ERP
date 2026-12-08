import path from 'node:path';
import { createServer } from '../compiled-browser-fixture.mjs';

const seed = `
export const seller='11111111-1111-4111-8111-111111111111',operator='22222222-2222-4222-8222-222222222222',route='44444444-4444-4444-8444-444444444444';
const now=()=>new Date().toISOString();
const stop=(id,name,kind,lat,lng)=>({id,store_id:id,route_id:route,sequence:0,is_active:true,stop_kind:kind,
 stores:{id,name,code:id,owner_operator_id:operator,operative_status:'activa',store_locations:[{id:'gps-'+id,latitude:lat,longitude:lng,is_primary:true,address:'Dirección de ejemplo'}]}});
const combined=new URLSearchParams(location.search).has('combined');
window.qaStops=[stop('north','Tienda Norte · ejemplo','route',20.95,-89.65),stop('trial','Prospecto cercano · ejemplo','prospect',20.951,-89.649),stop('south','Tienda Sur · ejemplo','route',20.952,-89.648)].map((s,i)=>({...s,sequence:i+1}));
window.qaAssignment={id:'assignment',route_id:route,user_id:seller,is_active:true,assigned_date:now().slice(0,10),combination_id:combined?'combination':undefined,
 routes:{id:route,name:combined?'Ruta combinada · ejemplo':'Ruta del día · ejemplo',code:'EJEMPLO',owner_operator_id:operator}};
window.qaJourney={id:'journey',local_id:'journey',seller_id:seller,operator_id:operator,route_id:route,started_at:new Date(Date.now()-3600000).toISOString(),status:'active'};
window.qaExecution={id:'execution',seller_id:seller,operator_id:operator,route_id:route,route_assignment_id:'assignment',status:'active',started_at:window.qaJourney.started_at,current_store_id:'north'};
window.qaVisits=[];window.qaSent=[];window.qaCloses=0;window.qaPlanWrites=0;window.qaSessionWrites=0;
`;

const main = `import React from 'react';import {createRoot} from 'react-dom/client';
import {BrowserRouter,Routes,Route,Link} from 'react-router-dom';
import {RouteExecutionPage} from '@/pages/RouteExecutionPage';
import {JourneyControlPanel} from '@/features/journeys/JourneyControlPanel';
import {JourneyRecoveryPanel} from '@/features/recovery/RouteRecoveryPanel';
import {setSyncIdentity} from '@/lib/offline/syncIdentity';import {businessDateKey} from '@/domain/seller-operation/journeyPeriod';
import '@/styles/globals.css';import '@/styles/mobile-workspace.css';import '@/features/recovery/recovery.css';
${seed}
setSyncIdentity(seller);
function Day(){const[journey,setJourney]=React.useState(window.qaJourney);return <main className='page'><h1>Mi día · Cicero de ejemplo</h1><p>Durante el recorrido no aparece el cuestionario. Ábrelo con Terminar jornada.</p>
 <JourneyControlPanel sellerId={seller} operatorId={operator} journey={journey} pendingStores={3}
  onFinish={async()=>{window.qaCloses++;if(window.qaCloseError)throw Error('Hay una visita actual en curso. Continúala antes de cerrar.');window.qaJourney={...window.qaJourney,status:'completed',finished_at:new Date().toISOString()};setJourney(window.qaJourney);return true;}}
  renderFinishReview={controls=><JourneyRecoveryPanel sellerId={seller} operatorId={operator} routeId={route} sourceDate={businessDateKey(window.qaJourney.started_at)} finish={controls}/>}/></main>}
function App(){return <BrowserRouter><header style={{background:'#202c35',color:'white',padding:16}}><small style={{color:'#80ddb6'}}>MATCA</small><h2 style={{margin:'5px 0'}}>Revisión local</h2></header>
 <div style={{padding:12,background:'#eaf5ef',color:'#245d49'}}>Datos ficticios · No usa Supabase ni registra operaciones reales.</div>
 <nav style={{display:'flex',gap:20,padding:16}}><Link to='/ruta'>Ruta</Link><Link to='/dia'>Mi día / Terminar</Link></nav>
 <Routes><Route path='/ruta' element={<RouteExecutionPage/>}/><Route path='/dia' element={<Day/>}/><Route path='/visit/:id' element={<main className='page'><h1>Visita de ejemplo abierta</h1><p>Esta pantalla solo comprueba la navegación. No inicia una visita real.</p></main>}/><Route path='*' element={<Day/>}/></Routes></BrowserRouter>}
createRoot(document.getElementById('root')).render(<App/>);`;

const modules = {
  '/src/app/providers/AuthProvider.tsx': `export function useAuth(){return {user:{id:'11111111-1111-4111-8111-111111111111'},primaryRole:'Prospector',currentOperator:{id:'22222222-2222-4222-8222-222222222222'},currentMembership:{operator_id:'22222222-2222-4222-8222-222222222222'},operatorContext:{memberships:[]}}}`,
  '/src/lib/supabase/client.ts': `export const supabase=new Proxy({},{get(){throw Error('Esta revisión prohíbe acceso a Supabase')}});`,
  '/src/lib/offline/db.ts': `const table=rows=>({toArray:async()=>rows(),where:()=>({equals:()=>({toArray:async()=>rows()})})});export const offlineDb={routeClosures:table(()=>[]),routeReceptions:table(()=>[]),routeStops:table(()=>window.qaStops),visits:table(()=>window.qaVisits)};`,
  '/src/features/journeys/journeyControlApi.ts': `export async function readJourneyControl(){return {protocol:1,actor_id:window.qaJourney.seller_id,seller_id:window.qaJourney.seller_id,today:new Date().toLocaleDateString('en-CA',{timeZone:'America/Mexico_City'}),manager:false,requests:[],routes:[{id:window.qaAssignment.route_id,name:window.qaAssignment.routes.name,operator_id:window.qaJourney.operator_id}],journeys:[window.qaJourney],cacheChanged:false};}export const journeyCommand=async()=>{throw Error('Comando ajeno a esta revisión')};export const startAuthorizedJourney=journeyCommand;`,
  '/src/features/liquidations/recoveredJourneys.ts': `export const readRecoveredJourneys=async()=>[];`,
  '/src/features/recovery/recoveryApi.ts': `export const RECOVERIES_CHANGED='qa-recoveries-changed';export const readRecoverySnapshot=async()=>({requests:[],routes:[]});export async function proposeRecovery(input){await new Promise(r=>setTimeout(r,window.qaSendDelay??20));if(window.qaFailStore===input.store_id)throw Error('No se confirmó el envío de esta tienda');window.qaSent.push(input);return {id:'request-'+input.store_id,...input,status:'pending',revision:1};}`,
  '/src/features/recovery/RecoveryBoard.tsx': `export function RecoveryBoard(){return null}`,
  '/src/features/prospector/loadProspectorDayStops.ts': `export async function loadCachedProspectorDayPlan(){if(window.qaPlanReadError)throw Error('Consulta no disponible');const rank=new Map((window.qaPlan?.store_ids??[]).map((id,i)=>[id,i]));return {stops:[...window.qaStops].sort((a,b)=>(rank.get(a.store_id)??Infinity)-(rank.get(b.store_id)??Infinity)).map((s,i)=>({...s,sequence:i+1})),visits:window.qaVisits};}export const loadProspectorDayPlan=loadCachedProspectorDayPlan;`,
  '/src/lib/offline/localJourneyRepository.ts': `export const getSellerJourneys=async()=>[window.qaJourney];`,
  '/src/domain/routes/devRouteFactory.ts': `export const createDevTestRouteForSeller=async()=>{throw new Error('Disabled in fixture');};`,
  '/src/lib/offline/localInventoryRepository.ts': `export const getLocalInventoryForSeller=async()=>[];`,
  '/src/lib/offline/localRouteLoadRepository.ts': `export const getCachedRouteLoadsBySeller=async()=>[];export const getCachedRouteLoadItems=async()=>[];export const receiveRouteLoad=async()=>{throw Error('Sin cargas en esta revisión')};`,
  '/src/lib/offline/localRouteRepository.ts': `export const getCachedRouteAssignmentForRoute=async()=>window.qaAssignment;`,
  '/src/domain/routes/fixedRouteAssignments.ts': `export const getAssignedRoutesForDate=async()=>[window.qaAssignment];`,
  '/src/features/routes/combinations/CombinationFieldBanner.tsx': `export function CombinationFieldBanner(){return null}`,
  '/src/pages/OperationPage.tsx': `export function OperationPage(){return null}`,
  '/src/domain/routes/routeExecution.ts': `export const arrivalSettings={radiusMeters:50,minSeconds:15};
  export const calculateRouteProgress=(stops,visits)=>{const done=new Set(visits.filter(v=>v.departure_at).map(v=>v.store_id));return {totalStores:stops.length,completedStores:done.size,pendingStores:stops.length-done.size,percent:0,nextStop:stops.find(s=>!done.has(s.store_id))??null};};
  export const getPrimaryLocation=stop=>stop?.stores?.store_locations?.[0]??null;export const estimateRouteKilometers=()=>2;export const getEstimatedRemainingMinutes=n=>n*10;
  export const getActiveSellerRouteExecutionOfflineFirst=async()=>window.qaExecution;export const getRouteAssignmentOfflineFirst=async()=>window.qaAssignment;
  export const getRouteExecutionForAssignmentOfflineFirst=async()=>window.qaExecution;export const getRouteStopsOfflineFirst=async()=>window.qaStops;
  export const getRouteVisitsOfflineFirst=async()=>window.qaVisits;export const startRouteExecution=async()=>window.qaExecution;
  export const updateRouteExecutionCurrentStoreOffline=async(id,store)=>({...window.qaExecution,current_store_id:store});`,
  '/src/lib/gps/location.ts': `export const getCurrentPosition=async()=>{if(window.qaGpsError)throw Error('GPS no disponible');return {latitude:20.95,longitude:-89.65,accuracy:5}};`,
  '/src/features/prospector/itineraryRepository.ts': `export const readProspectorItinerary=async()=>window.qaPlan??null;
  export const readPendingItinerary=async()=>window.qaPending??null;
  export const readItineraryControl=async(route_id,seller_id,operator_id)=>({route_id,seller_id,operator_id,can_optimize:true,pinned_store_ids:[],contextFingerprint:'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',day_stops:window.qaStops.map(s=>({storeId:s.store_id,position:[s.stores.store_locations[0].latitude,s.stores.store_locations[0].longitude],kind:s.stop_kind,locked:null}))});
  export async function confirmProspectorItinerary(payload){await new Promise(r=>setTimeout(r,window.qaConfirmDelay??20));if(window.qaConfirmError){if(window.qaUncertain)window.qaPending=payload;throw Error('No se confirmó el guardado');}window.qaPlanWrites++;window.qaPending=null;const saved={...payload,store_ids:payload.store_ids,revision:1};window.qaPlan=saved;return saved;}`,
  '/src/features/routes/roadRouteApi.ts': `export const readCachedRoadRoute=async()=>null;export const cacheRoadRoute=async()=>{};
  export async function requestRoadRoute(scope,stops,origin){if(window.qaRoadPaused)await new Promise(r=>window.qaResolveRoad=r);if(window.qaRoadError)throw Error('Servicio de calles no disponible');
   const ids=['south','trial','north'],position=Object.fromEntries(stops.map(s=>[s.storeId,s.position]));
   const segments=ids.map((id,i)=>({fromStoreId:i?ids[i-1]:null,toStoreId:id,kind:id==='trial'?'prospect':'route',positions:[i?position[ids[i-1]]:origin,position[id]],meters:100,seconds:20}));
   return {...scope,protocol:1,provider:'openrouteservice',contextFingerprint:'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',computedAt:new Date().toISOString(),storeIds:ids,positions:position,segments,meters:300,seconds:60,missingStoreIds:[],skippedStoreIds:[]};}`,
};

export function createRouteCloseReview() {
  return createServer({ cacheDir: 'outputs/route-close-review/browser', resolve: { alias: { '@': path.resolve('src') } },
    plugins: [{ name: 'isolated-route-close-review', enforce: 'pre', transform(code, id) {
      const file = id.replaceAll('\\', '/').split('?')[0];
      if (file.endsWith('/src/main.tsx')) return main;
      for (const [suffix, replacement] of Object.entries(modules)) if (file.endsWith(suffix)) return replacement;
      return null;
    } }],
  });
}

