const {chromium}=require('C:/Users/Leonardo/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{const browser=await chromium.launch({channel:'msedge',headless:true});try{
 const page=await browser.newPage({viewport:{width:1280,height:900}}),errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.goto('http://127.0.0.1:4462/cambios');await page.getByRole('heading',{name:'Historial de cambios',exact:true}).waitFor();await page.waitForSelector('.changes-table tbody tr');
 assert.ok(page.url().endsWith('/reportes?view=cambios'));
 assert.equal(await page.getByRole('link',{name:'Cambios',exact:true}).count(),0,'No standalone sidebar link');
 assert.equal(await page.locator('.changes-table tbody tr').count(),10);
 assert.equal(await page.locator('.changes-summary article').nth(0).locator('strong').innerText(),'22');
 assert.equal(await page.locator('.changes-table tbody tr').first().locator('.change-store strong').innerText(),'Tienda Ejemplo 22');
 await page.getByRole('button',{name:'Siguiente',exact:true}).click();assert.equal(await page.locator('.changes-table tbody tr').count(),10);
 await page.getByRole('button',{name:'Siguiente',exact:true}).click();assert.equal(await page.locator('.changes-table tbody tr').count(),2);
 await page.getByLabel('Buscar tienda o producto').fill('Tienda Ejemplo 01');assert.equal(await page.locator('.changes-table tbody tr').count(),1);
 const row=page.locator('.changes-table tbody tr');assert.equal(await row.locator('.change-received').innerText(),'3');assert.equal(await row.locator('.change-delivered').innerText(),'3');
 await page.getByRole('button',{name:'Ver cambio de Tienda Ejemplo 01'}).click();await page.getByRole('region',{name:'Detalle del cambio'}).waitFor();
 await page.getByRole('heading',{name:'Recogió de la tienda'}).waitFor();assert.ok((await page.locator('#changes-detail').innerText()).includes('Papa Natural 50 g'));
 await page.getByLabel('Buscar tienda o producto').fill('');await page.getByLabel('Persona',{exact:true}).selectOption('example-cicero');assert.equal(await page.locator('.changes-summary article').first().locator('strong').innerText(),'8');
 await page.getByLabel('Motivo',{exact:true}).selectOption('PRODUCTO_VENCIDO');await page.getByText('No hay cambios para estas fechas y filtros.',{exact:false}).waitFor();
 await page.getByLabel('Persona',{exact:true}).selectOption('all');await page.getByLabel('Motivo',{exact:true}).selectOption('all');
 await page.getByRole('button',{name:'Semana',exact:true}).click();await page.waitForSelector('.changes-table tbody tr');
 const fromWeek=await page.locator('.changes-period').innerText();assert.ok(fromWeek.includes(' al '));
 await page.getByRole('button',{name:'Mes',exact:true}).click();await page.waitForSelector('.changes-table tbody tr');assert.equal(await page.locator('.changes-summary article').first().locator('strong').innerText(),'23');
 await page.getByRole('button',{name:'Día',exact:true}).click();const previous=await page.evaluate(()=>qaPrevious);await page.getByLabel('Fecha de referencia').fill(previous);await page.waitForSelector('.changes-table tbody tr');assert.equal(await page.locator('.changes-summary article').first().locator('strong').innerText(),'1');
 await page.getByText('* Hay registros incompletos:',{exact:false}).waitFor();await page.getByRole('button',{name:'Ver cambio de Tienda Ejemplo 23'}).click();assert.ok((await page.locator('#changes-detail').innerText()).includes('Por revisar'));
 await page.getByLabel('Fecha de referencia').fill('');await page.getByText('Elige una fecha válida para consultar los cambios.').waitFor();assert.equal(await page.locator('.changes-table').count(),0);
 const today=await page.evaluate(()=>qaToday);await page.getByLabel('Fecha de referencia').fill(today);await page.waitForSelector('.changes-table tbody tr');
 await page.evaluate(()=>{window.qaFailure='products'});await page.getByRole('button',{name:'Actualizar',exact:true}).click();await page.getByRole('alert').waitFor();assert.ok((await page.getByRole('alert').innerText()).includes('no es una actualización confirmada'));
 await page.evaluate(()=>{window.qaFailure=''});await page.getByRole('button',{name:'Actualizar',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('[role=alert]'));
 for(const width of [320,390,1280]){await page.setViewportSize({width,height:900});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`No horizontal overflow at ${width}`)}
 await page.setViewportSize({width:1280,height:900});await page.screenshot({path:'outputs-changes-history-review/desktop.png'});
 await page.setViewportSize({width:390,height:844});await page.screenshot({path:'outputs-changes-history-review/mobile.png'});
 // Other Report tabs still open through their original components.
 await page.getByRole('button',{name:'Ventas e historial',exact:true}).click();await page.getByRole('heading',{name:'Reportes de ventas',exact:true}).waitFor();
 await page.getByRole('button',{name:'Resumen operativo',exact:true}).click();await page.getByRole('heading',{name:'Resumen operativo',exact:true}).waitFor();
 await page.getByRole('button',{name:'Cambios',exact:true}).click();await page.waitForSelector('.changes-table tbody tr');
 // On account changes, never display the previous account's rows while a new read fails.
 await page.evaluate(()=>{window.qaDelay=100;window.qaFailure='change_headers';window.qaSetAuth('another-account')});
 await page.getByRole('alert').waitFor();assert.equal(await page.locator('.changes-table').count(),0);
 await page.evaluate(()=>{window.qaFailure='';window.qaDelay=0;window.qaSetAuth('example-supervisor',['Supervisor'])});await page.waitForSelector('.changes-table tbody tr');
 await page.evaluate(()=>qaSetAuth('example-production',['Produccion']));await page.waitForFunction(()=>!document.querySelector('.changes-reports'));
 assert.equal(await page.evaluate(()=>qaWrites),0);assert.deepEqual(errors,[]);
 fs.writeFileSync('outputs-changes-history-review/checks.json',JSON.stringify({passed:true,checks:['legacy link redirect','menu cleanup','chronological order','pagination beyond 14','store and person names','separate 3 received and 3 delivered','product detail','person and reason filters','day/week/month','historical day without sales','incomplete quantities','invalid dates','refresh failure preserves labelled snapshot','widths 320/390/1280','sales and operational tabs unchanged','account switch isolation','role gate','zero writes'],pageErrors:errors},null,2));console.log('PASS: Changes history browser review and read-only regression checks');
 }finally{await browser.close()}})().catch(error=>{console.error(error);process.exitCode=1});
