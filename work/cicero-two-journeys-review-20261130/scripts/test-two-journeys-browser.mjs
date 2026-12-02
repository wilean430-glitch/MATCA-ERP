import assert from 'node:assert/strict';import fs from 'node:fs/promises';import {createRequire} from 'node:module';
import {artifacts} from './review-two-journeys.mjs';
const require=createRequire(import.meta.url),{chromium}=require('C:/Users/Leonardo/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const browser=await chromium.launch({channel:'msedge',headless:true}),results=[];
try{for(const width of [320,390,1280]){
 const ctx=await browser.newContext({viewport:{width,height:950}}),page=await ctx.newPage(),errors=[],external=[];
 await ctx.route('**/*',r=>{if(new URL(r.request().url()).origin==='http://127.0.0.1:4450')return r.continue();external.push(r.request().url());return r.abort();});page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://127.0.0.1:4450/revision/recuperar-jornadas');
 await page.getByText('Jornada terminada · sin resumen de liquidación',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Ver cómo quedaría',exact:true}).click();
 const receipt=page.getByRole('region',{name:'Resumen de jornada recuperada'});await receipt.waitFor();
 assert.match(await receipt.innerText(),/1,316.00/);assert.match(await receipt.innerText(),/posible duplicado/);assert.match(await receipt.innerText(),/no se supone que era cero/i);
 assert.equal(await receipt.locator('button,input,select,textarea').count(),0);
 await page.getByRole('button',{name:'La Conchita · 25 nov',exact:true}).click();
 assert.match(await receipt.innerText(),/112.00/);assert.match(await receipt.innerText(),/8 piezas/);assert.match(await receipt.innerText(),/se fechará cuando se aplique/);
 assert.equal(await receipt.getByText(/Cierre original conservado/).count(),0);
 await page.getByRole('region',{name:'Mi día de Cicero'}).getByText('Jornada recuperada · entrega conciliada',{exact:true}).waitFor();
 await receipt.getByText('Ver evidencia y referencias',{exact:true}).click();assert.match(await receipt.innerText(),/6c7f99c8-6f75-44aa-af84-58514dfd25b7/);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 await page.screenshot({path:artifacts+'/'+width+'-conchita.png',fullPage:true});
 await page.getByRole('button',{name:'Roble · 18–23 nov',exact:true}).click();await page.screenshot({path:artifacts+'/'+width+'-roble.png',fullPage:true});
 await page.getByRole('button',{name:'Como está ahora',exact:true}).click();await page.getByText('Jornada terminada · sin resumen de liquidación',{exact:true}).waitFor();
 results.push({width,passed:true,externalRequests:external.length,errors});await ctx.close();
}await fs.writeFile(artifacts+'/browser-checks.json',JSON.stringify(results,null,2));console.log('PASS 320/390/1280px: both real-record previews, before/after, unknown physical count, administrative date, evidence references, no writes/external requests/errors/overflow.');
}finally{await browser.close();}
