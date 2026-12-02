const {chromium}=require('C:/Users/Leonardo/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const assert=require('node:assert/strict');const fs=require('fs');
(async()=>{
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
const page=await browser.newPage({viewport:{width:390,height:844}}),errors=[];
page.on('pageerror',e=>errors.push(e.message));
await page.addInitScript(()=>{
 window.qaWatches=new Map;window.qaCleared=[];window.qaCount=0;window.qaPermission='prompt';window.qaVisible='visible';
 Object.defineProperty(document,'visibilityState',{get:()=>window.qaVisible});
 Object.defineProperty(navigator,'permissions',{value:{query:async()=>({get state(){return window.qaPermission},addEventListener(){},removeEventListener(){}})}});
 Object.defineProperty(navigator,'geolocation',{value:{watchPosition:(success,error)=>{const id=++window.qaCount;window.qaWatches.set(id,{success,error});return id},clearWatch:id=>{window.qaCleared.push(id);window.qaWatches.delete(id)}}});
 window.qaEmit=(lat=20.95,lng=-89.65)=>{for(const w of window.qaWatches.values())w.success({coords:{latitude:lat,longitude:lng,accuracy:12},timestamp:Date.now()})};
});
await page.goto('http://127.0.0.1:4460/mapa-comercial');await page.waitForSelector('.commercial-store-marker');
assert.equal(await page.locator('.commercial-store-marker').count(),130);
assert.equal(await page.evaluate(()=>qaWatches.size),0,'No permission request on first view');
await page.evaluate(()=>{window.qaNodes=[...document.querySelectorAll('.commercial-store-marker')];window.qaInitial=qaMap.getCenter()});
await page.getByRole('button',{name:'Mi ubicación',exact:true}).click();
await page.evaluate(()=>qaEmit());await page.getByText('Tú estás aquí',{exact:true}).waitFor();
assert.equal(await page.evaluate(()=>qaWatches.size),1);
assert.ok(await page.evaluate(()=>Math.abs(qaMap.getCenter().lat-20.95)<.0001));
await page.evaluate(()=>{for(let i=0;i<10;i++)qaEmit(20.95+i*.00001,-89.65)});
assert.ok(await page.evaluate(()=>qaNodes.every(n=>n.isConnected)),'GPS preserves every store marker node');
const reads=await page.evaluate(()=>qaReads);
await page.evaluate(()=>{qaMap.fire('dragstart');qaMap.panBy([100,50],{animate:false});window.qaAfterBrowse=qaMap.getCenter();qaEmit(21,-89.6)});
assert.equal(await page.getByRole('button',{name:'Mi ubicación',exact:true}).getAttribute('aria-pressed'),'false');
assert.ok(await page.evaluate(()=>qaMap.getCenter().equals(qaAfterBrowse)),'GPS must not pull map after browsing');
await page.evaluate(()=>{window.qaOld=[...qaWatches.values()][0];qaVisible='hidden';document.dispatchEvent(new Event('visibilitychange'))});
assert.equal(await page.evaluate(()=>qaWatches.size),0);
await page.evaluate(()=>{qaVisible='visible';document.dispatchEvent(new Event('visibilitychange'))});
assert.equal(await page.evaluate(()=>qaWatches.size),1);
await page.evaluate(()=>{qaOld.success({coords:{latitude:0,longitude:0,accuracy:1},timestamp:Date.now()});qaEmit()});
await page.getByRole('button',{name:/Tienda de ejemplo 016/}).click();
await page.waitForSelector('.leaflet-popup');assert.equal(await page.locator('.leaflet-popup').count(),1);
await page.getByRole('button',{name:'Ver tiendas',exact:true}).filter({visible:true}).first().click();
assert.equal(await page.evaluate(()=>qaReads),reads,'GPS and camera do not reload stores');
await page.evaluate(()=>{for(const w of qaWatches.values())w.error({code:3})});
await page.getByText('El GPS tardó en responder.',{exact:false}).waitFor();assert.equal(await page.evaluate(()=>qaWatches.size),0);
await page.getByRole('button',{name:'Mi ubicación',exact:true}).click();await page.evaluate(()=>{for(const w of qaWatches.values())w.error({code:1})});
await page.getByText('Permiso denegado.',{exact:false}).waitFor();assert.equal(await page.evaluate(()=>qaWatches.size),0);
await page.getByRole('button',{name:'Mi ubicación',exact:true}).click();await page.evaluate(()=>qaEmit());
await page.getByRole('button',{name:'Salir del mapa',exact:true}).click();assert.equal(await page.evaluate(()=>qaWatches.size),0,'Unmount clears GPS');
await page.getByRole('button',{name:'Volver al mapa',exact:true}).click();await page.waitForSelector('.commercial-store-marker');
assert.equal(await page.evaluate(()=>qaWatches.size),0,'New map must not retain old GPS');
for(const width of [320,390,1280]){await page.setViewportSize({width,height:900});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`No overflow at ${width}`)}
await page.setViewportSize({width:390,height:844});await page.getByRole('button',{name:'Mi ubicación',exact:true}).click();await page.evaluate(()=>qaEmit());
await page.getByRole('button',{name:'Ver tiendas',exact:true}).filter({visible:true}).first().click();
await page.waitForTimeout(4500);
console.log('Tiles loaded:',await page.locator('.leaflet-tile-loaded').count());
await page.locator('.commercial-map-canvas').scrollIntoViewIfNeeded();
await page.screenshot({path:'outputs-commercial-map-review/mobile.png'});
assert.deepEqual(errors,[]);fs.writeFileSync('outputs-commercial-map-review/checks.json',JSON.stringify({passed:true,markers:130,checks:['permission','blue point','stable marker nodes on GPS','manual browse','hidden/resume','late GPS callback','single popup','no data reload','timeout/retry','denied','unmount cleanup','mobile widths 320/390/1280'],pageErrors:errors},null,2));console.log('PASS: commercial map lifecycle, camera, markers, privacy and responsive checks');
}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exit(1)});
