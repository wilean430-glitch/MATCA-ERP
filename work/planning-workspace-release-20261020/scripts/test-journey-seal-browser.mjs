import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createServer} from 'vite';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.MATCA_PLAYWRIGHT_MODULE || 'playwright');
const user='11111111-1111-4111-8111-111111111111',closure='22222222-2222-4222-8222-222222222222';
const money={calculationVersion:'explicit-credit-v1',salesAmount:26,cashSalesAmount:26,creditSalesAmount:0,
  registeredPayments:26,cashPayments:26,nonCashPayments:0,creditPayments:0,priorCollections:0,credits:0,
  pendingCashCollections:0,pendingCollections:0,unallocatedPayments:0,expectedCash:26};
const detail={operatorId:'operator',routeCode:'MIERCOLES01',routeName:'Ruta Mulsay',sellerName:'Vendedor QA',
  status:'closed',syncStatus:'pending',syncLabel:'Confirmacion pendiente',priority:'Baja',date:'2026-10-16T03:00:00Z',
  startedAt:'2026-10-15T23:00:00Z',finishedAt:'2026-10-16T02:30:00Z',receivedAt:null,closedAt:'2026-10-16T03:00:00Z',
  isClosed:true,workedMinutes:210,visits:{assigned:1,visited:1,pending:0,completion:100},
  sales:{totalSold:26,totalCollected:26,receivedCash:26,totalPending:0,count:1,piecesSold:2},money,
  changes:{delivered:[],received:[]},inventory:[{productId:'product',productName:'Papa Natural 50g',quantity:1,receivedQuantity:1,unitPrice:13}],
  issues:[],blockingIssues:[],warnings:[],observations:''};
const main=`import React from 'react';import {createRoot} from 'react-dom/client';
  import {MemoryRouter,Routes,Route} from 'react-router-dom';
  import {RouteReceptionDetailPage} from '@/pages/RouteReceptionDetailPage';import '@/styles/globals.css';
  window.qaDetail=${JSON.stringify(detail)};window.qaWrites=0;window.qaStatus='pending';
  if(location.search.includes('missing')){window.qaDetail.isClosed=false;window.qaDetail.closedAt=null;
    const issue={type:'sync',code:'JOURNEY_DATA_INCOMPLETE',severity:'blocking',message:'Falta confirmar la jornada completa: cobros. Sincroniza el celular de origen.'};
    window.qaDetail.issues=[issue];window.qaDetail.blockingIssues=[issue];}
  createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={['/liquidaciones/${closure}']}>
    <Routes><Route path='/liquidaciones/:routeClosureId' element={<RouteReceptionDetailPage/>}/></Routes></MemoryRouter>);`;
const server=await createServer({configFile:false,resolve:{alias:{'@':path.resolve('src')}},server:{host:'127.0.0.1',port:0},plugins:[{name:'journey-seal-ui-qa',enforce:'pre',transform(code,id){
  const file=id.replaceAll('\\','/').split('?')[0];
  if(file.endsWith('/src/main.tsx'))return main;
  if(file.endsWith('/src/app/providers/AuthProvider.tsx'))return `export function useAuth(){return {roles:['Administrador'],user:{id:'${user}'},profile:{display_name:'QA'}};}`;
  if(file.endsWith('/src/pages/routeReceptionData.ts'))return `export const formatMoney=x=>'$'+Number(x).toFixed(2),formatMinutes=x=>x+' min',formatReceptionDate=()=> '15 oct 2026',formatReceptionTime=()=> '17:00';export async function getRouteReceptionDetail(){return window.qaDetail;}`;
  if(file.endsWith('/src/lib/offline/db.ts'))return `export const offlineDb={routeClosures:{toArray:async()=>[{id:'${closure}',daily_closure_status:'closed',sync_status:window.qaStatus}]}};`;
  if(file.endsWith('/src/lib/offline/localLiquidationDraft.ts'))return `export const loadLiquidationDraft=async()=>undefined,saveLiquidationDraft=async()=>({revision:1}),liquidationDraftKey=()=> 'qa',liquidationDraftSource=()=> 'qa';`;
  if(file.endsWith('/src/domain/routes/routeClosure.ts'))return `export async function closeDailyClosure(){window.qaWrites++;throw Error('QA forbids financial writes');}`;
  if(file.endsWith('/src/lib/offline/syncProcessor.ts'))return `export async function processSyncQueue(){window.qaStatus='synced';window.dispatchEvent(new CustomEvent('offline-sync-finished'));}`;
  if(file.endsWith('/src/lib/supabase/client.ts'))return `export const supabase=new Proxy({},{get(){throw Error('QA forbids production access')}});`;
  return null;
}}]});
let browser;
try {
  await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port;
  console.log('Isolated journey seal QA at '+origin);
  browser=await chromium.launch({headless:true,channel:process.env.MATCA_BROWSER_CHANNEL||'msedge',args:['--no-proxy-server']});
  const out=path.resolve('outputs/journey-seal-browser-qa');await fs.mkdir(out,{recursive:true});
  for(const [name,viewport] of [['mobile',{width:390,height:844}],['desktop',{width:1440,height:1000}]]) {
    const context=await browser.newContext({viewport});
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(origin,{waitUntil:'networkidle'});
    await page.getByText('CONFIRMACION PENDIENTE',{exact:true}).waitFor();
    assert.equal(await page.getByText('LIQUIDACION CONFIRMADA',{exact:true}).count(),0);
    await page.screenshot({path:path.join(out,name+'-pending.png'),fullPage:true});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),JSON.stringify(await page.evaluate(()=>[...document.querySelectorAll('*')].filter(e=>e.getBoundingClientRect().right>innerWidth+1).slice(0,12).map(e=>({tag:e.tagName,text:e.textContent.slice(0,100),width:e.getBoundingClientRect().width})))));
    await page.getByRole('button',{name:'Reintentar sincronizacion'}).click();
    await page.getByText('LIQUIDACION CONFIRMADA',{exact:true}).waitFor();
    await page.screenshot({path:path.join(out,name+'-confirmed.png'),fullPage:true});
    await page.goto(origin+'/?missing=1',{waitUntil:'networkidle'});
    for(let step=0;step<3;step++)await page.getByRole('button',{name:'Continuar',exact:true}).click();
    await page.getByText('Faltan datos de la jornada',{exact:true}).waitFor();
    assert.ok((await page.locator('body').innerText()).includes('Falta confirmar la jornada completa: cobros. Sincroniza el celular de origen.'));
    assert.ok(await page.getByRole('button',{name:'Cerrar liquidacion',exact:true}).isDisabled());
    assert.equal(await page.getByText('Liquidacion lista para cerrar',{exact:true}).count(),0);
    assert.equal(await page.evaluate(()=>window.qaWrites),0);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.locator('.route-reception-step-panel').evaluate(async el=>{await Promise.all(el.getAnimations().map(animation=>animation.finished));});
    await page.screenshot({path:path.join(out,name+'-missing.png'),fullPage:true});
    assert.deepEqual(errors,[]);await context.close();
  }
  console.log('PASS: real mobile/desktop liquidation page distinguishes pending from confirmed, missing data remains visible, no overflow or production requests.');
} catch(error) {console.error(error);throw error;}
finally {await browser?.close();server.httpServer?.closeAllConnections();await server.close();}
