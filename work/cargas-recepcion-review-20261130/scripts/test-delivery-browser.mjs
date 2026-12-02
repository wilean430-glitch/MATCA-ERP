import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { reviewServer } from './review-deliveries.mjs';
const require=createRequire(import.meta.url);
const {chromium}=require('C:/Users/Leonardo/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const server=await reviewServer();await server.listen();
const url='http://127.0.0.1:'+server.httpServer.address().port;
const out='outputs/delivery-review';await fs.mkdir(out,{recursive:true});
const browser=await chromium.launch({channel:'msedge',headless:true});const checks=[];
try{
 for(const width of [360,768,1280]){
  const context=await browser.newContext({viewport:{width,height:1000}});const page=await context.newPage();const errors=[];
  page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>r.request().url().startsWith(url)?r.continue():r.abort());
  await page.goto(url+'/revision/cargas');await page.getByRole('heading',{name:'Entregar mercancía',exact:true}).waitFor();
  assert.equal(await page.getByLabel('Ruta de referencia',{exact:true}).count(),0);
  await page.getByLabel('Papa natural',{exact:true}).fill('30');await page.getByLabel('Papa picante',{exact:true}).fill('25');
  await page.getByLabel('Papa jalapeño',{exact:true}).fill('20');await page.getByLabel('Papa queso',{exact:true}).fill('20');
  await page.getByLabel('Platanito natural',{exact:true}).fill('30');await page.getByLabel('Platanito chilito limón',{exact:true}).fill('15');
  await page.getByRole('button',{name:'Revisar entrega',exact:true}).click();
  await page.screenshot({path:out+'/'+width+'-admin-review.png',fullPage:true});
  if(width===360)await page.evaluate(()=>window.demo.failOnce=true);
  await page.getByRole('button',{name:'Enviar para revisión',exact:true}).click();
  if(width===360){await page.getByRole('alert').filter({hasText:'Se perdió la respuesta'}).waitFor();await page.getByRole('button',{name:'Comprobar / reintentar envío'}).click();
    assert.equal(await page.evaluate(()=>window.demo.deliveries.length),1);assert.equal(await page.evaluate(()=>new Set(window.demo.calls.filter(c=>c.action==='prepare').map(c=>c.input.id)).size),1);}
  await page.getByText('Esperando a que el destinatario revise y confirme.',{exact:false}).waitFor();
  assert.equal(await page.evaluate(()=>window.demo.calls.filter(c=>c.action==='prepare').every(c=>!('routeId' in c.input))),true);
  assert.equal(await page.evaluate(()=>window.demo.warehouse.p0),200);
  await page.getByRole('button',{name:'Inventario de Cicero',exact:true}).click();
  await page.getByRole('button',{name:'Revisar entrega',exact:true}).click();
  assert.equal(await page.getByRole('spinbutton').filter({visible:true}).count(),0);
  await page.screenshot({path:out+'/'+width+'-cicero-review.png',fullPage:true});
  await page.getByRole('button',{name:'Las cantidades no coinciden',exact:true}).click();await page.getByLabel('Cuéntanos la diferencia').fill('Faltan dos bolsas de papa natural');
  await page.getByRole('button',{name:'Enviar diferencia',exact:true}).click();
  await page.getByRole('heading',{name:'Requiere revisión',exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.demo.vehicle.p0),5);
  await page.getByRole('button',{name:'Tu panel',exact:true}).click();await page.getByRole('button',{name:'Corregir entrega',exact:true}).click();
  await page.getByLabel('Papa natural',{exact:true}).fill('28');await page.getByRole('button',{name:'Revisar entrega',exact:true}).click();await page.getByRole('button',{name:'Enviar para revisión',exact:true}).click();
  await page.getByRole('button',{name:'Inventario de Cicero',exact:true}).click();await page.getByRole('button',{name:'Revisar entrega',exact:true}).click();
  if(width===1280){await context.setOffline(true);await page.getByRole('button',{name:'Recibí todo',exact:true}).click();await page.getByRole('alert').filter({hasText:'Necesitas conexión'}).waitFor();assert.equal(await page.evaluate(()=>window.demo.vehicle.p0),5);await context.setOffline(false);}
  await page.getByRole('button',{name:'Recibí todo',exact:true}).evaluate(button=>{button.click();button.click()});
  await page.getByTestId('vehicle-total').filter({hasText:'157 piezas'}).waitFor();
  assert.equal(await page.evaluate(()=>window.demo.warehouse.p0),172);assert.equal(await page.evaluate(()=>window.demo.calls.filter(c=>c.action==='receive').length),1);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.screenshot({path:out+'/'+width+'-cicero-received.png',fullPage:true});
  await page.getByRole('button',{name:'Tu panel',exact:true}).click();await page.getByLabel('Papa natural',{exact:true}).fill('10');
  await page.getByRole('button',{name:'Revisar entrega',exact:true}).click();await page.getByRole('button',{name:'Enviar para revisión',exact:true}).click();
  await page.getByRole('button',{name:'Inventario de Cicero',exact:true}).click();await page.getByRole('button',{name:'Revisar entrega',exact:true}).click();await page.getByRole('button',{name:'Recibí todo',exact:true}).click();
  await page.getByTestId('vehicle-total').filter({hasText:'167 piezas'}).waitFor();
  await page.getByRole('button',{name:'Liquidación',exact:true}).click();
  const summary=page.getByRole('region',{name:'Cargas y recargas de la liquidación'});
  await summary.getByText('148 piezas',{exact:true}).waitFor();assert.equal(await summary.getByRole('row').count(),3);
  await page.screenshot({path:out+'/'+width+'-liquidation-deliveries.png',fullPage:true});
  await page.getByRole('button',{name:'Simular devolución a bodega',exact:true}).click();
  assert.equal(await page.evaluate(()=>Object.values(window.demo.vehicle).reduce((sum,n)=>sum+n,0)),0);
  assert.equal(await page.evaluate(()=>window.demo.deliveries.filter(d=>d.vehicle_settlement_id).length),2);
  assert.equal(await page.getByRole('region',{name:'Cargas y recargas de la liquidación'}).count(),0);
  await page.reload();await page.getByRole('heading',{name:'Entregar mercancía',exact:true}).waitFor();
  await page.getByLabel('Papa natural',{exact:true}).fill('10');await page.getByRole('button',{name:'Revisar entrega',exact:true}).click();await page.getByRole('button',{name:'Enviar para revisión',exact:true}).click();
  await page.getByText('Registrar recepción por excepción',{exact:true}).click();await page.getByLabel('Motivo',{exact:true}).fill('Contado y entregado frente a Cicero');
  await page.getByRole('checkbox',{name:'Ya conté y entregué estas cantidades.'}).check();await page.getByRole('button',{name:'Registrar como administrador / supervisor',exact:true}).click();
  await page.getByText('Recepción registrada por Administración / Supervisión',{exact:false}).first().waitFor();
  assert.equal(await page.evaluate(()=>window.demo.vehicle.p0),15);assert.equal(await page.evaluate(()=>window.demo.warehouse.p0),190);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert.deepEqual(errors,[]);
  checks.push(width+': no route selector/query/payload, admin and worker review, discrepancy/correction, once-only receipt, initial + reload in liquidation, example return clears only included deliveries, exception audit, no overflow'+(width===360?', lost-response request UUID preserved':''));
  await context.close();
 }
 await fs.writeFile(out+'/browser-results.json',JSON.stringify({passed:true,realOperations:0,checks},null,2));console.log(checks.join('\n'));
}finally{await browser.close();await server.close();}
