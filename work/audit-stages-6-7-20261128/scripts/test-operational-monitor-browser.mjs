import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createServer} from './compiled-browser-fixture.mjs';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.MATCA_PLAYWRIGHT_MODULE||'playwright');
const actor='11111111-1111-4111-8111-111111111111',seller='22222222-2222-4222-8222-222222222222';
const source={protocol:1,complete:true,userId:actor,snapshotAt:'2026-10-15T17:00:00Z',devices:[],
 workers:[{id:seller,name:'Cicero',roles:['Vendedor','Prospector']},{id:'other',name:'Prospectista con nombre largo para comprobar el ajuste en pantalla',roles:['Prospector']}],rows:[]};
const add=(table,row)=>source.rows.push({table,id:row.id,row});
add('products',{id:'p',name:'Papa Natural',sku:'PAP-NAT'});
add('stores',{id:'t',name:'Tienda de prueba',operative_status:'activa',visit_frequency:'Semanal'});
add('route_assignments',{id:'a',user_id:seller,is_active:true,routes:{id:'r',name:'Ruta Jueves',visit_day:'Jueves'}});
add('route_stores',{id:'rs',route_id:'r',store_id:'t',sequence:1,is_active:true});
add('seller_journeys',{id:'j',seller_id:seller,route_id:'r',started_at:'2026-10-15T14:00:00Z',status:'active'});
add('visits',{id:'v',seller_id:seller,route_id:'r',store_id:'t',arrival_at:'2026-10-15T15:00:00Z',status:'cerrada',final_outcome:'VENTA_REALIZADA'});
add('sales',{id:'s',seller_id:seller,store_id:'t',sold_at:'2026-10-15T16:00:00Z',subtotal:26,discount_total:0,total:26,status:'cobrada'});
add('sale_items',{id:'i',sale_id:'s',product_id:'p',quantity:2,unit_price:13,discount_amount:0,subtotal:26});
add('seller_loads',{id:'l',seller_id:seller,received_at:'2026-10-15T14:00:00Z'});
add('seller_load_items',{id:'li',seller_load_id:'l',product_id:'p',received_quantity:25});
add('movements',{id:'m',seller_id:seller,product_id:'p',created_at:'2026-10-15T16:00:00Z',quantity:-2});
const main=`import React from 'react';import {createRoot} from 'react-dom/client';
import {MemoryRouter,Routes,Route} from 'react-router-dom';import {OperationalMonitorPage} from '@/pages/OperationalMonitorPage';
import {setSyncIdentity} from '@/lib/offline/syncIdentity';import '@/styles/globals.css';
window.qaActor='${actor}';setSyncIdentity(window.qaActor);
window.addEventListener('qa-auth',()=>setSyncIdentity(window.qaActor));
createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={['/monitoreo']}><Routes><Route path='/monitoreo' element={<OperationalMonitorPage/>}/><Route path='/monitoreo/:workerId' element={<OperationalMonitorPage/>}/></Routes></MemoryRouter>);`;
const server=await createServer({cacheDir:'outputs/operational-monitor-qa/build',resolve:{alias:{'@':path.resolve('src')}},server:{host:'127.0.0.1',port:5191,strictPort:true},plugins:[{name:'monitor-qa',enforce:'pre',transform(code,id){
 const file=id.replaceAll('\\','/').split('?')[0];
 if(file.endsWith('/src/main.tsx'))return main;
 if(file.endsWith('/src/app/providers/AuthProvider.tsx'))return `import {useEffect,useState} from 'react';export function useAuth(){const[id,setId]=useState(window.qaActor);useEffect(()=>{const update=()=>setId(window.qaActor);window.addEventListener('qa-auth',update);return()=>window.removeEventListener('qa-auth',update)},[]);return {user:{id},roles:['Administrador']};}`;
 if(file.endsWith('/src/lib/supabase/client.ts'))return `const source=${JSON.stringify(source)};export const supabase={rpc:(name,args)=>{
 window.qaCalls=(window.qaCalls||[]).concat([name]);
 if(name==='journey_control_command'){
  if(args.p_command!=='snapshot')throw Error('Mutation forbidden in monitor fixture');
  return {abortSignal:()=>Promise.resolve({data:{protocol:1,actor_id:window.qaActor,seller_id:args.p_body.seller_id,today:'2026-10-15',manager:true,journeys:[],requests:[],routes:[]},error:null})};
 }
 if(name==='prospectist_compensation_snapshot')return {data:{protocol:1,complete:true,actorId:window.qaActor,snapshotAt:source.snapshotAt,people:[]},error:null};
 if(name==='list_sync_device_health')return {data:{protocol:1,userId:window.qaActor,serverNow:source.snapshotAt,devices:[]},error:null};
 if(name!=='operational_monitor_live')throw Error('Unexpected RPC in read-only fixture: '+name);
 if(window.qaFail)return {error:{message:'Consulta interrumpida',code:window.qaDenied?'42501':'NETWORK'},data:null};
 const result={...source,userId:args.p_actor_id,locations:[],workers:window.qaRevoked?[]:source.workers};
 if(window.qaDelay)return new Promise(resolve=>window.qaFinish=()=>resolve({data:result,error:null}));
 return {data:result,error:null};}};`;
 return null;
}}]});
let browser;
try {
 await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port;
 browser=await chromium.launch({headless:true,channel:'msedge',args:['--no-proxy-server']});
 const context=await browser.newContext({viewport:{width:390,height:844}});
 await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
 const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin,{waitUntil:'domcontentloaded',timeout:60000});
 await page.getByRole('link',{name:'Cicero',exact:true}).waitFor();
 assert.equal(await page.locator('.op-monitor-team > li').count(),2);
 await page.getByLabel('Buscar persona').fill('Cicero');assert.equal(await page.locator('.op-monitor-team > li').count(),1);
 await page.getByLabel('Buscar persona').fill('');await page.getByLabel('Perfil',{exact:true}).selectOption('Vendedor');assert.equal(await page.locator('.op-monitor-team > li').count(),1);
 await page.getByRole('link',{name:'Cicero',exact:true}).click();
 await page.getByRole('tab',{name:'Resumen',exact:true}).focus();await page.keyboard.press('ArrowRight');assert.equal(await page.getByRole('tab',{name:'Ruta',exact:true}).getAttribute('aria-selected'),'true');
 await page.getByRole('tab',{name:'Inventario',exact:true}).click();
 await page.getByRole('heading',{name:'Inventario confirmado',exact:true}).waitFor();
 await page.locator('.monitor-stock').filter({hasText:'23'}).waitFor();await page.getByRole('tab',{name:'Ruta',exact:true}).click();await page.getByText('1 de 1 tiendas finalizadas hoy',{exact:true}).waitFor();
 await page.getByRole('tab',{name:'Ventas',exact:true}).click();
 await page.locator('summary').click();await page.getByText('Papa Natural · 2 piezas',{exact:true}).waitFor();
 const dir=path.resolve('backups/operational-monitor-browser-qa');await fs.mkdir(dir,{recursive:true});
 for(const[name,width,height]of[['mobile',390,844],['narrow',360,800],['desktop',1280,900]]){
  await page.setViewportSize({width,height});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'monitor must fit viewport');
  await page.screenshot({path:path.join(dir,name+'.png'),fullPage:true});
 }
 await page.evaluate(()=>window.qaFail=true);await page.getByRole('button',{name:'Actualizar monitoreo',exact:true}).click();
 await page.getByRole('alert').filter({hasText:'Consulta interrumpida'}).waitFor();assert.equal(await page.getByRole('heading',{name:'Cicero',exact:true}).count(),1);
 await page.getByText('Consulta sin actualizar',{exact:true}).waitFor();
 await page.evaluate(()=>{window.qaFail=false;window.qaRevoked=true;});await page.getByRole('button',{name:'Actualizar monitoreo',exact:true}).click();
 await page.getByText('Este usuario no esta disponible en tu equipo autorizado.',{exact:true}).waitFor();
 assert.equal(await page.getByText('23 piezas',{exact:true}).count(),0);
 await page.getByRole('link',{name:'Equipo',exact:true}).click();await page.getByText('Sin personas disponibles para esta consulta.',{exact:true}).waitFor();
 await page.evaluate(()=>{window.qaRevoked=false;});await page.getByRole('button',{name:'Actualizar monitoreo',exact:true}).click();await page.getByRole('link',{name:'Cicero',exact:true}).waitFor();
 await page.evaluate(()=>{window.qaDelay=true;});await page.getByRole('button',{name:'Actualizar monitoreo',exact:true}).click();await page.waitForFunction(()=>!!window.qaFinish);
 await page.evaluate(()=>{window.qaActor='33333333-3333-4333-8333-333333333333';window.qaFail=true;window.qaDenied=true;window.dispatchEvent(new Event('qa-auth'));window.qaFinish();});
 await page.getByRole('alert').filter({hasText:'Consulta interrumpida'}).waitFor();assert.equal(await page.getByRole('link',{name:'Cicero',exact:true}).count(),0);
 assert.deepEqual(errors,[]);assert.ok((await page.evaluate(()=>window.qaCalls)).every(name=>['operational_monitor_live','list_sync_device_health','journey_control_command','prospectist_compensation_snapshot'].includes(name)));
 console.log('PASS: real monitor page at 360/390/1280, list/search/roles/profile/back, exact inventory/route/sale detail, failure retention, dated stale notice, revocation, late account switch, no production requests.');
} finally {await browser?.close();await server.close();}
