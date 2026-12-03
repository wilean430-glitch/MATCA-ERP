import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createServer} from './compiled-browser-fixture.mjs';
const require=createRequire(import.meta.url),{chromium}=require('C:/Users/Leonardo/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const seller='11111111-1111-4111-8111-111111111111',op='22222222-2222-4222-8222-222222222222',store='33333333-3333-4333-8333-333333333333',route='44444444-4444-4444-8444-444444444444';
const main=`import React from 'react';import {createRoot} from 'react-dom/client';import {MemoryRouter,Routes,Route} from 'react-router-dom';import {VisitPage} from '@/pages/VisitPage';import {offlineDb as db} from '@/lib/offline/db';import {setSyncIdentity} from '@/lib/offline/syncIdentity';import '@/styles/globals.css';import '@/styles/mobile-workspace.css';
setSyncIdentity('${seller}');await db.open();window.qaDb=db;window.qaMode=new URLSearchParams(location.search).get('case')||'normal';
if(!localStorage.getItem('seeded')){await db.stores.put({id:'${store}',local_id:'${store}',name:'Tienda de prueba local',owner_operator_id:'${op}'});await db.routeStops.put({id:'stop',local_id:'stop',route_id:'${route}',store_id:'${store}',sequence:1,is_active:true,stores:{id:'${store}',name:'Tienda de prueba local',owner_operator_id:'${op}'}});
if(['active-offline','pointer-error'].includes(window.qaMode)){await db.sellerJourneys.put({id:'journey',local_id:'journey',seller_id:'${seller}',operator_id:'${op}',route_id:'${route}',started_at:new Date(Date.now()-60000).toISOString(),status:'active'});await db.routeExecutions.put({id:'execution',local_id:'execution',seller_id:'${seller}',operator_id:'${op}',route_id:'${route}',started_at:new Date(Date.now()-30000).toISOString(),status:'active',current_store_id:null});}localStorage.setItem('seeded','1');}
if(window.qaMode==='pointer-error')db.routeExecutions.hook('updating',()=>{throw Error('QA pointer unavailable');});
createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={['/visits/${store}?routeId=${route}']}><Routes><Route path='/visits/:storeId' element={<VisitPage/>}/></Routes></MemoryRouter>);`;
const server=await createServer({cacheDir:'outputs/visit-start/browser-cache',resolve:{alias:{'@':path.resolve('src')}},plugins:[{name:'visit-start-test-only',enforce:'pre',transform(code,id){const file=id.replaceAll('\\','/').split('?')[0];
if(file.endsWith('/src/main.tsx'))return main;
if(file.endsWith('/src/app/providers/AuthProvider.tsx'))return `const value={user:{id:'${seller}'},profile:{display_name:'Cuenta de prueba'},primaryRole:'Prospector',currentOperator:{id:'${op}'},currentMembership:{operator_id:'${op}'},operatorContext:{memberships:[]}};export const useAuth=()=>value;`;
if(file.endsWith('/src/lib/offline/syncProcessor.ts'))return 'export const getIsSyncRunning=()=>false;export const processSyncQueue=async()=>({started:false,uploaded:0});export const startAutoSync=()=>()=>{};';
if(file.endsWith('/src/lib/gps/location.ts'))return 'export const getCurrentPosition=async()=>{await new Promise(r=>setTimeout(r,40));return null;};';
if(file.endsWith('/src/lib/supabase/client.ts'))return `export const supabase=new Proxy({},{get(){throw Error('QA forbids hosted data access')}});`;
if(file.endsWith('/src/features/routes/combinations/api.ts'))return `import Dexie from 'dexie';import {offlineDb as db} from '@/lib/offline/db';export const withCombinedTrialDates=async r=>r;export const readCombinationDay=async()=>null;export async function beginCombinationIfPresent(seller,operator,route){if(Dexie.currentTransaction)throw Error('Network inside local transaction');window.qaPrepCalls=(window.qaPrepCalls??0)+1;await new Promise(r=>setTimeout(r,80));if(window.qaMode==='network-error'&&!window.qaRetry)throw Error('Conéctate para confirmar la jornada. No se guardó la visita.');if(window.qaMode==='combined'){const row={id:'combined-journey',local_id:'combined-journey',seller_id:seller,operator_id:operator,route_id:route,started_at:new Date().toISOString(),status:'active'};await db.sellerJourneys.put(row);return row;}return null;}`;
return null;}}]});
let browser;const results=[];
try{await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port;browser=await chromium.launch({channel:'msedge',headless:true,args:['--no-proxy-server']});await fs.mkdir('outputs/visit-start',{recursive:true});
for(const mode of ['normal','combined','active-offline','pointer-error','network-error']){
const context=await browser.newContext({viewport:{width:390,height:844}}),page=await context.newPage(),errors=[],dialogs=[];
await context.addInitScript(()=>Object.defineProperty(navigator,'onLine',{get:()=>false}));await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());page.on('pageerror',e=>errors.push(e.message));page.on('dialog',async d=>{dialogs.push(d.message());await d.accept();});
await page.goto(origin+'/?case='+mode,{waitUntil:'domcontentloaded'});const start=page.getByRole('button',{name:'Ya llegue / Iniciar visita',exact:true});
try{await start.waitFor({timeout:20000});await start.evaluate(b=>{b.click();b.click();});
if(mode==='network-error'){await start.waitFor();await page.waitForFunction(()=>window.qaPrepCalls===1);await page.waitForTimeout(200);assert.equal(await page.evaluate(()=>window.qaDb.visits.count()),0);assert.equal(dialogs.length,1);await page.evaluate(()=>window.qaRetry=true);await start.click();}
await page.getByRole('heading',{name:'Que paso en esta visita?',exact:true}).waitFor({timeout:15000});assert.equal(await page.evaluate(()=>window.qaDb.visits.count()),1);assert.equal(await page.evaluate(()=>window.qaDb.sellerJourneys.count()),1);assert.equal(await page.evaluate(()=>window.qaPrepCalls??0),mode==='network-error'?2:['active-offline','pointer-error'].includes(mode)?0:1);assert.equal(await page.evaluate(()=>window.qaDb.syncQueue.where('entityName').equals('visit').count()),1);
if(mode==='pointer-error'){await page.getByRole('status').filter({hasText:'La visita ya está iniciada'}).waitFor();assert.equal(dialogs.length,0);}
await page.screenshot({path:'outputs/visit-start/'+mode+'.png',fullPage:true});await page.reload();await page.getByRole('heading',{name:'Que paso en esta visita?',exact:true}).waitFor({timeout:15000});assert.equal(await page.evaluate(()=>window.qaDb.visits.count()),1);assert.deepEqual(errors,[]);if(mode!=='network-error')assert.deepEqual(dialogs,[]);results.push({mode,passed:true,scope:'Actual VisitPage and real browser IndexedDB; double tap and reload; simulated connection'});console.log('PASS browser '+mode);
}catch(e){console.log(await page.locator('body').innerText());await page.screenshot({path:'outputs/visit-start/'+mode+'-failure.png',fullPage:true});throw e;}finally{await context.close();}}
await fs.writeFile('outputs/visit-start/browser-results.json',JSON.stringify(results,null,2));
}finally{await browser?.close();server.httpServer?.closeAllConnections();await server.close();}


