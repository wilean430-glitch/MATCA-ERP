import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createRouteCloseReview } from './fixtures/route-close-review.mjs';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.MATCA_PLAYWRIGHT_MODULE || 'C:/Users/Leonardo/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const server=await createRouteCloseReview();await server.listen();
const origin='http://127.0.0.1:'+server.httpServer.address().port;
await fs.mkdir('outputs/route-close-review',{recursive:true});
if(process.argv.includes('--serve')){console.log('LOCAL_REVIEW_URL='+origin+'/dia');await fs.writeFile('outputs/route-close-review/preview-url.txt',origin+'/dia');await new Promise(()=>{});}
const browser=await chromium.launch({channel:'msedge',headless:true,args:['--no-proxy-server']});
const results=[];
async function test(name,fn,width=390){
 const context=await browser.newContext({viewport:{width,height:900}}),page=await context.newPage(),errors=[],external=[];
 page.on('pageerror',e=>errors.push(e.message));
 await context.route('**/*',r=>{const u=new URL(r.request().url());if(u.origin===origin)return r.continue();if(u.hostname.endsWith('tile.openstreetmap.org'))return r.abort();external.push(u.origin+u.pathname);return r.abort();});
 await context.addInitScript(()=>{
  window.qaWatchers=new Map();let serial=0;
  Object.defineProperty(navigator,'geolocation',{value:{watchPosition(cb){window.qaWatchers.set(++serial,cb);return serial;},clearWatch(id){window.qaWatchers.delete(id);}}});
  Object.defineProperty(navigator,'onLine',{get:()=>!window.qaOffline});
  window.qaEmitNear=()=>{for(const cb of window.qaWatchers.values())cb({coords:{latitude:20.95,longitude:-89.65,accuracy:5}});};
 });
 try{await fn(page);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'no overflow '+width);results.push({name,width,passed:true});console.log('PASS '+name+' '+width);}finally{await context.close();}
}
async function openFinish(page,mode=''){
 await page.goto(origin+'/dia'+mode,{waitUntil:'networkidle'});
 assert.equal(await page.getByText(/Te quedan .* pendientes/).count(),0,'not shown on entry');
 await page.getByRole('button',{name:'Terminar jornada',exact:true}).click();
 await page.getByRole('heading',{name:'Te quedan 3 tiendas o prospectos pendientes',exact:true}).waitFor();
 return page.getByRole('dialog');
}
try{
 for(const width of [390,320,1440])await test('finish dialog, select date, back and no writes',async page=>{
  await page.goto(origin+'/ruta',{waitUntil:'networkidle'});await page.getByRole('heading',{name:'Recorrido del día',exact:true}).waitFor();
  assert.equal(await page.getByText('¿Qué tiendas dejamos para otro día?',{exact:true}).count(),0);
  await page.getByRole('link',{name:'Mi día / Terminar',exact:true}).click();
  assert.equal(await page.getByText(/Te quedan .* pendientes/).count(),0);
  await page.getByRole('button',{name:'Terminar jornada',exact:true}).click();await page.getByRole('heading',{name:/Te quedan 3 tiendas/}).waitFor();
  const dialog=page.getByRole('dialog');assert.equal(await dialog.getByRole('checkbox',{checked:true}).count(),3);
  await dialog.getByRole('button',{name:'Elegir fecha',exact:true}).click();await dialog.getByLabel('Fecha de regreso').fill('2026-12-13');
  assert(await dialog.getByRole('button',{name:'Enviar propuestas y cerrar jornada',exact:true}).isDisabled());
  const nextWorkday=dialog.getByRole('button',{name:/^(Mañana|Próximo día laborable)$/});
  await nextWorkday.click();
  assert.equal(await nextWorkday.getAttribute('aria-pressed'),'true');
  assert(!await dialog.getByRole('button',{name:'Enviar propuestas y cerrar jornada',exact:true}).isDisabled());
  await dialog.screenshot({path:'outputs/route-close-review/finish-'+width+'.png'});
  await dialog.getByRole('button',{name:'Volver y seguir visitando',exact:true}).click();assert.equal(await page.getByRole('dialog').count(),0);
  assert.equal(await page.evaluate(()=>window.qaSent.length+window.qaCloses),0);
 },width);
 await test('acknowledged proposals then one close, double-click safe',async page=>{
  const dialog=await openFinish(page);await page.evaluate(()=>window.qaSendDelay=70);
  await dialog.getByRole('button',{name:'Enviar propuestas y cerrar jornada',exact:true}).dblclick();
  await page.waitForFunction(()=>window.qaCloses===1);assert.equal(await page.evaluate(()=>window.qaSent.length),3);await page.waitForFunction(()=>!document.querySelector('[role=dialog]'));
 });
 await test('partial failure stays open and retries only missing proposal',async page=>{
  const dialog=await openFinish(page);await page.evaluate(()=>window.qaFailStore='trial');
  await dialog.getByRole('button',{name:'Enviar propuestas y cerrar jornada',exact:true}).click();
  await dialog.getByRole('status').filter({hasText:'faltan 1'}).waitFor();assert.equal(await page.evaluate(()=>window.qaCloses),0);assert.equal(await page.evaluate(()=>window.qaSent.length),2);
  await page.evaluate(()=>window.qaFailStore=null);await dialog.getByRole('button',{name:'Enviar propuestas y cerrar jornada',exact:true}).click();
  await page.waitForFunction(()=>window.qaCloses===1);assert.equal(await page.evaluate(()=>window.qaSent.length),3);
 });
 await test('offline explicit close keeps stores pending without pretending to send',async page=>{
  const dialog=await openFinish(page);await page.evaluate(()=>window.qaOffline=true);
  await dialog.getByRole('button',{name:'Enviar propuestas y cerrar jornada',exact:true}).click();await dialog.getByRole('status').filter({hasText:'Sin conexión'}).waitFor();
  assert.equal(await page.evaluate(()=>window.qaCloses+window.qaSent.length),0);
  await dialog.getByRole('button',{name:'Dejar pendientes sin fecha',exact:true}).click();await dialog.getByRole('button',{name:'Confirmar cierre de jornada',exact:true}).click();
  await page.waitForFunction(()=>window.qaCloses===1);assert.equal(await page.evaluate(()=>window.qaSent.length),0);
 });
 await test('zero pending skips questionnaire and existing close error stays visible',async page=>{
  await page.goto(origin+'/dia',{waitUntil:'networkidle'});await page.evaluate(()=>{window.qaVisits=window.qaStops.map(s=>({id:'v-'+s.store_id,store_id:s.store_id,seller_id:window.qaJourney.seller_id,operator_id:window.qaJourney.operator_id,status:'cerrada',final_outcome:'SIN_VENTA',created_at:window.qaJourney.started_at,arrival_at:window.qaJourney.started_at,departure_at:window.qaJourney.started_at}));window.qaCloseError=true;});
  await page.getByRole('button',{name:'Terminar jornada',exact:true}).click();const dialog=page.getByRole('dialog');await dialog.getByRole('button',{name:'Confirmar cierre de jornada',exact:true}).click();
  await dialog.getByRole('alert').filter({hasText:'visita actual en curso'}).waitFor();assert.equal(await dialog.getByRole('checkbox').count(),0);assert.equal(await page.evaluate(()=>window.qaSent.length),0);
 });
 for(const combined of [false,true])await test('GPS cannot navigate during calculation, draft, failed save; confirmation restores arrival '+combined,async page=>{
  await page.clock.install({time:new Date('2026-12-07T18:00:00Z')});
  await page.goto(origin+'/ruta'+(combined?'?combined=1':''),{waitUntil:'networkidle'});
  const recalc=page.getByRole('button',{name:'Recalcular pendientes',exact:true});await recalc.waitFor();
  await page.waitForFunction(()=>window.qaWatchers.size>0);await page.evaluate(()=>{window.qaEmitNear();window.qaRoadPaused=true;});
  await page.clock.fastForward(16000);
  await page.evaluate(()=>{[...document.querySelectorAll('button')].find(b=>b.textContent.includes('Recalcular pendientes')).click();window.qaEmitNear();});
  await page.waitForFunction(()=>Boolean(window.qaResolveRoad));assert(!page.url().includes('/visit/'),'queued GPS cannot steal the page');
  assert.equal(await page.evaluate(()=>window.qaPlanWrites),0);
  await page.evaluate(()=>{window.qaRoadPaused=false;window.qaResolveRoad();});
  const confirm=page.getByRole('button',{name:'Confirmar recorrido',exact:true});await confirm.waitFor();
  await page.evaluate(()=>window.qaEmitNear());assert(!page.url().includes('/visit/'));assert.equal(await page.evaluate(()=>window.qaPlanWrites),0);
  assert.deepEqual(await page.getByRole('list',{name:'Orden de visitas del día'}).locator('strong').allTextContents(),['Tienda Sur · ejemplo','Prospecto cercano · ejemplo','Tienda Norte · ejemplo']);
  await page.screenshot({path:'outputs/route-close-review/route-preview-'+combined+'.png',fullPage:true});
  await page.getByRole('button',{name:'Cancelar',exact:true}).click();assert.equal(await page.evaluate(()=>window.qaPlanWrites),0);
  await recalc.click();await confirm.waitFor();await page.evaluate(()=>window.qaConfirmError=true);await confirm.click();
  await page.getByRole('button',{name:'Volver al recorrido actual',exact:true}).waitFor();await page.evaluate(()=>window.qaEmitNear());assert(!page.url().includes('/visit/'));
  await page.evaluate(()=>window.qaConfirmError=false);await recalc.click();await confirm.waitFor();await confirm.click();
  await page.getByRole('status').filter({hasText:'Recorrido confirmado.'}).waitFor();await page.waitForFunction(()=>window.qaWatchers.size>0);
  assert.equal(await page.evaluate(()=>window.qaPlanWrites),1);
  // The new first store is Sur; put the fake GPS at its location.
  await page.evaluate(()=>{window.qaEmitNear=()=>{for(const cb of window.qaWatchers.values())cb({coords:{latitude:20.952,longitude:-89.648,accuracy:5}});};window.qaEmitNear();});
  await page.clock.fastForward(16000);await page.evaluate(()=>window.qaEmitNear());await page.getByRole('heading',{name:'Visita de ejemplo abierta',exact:true}).waitFor();
 });
 await fs.writeFile('outputs/route-close-review/browser-results.json',JSON.stringify({passed:true,results,realDataWrites:0,supabaseRequests:0},null,2));
}finally{await browser.close();server.httpServer.closeAllConnections();await server.close();}
