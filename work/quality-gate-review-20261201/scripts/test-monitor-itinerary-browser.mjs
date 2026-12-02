import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import{createRequire}from'node:module';import{createServer}from'./compiled-browser-fixture.mjs';
const require=createRequire(import.meta.url),{chromium}=require('C:/Users/Leonardo/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const snapshot={protocol:1,complete:true,routePlanningProtocol:1,userId:'admin',snapshotAt:'2026-10-20T18:00:00Z',workers:[{id:'seller',name:'Prospectista QA',roles:['Prospector']}],devices:[],locations:[],rows:[]};
const add=(table,row)=>snapshot.rows.push({table,id:row.id,row});
add('route_assignments',{id:'assign',user_id:'seller',is_active:true,routes:{id:'r',name:'Ruta Martes',visit_day:'Martes',owner_operator_id:'op'}});
snapshot.rows[0].row.routes={id:'old-r',name:'Ruta anterior equivocada',visit_day:'Martes',owner_operator_id:'op'};
add('routes',{id:'r',name:'Ruta Martes activa',visit_day:'Martes',owner_operator_id:'op'});
add('seller_journeys',{id:'j',seller_id:'seller',operator_id:'op',route_id:'r',status:'active',started_at:'2026-10-20T17:00:00Z'});
add('route_executions',{id:'e',seller_id:'seller',operator_id:'op',route_id:'r',status:'active',started_at:'2026-10-20T17:01:00Z'});
for(const[id,name,n]of[['a','Tienda de ruta A',1],['b','Tienda de ruta B',2],['p','Prospecto en seguimiento',3]]){
 add('stores',{id,name,operative_status:'activa',visit_frequency:'Semanal',owner_operator_id:'op',store_locations:[{latitude:20.9+n*.01,longitude:-89.65+n*.01,is_primary:true}]});
 if(n<3)add('route_stores',{id:'s-'+id,store_id:id,route_id:'r',sequence:n,is_active:true});else add('prospects',{id:'trial',store_id:id,prospectist_user_id:'seller',status:'EN_PRUEBA',visit_day:'martes',suggested_route_id:'r',first_sale_at:'2026-10-06T18:00:00Z'});
}
add('prospector_day_itineraries',{id:'plan',route_id:'r',seller_id:'seller',operator_id:'op',work_date:'2026-10-20',store_ids:['b','a','p'],revision:1,updated_at:'2026-10-20T17:50:00Z'});
add('visits',{id:'v',seller_id:'seller',operator_id:'op',route_id:'r',store_id:'b',status:'cerrada',arrival_at:'2026-10-20T17:55:00Z',departure_at:'2026-10-20T18:00:00Z',created_at:'2026-10-20T17:55:00Z'});
const plan=snapshot.rows.find(e=>e.table==='prospector_day_itineraries').row;
const positions=Object.fromEntries(snapshot.rows.filter(e=>e.table==='stores').map(e=>[e.id,[e.row.store_locations[0].latitude,e.row.store_locations[0].longitude]]));
plan.road_geometry={protocol:1,provider:'openrouteservice',computedAt:'2026-10-20T17:50:00Z',routeId:'r',sellerId:'seller',operatorId:'op',workDate:'2026-10-20',mode:'prospector',storeIds:['b','a','p'],positions,missingStoreIds:[],skippedStoreIds:[],meters:2600,seconds:480,segments:[{fromStoreId:'b',toStoreId:'a',kind:'route',positions:[positions.b,[positions.a[0],positions.b[1]],positions.a],meters:1300,seconds:240},{fromStoreId:'a',toStoreId:'p',kind:'prospect',positions:[positions.a,[positions.p[0],positions.a[1]],positions.p],meters:1300,seconds:240}]};
const main=`import React from 'react';import{createRoot}from'react-dom/client';import{MemoryRouter,Routes,Route}from'react-router-dom';import{OperationalMonitorPage}from'@/pages/OperationalMonitorPage';import '@/styles/globals.css';window.qaSnapshot=${JSON.stringify(snapshot)};createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={['/monitoreo/seller']}><Routes><Route path='/monitoreo/:workerId' element={<OperationalMonitorPage/>}/></Routes></MemoryRouter>);`;
const server=await createServer({configFile:false,cacheDir:'outputs/monitor-itinerary-qa/cache',optimizeDeps:{noDiscovery:true,include:['react','react-dom','react-dom/client','react/jsx-runtime','react/jsx-dev-runtime','react-router-dom','react-leaflet','leaflet','lucide-react','dexie']},resolve:{alias:{'@':path.resolve('src')}},server:{host:'127.0.0.1',port:0,watch:{ignored:['**/work/**','**/outputs/**','**/backups/**','**/.npm-cache/**']}},plugins:[{name:'monitor-qa',enforce:'pre',transform(code,id){const file=id.replaceAll('\\','/').split('?')[0];
 if(file.endsWith('/src/main.tsx'))return main;
 if(file.endsWith('/src/app/providers/AuthProvider.tsx'))return "const value={user:{id:'admin'},primaryRole:'Administrador'};export const useAuth=()=>value;";
 if(file.endsWith('/src/features/commissions/useCompensation.ts'))return "export const useCompensation=()=>({data:null,account:null,error:'',busy:false,ready:false,refresh:async()=>{}});";
 if(file.endsWith('/src/features/monitoring/monitorApi.ts'))return "export const readOperationalMonitor=async()=>{if(window.qaFail)throw Error('Servidor no disponible');return structuredClone(window.qaSnapshot);};";
 if(file.endsWith('/src/lib/supabase/client.ts'))return "export const supabase=new Proxy({},{get(){throw Error('Unexpected external request')}});";
 return null;}}]});let browser;
try{await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port;browser=await chromium.launch({headless:true,channel:'msedge',args:['--no-proxy-server']});await fs.mkdir('outputs/monitor-itinerary-qa',{recursive:true});
 for(const width of[390,320,1440]){const context=await browser.newContext({viewport:{width,height:950}}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());await page.clock.install({time:new Date('2026-10-20T18:00:00Z')});
 await page.goto(origin,{waitUntil:'domcontentloaded',timeout:120000});await page.getByRole('tab',{name:'Ruta',exact:true}).click({timeout:60000}).catch(async e=>{throw Error(e.message+'\n'+errors.join('\n')+'\n'+await page.locator('body').innerText());});
 const panel=page.getByRole('tabpanel');await panel.getByText('Recorrido confirmado',{exact:false}).waitFor();
 await panel.getByText('Ruta Martes activa',{exact:true}).waitFor();assert.equal(await panel.getByText('Ruta anterior equivocada',{exact:true}).count(),0);
 assert.deepEqual(await panel.locator('ol li strong').allTextContents(),['Tienda de ruta B','Tienda de ruta A','Prospecto en seguimiento']);
 await panel.locator('.leaflet-overlay-pane path[stroke="#2563eb"]').first().waitFor();assert.ok(await panel.locator('.leaflet-overlay-pane path[stroke="#b36b14"]').count()>0);
 assert.equal(await panel.getByRole('button',{name:/Confirmar recorrido|Optimizar recorrido|Recalcular pendientes/}).count(),0,'monitor is read only');
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:`outputs/monitor-itinerary-qa/${width}-route.png`,fullPage:true});
 await page.evaluate(()=>{window.qaSnapshot.rows.find(e=>e.table==='prospector_day_itineraries').row.store_ids=['a','b','p'];});await page.getByRole('button',{name:'Actualizar monitoreo',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('.op-monitor-route ol strong')?.textContent==='Tienda de ruta A');
 await page.evaluate(()=>{window.qaFail=true;});await page.getByRole('button',{name:'Actualizar monitoreo',exact:true}).click();await page.getByRole('alert').filter({hasText:'Servidor no disponible'}).waitFor();
 assert.equal((await panel.locator('ol li strong').allTextContents())[0],'Tienda de ruta A','failed refresh preserves last confirmed order with stale warning');assert.deepEqual(errors,[]);await context.close();console.log(width+': monitored Ruta shows confirmed phone order, due prospect, two map colors, statuses; refresh/stale handling and read-only controls; no overflow');}
}finally{await browser?.close();server.httpServer?.closeAllConnections();await server.close();}
