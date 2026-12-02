import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createServer} from 'vite';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.MATCA_PLAYWRIGHT_MODULE||'playwright');
const user='11111111-1111-4111-8111-111111111111';
const main=`import React from 'react';import {createRoot} from 'react-dom/client';
 import {DeviceHealthMonitor} from '@/components/feedback/DeviceHealthMonitor';
 import {LocalDeviceHealth} from '@/components/feedback/LocalDeviceHealth';
 import {setSyncIdentity} from '@/lib/offline/syncIdentity';
 import {startDeviceTelemetry,recordSyncCycle} from '@/lib/offline/deviceTelemetry';
 import '@/styles/globals.css';setSyncIdentity('${user}');
 recordSyncCycle('${user}',{id:crypto.randomUUID(),state:'success',durationMs:1234});
 startDeviceTelemetry('${user}');
 createRoot(document.getElementById('root')).render(React.createElement('main',{style:{padding:20,maxWidth:1200,margin:'auto'}},React.createElement(DeviceHealthMonitor),React.createElement(LocalDeviceHealth,{userId:'${user}'})));`;
const server=await createServer({server:{host:'127.0.0.1',port:5190,strictPort:true},plugins:[{name:'device-health-qa',enforce:'pre',transform(code,id){
 const file=id.replaceAll('\\','/').split('?')[0];
 if(file.endsWith('/src/main.tsx'))return main;
 if(file.endsWith('/src/app/providers/AuthProvider.tsx'))return `export function useAuth(){return {user:{id:'${user}'},roles:['Administrador']};}export function AuthProvider({children}){return children;}`;
 if(file.endsWith('/src/lib/supabase/client.ts'))return `export const supabase={rpc:async(name,args)=>{
 if(name==='report_sync_health'){window.qaReports=(window.qaReports||[]).concat([args]);return {error:null,data:{protocol:1,userId:args.p_user_id,deviceId:args.p_device_id,sequence:args.p_sequence,receivedAt:new Date().toISOString()}};}
 if(name!=='list_sync_device_health')throw Error('QA rejects business requests');
 window.qaLists=(window.qaLists||0)+1;
 if(window.qaFail)return {error:{message:'Consulta interrumpida'},data:null};
 const now=Date.now()+3*3600000;
 const status={protocol:1,release:'2026.10.15-sync.telemetry.5',platform:'android',visibility:'visible',online:true,pending:0,syncing:0,waiting:0,errors:0,unknown_owner:0,oldest_pending_at:null,last_download_at:new Date(now-30000).toISOString(),storage_persistent:true,storage_warning:false,cycle_id:'22222222-2222-4222-8222-222222222222',cycle_state:'success',cycle_duration_ms:1234,error_categories:[]};
 const make=(id,name,ago,patch={})=>({user_id:id,device_id:id,sequence:1,display_name:name,received_at:new Date(now-ago).toISOString(),last_attempt_at:null,last_success_at:new Date(now-30000).toISOString(),status:{...status,...patch}});
 return {error:null,data:{protocol:1,userId:'${user}',serverNow:new Date(now).toISOString(),devices:window.qaRevoked?[]:[make('a','Cicero',1000),make('b','Prospectista con nombre largo para probar el ajuste en celulares',300000),make('c','Vendedor con avisos',1000,{errors:2,waiting:3,error_categories:['network','dependency']})]}};
 },from:()=>{throw Error('QA rejects business requests')}};`;
 return null;
}}]});
let browser;
try{
 await server.listen();const origin='http://127.0.0.1:5190';
 browser=await chromium.launch({headless:true,channel:'msedge',args:['--no-proxy-server']});
 const context=await browser.newContext({viewport:{width:390,height:844}});
 await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
 const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin,{waitUntil:'domcontentloaded',timeout:60000});
 await page.getByText('Cicero',{exact:true}).waitFor();
 await page.getByText('Al día',{exact:true}).waitFor();
 await page.getByText('Sin señal reciente',{exact:true}).waitFor();
 await page.getByText('Requiere revisión',{exact:true}).waitFor();
 await page.waitForFunction(()=>window.qaReports?.length===1);
 assert.equal(await page.evaluate(()=>JSON.stringify(window.qaReports).includes('access_token')),false);
 const screenshotDir=path.resolve('backups/device-health-browser-qa');await fs.mkdir(screenshotDir,{recursive:true});
 for(const[name,width,height]of[['mobile',390,844],['narrow',360,800],['desktop',1280,900]]){
  await page.setViewportSize({width,height});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'device rows must fit viewport');
  assert.ok(await page.evaluate(()=>[...document.querySelectorAll('.device-health-list > li > *')].every(e=>e.scrollWidth<=e.clientWidth+1)),'text fits device rows');
  await page.screenshot({path:path.join(screenshotDir,name+'.png'),fullPage:true});
 }
 await page.getByLabel('Buscar usuario o equipo').fill('Cicero');assert.equal(await page.locator('.device-health-list > li').count(),1);
 await page.getByLabel('Buscar usuario o equipo').fill('');
 await page.evaluate(()=>{window.qaFail=true;});await page.getByRole('button',{name:'Actualizar dispositivos'}).click();
 await page.getByRole('alert').filter({hasText:'Consulta interrumpida'}).waitFor();assert.equal(await page.locator('.device-health-list > li').count(),3);
 await page.evaluate(()=>{window.qaFail=false;window.qaRevoked=true;});await page.getByRole('button',{name:'Actualizar dispositivos'}).click();
 await page.getByText('Todavía no hay equipos con reportes visibles para esta cuenta.',{exact:true}).waitFor();
 assert.equal(await page.locator('.device-health-list > li').count(),0);
 assert.deepEqual(errors,[]);
 console.log('PASS: mobile/narrow/desktop telemetry UI, server-clock freshness, honest stale label, search, manual refresh, failure retention, revocation and isolated real reporter; no production requests.');
}finally{await browser?.close();await server.close();}
