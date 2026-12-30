import assert from 'node:assert/strict';import fs from 'node:fs/promises';import {createRequire} from 'node:module';
import {createVisitLifecycleBrowser,ids} from './fixtures/visit-lifecycle-browser.mjs';
const require=createRequire(import.meta.url),{chromium}=require('C:/Users/Leonardo/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const server=await createVisitLifecycleBrowser({preview:process.argv.includes('--serve')});await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port;
await fs.mkdir('outputs/visit-lifecycle',{recursive:true});
if(process.argv.includes('--serve')){console.log('LOCAL_REVIEW_URL='+origin+'/admin');await fs.writeFile('outputs/visit-lifecycle/preview-url.txt',origin+'/admin');await new Promise(()=>{});}
const browser=await chromium.launch({channel:'msedge',headless:true,args:['--no-proxy-server']}),results=[];
async function test(name,run,width=390){const context=await browser.newContext({viewport:{width,height:950}}),page=await context.newPage(),errors=[],dialogs=[],external=[];
 await context.route('**/*',r=>{const u=new URL(r.request().url());if(u.origin===origin)return r.continue();external.push(u.origin);return r.abort();});
 // No test-only onLine override: exercise exactly what the interactive preview does.
 page.on('pageerror',e=>errors.push(e.message));page.on('dialog',async d=>{dialogs.push(d.message());await d.accept();});
 try{await run(page);assert.deepEqual(errors,[]);assert.deepEqual(dialogs,[]);assert.deepEqual(external,[]);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));results.push({name,width,passed:true});console.log('PASS '+name+' '+width);}
 catch(e){console.log((await page.locator('body').innerText()).slice(-5000));await page.screenshot({path:'outputs/visit-lifecycle/browser-failure.png',fullPage:true});throw e;}
 finally{await context.close();}}
