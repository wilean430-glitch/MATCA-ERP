import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createServer} from 'vite';
const require=createRequire(import.meta.url),{chromium}=require('C:/Users/Leonardo/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const seller='qa-seller',op='qa-operator';
const prospects=['a','b'].map(id=>({id,local_id:id,remote_id:id,prospectist_user_id:seller,store_id:'store-'+id,commercial_name:'Tienda '+id,status:'EN_PRUEBA',first_sale_id:'sale-'+id+'-0',first_sale_at:'2026-09-01T20:00:00Z',trial_started_at:'2026-09-01T20:00:00Z',trial_ends_at:'2026-09-29T20:00:00Z',visit_day:'martes',suggested_route_id:'r',sync_status:'synced'}));
const stores=prospects.map(p=>({id:p.store_id,local_id:p.store_id,name:p.commercial_name,owner_operator_id:op,visit_day:'Martes',operative_status:'activa',store_locations:[]}));
const visits=prospects.flatMap(p=>['2026-09-15','2026-09-29'].map((date,i)=>({id:'visit-'+p.id+'-'+i,local_id:'visit-'+p.id+'-'+i,seller_id:seller,store_id:p.store_id,status:'cerrada',arrival_at:date+'T19:00:00Z',departure_at:date+'T20:00:00Z'})));
const sales=prospects.flatMap(p=>['2026-09-01','2026-09-15','2026-09-29'].map((date,i)=>({id:'sale-'+p.id+'-'+i,local_id:'sale-'+p.id+'-'+i,seller_id:seller,store_id:p.store_id,visit_id:'buy-'+p.id+'-'+i,status:'cobrada',total:(16+i*4)*13,sold_at:date+'T20:00:00Z',sync_status:'synced'})));
const items=sales.map((s,i)=>({id:'item-'+s.id,local_id:'item-'+s.id,sale_id:s.id,quantity:16+(i%3)*4,unit_price:13,subtotal:s.total,sync_status:'synced'}));
const main=`import React from 'react';import {createRoot} from 'react-dom/client';import {BrowserRouter} from 'react-router-dom';import {ProspectorWorkspacePage} from '@/pages/ProspectorWorkspacePage';import {StoresPage} from '@/pages/StoresPage';import {offlineDb} from '@/lib/offline/db';import {setSyncIdentity} from '@/lib/offline/syncIdentity';import '@/styles/globals.css';setSyncIdentity('${seller}');await offlineDb.open();await offlineDb.prospects.bulkPut(${JSON.stringify([...prospects,{...prospects[0],id:'foreign',local_id:'foreign',commercial_name:'Tienda ajena',prospectist_user_id:'other'}])});await offlineDb.stores.bulkPut(${JSON.stringify(stores)});await offlineDb.visits.bulkPut(${JSON.stringify(visits)});await offlineDb.sales.bulkPut(${JSON.stringify(sales)});await offlineDb.saleItems.bulkPut(${JSON.stringify(items)});window.qaCalls=[];window.qaFail=true;window.qaDb=offlineDb;createRoot(document.getElementById('root')).render(<BrowserRouter>{location.search.includes('admin')?<StoresPage/>:<ProspectorWorkspacePage mode="dashboard"/>}</BrowserRouter>);`;
const server=await createServer({configFile:false,cacheDir:'outputs/prospect-review-qa/cache',optimizeDeps:{noDiscovery:true,include:['react','react-dom','react-dom/client','react/jsx-runtime','react/jsx-dev-runtime','react-router-dom','dexie','lucide-react']},resolve:{alias:{'@':path.resolve('src')}},server:{host:'127.0.0.1',port:0,watch:{ignored:['**/work/**','**/.npm-cache/**','**/outputs/**']}},plugins:[{name:'review-qa',enforce:'pre',transform(code,id){
 const file=id.replaceAll('\\','/').split('?')[0];
 if(file.endsWith('/src/main.tsx'))return main;
 if(file.endsWith('/src/app/providers/AuthProvider.tsx'))return `const value={roles:['Administrador'],primaryRole:'Prospector',user:{id:'${seller}',email:'Prueba'},currentOperator:{id:'${op}'},currentMembership:{operator_id:'${op}'},operatorContext:{memberships:[]}};export const useAuth=()=>value;`;
 if(file.endsWith('/src/lib/offline/syncProcessor.ts'))return `export const processSyncQueue=async()=>{};`;
 if(file.endsWith('/src/lib/supabase/client.ts'))return `const prospects=${JSON.stringify(prospects)},stores=${JSON.stringify(stores)};export const supabase={rpc:async(name,args)=>{if(name!=='decide_prospect_trial')return new Promise(()=>{});window.qaCalls.push(args);if(window.qaFail)return {error:{message:'QA: conexion interrumpida'}};const p=prospects.find(p=>p.id===args.p_prospect_id);return {data:{...p,trial_decision:args.p_decision,status:args.p_decision==='keep'?'CONSOLIDADO':'ESPERA_RUTA',trial_decided_at:new Date().toISOString()}};},from:table=>{const query=new Proxy({},{get(_,method){if(method==='then')return(resolve)=>location.search.includes('admin')?Promise.resolve({data:table==='stores'?stores:table==='prospects'?[{store_id:'store-a'}]:[],error:null}).then(resolve):new Promise(()=>{});return()=>query;}});return query;}};`;
 return null;
}}]});
let browser;
try{await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port;browser=await chromium.launch({headless:true,channel:'msedge',args:['--no-proxy-server']});await fs.mkdir('outputs/prospect-review-qa',{recursive:true});
 for(const width of [1440,390,320]){
  const context=await browser.newContext({viewport:{width,height:950}});await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());const page=await context.newPage(),errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});await page.clock.install({time:new Date('2026-10-20T20:00:00Z')});
  await page.goto(origin,{waitUntil:'domcontentloaded',timeout:120000});await page.getByRole('heading',{name:'Evaluacion de tiendas en prueba',exact:true}).waitFor({timeout:120000});
  assert.equal(await page.getByText('Tienda ajena',{exact:true}).count(),0);
  assert.equal(await page.getByText('20 piezas',{exact:true}).count(),2);assert.equal(await page.getByText('50%',{exact:true}).count(),2);
  await page.getByRole('button',{name:'Pasar a vendedor',exact:true}).first().click();await page.getByText('QA: conexion interrumpida',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Pasar a vendedor',exact:true}).count(),2);
  await page.evaluate(()=>window.qaFail=false);await page.getByRole('button',{name:'Pasar a vendedor',exact:true}).first().click();await page.getByText('Tienda enviada a administracion: Asignar a vendedor.',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Mantener en mi ruta',exact:true}).click();await page.getByText('Tienda incorporada a tu ruta del dia asignado.',{exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.qaCalls.map(c=>[c.p_prospect_id,c.p_decision])),[['a','seller'],['a','seller'],['b','keep']]);
  assert.equal(await page.evaluate(async()=>await window.qaDb.syncQueue.count()),0);
  await page.goto(origin+'/?admin',{waitUntil:'domcontentloaded'});await page.getByText('Asignar a vendedor',{exact:true}).waitFor();await page.getByRole('checkbox').check();
  assert.equal(await page.getByText('Tienda b',{exact:true}).count(),0);assert.equal(await page.getByText('Tienda a',{exact:true}).count(),1);
  await page.screenshot({path:`outputs/prospect-review-qa/${width}-pending.png`,fullPage:true});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert.deepEqual(errors,[]);await context.close();console.log(width+': real evaluation, honest metrics, failed/retried decisions, actor isolation and admin pending filter passed');
 }
}finally{await browser?.close();server.httpServer?.closeAllConnections();await server.close();}
