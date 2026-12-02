import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createServer} from './compiled-browser-fixture.mjs';
const require=createRequire(import.meta.url);
const {chromium}=require('C:/Users/Leonardo/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const seller='11111111-1111-4111-8111-111111111111',op='22222222-2222-4222-8222-222222222222',store='33333333-3333-4333-8333-333333333333',visit='44444444-4444-4444-8444-444444444444';
const p='55555555-5555-4555-8555-555555555555',q='66666666-6666-4666-8666-666666666666',change='77777777-7777-4777-8777-777777777777';
const main=`import React from 'react';import {createRoot} from 'react-dom/client';import {MemoryRouter,Routes,Route} from 'react-router-dom';import {VisitPage} from '@/pages/VisitPage';import {offlineDb as db} from '@/lib/offline/db';import {setSyncIdentity} from '@/lib/offline/syncIdentity';import '@/styles/globals.css';import '@/styles/mobile-workspace.css';
setSyncIdentity('${seller}');await db.open();window.qaDb=db;
if(!localStorage.getItem('seeded')){
 await db.stores.bulkPut([{id:'${store}',local_id:'${store}',name:'Tienda Solo Cambios',owner_operator_id:'${op}'},{id:'next',local_id:'next',name:'Siguiente tienda QA',owner_operator_id:'${op}'}]);
 await db.products.bulkPut([{id:'${p}',local_id:'${p}',name:'Papa Natural',owner_operator_id:'${op}',is_sellable:true,is_active:true,sale_price:13},{id:'${q}',local_id:'${q}',name:'Papa Queso',owner_operator_id:'${op}',is_sellable:true,is_active:true,sale_price:13}]);
 await db.inventory.bulkPut([{local_id:'p-stock',product_id:'${p}',seller_id:'${seller}',quantity:10},{local_id:'q-stock',product_id:'${q}',seller_id:'${seller}',quantity:10}]);
 await db.visits.put({id:'${visit}',local_id:'${visit}',seller_id:'${seller}',operator_id:'${op}',store_id:'${store}',route_id:'route',status:'en_curso',domain_state:'EN_PRIMER_INTENTO',arrival_at:'2026-10-21T18:00:00Z',created_at:'2026-10-21T18:00:00Z'});
 await db.sellerJourneys.put({id:'journey',local_id:'journey',seller_id:'${seller}',operator_id:'${op}',route_id:'route',started_at:'2026-10-21T17:00:00Z',status:'active'});
 await db.changes.put({id:'${change}',local_id:'${change}',seller_id:'${seller}',store_id:'${store}',visit_id:'${visit}',change_type:'PRODUCTO_VENCIDO'});
 await db.changeItems.bulkPut([{id:'r',local_id:'r',change_id:'${change}',product_id:'${p}',direction:'received',quantity:2},{id:'d',local_id:'d',change_id:'${change}',product_id:'${q}',direction:'delivered',quantity:2}]);
 await db.routeStops.bulkPut([{id:'stop',local_id:'stop',route_id:'route',store_id:'${store}',sequence:1,is_active:true,stores:{id:'${store}',name:'Tienda Solo Cambios',owner_operator_id:'${op}'}},{id:'next-stop',local_id:'next-stop',route_id:'route',store_id:'next',sequence:2,is_active:true,stores:{id:'next',name:'Siguiente tienda QA',owner_operator_id:'${op}'}}]);
 localStorage.setItem('seeded','1');}
createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={['/visits/${store}?routeId=route']}><Routes><Route path='/visits/:storeId' element={<VisitPage/>}/></Routes></MemoryRouter>);`;
const server=await createServer({configFile:false,cacheDir:'C:/Users/Leonardo/Documents/Codex/2026-06-01/quiero-dise-ar-la-arquitectura-y/outputs/final-optimization-review-20261108/test-field-day-changes-browser/changes/cache',optimizeDeps:{noDiscovery:true,include:['react','react-dom','react-dom/client','react/jsx-runtime','react/jsx-dev-runtime','react-router-dom','lucide-react','dexie']},resolve:{alias:{'@':path.resolve('C:/Users/Leonardo/Documents/Codex/2026-06-01/quiero-dise-ar-la-arquitectura-y/work/final-optimization-review-20261108/src')}},server:{host:'127.0.0.1',port:0,watch:{ignored:['**/work/**','**/outputs/**','**/backups/**','**/.npm-cache/**']}},plugins:[{name:'changes-only-qa',enforce:'pre',transform(code,id){
 const file=id.replaceAll('\\','/').split('?')[0];
 if(file.endsWith('/src/main.tsx'))return main;
 if(file.endsWith('/src/features/printing/services/browser-print.service.ts'))return `export const openPrintPreview=()=>{};export const printHtmlDocument=async()=>{window.qaPrints=(window.qaPrints??0)+1;return {ok:!window.qaPrintFail,reason:'QA printer unavailable'};};`;
 if(file.endsWith('/src/app/providers/AuthProvider.tsx'))return `const value={user:{id:'${seller}'},profile:{display_name:'Cicero QA'},primaryRole:'Prospector',currentOperator:{id:'${op}'},currentMembership:{operator_id:'${op}'},operatorContext:{memberships:[]}};export const useAuth=()=>value;`;
 if(file.endsWith('/src/lib/offline/syncProcessor.ts'))return 'export const getIsSyncRunning=()=>false;export const processSyncQueue=async()=>({started:false,uploaded:0});export const startAutoSync=()=>()=>{};';
 if(file.endsWith('/src/lib/gps/location.ts'))return 'export const getCurrentPosition=async()=>null;';
 if(file.endsWith('/src/lib/supabase/client.ts'))return `export const supabase=new Proxy({},{get(){throw Error('QA forbids external data access')}});`;
 return null;
}}]});
let browser;
try{
 await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port;
 browser=await chromium.launch({headless:true,channel:'msedge',args:['--no-proxy-server']});await fs.mkdir('C:/Users/Leonardo/Documents/Codex/2026-06-01/quiero-dise-ar-la-arquitectura-y/outputs/final-optimization-review-20261108/test-field-day-changes-browser/changes',{recursive:true});
 for(const width of [390,320,1440]){
  const context=await browser.newContext({viewport:{width,height:950}}),page=await context.newPage(),errors=[];
  await context.addInitScript(()=>Object.defineProperty(navigator,'onLine',{get:()=>false}));
  await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  page.on('pageerror',e=>{errors.push(e.message);console.log('PAGE ERROR:',e.message);});page.on('console',m=>{if(m.type()==='error')console.log('CONSOLE:',m.text());});page.on('dialog',async d=>{if(!d.message().includes('Remisión de cambios enviada')&&!d.message().includes('No se pudo enviar la remisión'))errors.push('Unexpected dialog: '+d.message());await d.dismiss();});
  await page.clock.install({time:new Date('2026-10-21T18:10:00Z')});
  await page.goto(origin,{waitUntil:'domcontentloaded',timeout:120000});
  try {await page.getByRole('button',{name:'Registrar venta o cambios',exact:true}).click({timeout:30000});}
  catch(error){await page.screenshot({path:`C:/Users/Leonardo/Documents/Codex/2026-06-01/quiero-dise-ar-la-arquitectura-y/outputs/final-optimization-review-20261108/test-field-day-changes-browser/changes/${width}-failure.png`,fullPage:true});console.log('BODY:',await page.locator('body').innerText());throw error;}
  await page.getByRole('button',{name:'Imprimir remisión de cambios',exact:true}).waitFor();
  await page.screenshot({path:`C:/Users/Leonardo/Documents/Codex/2026-06-01/quiero-dise-ar-la-arquitectura-y/outputs/final-optimization-review-20261108/test-field-day-changes-browser/changes/${width}-choices.png`,fullPage:true});
  await page.evaluate(()=>{window.qaPrintFail=true;});
  await page.getByRole('button',{name:'Imprimir remisión de cambios',exact:true}).click();
  assert.equal(await page.evaluate(id=>window.qaDb.visits.toArray().then(rows=>rows.find(r=>r.store_id===id).status),store),'en_curso');
  assert.equal(await page.evaluate(()=>window.qaDb.inventory.get('q-stock').then(r=>r.quantity)),10,'failed printing cannot apply changes');
  await page.evaluate(()=>{window.qaPrintFail=false;});
  await page.getByRole('button',{name:'Imprimir remisión de cambios',exact:true}).click();
  assert.equal(await page.evaluate(id=>window.qaDb.visits.toArray().then(rows=>rows.find(r=>r.store_id===id).status),store),'en_curso','printing must not close the visit');
  assert.equal(await page.evaluate(()=>window.qaPrints),2);
  await page.getByRole('button',{name:'Finalizar solo cambios',exact:true}).click();
  await page.getByRole('heading',{name:'SOLO CAMBIOS',exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.qaDb.sales.count()),0);assert.equal(await page.evaluate(()=>window.qaDb.payments.count()),0);
  assert.equal(await page.evaluate(()=>window.qaDb.inventory.get('q-stock').then(r=>r.quantity)),8);
  assert.equal(await page.evaluate(()=>window.qaDb.inventory.get('p-stock').then(r=>r.quantity)),10);
  assert.ok((await page.locator('body').innerText()).includes('Siguiente tienda QA'));
  await page.getByRole('button',{name:'Imprimir comprobante de cambios',exact:true}).waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'no horizontal overflow');
  await page.screenshot({path:`C:/Users/Leonardo/Documents/Codex/2026-06-01/quiero-dise-ar-la-arquitectura-y/outputs/final-optimization-review-20261108/test-field-day-changes-browser/changes/${width}-completed.png`,fullPage:true});
  await page.reload({waitUntil:'domcontentloaded'});await page.getByRole('button',{name:'Imprimir comprobante de cambios',exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.qaDb.inventory.get('q-stock').then(r=>r.quantity)),8,'restart does not repeat stock debit');
  assert.deepEqual(errors,[]);await context.close();console.log(width+': real offline visit page closes changes-only, advances, preserves stock once, receipt and restart; no sale/payment/overflow');
 }
}finally{await browser?.close();server.httpServer?.closeAllConnections();await server.close();}
