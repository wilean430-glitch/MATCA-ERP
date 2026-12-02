import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {isLiquidationConfirmed,liquidationMessage} from '../src/domain/routes/liquidationMessages.ts';
import {startReview,artifacts} from './review-liquidation-connection.mjs';
const require=createRequire(import.meta.url);
const {chromium}=require('C:/Users/Leonardo/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const closure={id:'c',remote_id:'c',server_updated_at:'2026-11-30T20:01:00Z',daily_closure_status:'closed',sync_status:'synced',reception_id:'r',closed_at:'2026-11-30T20:00:00Z'};
const receipt={id:'r',remote_id:'r',route_closure_id:'c',inventory_returned_at:'2026-11-30T20:01:00Z',inventory_closed_through_at:'2026-11-30T20:00:00Z'};
assert.equal(isLiquidationConfirmed(closure,[receipt]),true);
for(const bad of [{inventory_returned_at:undefined},{inventory_returned_at:'invalid'},{inventory_closed_through_at:undefined},{inventory_closed_through_at:'invalid'},{inventory_closed_through_at:'2026-11-30T19:59:59Z'},{route_closure_id:'other'},{remote_id:null}])assert.equal(isLiquidationConfirmed(closure,[{...receipt,...bad}]),false);
assert.equal(isLiquidationConfirmed({...closure,closed_at:'invalid'},[receipt]),false);
assert.equal(isLiquidationConfirmed({...closure,sync_status:'pending'},[receipt]),false);
assert.equal(isLiquidationConfirmed(closure,[{...receipt,inventory_closed_through_at:'2026-11-30T14:00:00-06:00'}]),true);
assert.equal(liquidationMessage('Falta jornada para el periodo confirmado.'),'Falta jornada para el periodo confirmado.');
assert.match(liquidationMessage('JOURNEY_CHANGED'),/otro equipo/);
assert.match(liquidationMessage('PT409'),/^No se pudo confirmar/);
assert.match(liquidationMessage('PGRST202'),/^Falta habilitar/);
assert.match(liquidationMessage('Falta habilitar la comprobación nueva de Liquidaciones en Supabase.'),/^Falta habilitar/);
const server=await startReview();let browser;const results=[];
try{
 browser=await chromium.launch({headless:true,channel:'msedge',args:['--no-proxy-server']});
 const origin='http://127.0.0.1:'+server.httpServer.address().port;
 for(const width of [320,390,1280]){
  for(const scenario of ['normal','pending','confirmed','shortage','unverified','missing','older']){
   const context=await browser.newContext({viewport:{width,height:950}}),page=await context.newPage(),errors=[],external=[];
   page.on('pageerror',e=>errors.push(e.message));
   await context.route('**/*',r=>{if(new URL(r.request().url()).origin===origin)return r.continue();external.push(r.request().url());return r.abort();});
   await page.goto(origin+'/liquidaciones/demo?scenario='+scenario);
   await page.getByRole('heading',{name:'Liquidacion de ruta',exact:true}).waitFor();
   await page.waitForFunction(()=>window.qaReads.some(r=>r.verifyServer===true));
   const next=()=>page.getByRole('button',{name:'Continuar',exact:true}).click();
   if(['normal','pending','missing','older'].includes(scenario)){
    await page.getByText('Jornada terminada · Pendiente de liquidar',{exact:true}).waitFor();
    await next();
    await page.locator('input[type=number]').fill('1600');
    await page.locator('textarea').fill('Faltan 25 pesos. Revisado con Ana.');
    await page.waitForFunction(()=>window.qaState.drafts.some(r=>r.cash==='1600'&&r.notes.includes('25 pesos')&&r.step===2));
    // Actual wizard draft persistence across a reload, including step.
    await page.reload();await page.getByRole('heading',{name:'Conteo de efectivo'}).waitFor();
    assert.equal(await page.locator('input[type=number]').inputValue(),'1600');
    assert.match(await page.locator('textarea').inputValue(),/25 pesos/);
    await page.getByRole('button',{name:'Actualizar liquidacion',exact:true}).click();
    await page.waitForFunction(()=>window.qaReads.some(r=>r.verifyServer===true));
    assert.equal(await page.locator('input[type=number]').inputValue(),'1600');
    if(scenario==='normal'){await page.locator('input[type=number]').fill('1625');await page.locator('textarea').fill('');}
    await next();await page.locator('input[type=number]').fill(scenario==='normal'?'40':'37');await next();
    const close=page.getByRole('button',{name:'Cerrar liquidacion',exact:true});
    if(['missing','older'].includes(scenario)){
     assert.ok(await close.isDisabled());assert.equal(await page.evaluate(()=>window.qaCloseCalls),0);
     const expected=scenario==='missing'?'No encontramos el registro en el servidor.':'Esta jornada puede estar incluida en una liquidación anterior.';
     assert.ok((await page.locator('body').innerText()).includes(expected));
     assert.ok(!(await page.locator('body').innerText()).includes(scenario==='missing'?'MISSING_SERVER_RECORD':'OLDER_PERIOD_ALREADY_COVERED'));
     await page.getByText('Detalles para soporte',{exact:true}).first().click();
     assert.match(await page.locator('body').innerText(),/MISSING_SERVER_RECORD|OLDER_PERIOD_ALREADY_COVERED/);
    }else{
     await close.click();
     await page.getByRole('heading',{name:scenario==='normal'?'Liquidada':'Cierre guardado en este equipo',exact:true}).waitFor();
     assert.equal(await page.evaluate(()=>window.qaCloseCalls),1);
     if(scenario==='pending'){
      assert.equal(await page.getByRole('heading',{name:'Liquidada',exact:true}).count(),0);
      if(width!==320)await page.screenshot({path:path.join(artifacts,`${width}-pending.png`),fullPage:true});
      await page.getByRole('button',{name:'Reintentar sincronizacion',exact:true}).click();
      await page.getByRole('heading',{name:'Liquidada con diferencias',exact:true}).waitFor();
      assert.equal(await page.evaluate(()=>window.qaCloseCalls),1);
     }
     await page.getByRole('region',{name:'Control de jornada'}).getByText(scenario==='normal'?'Liquidada':'Liquidada con diferencias',{exact:true}).waitFor();
     const summary=page.getByRole('region',{name:'Pendientes de esta jornada'});
     if(scenario==='normal')assert.match(await summary.innerText(),/\$0\.00/);else{assert.match(await summary.innerText(),/\$25\.00/);assert.match(await summary.innerText(),/\$39\.00/);}
     assert.ok((await page.locator('body').innerText()).includes('9'));
    }
   }else if(scenario==='unverified'){
    await page.getByText('Jornada terminada · Pendiente de liquidar',{exact:true}).waitFor();
    await page.getByRole('heading',{name:'Cierre guardado en este equipo',exact:true}).waitFor();
    assert.equal(await page.getByRole('heading',{name:'Liquidada',exact:true}).count(),0);
    await page.getByRole('button',{name:'Simular confirmación del servidor',exact:true}).click();
    await page.getByRole('heading',{name:'Liquidada',exact:true}).waitFor();
   }else{
    await page.getByRole('heading',{name:scenario==='shortage'?'Liquidada con diferencias':'Liquidada',exact:true}).waitFor();
    await page.getByRole('region',{name:'Control de jornada'}).getByText(scenario==='shortage'?'Liquidada con diferencias':'Liquidada',{exact:true}).waitFor();
    if(scenario==='shortage'){
     const summary=page.getByRole('region',{name:'Pendientes de esta jornada'});
     assert.match(await summary.innerText(),/\$25\.00/);assert.match(await summary.innerText(),/\$39\.00/);
     assert.match(await page.locator('body').innerText(),/\$1,625\.00/);
    }
    assert.equal(await page.getByRole('button',{name:'Cerrar liquidacion',exact:true}).count(),0);
   }
   if(['shortage','pending'].includes(scenario)){
    const banner=page.getByRole('heading',{name:'Liquidada con diferencias',exact:true}).locator('xpath=ancestor::section[1]');
    assert.equal(await banner.evaluate(e=>getComputedStyle(e).backgroundColor),'rgb(255, 251, 235)');
    assert.equal(await page.getByRole('heading',{name:'Liquidada',exact:true}).count(),0);
   }
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`${width}/${scenario}: overflow `+JSON.stringify(await page.evaluate(()=>[...document.querySelectorAll("*")].filter(e=>e.getBoundingClientRect().right>innerWidth).map(e=>({tag:e.tagName,cls:e.className,text:e.textContent.slice(0,80),w:e.getBoundingClientRect().width})).slice(-12))));
   if(width!==320)await page.screenshot({path:path.join(artifacts,`${width}-${scenario}.png`),fullPage:true});
   assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
   results.push({width,scenario,status:'PASS'});await context.close();
  }
 }
 // A failed read-only server verification blocks closing and preserves the draft.
 const failed=await browser.newContext({viewport:{width:390,height:950}}),failurePage=await failed.newPage();
 await failed.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
 await failurePage.goto(origin+'/liquidaciones/demo?scenario=normal');
 await failurePage.getByRole('button',{name:'Continuar',exact:true}).click();
 await failurePage.locator('input[type=number]').fill('1599');
 await failurePage.evaluate(()=>window.qaRefreshFail=true);
 await failurePage.getByRole('button',{name:'Actualizar liquidacion',exact:true}).click();
 await failurePage.getByText('No se pudo actualizar este equipo',{exact:true}).waitFor();
 assert.equal(await failurePage.locator('input[type=number]').inputValue(),'1599');
 await failurePage.getByRole('button',{name:'Continuar',exact:true}).click();await failurePage.getByRole('button',{name:'Continuar',exact:true}).click();
 assert.ok(await failurePage.getByRole('button',{name:'Verifica la jornada para cerrar',exact:true}).isDisabled());
 assert.equal(await failurePage.evaluate(()=>window.qaCloseCalls),0);
 await failurePage.evaluate(()=>window.qaRefreshFail='rpc');await failurePage.getByRole('button',{name:'Actualizar liquidacion',exact:true}).click();
 await failurePage.getByText('Falta habilitar la comprobación de Liquidaciones. Pide a administración que la habilite. Tu captura sigue guardada; todavía no se confirmó ninguna entrega.',{exact:true}).waitFor();
 assert.ok(await failurePage.getByRole('button',{name:'Verifica la jornada para cerrar',exact:true}).isDisabled());
 await failurePage.screenshot({path:path.join(artifacts,'390-missing-rpc.png'),fullPage:true});
 await failed.close();
 // The list is a local harness; the production list is outside this task's owned files.
 const ctx=await browser.newContext(),page=await ctx.newPage();
 await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
 await page.goto(origin+'/liquidaciones?scenario=normal');await page.getByLabel('Filtrar vendedor').fill('Ana');await page.getByRole('link',{name:'Abrir jornada de Ana'}).click();await page.getByRole('button',{name:'Volver',exact:true}).click();assert.equal(await page.getByLabel('Filtrar vendedor').inputValue(),'Ana');await ctx.close();
 await fs.writeFile(path.join(artifacts,'results.json'),JSON.stringify({results,filter:'local harness preserved (production list outside scope)',readFailure:'blocks closing and preserves draft',returnMarkers:'missing, invalid, mismatched cutoff, equivalent timezone checked',externalRequests:0},null,2));
 console.log(`PASS: ${results.length} browser cases; actual 4-step wizard, draft/reload, server preflight blocks, ACK/receipt guard, shortage amounts, worker status, no external requests; local list filter preserved.`);
}finally{await browser?.close();server.httpServer.closeAllConnections();await server.close();}

