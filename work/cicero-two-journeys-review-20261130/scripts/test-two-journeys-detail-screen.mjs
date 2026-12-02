import assert from 'node:assert/strict';import fs from 'node:fs';import {createRequire} from 'node:module';
import {startReview} from './review-liquidation-connection.mjs';
const packet=JSON.parse(fs.readFileSync(new URL('./cicero-two-journeys-review.json',import.meta.url)));
const require=createRequire(import.meta.url),{chromium}=require('C:/Users/Leonardo/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const server=await startReview(),origin='http://127.0.0.1:'+server.httpServer.address().port,browser=await chromium.launch({channel:'msedge',headless:true});
try{
 const ctx=await browser.newContext({viewport:{width:390,height:950}}),page=await ctx.newPage(),errors=[];
 await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin+'/liquidaciones/demo?scenario=normal');await page.getByRole('button',{name:'Continuar',exact:true}).waitFor();
 const row=packet.rows[1],recovered={...row,contract:'journey-historical-recovery-v1',recordedAt:'2026-11-30T20:00:00Z',recordedBy:'d098f850-9555-4012-8c57-be46a7ee9f6e',administrativeFinishedAt:'2026-11-30T20:00:00Z',attestation:packet.attestation,batchId:packet.batchId};
 await page.evaluate(r=>{window.qaState.detail.recoveredJourney=r;window.qaState.detail.isClosed=true;window.dispatchEvent(new Event('offline-data-refreshed'));},recovered);
 const receipt=page.getByRole('region',{name:'Resumen de jornada recuperada'});await receipt.waitFor();
 assert.match(await receipt.innerText(),/112.00/);assert.match(await receipt.innerText(),/Conteo físico final: no documentado/);
 assert.equal(await receipt.locator('input,textarea,select,button').count(),0);
 assert.equal(await page.getByRole('button',{name:'Cerrar liquidacion',exact:true}).count(),0);assert.equal(await page.evaluate(()=>window.qaCloseCalls),0);
 const drafts=await page.evaluate(()=>JSON.stringify(window.qaState.drafts));
 await page.evaluate(()=>window.dispatchEvent(new Event('offline-data-refreshed')));await page.waitForTimeout(100);
 assert.equal(await page.evaluate(()=>JSON.stringify(window.qaState.drafts)),drafts);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert.deepEqual(errors,[]);
 console.log('PASS real detail page switches to recovered read-only receipt, preserves drafts, no close calls or writes.');
}finally{await browser.close();server.httpServer.closeAllConnections();await server.close();}
