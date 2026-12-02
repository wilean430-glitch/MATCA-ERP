import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createServer} from 'vite';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.MATCA_PLAYWRIGHT_MODULE||'playwright');
let shared=null;const writes=[];
const main=`import React from 'react';import {createRoot} from 'react-dom/client';import {useDailyRoutePlan} from '@/features/routes/useDailyRoutePlan';import RoutePreviewMap from '@/features/routes/RoutePreviewMap';import '@/styles/globals.css';import '@/pages/routes-page.css';
const stops=[{id:'a',number:1,name:'Lejana',position:[20.9703,-89.6423]},{id:'b',number:2,name:'Cercana',position:[20.9621,-89.6359]}];
function App(){const p=useDailyRoutePlan('route','seller','operator','admin',stops);return <main style={{padding:16,maxWidth:900,margin:'auto'}}><h2>{p.preview?'Propuesta':p.active?'Compartido':'Fijo'}</h2><div style={{display:'flex',gap:8,flexWrap:'wrap'}}><button disabled={Boolean(p.busy)} onClick={p.propose}>Ordenar</button><button disabled={!p.preview||Boolean(p.busy)} onClick={()=>p.confirm()}>Confirmar</button><button disabled={p.busy==='saving'} onClick={p.cancel}>Descartar</button><button disabled={!p.active||Boolean(p.busy)} onClick={()=>p.confirm(true)}>Restablecer</button></div><p role='status'>{p.message}</p><ol>{p.stops.map(s=><li key={s.id}>{s.name}</li>)}</ol><RoutePreviewMap stops={p.stops} origin={p.origin}/></main>};createRoot(document.getElementById('root')).render(<App/>);`;
const service=`export async function readDailyRouteOrder(){return (await fetch('/qa-order')).json()};export async function saveDailyRouteOrder(input){const r=await fetch('/qa-order',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});if(!r.ok)throw Error('La ruta ya inicio');return r.json()}`;
const server=await createServer({configFile:false,cacheDir:'outputs/daily-route-qa/vite-cache',optimizeDeps:{noDiscovery:true,include:['react','react-dom','react-dom/client','react/jsx-runtime','react/jsx-dev-runtime','leaflet','react-leaflet']},resolve:{alias:{'@':path.resolve('src')}},server:{host:'127.0.0.1',port:0},plugins:[{name:'daily-order-qa',enforce:'pre',transform(code,id){const file=id.replaceAll('\\','/').split('?')[0];if(file.endsWith('/src/main.tsx'))return main;if(file.endsWith('/src/features/routes/dailyRouteOrders.ts'))return service;if(file.endsWith('/src/lib/offline/syncIdentity.ts'))return `export const getSyncIdentity=()=>({userId:'admin'});export const assertSyncIdentity=()=>{};`;return null;},configureServer(s){s.middlewares.use('/qa-order',async(req,res)=>{if(req.method==='POST'){let body='';for await(const chunk of req)body+=chunk;const input=JSON.parse(body);writes.push(input);shared={route_id:input.routeId,seller_id:input.sellerId,operator_id:input.operatorId,work_date:input.date,stop_ids:input.ids,enabled:input.enabled,revision:(shared?.revision??0)+1};}res.setHeader('content-type','application/json');res.end(JSON.stringify(shared));});}}]});
let browser;
try{
 await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port;
 browser=await chromium.launch({headless:true,channel:'msedge',args:['--no-proxy-server']});
 await fs.mkdir('outputs/daily-route-qa',{recursive:true});
 for(const [name,viewport]of [['desktop',{width:1440,height:1000}],['mobile',{width:390,height:844}]]){
  shared=null;writes.length=0;
  const context=await browser.newContext({viewport,permissions:['geolocation'],geolocation:{latitude:20.9621,longitude:-89.6359,accuracy:10}});
  await context.route('**/*',r=>new URL(r.request().url()).origin===origin||new URL(r.request().url()).hostname.endsWith('.tile.openstreetmap.org')?r.continue():r.abort());
  await context.addInitScript(()=>{window.gpsCalls=0;const get=navigator.geolocation.getCurrentPosition.bind(navigator.geolocation);navigator.geolocation.getCurrentPosition=(...args)=>{window.gpsCalls++;get(...args);};});
  const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(origin,{waitUntil:'domcontentloaded',timeout:120000});await page.getByRole('button',{name:'Ordenar',exact:true}).waitFor({timeout:120000});assert.equal(await page.evaluate(()=>window.gpsCalls),0,'no location before consent');
  await page.getByRole('button',{name:'Ordenar',exact:true}).click();await page.getByRole('heading',{name:'Propuesta',exact:true}).waitFor();
  assert.equal(await page.locator('li').first().innerText(),'Cercana');assert.equal(writes.length,0,'preview never writes');
  await page.getByRole('button',{name:'Descartar',exact:true}).click();assert.equal(await page.locator('li').first().innerText(),'Lejana');
  await page.getByRole('button',{name:'Ordenar',exact:true}).click();await page.getByRole('heading',{name:'Propuesta',exact:true}).waitFor();
  await page.screenshot({path:`outputs/daily-route-qa/${name}-proposal.png`,fullPage:true});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.getByRole('button',{name:'Confirmar',exact:true}).click();await page.getByRole('heading',{name:'Compartido',exact:true}).waitFor();
  assert.equal(writes.length,1);assert.ok(!/latitude|longitude|origin|accuracy/.test(JSON.stringify(writes)),'no GPS sent');
  const phone=await context.newPage();await phone.goto(origin,{waitUntil:'networkidle'});await phone.getByRole('heading',{name:'Compartido',exact:true}).waitFor();assert.equal(await phone.locator('li').first().innerText(),'Cercana','other screen receives server order');
  await phone.getByRole('button',{name:'Restablecer',exact:true}).click();await phone.getByRole('heading',{name:'Fijo',exact:true}).waitFor();assert.equal(await phone.locator('li').first().innerText(),'Lejana');
  await page.route('**/qa-order',r=>r.request().method()==='POST'?r.fulfill({status:409,body:'{}'}):r.continue());
  await page.getByRole('button',{name:'Ordenar',exact:true}).click();await page.getByRole('heading',{name:'Propuesta',exact:true}).waitFor();await page.getByRole('button',{name:'Confirmar',exact:true}).click();await page.getByText('La ruta ya inicio',{exact:true}).waitFor();assert.equal(await page.getByRole('heading',{name:'Propuesta',exact:true}).count(),1,'failed save stays unconfirmed');
  assert.deepEqual(errors,[]);console.log(name+': preview, sharing, reset and rejected save passed');await context.close();
 }
 const denied=await browser.newContext();await denied.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());await denied.addInitScript(()=>{navigator.geolocation.getCurrentPosition=(ok,fail)=>fail({code:1});});const page=await denied.newPage();await page.goto(origin,{waitUntil:'domcontentloaded',timeout:120000});await page.getByRole('button',{name:'Ordenar',exact:true}).waitFor({timeout:120000});await page.getByRole('button',{name:'Ordenar',exact:true}).click();await page.getByText('Permiso de ubicacion denegado. La ruta no cambio.',{exact:true}).waitFor();await denied.close();
 console.log('PASS: real daily-plan hook/map at desktop/mobile, explicit GPS, preview/discard, acknowledged sharing, second-screen read, reset, save failure and location denial. No production requests or records.');
}catch(error){console.error(error);throw error;}finally{await browser?.close();server.httpServer?.closeAllConnections();await server.close();}
