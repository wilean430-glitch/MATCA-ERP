import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.MATCA_PLAYWRIGHT_MODULE || 'playwright');
const user='11111111-1111-4111-8111-111111111111';
const main = `
import React from 'react';
import {createRoot} from 'react-dom/client';
import {SyncPage} from '@/pages/SyncPage';
import {offlineDb} from '@/lib/offline/db';
import {setSyncIdentity} from '@/lib/offline/syncIdentity';
import {confirmCurrentDataEpoch} from '@/lib/offline/dataEpoch';
import '@/styles/globals.css';
setSyncIdentity('${user}');confirmCurrentDataEpoch();
await offlineDb.open();
if(location.search.includes('seed=1') && !await offlineDb.sales.count()){
 const now=new Date().toISOString();
 await offlineDb.visits.put({id:'visit',local_id:'visit',seller_id:'${user}',store_id:'store',status:'en_curso',sync_status:'synced'});
 await offlineDb.sales.put({id:'sale',local_id:'sale',seller_id:'${user}',visit_id:'visit',total:13,sync_status:'pending'});
 await offlineDb.syncQueue.add({localId:'sale',actorUserId:'${user}',entityName:'sale',tableName:'sales',operation:'upsert',
 payload:{id:'sale',seller_id:'${user}',visit_id:'visit',total:13},status:'pending',retryCount:0,createdAt:now,updatedAt:now});
}
createRoot(document.getElementById('root')).render(React.createElement(SyncPage));
`;
const server=await createServer({
  server:{host:'127.0.0.1',port:5189,strictPort:true},
  plugins:[{name:'isolated-recovery-qa',enforce:'pre',transform(code,id){
    const file=id.replaceAll('\\','/').split('?')[0];
    if(file.endsWith('/src/main.tsx')) return main;
    if(file.endsWith('/src/app/providers/AuthProvider.tsx')) return `export function useAuth(){return {user:{id:'${user}'},roles:['Vendedor']};}export function AuthProvider({children}){return children;}`;
    if(file.endsWith('/src/lib/supabase/client.ts')) return `export const supabase={auth:{getSession:async()=>({data:{session:{user:{id:'${user}'}}},error:null})},rpc:async(name,args)=>{
      if(name!=='pull_sync_delta') throw new Error('QA rejects remote writes');
      window.qaPulls=(window.qaPulls||0)+1;
      if(window.qaPullFailure) return {error:{message:'QA interrupted download'},data:null};
      const id='22222222-2222-4222-8222-222222222222',hash='a'.repeat(32);
      const known=args.p_known.some(row=>row.table==='products'&&row.id===id&&row.hash===hash);
      return {error:null,data:{protocol:1,complete:true,scope:{userId:'${user}',includeTeam:false,includePlanning:false},snapshotAt:new Date().toISOString(),totalRows:1,
        changes:known?[]:[{table:'products',id,hash,row:{id,name:'Papa QA',current_stock:10}}],removed:[]}};
    },from:()=>{throw new Error('QA rejects all remote database access')}};`;
    return null;
  }}],
});
let browser;
try{
  await server.listen();
  const port=server.httpServer.address().port, origin='http://127.0.0.1:'+port;
  assert.equal((await fetch(origin+'/sync')).status,200);
  console.log('Isolated browser QA server ready on '+origin);
  browser=await chromium.launch({headless:true,channel:process.env.MATCA_BROWSER_CHANNEL || 'msedge',args:['--no-proxy-server']});
  const errors=[];
  const source=await browser.newContext({viewport:{width:390,height:844},acceptDownloads:true});
  await source.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  const page=await source.newPage();page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{if(message.type()==='error') console.error('QA browser:',message.text());});
  await page.goto(origin+'/sync?seed=1',{waitUntil:'domcontentloaded',timeout:60000});
  await page.getByRole('button',{name:'Descargar respaldo'}).waitFor();
  const downloadEvent=page.waitForEvent('download');
  await page.getByRole('button',{name:'Descargar respaldo'}).click();
  const download=await downloadEvent;
  const text=await fs.readFile(await download.path(),'utf8'), backup=JSON.parse(text);
  assert.equal(backup.userId,user);assert.equal(backup.format,'matca-recovery');
  assert.equal(backup.tables.sales[0].total,13);
  const target=await browser.newContext({viewport:{width:390,height:844}});
  await target.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  const recovered=await target.newPage();recovered.on('pageerror',error=>errors.push(error.message));
  await recovered.goto(origin+'/sync',{waitUntil:'domcontentloaded',timeout:60000});
  await recovered.getByRole('button',{name:'Recuperar respaldo'}).waitFor();
  const file={name:'qa-recovery.json',mimeType:'application/json',buffer:Buffer.from(text)};
  await recovered.locator('input[type=file]').setInputFiles(file);
  await recovered.getByRole('button',{name:'Confirmar recuperacion'}).waitFor();
  await recovered.getByRole('button',{name:'Cancelar',exact:true}).click();
  assert.equal(await recovered.evaluate(async()=>{const {offlineDb}=await import('/src/lib/offline/db.ts');return offlineDb.sales.count();}),0);
  await recovered.locator('input[type=file]').setInputFiles(file);
  await recovered.getByRole('button',{name:'Confirmar recuperacion'}).click();
  await recovered.getByText(/Recuperacion completa:/).waitFor();
  const rows=await recovered.evaluate(async()=>{const {offlineDb}=await import('/src/lib/offline/db.ts');return {sale:await offlineDb.sales.get('sale'),queue:await offlineDb.syncQueue.toArray()};});
  assert.equal(rows.sale.total,13);assert.equal(rows.queue.length,1);assert.equal(rows.queue[0].status,'error');
  await recovered.reload();await recovered.getByRole('button',{name:'Recuperar respaldo'}).waitFor();
  assert.equal(await recovered.evaluate(async()=>{const {offlineDb}=await import('/src/lib/offline/db.ts');return offlineDb.sales.count();}),1);
  const damaged=JSON.parse(text);damaged.tables.sales[0].total=999;
  await recovered.locator('input[type=file]').setInputFiles({...file,buffer:Buffer.from(JSON.stringify(damaged))});
  await recovered.getByText(/alterado o incompleto/).waitFor();
  const screenshots=path.resolve('backups/recovery-browser-qa');await fs.mkdir(screenshots,{recursive:true});
  for(const [name,width,height] of [['mobile',390,844],['desktop',1280,900]]){
    await recovered.setViewportSize({width,height});
    assert.ok(await recovered.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'controls must fit viewport');
    await recovered.screenshot({path:path.join(screenshots,name+'.png'),fullPage:true});
  }
  const clean=await browser.newContext({viewport:{width:390,height:844}});
  await clean.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  const sync=await clean.newPage();sync.on('pageerror',error=>errors.push(error.message));
  await sync.goto(origin+'/sync',{waitUntil:'domcontentloaded',timeout:60000});
  await sync.getByRole('button',{name:'Sincronizar ahora'}).click();
  await sync.getByText('Envios confirmados y datos compartidos actualizados.',{exact:true}).waitFor();
  await sync.getByRole('button',{name:'Sincronizar ahora'}).click();
  await sync.waitForFunction(()=>window.qaPulls===2);
  await sync.getByRole('button',{name:'Sincronizar ahora'}).waitFor({state:'visible'});
  const cached=await sync.evaluate(async()=>{const {offlineDb}=await import('/src/lib/offline/db.ts');return {products:await offlineDb.products.toArray(),state:await offlineDb.syncPullState.toArray()};});
  assert.equal(cached.products[0].current_stock,10);
  await sync.evaluate(()=>{window.qaPullFailure=true;});
  await sync.getByRole('button',{name:'Sincronizar ahora'}).click();
  await sync.getByText('Envios confirmados. La descarga tiene avisos pendientes de revision.',{exact:true}).waitFor();
  const retained=await sync.evaluate(async()=>{const {offlineDb}=await import('/src/lib/offline/db.ts');return {products:await offlineDb.products.toArray(),state:await offlineDb.syncPullState.toArray()};});
  assert.deepEqual(retained,cached,'failed pull retains the last complete source and business cache');
  await sync.screenshot({path:path.join(screenshots,'incremental-mobile.png'),fullPage:true});
  await clean.close();
  assert.deepEqual(errors,[]);
  console.log('PASS: Chromium mobile/desktop recovery plus unified initial/quiet/failed pull; last complete cache retained. Isolated QA makes no production requests.');
}finally{await browser?.close();await server.close();}
