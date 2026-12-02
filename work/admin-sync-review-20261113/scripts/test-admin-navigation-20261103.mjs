import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {chromium}=require('C:/Users/Leonardo/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const browser=await chromium.launch({channel:'msedge',headless:true,args:['--no-proxy-server']});
await fs.mkdir('outputs/admin-navigation-qa',{recursive:true});
try{for(const width of [1440,390,320]){
 const context=await browser.newContext({viewport:{width,height:1000}}),page=await context.newPage(),errors=[];
 page.on('pageerror',e=>{errors.push(e.message);console.log(e.message)});
 await context.route('**/*',r=>new URL(r.request().url()).origin==='http://127.0.0.1:4310'?r.continue():r.abort());
 await page.goto('http://127.0.0.1:4310',{waitUntil:'networkidle',timeout:120000});
 await page.getByRole('heading',{name:'Tu operación, en orden'}).waitFor().catch(async e=>{console.log((await page.locator('body').innerText()).slice(0,2000));throw e});
 await page.screenshot({path:`outputs/admin-navigation-qa/${width}-home.png`,fullPage:true});
 if(width<821)await page.getByRole('button',{name:'Menú',exact:true}).click();
 const nav=page.locator('#admin-menu');
 await nav.getByRole('button',{name:'Operación comercial',exact:true}).click();
 await nav.getByRole('link',{name:'Rutas',exact:true}).click();
 await page.getByRole('link',{name:'Asignar responsables',exact:true}).click();
 if(width<821)await page.getByRole('button',{name:'Menú',exact:true}).click();
 assert.equal(await nav.locator('[aria-current="page"]').innerText(),'Rutas');
 await nav.getByRole('button',{name:'Equipo',exact:true}).click();
 assert.equal(await nav.getByRole('button',{name:'Operación comercial',exact:true}).getAttribute('aria-expanded'),'false');
 await nav.getByRole('link',{name:'Sueldos y adelantos',exact:true}).click();
 assert.match(page.url(),/tab=payments/);
 if(width<821)await page.getByRole('button',{name:'Menú',exact:true}).click();
 assert.equal(await nav.locator('[aria-current="page"]').innerText(),'Sueldos y adelantos');
 await nav.getByRole('link',{name:'Áreas de trabajo',exact:true}).click();
 await page.reload({waitUntil:'networkidle'});
 if(width<821)await page.getByRole('button',{name:'Menú',exact:true}).click();
 assert.equal(await nav.locator('[aria-current="page"]').innerText(),'Áreas de trabajo');
 for(const name of ['Operación comercial','Producción y almacén','Equipo','Administración']){
 const toggle=nav.getByRole('button',{name,exact:true});
 if(await toggle.getAttribute('aria-expanded')!=='true')await toggle.click();
 assert.equal(await nav.locator('.admin-group-toggle[aria-expanded="true"]').count(),1);
 }
 await page.screenshot({path:`outputs/admin-navigation-qa/${width}-menu.png`,fullPage:true});
 if(width<821){await page.keyboard.press('Escape');assert.equal(await page.getByRole('button',{name:'Menú',exact:true}).getAttribute('aria-expanded'),'false');assert.equal(await page.evaluate(()=>document.body.style.overflow),'');await page.getByRole('button',{name:'Menú',exact:true}).click();await nav.getByRole('button',{name:'Cerrar menú'}).focus();await page.keyboard.press('Shift+Tab');assert.equal(await page.evaluate(()=>document.activeElement?.textContent),'Sincronización');await page.keyboard.press('Tab');assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('aria-label')),'Cerrar menú');await page.keyboard.press('Escape');}
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'no horizontal overflow');
 assert.deepEqual(errors,[]);await context.close();console.log(`${width}px: accordion, deep links, query selection, assignments, responsive layout and keyboard checks passed`);
}}finally{await browser.close();}

