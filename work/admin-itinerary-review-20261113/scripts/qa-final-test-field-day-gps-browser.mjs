import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createServer} from './compiled-browser-fixture.mjs';
const require=createRequire(import.meta.url),{chromium}=require(process.env.MATCA_PLAYWRIGHT_MODULE||'playwright');
const seller='22222222-2222-4222-8222-222222222222',admin='11111111-1111-4111-8111-111111111111';
let location=null,reports=0,reportFailure=false;
const main=`import React from 'react';import {createRoot} from 'react-dom/client';import {MemoryRouter,Routes,Route} from 'react-router-dom';
import {FieldLocationSharing} from '@/components/feedback/FieldLocationSharing';import {OperationalMonitorPage} from '@/pages/OperationalMonitorPage';
import {setSyncIdentity} from '@/lib/offline/syncIdentity';import {offlineDb} from '@/lib/offline/db';import '@/styles/globals.css';
const phone=location.search.includes('phone=1');window.qaUser=phone?'${seller}':'${admin}';window.qaDb=offlineDb;setSyncIdentity(window.qaUser);
createRoot(document.getElementById('root')).render(phone?<main style={{maxWidth:450,margin:'auto',paddingTop:30}}><FieldLocationSharing userId={window.qaUser}/></main>:<MemoryRouter initialEntries={['/monitoreo']}><Routes><Route path='/monitoreo' element={<OperationalMonitorPage/>}/><Route path='/monitoreo/:workerId' element={<OperationalMonitorPage/>}/></Routes></MemoryRouter>);`;
const server=await createServer({cacheDir:'C:/Users/Leonardo/Documents/Codex/2026-06-01/quiero-dise-ar-la-arquitectura-y/outputs/final-optimization-review-20261108/test-field-day-gps-browser/gps-cache',resolve:{alias:{'@':path.resolve('C:/Users/Leonardo/Documents/Codex/2026-06-01/quiero-dise-ar-la-arquitectura-y/work/final-optimization-review-20261108/src')}},server:{host:'127.0.0.1',port:5192,strictPort:true},plugins:[{
 name:'two-device-gps-qa',enforce:'pre',configureServer(server){server.middlewares.use('/qa/rpc',async(req,res)=>{
  try{const chunks=[];for await(const chunk of req)chunks.push(chunk);const {name,args}=JSON.parse(Buffer.concat(chunks).toString());let data,error=null;
   if(name==='report_field_location'){
    reports++;assert.equal(args.p_user_id,seller);
    if(reportFailure){error={code:'57014',message:'QA interrupted report'};}else{
     if(!location||args.p_sequence>location.sequence){const now=new Date().toISOString();location={user_id:seller,device_id:args.p_device_id,sequence:args.p_sequence,state:args.p_state,
      latitude:args.p_latitude??null,longitude:args.p_longitude??null,accuracy_m:args.p_accuracy_m??null,received_at:now,located_at:args.p_state==='active'?new Date(Date.now()-args.p_fix_age_ms).toISOString():null};}
     data={protocol:1,accepted:true,userId:seller,deviceId:location.device_id,sequence:location.sequence,receivedAt:location.received_at};}
   }else if(name==='operational_monitor_live')data={protocol:1,complete:true,userId:admin,snapshotAt:new Date().toISOString(),workers:[{id:seller,name:'Cicero',roles:['Prospector']}],devices:[],rows:[],locations:location?[location]:[]};
   else if(name==='list_sync_device_health')data={protocol:1,userId:admin,serverNow:new Date().toISOString(),devices:[]};
   else throw Error('QA forbids business writes');
   res.setHeader('content-type','application/json');res.end(JSON.stringify({data,error}));
  }catch(e){res.statusCode=500;res.end(JSON.stringify({error:{message:e.message}}));}
 });},transform(code,id){const file=id.replaceAll('\\','/').split('?')[0];
  if(file.endsWith('/src/main.tsx'))return main;
  if(file.endsWith('/src/app/providers/AuthProvider.tsx'))return `export function useAuth(){return{user:{id:window.qaUser},roles:['Administrador']};}`;
  if(file.endsWith('/src/lib/supabase/client.ts'))return `export const supabase={rpc:async(name,args)=>(await fetch('/qa/rpc',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name,args})})).json()};`;
  return null;
 }}]});
