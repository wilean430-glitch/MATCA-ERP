import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createRequire} from 'node:module';
import {parseRelatedLiquidations} from '../src/domain/routes/liquidationRelated.ts';
import {startReview,artifacts,relatedExample} from './review-liquidation-connection.mjs';
const require=createRequire(import.meta.url),{chromium}=require('C:/Users/Leonardo/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const currentId='11111111-1111-4111-8111-111111111111',product='22222222-2222-4222-8222-222222222222';
const context={closureId:currentId,sellerId:'seller',operatorId:'op'},valid={...relatedExample,products:[{...relatedExample.products[0],productId:product}]};
assert.equal(parseRelatedLiquidations([valid],context).length,1);assert.deepEqual(parseRelatedLiquidations(undefined,context),[]);
for(const changed of [{closureId:'https://evil.invalid'},{closureId:currentId},{sellerId:'foreign'},{operatorId:'foreign'},{cashReceived:-1},{cashExpected:NaN},{products:[{...valid.products[0],receivedQuantity:1.5}]},{finishedAt:'invalid'}])assert.throws(()=>parseRelatedLiquidations([{...valid,...changed}],context),/referencias/);
assert.throws(()=>parseRelatedLiquidations([valid,valid],context),/referencias/);
assert.equal(parseRelatedLiquidations([{...valid,cashExpected:null,cashReceived:null,products:[{...valid.products[0],expectedQuantity:null,receivedQuantity:null}]}],context)[0].cashReceived,null);
const server=await startReview(),origin='http://127.0.0.1:'+server.httpServer.address().port,browser=await chromium.launch({channel:'msedge',headless:true}),checks=[];
try{
 for(const width of [320,390,1280]){
  const ctx=await browser.newContext({viewport:{width,height:950}}),page=await ctx.newPage(),errors=[];
  await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());page.on('pageerror',e=>errors.push(e.message));
  await page.goto(origin+'/liquidaciones/demo?scenario=older');await page.getByRole('button',{name:'Abrir y comparar',exact:true}).waitFor();
  await page.getByRole('button',{name:'Continuar',exact:true}).click();await page.locator('input[type=number]').fill('1600');await page.locator('textarea').fill('Conteo pendiente de comprobar.');
  await page.getByRole('button',{name:'Continuar',exact:true}).click();await page.locator('input[type=number]').fill('37');await page.getByRole('button',{name:'Continuar',exact:true}).click();
  const open=page.getByRole('button',{name:'Abrir y comparar',exact:true});await open.click();
  await page.getByRole('heading',{name:'Revisa una liquidación relacionada',exact:true}).waitFor();
  const dialog=page.getByRole('dialog',{name:'Comparar liquidaciones'});await dialog.waitFor();
  assert.match(await dialog.innerText(),/Ruta Miércoles — Mulsay/);assert.match(await dialog.innerText(),/25 nov/);assert.match(await dialog.innerText(),/30 nov/);
  assert.match(await dialog.innerText(),/no resta cantidades/);assert.equal(await dialog.locator('input,textarea,select').count(),0);
  assert.match(await dialog.locator('table').innerText(),/1,625.00/);assert.match(await dialog.locator('table').innerText(),/40 pzas/);
  await page.evaluate(()=>window.dispatchEvent(new Event('offline-data-refreshed')));await page.waitForTimeout(150);assert.ok(await dialog.isVisible(),'cache refresh does not remove a blocking reference');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'comparison fits its viewport');
  if(width!==320)await page.screenshot({path:artifacts+'/'+width+'-comparison.png',fullPage:true});
  const [other]=await Promise.all([ctx.waitForEvent('page'),dialog.getByRole('link',{name:/Abrir esa liquidación/}).click()]);await other.waitForLoadState('domcontentloaded');
  assert.match(other.url(),/77777777-7777-4777-8777-777777777777$/);await other.getByText('Ruta Miércoles — Mulsay',{exact:true}).first().waitFor();await other.close();
  await dialog.getByRole('button',{name:'Volver a mi captura',exact:true}).click();assert.equal(await page.getByRole('dialog').count(),0);
  await page.getByRole('button',{name:'Anterior',exact:true}).click();assert.equal(await page.locator('input[type=number]').inputValue(),'37');
  await page.getByRole('button',{name:'Anterior',exact:true}).click();assert.equal(await page.locator('input[type=number]').inputValue(),'1600');assert.equal(await page.locator('textarea').inputValue(),'Conteo pendiente de comprobar.');
  assert.equal(await page.evaluate(()=>window.qaCloseCalls),0);assert.deepEqual(errors,[]);await ctx.close();checks.push(width+': exact reference, readonly comparison, safe full-detail link, draft retained, no close or writes');
 }
 const ctx=await browser.newContext({viewport:{width:390,height:950}}),page=await ctx.newPage();await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
 await page.addInitScript(example=>window.qaRelated=[{...example,archived:true,cashExpected:null,cashReceived:null,products:[{...example.products[0],expectedQuantity:null,receivedQuantity:null}]}],relatedExample);
 await page.goto(origin+'/liquidaciones/demo?scenario=older');await page.getByRole('button',{name:'Abrir y comparar',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Comparar liquidaciones'});
 assert.match(await dialog.innerText(),/Sin dato/);assert.equal(await dialog.getByRole('link').count(),0);assert.match(await dialog.innerText(),/registro está archivado/);
 await page.keyboard.press('Escape');assert.equal(await page.getByRole('dialog').count(),0);assert.ok(await page.getByRole('button',{name:'Abrir y comparar'}).evaluate(el=>el===document.activeElement));await ctx.close();checks.push('archived evidence remains viewable, unknown amounts never become zero, Escape returns focus');
 await fs.writeFile(artifacts+'/comparison-results.json',JSON.stringify({passed:true,checks,realWrites:0},null,2));console.log('PASS '+checks.join('\n'));
}finally{await browser.close();server.httpServer.closeAllConnections();await server.close();}
