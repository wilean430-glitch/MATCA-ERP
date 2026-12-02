import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {startReview} from './review-liquidation-connection.mjs';
const require=createRequire(import.meta.url),{chromium}=require('C:/Users/Leonardo/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const server=await startReview(),origin='http://127.0.0.1:'+server.httpServer.address().port;
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
 const ctx=await browser.newContext({viewport:{width:390,height:900}}),page=await ctx.newPage(),errors=[];
 await ctx.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin+'/liquidaciones/demo?scenario=historical');
 const receipt=page.getByRole('region',{name:'Comprobante de conciliación histórica'});await receipt.waitFor();
 await page.getByText('Entrega histórica conciliada',{exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:'Cerrar liquidacion',exact:true}).count(),0);
 assert.equal(await receipt.locator('input,textarea,select').count(),0);
 assert.match(await receipt.innerText(),/Ana/);assert.match(await receipt.innerText(),/1,625.00/);
 assert.equal(await page.evaluate(()=>window.qaCloseCalls),0);assert.deepEqual(errors,[]);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 console.log('PASS real RouteReceptionDetailPage renders historical receipt read-only; no close action, no financial write, correct seller, no overflow.');
}finally{await browser.close();server.httpServer.closeAllConnections();await server.close();}
