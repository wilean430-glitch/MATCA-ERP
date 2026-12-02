import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { smallReportsServer } from './review-small-reports.mjs';
const require=createRequire(import.meta.url),{chromium}=require('C:/Users/Leonardo/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const server=await smallReportsServer();await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port;
const browser=await chromium.launch({channel:'msedge',headless:true}),out='outputs/reports-small-review';await fs.mkdir(out,{recursive:true});const checks=[];
try{
 for(const width of [390,1280]){
  const context=await browser.newContext({viewport:{width,height:1000}}),page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));await context.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());
  await page.clock.setFixedTime(new Date('2026-11-30T20:00:00Z'));await page.goto(origin+'/reportes');
  const table=page.locator('.mr-sales-table'),stats=page.locator('.mr-stats'),history=page.getByRole('region',{name:'Historial de ventas'});
  await table.locator('tbody tr').first().waitFor();
  assert.equal(await page.getByRole('button',{name:'Día',exact:true}).getAttribute('aria-pressed'),'true');
  assert.equal(await page.evaluate(()=>window.qaCalls.length),1,'one archive request supplies the entire report');
  assert.equal(await table.locator('tbody tr').count(),4);assert.match(await stats.innerText(),/140.00/);assert.match(await history.innerText(),/140.00/);
  assert.equal(await page.getByLabel('Desde',{exact:true}).count(),0);assert.equal(await page.getByLabel('Hasta',{exact:true}).count(),0);
  assert.ok((await page.locator('.mr-sale-store').allTextContents()).some(s=>s.includes('Tienda La Lupita')));assert.ok((await page.locator('.mr-sale-person').allTextContents()).includes('Cicero'));
  await page.getByRole('button',{name:'Semana',exact:true}).click();await page.waitForFunction(()=>window.qaCalls.at(-1)?.to==='2026-12-06');
  await page.waitForFunction(()=>!document.querySelector('.report-refresh')?.disabled);assert.equal(await table.locator('tbody tr').count(),6);
  const weekTotal=await page.evaluate(()=>window.qaFixture.sales.filter(s=>s.sold_at.slice(0,10)>='2026-11-30'&&s.sold_at.slice(0,10)<='2026-12-06'&&s.status!=='cancelada').reduce((sum,s)=>sum+s.total,0));
  assert.match(await stats.innerText(),new RegExp(weekTotal.toFixed(2)));assert.match(await history.innerText(),new RegExp(weekTotal.toFixed(2)));
  await page.getByRole('button',{name:'Mes',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('.report-refresh')?.disabled);
  assert.equal(await table.locator('tbody tr').count(),10);await page.getByRole('button',{name:'Siguiente',exact:true}).click();await page.getByRole('button',{name:'Siguiente',exact:true}).click();
  await page.getByRole('button',{name:'Día',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('.report-refresh')?.disabled);
  assert.equal(await table.locator('tbody tr').count(),4);assert.match(await page.locator('.mr-history-pagination').innerText(),/1–4 de 4/);
  await page.getByLabel('Persona',{exact:true}).selectOption('cicero');assert.equal(await table.locator('tbody tr').count(),2);assert.match(await stats.innerText(),/70.00/);
  await page.getByLabel('Estado de cobro',{exact:true}).selectOption('paid');assert.equal(await table.locator('tbody tr').count(),1);
  await table.getByRole('button',{name:/Ver venta/}).click();await page.getByRole('heading',{name:'Pagos registrados'}).waitFor();assert.match(await page.locator('#mr-sale-detail').innerText(),/Platanito Natural/);
  await page.getByRole('button',{name:'Cerrar detalle'}).click();await page.getByLabel('Persona',{exact:true}).selectOption('all');await page.getByLabel('Estado de cobro',{exact:true}).selectOption('all');
  const oldTotal=await stats.innerText();await page.evaluate(()=>window.qaFail=true);await page.getByLabel('Fecha de referencia').fill('2026-10-20');
  await page.getByRole('alert').filter({hasText:'No se pudo actualizar el resumen'}).waitFor();assert.equal(await stats.innerText(),oldTotal);assert.equal(await table.locator('tbody tr').count(),4);assert.match(await page.locator('.mr-period-heading').innerText(),/30 nov/);
  await page.evaluate(()=>window.qaFail=false);await page.getByRole('button',{name:'Actualizar',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('.report-refresh')?.disabled);
  assert.equal(await table.locator('tbody tr').count(),1);assert.match(await page.locator('.mr-period-heading').innerText(),/20 oct/);
  await page.getByRole('button',{name:'Mes',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('.report-refresh')?.disabled);
  await page.evaluate(()=>window.qaHoldFrom='2026-11-01');await page.getByLabel('Fecha de referencia').fill('2026-11-15');await page.waitForFunction(()=>Boolean(window.qaRelease));
  await page.getByRole('button',{name:'Día',exact:true}).click();await page.getByLabel('Fecha de referencia').fill('2026-11-30');await page.waitForFunction(()=>!document.querySelector('.report-refresh')?.disabled);
  await page.evaluate(()=>{window.qaHoldFrom='';window.qaRelease()});await page.waitForTimeout(120);assert.equal(await table.locator('tbody tr').count(),4);assert.match(await stats.innerText(),/140.00/);
  if(width<820)await page.getByRole('button',{name:'Menú',exact:false}).click();
  await page.getByRole('button',{name:'Operación comercial',exact:true}).click();assert.equal(await page.getByRole('link',{name:'Ventas',exact:true}).count(),0);await page.getByRole('link',{name:'Cargas',exact:true}).waitFor();
  if(width<820)await page.getByRole('button',{name:'Cerrar menú'}).click();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:out+'/'+width+'-reports.png',fullPage:true});assert.deepEqual(errors,[]);
  await context.close();checks.push(width+': same day/week/month in totals and history; names; pagination; person/payment/detail; failed/stale reads preserve coherent dates; no duplicate Sales menu; unchanged layout fits');
 }
 for(const role of ['Produccion','Prospector','Vendedor']){
  const page=await browser.newPage();await page.goto(origin+'/reportes?role='+role);await page.waitForTimeout(150);assert.equal(await page.getByRole('heading',{name:'Reportes de ventas'}).count(),0);assert.equal(await page.evaluate(()=>window.qaCalls.length),0);await page.close();
 }
 await fs.writeFile(out+'/browser-results.json',JSON.stringify({passed:true,checks,realOperations:0},null,2));console.log(checks.join('\n'));
}finally{await browser.close();await server.close();}
