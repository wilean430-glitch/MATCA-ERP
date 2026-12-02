import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {chromium}=require('C:/Users/Leonardo/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const {artifacts}=await import('./review-historical-liquidations.mjs');
const browser=await chromium.launch({channel:'msedge',headless:true});
const results=[];
try{
 for(const width of [320,390,1280]){
  const context=await browser.newContext({viewport:{width,height:960}}),page=await context.newPage(),errors=[],external=[];
  await context.route('**/*',route=>{
   if(new URL(route.request().url()).origin==='http://127.0.0.1:4442')return route.continue();
   external.push(route.request().url());return route.abort();
  });page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:4442/revision/liquidaciones-historicas');
  await page.getByText('13 liquidaciones pendientes',{exact:true}).waitFor();
  assert.equal(await page.getByRole('region',{name:'Los 13 cierres incluidos'}).getByRole('button').count(),13);
  await page.getByRole('button',{name:'Ver cómo quedaría',exact:true}).click();
  await page.getByText('13 entregas en Historial · conciliadas',{exact:true}).waitFor();
  const receipt=page.getByRole('region',{name:'Comprobante de conciliación histórica'});
  await receipt.getByText('Así quedaría: entrega histórica conciliada',{exact:true}).waitFor();
  assert.equal(await receipt.getByRole('button').count(),0);assert.equal(await receipt.locator('input,textarea,select').count(),0);
  assert.match(await receipt.innerText(),/1,742.00/);assert.match(await receipt.innerText(),/no documentada/);
  await page.getByRole('region',{name:'Los 13 cierres incluidos'}).getByRole('button').last().click();
  assert.match(await receipt.innerText(),/1,260.00/);
  await receipt.getByText('Identificación del comprobante',{exact:true}).click();
  assert.match(await receipt.innerText(),/b30d4d6c-ae73-402f-b145-241db1b0dbcc/);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  await page.screenshot({path:artifacts+'/'+width+'-historical-review.png',fullPage:true});
  await page.getByRole('button',{name:'Como está ahora',exact:true}).click();
  await page.getByText('13 liquidaciones pendientes',{exact:true}).waitFor();
  results.push({width,passed:true,externalRequests:external.length,errors});await context.close();
 }
 await fs.writeFile(artifacts+'/browser-checks.json',JSON.stringify(results,null,2));console.log('PASS 320/390/1280px: 13 real-record previews, before/after, detail selection, no writes/remote requests/runtime errors/overflow.');
}finally{await browser.close();}
