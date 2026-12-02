import assert from 'node:assert/strict';import fs from 'node:fs/promises';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{chromium}=require('C:/Users/Leonardo/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const origin='http://127.0.0.1:4321',browser=await chromium.launch({channel:'msedge',headless:true,args:['--no-proxy-server']});
await fs.mkdir('outputs/visit-recovery-review/simple-screenshots',{recursive:true});
try{for(const width of [1440,390,320]){
 const context=await browser.newContext({viewport:{width,height:1000}}),page=await context.newPage(),errors=[],external=[];
 page.on('pageerror',e=>errors.push(e.message));await context.route('**/*',r=>{if(new URL(r.request().url()).origin===origin)return r.continue();external.push(r.request().url());return r.abort();});
 await page.goto(origin+'/reprogramaciones',{waitUntil:'networkidle'});
 const group=page.locator('.recovery-approval-group');await group.getByRole('button',{name:'Autorizar 2 visitas',exact:true}).waitFor();assert.equal(await group.count(),1);
 assert.equal(await group.locator('.recovery-compact-stores>li').count(),2);assert.equal(await group.getByRole('combobox').count(),0,'single route needs no selector');
 assert.equal(await group.getByRole('textbox').count(),0,'notes hidden in detail');
 await group.getByRole('button',{name:'Cambiar fecha',exact:true}).click();await group.getByLabel('Fecha de regreso').fill('2026-11-05');assert.ok(await group.getByRole('button',{name:'Autorizar 2 visitas',exact:true}).isDisabled());await group.getByText(/No hay ruta asignada/).waitFor();
 await group.getByLabel('Fecha de regreso').fill('2026-11-04');assert.ok(await group.getByRole('button',{name:'Autorizar 2 visitas',exact:true}).isEnabled());
 await group.getByRole('button',{name:'Cambiar fecha',exact:true}).click();
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:`outputs/visit-recovery-review/simple-screenshots/${width}-admin.png`,fullPage:true});
 await group.getByRole('button',{name:'Autorizar 2 visitas',exact:true}).click();await page.getByRole('status').filter({hasText:'2 visitas autorizadas.'}).waitFor();
 assert.equal(await page.locator('.recovery-approval-group').count(),0);assert.equal(await page.getByRole('list',{name:'Recorrido con reprogramaciones'}).locator('li').count(),3);
 await page.getByRole('link',{name:'Ver ejemplo del celular del prospectista →',exact:true}).click();await page.getByRole('heading',{name:'Pendientes por recuperar',exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:/Autorizar/}).count(),0,'prospector has no authorization control');
 const picker=page.locator('.recovery-field-picker');await picker.getByRole('heading',{name:'¿Qué tiendas dejamos para otro día?',exact:true}).waitFor();
 await picker.getByLabel('Seleccionar Tienda Juanito · ejemplo',{exact:true}).check();await picker.getByLabel('Seleccionar La Esquinita · ejemplo',{exact:true}).check();
 await picker.getByRole('button',{name:'Mañana',exact:true}).click();assert.equal(await picker.locator('input[type=date]:visible').count(),0,'tomorrow hides calendar');
 assert.equal(await picker.getByRole('textbox').count(),0);await picker.getByRole('button',{name:'Enviar propuesta · 2 tiendas',exact:true}).click();await picker.getByRole('status').filter({hasText:'2 propuestas confirmadas'}).waitFor();
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await picker.screenshot({path:`outputs/visit-recovery-review/simple-screenshots/${width}-field-picker.png`});
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.equal(await page.evaluate(()=>window.reviewWriteAttempts),0);
 console.log(`${width}: one group, automatic route, explicit no-route state, one-click approval, minimal field checklist/tomorrow, role restrictions; no real writes`);await context.close();
}}finally{await browser.close();}
