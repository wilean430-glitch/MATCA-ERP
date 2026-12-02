import {installRoadApi} from './road-route-browser-fixture.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createServer } from './compiled-browser-fixture.mjs';
const require=createRequire(import.meta.url);
const {chromium}=require('C:/Users/Leonardo/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const seller='11111111-1111-4111-8111-111111111111',operator='22222222-2222-4222-8222-222222222222';
const main=`import React,{useState,useEffect} from 'react';import {createRoot} from 'react-dom/client';
import {ProspectorDayMap} from '@/features/prospector/ProspectorDayMap';import {applyItinerary} from '@/features/prospector/itineraryModel';
import {readProspectorItinerary} from '@/features/prospector/itineraryRepository';import {setSyncIdentity} from '@/lib/offline/syncIdentity';import {offlineDb} from '@/lib/offline/db';
import '@/styles/globals.css';setSyncIdentity('${seller}');window.qaDb=offlineDb;await offlineDb.open();
const stop=(id,x,kind='route')=>({id,store_id:id,route_id:'route',is_active:true,stop_kind:kind,stores:{id,name:id,code:id,store_locations:x===null?[]:[{id:'gps',latitude:20.9,longitude:x,is_primary:true}]}});
const raw=[stop('Terminada',-89.65),stop('Lejana',-89.649),stop('Prospecto cercano',-89.648,'prospect'),stop('Cercana',-89.64),stop('Fijada',-89.59),stop('Sin GPS',null),stop('Prospecto lejano',-89.57,'prospect')].map((s,i)=>({...s,sequence:i+1}));
function App(){const[stops,setStops]=useState(raw),[visits,setVisits]=useState([]),[started,setStarted]=useState(false);
 window.qaMetadata=()=>{setStops(rows=>rows.map(row=>({...row,updated_offline_at:Date.now(),stores:{...row.stores,name:row.stores.name}})));setVisits(rows=>rows.map(row=>({...row,sync_status:'synced',updated_offline_at:Date.now()})));};
 window.qaStart=()=>{setStarted(true);setVisits([{id:'visit',store_id:stops[0].store_id,status:window.qaRoadWaiting?'en_curso':'cerrada',seller_id:'${seller}',created_at:'2026-10-21T16:00:00Z'}]);};
 useEffect(()=>{readProspectorItinerary('route','${seller}','2026-10-21',false).then(p=>setStops(applyItinerary(raw,p)));},[]);
 return <main style={{maxWidth:920,margin:'0 auto',padding:16}}><h2>Ruta de hoy</h2><strong data-testid='next'>{stops.find(s=>!visits.some(v=>v.store_id===s.store_id))?.store_id}</strong>
 <ProspectorDayMap stops={stops} visits={visits} workDate='2026-10-21' routeId='route' sellerId='${seller}' operatorId='${operator}' started={started} onConfirmed={setStops}/></main>;}
createRoot(document.getElementById('root')).render(<App/>);`;
const server=await createServer({configFile:false,cacheDir:'outputs/itinerary-qa/cache',optimizeDeps:{noDiscovery:true,include:['react','react-dom','react-dom/client','react/jsx-runtime','react/jsx-dev-runtime','react-leaflet','leaflet','lucide-react','dexie']},resolve:{alias:{'@':path.resolve('work/road-recovery-20261117/src')}},server:{host:'127.0.0.1',port:0,watch:{ignored:['**/work/**','**/outputs/**','**/backups/**','**/.npm-cache/**']}},plugins:[{name:'itinerary-qa',enforce:'pre',transform(code,id){const file=id.replaceAll('\\','/').split('?')[0];
 if(file.endsWith('/src/main.tsx'))return main;
 if(file.endsWith('/src/lib/gps/location.ts'))return `export const getCurrentPosition=async()=>{if(window.qaGpsDenied)throw {code:1};return {latitude:20.9,longitude:-89.65,accuracy:10};};`;
 if(file.endsWith('/src/lib/supabase/client.ts'))return `export const supabase={auth:{getSession:async()=>({data:{session:{access_token:'qa.token',user:{id:'${seller}'}}},error:null})},from(table){let payload;const query={select:()=>query,eq:()=>query,maybeSingle:()=>query,single:()=>query,insert:p=>{payload=p;return query;},update:p=>{payload=p;return query;},then(resolve,reject){return Promise.resolve().then(()=>{
 if(table==='prospector_route_controls' && window.qaControlFail)throw Error('QA permission service unavailable');
 if(table==='prospector_route_controls')return {data:{route_id:'route',seller_id:'${seller}',operator_id:'${operator}',can_optimize:!window.qaDenied,pinned_store_ids:['Fijada']},error:null};
 let saved=JSON.parse(localStorage.getItem('qaPlan')??'null');if(payload){if(window.qaDenied)return {data:null,error:{code:'42501',message:'Permiso revocado'}};saved={...payload,revision:(saved?.revision??0)+1};localStorage.setItem('qaPlan',JSON.stringify(saved));window.qaWrites=(window.qaWrites??0)+1;}return {data:saved,error:null};}).then(resolve,reject);}};return query;}};`;
 return null;
 }}]});
let browser;
try{
 await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port;
 browser=await chromium.launch({headless:true,channel:'msedge',args:['--no-proxy-server']});await fs.mkdir('outputs/itinerary-qa',{recursive:true});
 for(const width of [390,320,1440]){
  const context=await browser.newContext({viewport:{width,height:950}}),page=await context.newPage(),errors=[];
  await context.addInitScript(()=>{Object.defineProperty(navigator,'geolocation',{value:{}});Object.defineProperty(navigator,'onLine',{get:()=>!window.qaOffline});});
  await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  await installRoadApi(page,{'Terminada':[20.9,-89.65],'Lejana':[20.9,-89.649],'Cercana':[20.9,-89.64],'Fijada':[20.9,-89.59],'Sin GPS':null,'Prospecto lejano':[20.9,-89.57],'Prospecto cercano':[20.9,-89.648]},['Terminada','Prospecto cercano','Cercana','Lejana','Fijada','Sin GPS','Prospecto lejano']);
  page.on('pageerror',e=>errors.push(e.message));await page.clock.install({time:new Date('2026-10-21T18:10:00Z')});
  await page.addInitScript(()=>{window.qaControlFail=true;});await page.goto(origin,{waitUntil:'domcontentloaded',timeout:120000});
  const retry=page.getByRole('button',{name:'Reintentar recorrido',exact:true});await retry.waitFor();assert.equal(await retry.isEnabled(),true,'permission read failure must remain retryable');await page.getByRole('status').filter({hasText:'No se pudo consultar el permiso del recorrido'}).waitFor();await page.evaluate(()=>{window.qaControlFail=false;});await retry.click();await page.getByRole('button',{name:'Confirmar recorrido',exact:true}).waitFor();await page.getByRole('button',{name:'Cancelar',exact:true}).click();
  const optimize=page.getByRole('button',{name:'Optimizar recorrido',exact:true});await optimize.waitFor({timeout:60000});
  await page.evaluate(()=>{window.qaRoadPaused=true;});
  await optimize.click();await page.waitForFunction(()=>window.qaRoadWaiting);
  await page.evaluate(()=>{window.qaMetadata();window.qaRoadPaused=false;});
  await page.getByRole('button',{name:'Confirmar recorrido',exact:true}).waitFor();
  assert.ok(await page.locator('.leaflet-overlay-pane path[stroke="#2563eb"]').count()>0,'blue road polyline must render');
  await page.evaluate(()=>window.qaMetadata());
  await page.getByRole('button',{name:'Confirmar recorrido',exact:true}).waitFor();
  assert.equal(await page.getByTestId('next').innerText(),'Terminada','preview must not change live next store');
  assert.equal(await page.evaluate(()=>window.qaWrites??0),0);
  const names=await page.getByRole('list',{name:'Orden de visitas del día'}).locator('strong').allTextContents();
  assert.deepEqual(names,['Terminada','Prospecto cercano','Cercana','Lejana','Fijada','Sin GPS','Prospecto lejano']);
  await page.screenshot({path:'outputs/itinerary-qa/'+width+'-preview.png',fullPage:true});
  await page.getByRole('button',{name:'Cancelar',exact:true}).click();assert.equal(await page.evaluate(()=>window.qaWrites??0),0);
  await optimize.click();await page.getByRole('button',{name:'Confirmar recorrido',exact:true}).click();
  await page.getByRole('status').filter({hasText:'Recorrido confirmado.'}).waitFor();assert.equal(await page.evaluate(()=>window.qaWrites),1);
  await page.reload();await retry.waitFor();await page.evaluate(()=>{window.qaControlFail=false;});await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await optimize.waitFor();assert.deepEqual(await page.getByRole('list',{name:'Orden de visitas del día'}).locator('strong').allTextContents(),names);
  await page.evaluate(()=>window.qaStart());const recalc=page.getByRole('button',{name:'Recalcular pendientes',exact:true});await recalc.waitFor();
  assert.equal(await page.getByTestId('next').innerText(),'Prospecto cercano');
  await page.evaluate(()=>{window.qaRoadPaused=true;window.qaRoadWaiting=false;});await recalc.click();await page.waitForFunction(()=>window.qaRoadWaiting);
  await page.evaluate(()=>window.qaStart());
  await page.getByRole('status').filter({hasText:'Las paradas o visitas cambiaron'}).waitFor();
  await page.evaluate(()=>{window.qaRoadPaused=false;});await page.waitForTimeout(100);
  assert.equal(await page.getByRole('button',{name:'Confirmar recorrido',exact:true}).count(),0,'real visit change must invalidate proposal');
  await page.evaluate(()=>{window.qaRoadError=true;});await recalc.click();await page.getByRole('status').filter({hasText:'Servicio de calles no disponible'}).waitFor();assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('qaPlan')).revision),1);assert.equal(await page.getByRole('button',{name:'Confirmar recorrido',exact:true}).count(),0);await page.evaluate(()=>{window.qaRoadError=false;window.qaGpsDenied=true;});await recalc.click();await page.getByRole('status').filter({hasText:'Permiso de ubicacion denegado'}).waitFor();
  await page.evaluate(()=>{window.qaGpsDenied=false;window.qaDenied=true;});await recalc.click();await page.getByRole('status').filter({hasText:'Administracion desactivo'}).waitFor();
  assert.equal(await recalc.isDisabled(),true);assert.equal(await page.evaluate(()=>window.qaDb.syncQueue.count()),0);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'no horizontal overflow');
  await page.screenshot({path:'outputs/itinerary-qa/'+width+'-confirmed.png',fullPage:true});assert.deepEqual(errors,[]);
  await context.close();console.log(width+': preview/cancel/confirm, pin, groups, persisted order, active route, GPS denial, permission revoke and no overflow');
 }
}finally{await browser?.close();server.httpServer?.closeAllConnections();await server.close();}