let browser;
try{
 await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port;browser=await chromium.launch({headless:true,channel:'msedge',args:['--no-proxy-server']});
 const phone=await browser.newContext({viewport:{width:390,height:844},geolocation:{latitude:20.967,longitude:-89.61,accuracy:12},permissions:['geolocation']});
 const supervisor=await browser.newContext({viewport:{width:1280,height:900}});
 const allow=r=>{const url=new URL(r.request().url());return url.origin===origin?r.continue():r.abort();};
 await phone.route('**/*',allow);await supervisor.route('**/*',allow);
 const p=await phone.newPage(),m=await supervisor.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));m.on('pageerror',e=>errors.push(e.message));
 await p.goto(origin+'/?phone=1',{waitUntil:'domcontentloaded',timeout:60000});await p.getByRole('switch').waitFor();await p.getByText('Ubicacion desactivada',{exact:true}).waitFor();
 assert.equal(location?.latitude??null,null);await p.getByRole('switch').check();await p.getByText('Compartiendo ubicacion',{exact:true}).waitFor({timeout:30000});assert.equal(location.latitude,20.967);
 await m.goto(origin,{waitUntil:'domcontentloaded',timeout:60000});await m.getByText('Ubicacion reciente',{exact:true}).waitFor();await m.locator('.leaflet-tooltip').filter({hasText:'Cicero'}).waitFor();
 const dir=path.resolve('C:/Users/Leonardo/Documents/Codex/2026-06-01/quiero-dise-ar-la-arquitectura-y/outputs/final-optimization-review-20261108/test-field-day-gps-browser/gps');await fs.mkdir(dir,{recursive:true});
 for(const[name,width,height]of[['desktop-team',1280,900],['mobile-team',390,844],['narrow-team',360,800]]){
  await m.setViewportSize({width,height});await m.waitForTimeout(200);assert.ok(await m.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'no page overflow');
  await m.screenshot({path:path.join(dir,name+'.png'),fullPage:true});}
 await m.getByRole('link',{name:'Cicero',exact:true}).click();await m.getByRole('heading',{name:'Cicero',exact:true}).waitFor();await m.getByText('Ubicacion reciente',{exact:true}).waitFor();
 await m.waitForFunction(()=>[...document.querySelectorAll('.leaflet-interactive')].every(node=>node.getBoundingClientRect().width<30));
 assert.ok(await m.locator('[role=tab]').evaluateAll(nodes=>nodes.every(node=>node.scrollWidth<=node.clientWidth+1)),'all mobile tab text must fit');
 await m.screenshot({path:path.join(dir,'mobile-profile.png'),fullPage:true});
 await phone.setOffline(true);await p.getByText('Sin internet · ubicacion sin enviar',{exact:true}).waitFor();const count=reports;await p.waitForTimeout(250);assert.equal(reports,count);
 location={...location,located_at:new Date(Date.now()-91000).toISOString()};await m.getByRole('button',{name:'Actualizar monitoreo',exact:true}).click();await m.getByText('Ubicacion atrasada',{exact:true}).waitFor();
 await phone.setGeolocation({latitude:20.97,longitude:-89.612,accuracy:18});await phone.setOffline(false);await p.getByText('Compartiendo ubicacion',{exact:true}).waitFor();
 assert.equal(location.latitude,20.97);await m.getByRole('button',{name:'Actualizar monitoreo',exact:true}).click();await m.getByText('Ubicacion reciente',{exact:true}).waitFor();
 reportFailure=true;await p.evaluate(()=>window.dispatchEvent(new CustomEvent('field-location-preference')));await p.getByText('Ubicacion pendiente de confirmar',{exact:true}).waitFor();reportFailure=false;
 await p.getByRole('switch').uncheck();await p.getByText('Ubicacion desactivada',{exact:true}).waitFor();await p.waitForTimeout(300);assert.equal(location.state,'paused');assert.equal(location.latitude,null);
 await m.getByRole('button',{name:'Actualizar monitoreo',exact:true}).click();await m.getByText('Ubicacion pausada',{exact:true}).waitFor();assert.equal(await m.locator('.leaflet-interactive').count(),0,'pause removes old point');
 const metadata=await p.evaluate(()=>window.qaDb.syncMetadata.toArray());assert.equal(JSON.stringify(metadata).includes('latitude'),false);assert.equal(JSON.stringify(metadata).includes('20.97'),false);
 await p.screenshot({path:path.join(dir,'phone-consent.png'),fullPage:true});assert.deepEqual(errors,[]);
 console.log('PASS: two isolated Edge devices, actual browser GPS permission/capture, simulated GPS and local-only map markers, visible consent, fresh/stale points, offline/reconnect new fix, interrupted report, pause erases marker, mobile/desktop framing and no persisted GPS/business mutations.');
}finally{await browser?.close();await server.close();}