const visitUrl=origin+'/visits/'+ids.store+'?routeId='+ids.route;
const fingerprint=page=>page.evaluate(async()=>JSON.stringify(await Promise.all([window.qaDb.sales.toArray(),window.qaDb.saleItems.toArray(),window.qaDb.payments.toArray(),window.qaDb.inventory.toArray()])));
async function review(page){await page.goto(origin+'/admin');await page.getByRole('button',{name:'Revisar visita',exact:true}).click();}
async function fillReview(page){await page.getByLabel('Motivo del cierre').fill('Revisado: el trabajador terminó y confirmó su sincronización.');await page.getByRole('checkbox').check();}
try{
 await test('resume captured sale without creating an unconfirmed payment or a new visit',async page=>{
  await page.goto(origin+'/visits/'+ids.store+'?case=past');
  await page.waitForFunction(()=>localStorage.getItem('qa-lifecycle-seeded')==='1');
  await page.evaluate(async()=>{
    const db=window.qaDb;
    await db.sellerJourneys.update('journey-example',{route_id:null,started_at:'2020-01-01T12:00:00Z'});
    await db.visits.update(window.qaIds.old,{route_id:null});
    const [sale]=await db.sales.toArray(),[item]=await db.saleItems.toArray();
    await db.sales.update(sale.local_id,{status:'capturada',subtotal:28,total:28});
    await db.saleItems.update(item.local_id,{quantity:2,subtotal:28});
    await db.payments.clear();
  });
  const before=await fingerprint(page);
  await page.goto(origin+'/visits/'+ids.store+'?resumeVisit='+ids.old);
  await page.getByText('Estás continuando la visita pendiente',{exact:true}).waitFor({timeout:6500});
  assert.equal(await fingerprint(page),before);
  assert.equal(await page.evaluate(()=>window.qaDb.visits.count()),1);
  assert.equal(await page.evaluate(()=>window.qaDb.payments.count()),0);
 });
 await test('resume the original direct sale after midnight and reload without a second payment',async page=>{
  await page.goto(origin+'/visits/'+ids.store+'?case=past');
  await page.waitForFunction(()=>localStorage.getItem('qa-lifecycle-seeded')==='1');
  await page.evaluate(async()=>{
    const db=window.qaDb;
    await db.sellerJourneys.update('journey-example',{route_id:null,started_at:'2020-01-01T12:00:00Z'});
    await db.visits.update(window.qaIds.old,{route_id:null});
  });
  const before=await fingerprint(page);
  const url=origin+'/visits/'+ids.store+'?resumeVisit='+ids.old;
  await page.goto(url);
  for(let i=0;i<2;i++){
    if(i)await page.reload();
    await page.getByText('Estás continuando la visita pendiente',{exact:true}).waitFor({timeout:6500});
    assert.equal(await fingerprint(page),before);
    assert.equal(await page.evaluate(()=>window.qaDb.payments.count()),1);
  }
  await page.goto(url+'&resumeJourney=expired');
  await page.getByText('La jornada cambió.',{exact:false}).waitFor({timeout:6500});
  assert.equal(await fingerprint(page),before);
 });
 await test('incomplete detail remains 26 header and 13 detail after administrative close',async page=>{
  await page.goto(origin+'/admin?case=detail-gap');await page.getByRole('button',{name:'Revisar visita',exact:true}).click();const before=await fingerprint(page);
  await page.getByText(/Diferencia de detalle pendiente:/).waitFor();await page.getByLabel('Motivo del cierre').fill('Se documenta total 26 y detalle 13; diferencia pendiente sin ajustar datos.');await page.getByLabel('Confirmé con el trabajador').check();await page.getByLabel('Entiendo que los cobros').check();
  await page.screenshot({path:'outputs/visit-lifecycle/detail-gap-warning.png',fullPage:true});await page.getByRole('button',{name:'Confirmar cierre antiguo',exact:true}).click();await page.getByText('Visita antigua cerrada. Sus ventas, cobros y movimientos quedaron iguales.',{exact:true}).waitFor();assert.equal(await fingerprint(page),before);
 });
 await test('gap acknowledgment cannot carry to a different visit after refresh',async page=>{
  await page.goto(origin+'/admin?case=payment-gap');await page.getByRole('button',{name:'Revisar visita',exact:true}).click();await page.getByLabel('Entiendo que los cobros').check();
  await page.evaluate(()=>{const row=structuredClone(window.qaReviews.rows[0]);row.visit.id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbd';row.store_name='Otro registro de ejemplo';row.historical_review.missing_payment=52;row.evidence.sales[0].total=52;window.qaReviews.rows.push(row);});
  await page.getByRole('button',{name:'Actualizar revisión',exact:true}).click();await page.locator('article').filter({hasText:'Otro registro de ejemplo'}).getByRole('button',{name:'Revisar visita',exact:true}).click();
  assert(!(await page.getByLabel('Entiendo que los cobros').isChecked()),'each different visit needs its own fresh acknowledgment');assert.equal(await page.evaluate(()=>window.qaReviewWrites),0);
 });
 await test('one null-operator legacy row cannot reject the list or authorize a close',async page=>{
  await page.goto(origin+'/admin?case=legacy-operator');await page.getByText('Sin operador identificado · Solo consulta. Este registro no impide revisar los demás.',{exact:true}).waitFor();
  const legacy=page.locator('article').filter({hasText:'Registro antiguo sin operador'});await legacy.getByRole('button',{name:'Revisar visita',exact:true}).click();
  assert(await page.getByRole('button',{name:'Confirmar cierre antiguo',exact:true}).isDisabled());assert.equal(await page.evaluate(()=>window.qaReviewWrites),0);
  await page.screenshot({path:'outputs/visit-lifecycle/legacy-readonly.png',fullPage:true});await page.getByRole('button',{name:'Volver sin cerrar',exact:true}).click();
  await page.locator('article').filter({hasText:'Frutería de ejemplo'}).getByRole('button',{name:'Revisar visita',exact:true}).click();await fillReview(page);await page.getByRole('button',{name:'Confirmar cierre antiguo',exact:true}).click();
  await page.getByText('Visita antigua cerrada. Sus ventas, cobros y movimientos quedaron iguales.',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.qaReviewWrites),1);
 });
 await test('unpaid legacy visit records administrative gaps without payment or stock writes',async page=>{
  await page.goto(origin+'/admin?case=payment-gap');await page.getByRole('button',{name:'Revisar visita',exact:true}).click();const before=await fingerprint(page);
  await page.getByText(/Faltan cobros registrados:/).waitFor();await page.getByLabel('Motivo del cierre').fill('Cierre administrativo: cobro no registrado y salidas pendientes, sin inventarlos.');await page.getByLabel('Confirmé con el trabajador').check();
  const close=page.getByRole('button',{name:'Confirmar cierre antiguo',exact:true});assert(await close.isDisabled());await page.getByLabel('Entiendo que los cobros').check();assert(!(await close.isDisabled()));
  await page.screenshot({path:'outputs/visit-lifecycle/payment-gap-warning.png',fullPage:true});await close.click();await page.getByText('Visita antigua cerrada. Sus ventas, cobros y movimientos quedaron iguales.',{exact:true}).waitFor();
  assert.equal(await fingerprint(page),before);await page.getByText(/Cobros registrados faltantes:/).waitFor();
 });
 await test('stock-gap acknowledgement and separate administrative journey ending preserve finance',async page=>{
  await page.goto(origin+'/admin?case=stock-gap');await page.getByRole('button',{name:'Revisar visita',exact:true}).click();const before=await fingerprint(page);
  await page.getByLabel('Motivo del cierre').fill('Revisado: falta constancia antigua de salidas; no se inventan piezas.');
  await page.getByLabel('Confirmé con el trabajador').check();const button=page.getByRole('button',{name:'Confirmar cierre antiguo',exact:true});assert(await button.isDisabled());
  await page.getByLabel('Entiendo que el faltante').check();assert(!(await button.isDisabled()));await button.click();
  await page.getByText('Visita antigua cerrada. Sus ventas, cobros y movimientos quedaron iguales.',{exact:true}).waitFor();assert.equal(await fingerprint(page),before);
  await page.getByRole('button',{name:'Revisar fin de jornada anterior',exact:true}).click();await page.getByLabel('Motivo del fin de jornada').fill('Se termina el período anterior; entrega y faltante siguen pendientes.');
  await page.getByLabel('Confirmé que el celular de origen').check();await page.screenshot({path:'outputs/visit-lifecycle/stock-gap-review.png',fullPage:true});
  await page.getByRole('button',{name:'Terminar jornada sin liquidar',exact:true}).click();await page.getByText(/Jornada anterior terminada administrativamente/).waitFor();assert.equal(await fingerprint(page),before);
  assert.equal(await page.evaluate(async()=>(await window.qaDb.sellerJourneys.toArray())[0].status),'completed');
 });
 for(const width of [390,320,1440])await test('review reason, origin confirmation, audit and unchanged finance',async page=>{
  await review(page);const before=await fingerprint(page),confirm=page.getByRole('button',{name:'Confirmar cierre antiguo',exact:true});assert(await confirm.isDisabled());
  await fillReview(page);await page.screenshot({path:'outputs/visit-lifecycle/admin-'+width+'.png',fullPage:true});await confirm.evaluate(b=>{b.click();b.click();});
  await page.getByText('Visita antigua cerrada. Sus ventas, cobros y movimientos quedaron iguales.',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.qaReviewWrites),1);assert.equal(await fingerprint(page),before);
  await page.reload();await page.getByRole('heading',{name:'Historial de cierres administrativos',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Revisar visita',exact:true}).count(),0);
 },width);
 await test('lost acknowledgement recovers existing closure from history',async page=>{await review(page);await fillReview(page);await page.evaluate(()=>window.qaLostAck=true);
  await page.getByRole('button',{name:'Confirmar cierre antiguo',exact:true}).click();await page.getByText('No se recibió confirmación. Actualiza el historial antes de reintentar.',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Actualizar revisión',exact:true}).click();await page.getByRole('heading',{name:'Historial de cierres administrativos'}).waitFor();assert.equal(await page.evaluate(()=>window.qaReviewWrites),1);
 });
 await test('offline and newly arrived data do not fake a close',async page=>{await review(page);await fillReview(page);await page.evaluate(()=>window.qaOffline=true);
  await page.getByRole('button',{name:'Confirmar cierre antiguo',exact:true}).click();await page.getByText('Conecta el equipo para revisar o confirmar un cierre antiguo.',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.qaReviewWrites),0);
  await page.evaluate(()=>{window.qaOffline=false;window.qaCloseError=true;});await page.getByRole('button',{name:'Confirmar cierre antiguo',exact:true}).click();await page.getByText('Llegaron datos nuevos. Actualiza y revisa otra vez antes de cerrar.',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.qaReviewWrites),0);
 });
 await test('late snapshot cannot replace a different collaborator',async page=>{await review(page);await page.evaluate(()=>window.qaReadDelay=350);await page.getByRole('button',{name:'Actualizar revisión',exact:true}).click();
  await page.getByRole('button',{name:'Cambiar colaborador de ejemplo'}).click();await page.getByText('No hay visitas antiguas pendientes para esta consulta.',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Revisar visita',exact:true}).count(),0);
 });
 await test('ancient unfinished visit no longer blocks today and reload resumes',async page=>{await page.goto(visitUrl+'&case=past');const start=page.getByRole('button',{name:'Ya llegue / Iniciar visita',exact:true});await start.waitFor();const before=await fingerprint(page);
  await start.evaluate(b=>{b.click();b.click();});await page.getByRole('heading',{name:'Que paso en esta visita?',exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.qaDb.visits.count()),2);assert.equal(await fingerprint(page),before);
  const current=await page.evaluate(async()=> (await window.qaDb.visits.toArray()).find(v=>v.id!==window.qaIds.old).id);await page.reload();await page.getByRole('heading',{name:'Que paso en esta visita?',exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.qaDb.visits.count()),2);
  assert.equal(await page.evaluate(async()=> (await window.qaDb.visits.toArray()).find(v=>v.id!==window.qaIds.old).id),current);
 });
 await test('independent second visit, previous receipt, double tap and offline reload',async page=>{
  await page.goto(visitUrl+'&case=repeat');await page.getByRole('heading',{name:'VISITA YA FINALIZADA',exact:true}).waitFor();const before=await fingerprint(page),parent=await page.evaluate(()=>window.qaDb.visits.get(window.qaIds.parent));
  await page.getByRole('button',{name:'Iniciar otra visita en esta tienda',exact:true}).click();await page.getByRole('dialog',{name:'Otra visita en la misma tienda'}).waitFor();await page.screenshot({path:'outputs/visit-lifecycle/repeat-confirmation.png',fullPage:true});
  await page.getByRole('button',{name:'Preparar otra visita',exact:true}).click();const start=page.getByRole('button',{name:'Ya llegue / Iniciar visita',exact:true});await start.waitFor();await start.evaluate(b=>{b.click();b.click();});
  await page.getByRole('heading',{name:'Que paso en esta visita?',exact:true}).waitFor();assert.equal(await fingerprint(page),before);assert.deepEqual(await page.evaluate(()=>window.qaDb.visits.get(window.qaIds.parent)),parent);
  const child=await page.evaluate(async()=> (await window.qaDb.visits.toArray()).find(v=>v.repeat_of_visit_id===window.qaIds.parent));assert(child);assert.notEqual(child.id,parent.id);
  await page.getByRole('button',{name:'Ver visita anterior',exact:true}).click();await page.getByRole('heading',{name:'VISITA YA FINALIZADA',exact:true}).waitFor();assert.equal(await fingerprint(page),before);
  await page.getByRole('button',{name:'Continuar visita actual',exact:true}).click();await page.getByRole('heading',{name:'Que paso en esta visita?',exact:true}).waitFor();
  await page.goto(visitUrl+'&case=repeat&repeatVisit='+ids.parent);await page.getByRole('heading',{name:'Que paso en esta visita?',exact:true}).waitFor();await page.reload();await page.getByRole('heading',{name:'Que paso en esta visita?',exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.qaDb.visits.count()),3);
  await page.screenshot({path:'outputs/visit-lifecycle/repeat-active.png',fullPage:true});assert.equal(await fingerprint(page),before);
  await page.getByRole('button',{name:'Registrar venta o cambios',exact:true}).click();await page.getByText('Flujo comercial',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Ver visita anterior',exact:true}).click();await page.getByRole('heading',{name:'VISITA YA FINALIZADA',exact:true}).waitFor();
  await page.getByRole('button',{name:'Continuar visita actual',exact:true}).click();await page.getByText('Flujo comercial',{exact:true}).waitFor();
  assert.equal(await fingerprint(page),before);assert.equal(await page.evaluate(()=>window.qaDb.visits.count()),3);
 });
 await fs.writeFile('outputs/visit-lifecycle/browser-results.json',JSON.stringify({passed:true,results,scope:'Actual VisitPage, review UI, Dexie and local repositories; simulated review RPC; all external network denied; no real operations'},null,2));
}finally{await browser.close();server.httpServer.closeAllConnections();await server.close();}
