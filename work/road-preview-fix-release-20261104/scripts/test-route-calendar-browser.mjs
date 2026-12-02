import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createServer } from 'vite';
const require=createRequire(import.meta.url);
const {chromium}=require('C:/Users/Leonardo/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const main=`import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
import {RouteCard} from '@/pages/RoutesPage';import {RouteVisitScheduleDialog} from '@/features/routes/RouteVisitScheduleDialog';
import {firstRouteVisit,addCalendarDays} from '@/features/routes/visitCalendar';import {businessDateKey} from '@/domain/seller-operation/journeyPeriod';import '@/styles/globals.css';
const today=businessDateKey(),day=new Date(today+'T12:00:00Z').toLocaleDateString('es-MX',{weekday:'long',timeZone:'UTC'}),route={id:'r',name:'Ruta Roble',code:'ROBLE',visit_day:day,owner_operator_id:'op',max_stores:20};
const stores=[{id:'a',name:'La bendicion de Dios',visit_frequency:'Quincenal'},{id:'b',name:'Super chiquis',visit_frequency:'Quincenal'},{id:'c',name:'Tienda nueva',visit_frequency:'Quincenal'}].map(s=>({...s,visit_day:day,operative_status:'activa',owner_operator_id:'op'}));
window.qaWrites=[];window.qaToday=today;window.qaNext=addCalendarDays(today,7);window.qaWrong=addCalendarDays(today,1);
function App(){const [dialog,setDialog]=useState(null),[anchors,setAnchors]=useState({}),[busy,setBusy]=useState(false),[error,setError]=useState('');
const assigned=stores.slice(0,2).map((s,i)=>({id:'stop'+i,store_id:s.id,route_id:'r',is_active:true,sequence:i+1,stores:s,visit_cycle_start_date:anchors[s.id]||window.qaNext}));
const open=(ids,adding=false)=>{setError('');setDialog({ids,adding})};const props={route,assignedStores:assigned,availableStores:[stores[2]],allStores:stores,isEditing:false,editCode:'',editName:'',selectedStoreId:'c',sellers:[],routes:[route],routeStores:assigned,selectedDay:day,editVisitDay:day,editMaxStores:'20',editDefaultSellerId:'',canManageCalendar:!location.search.includes('readonly'),
onStartEdit:()=>{},onCancelEdit:()=>{},onEditCodeChange:()=>{},onEditNameChange:()=>{},onEditVisitDayChange:()=>{},onEditMaxStoresChange:()=>{},onEditDefaultSellerChange:()=>{},onSaveEdit:async()=>{},onDeleteRoute:async()=>{},onPrepareToday:async()=>{},onSelectStore:()=>{},onAddStore:async()=>open(['c'],true),onRemoveStore:async()=>{},onApplyExchange:async()=>{},onSchedule:(_,id)=>open(id?[id]:['a','b'])};
const confirm=async(date,ids)=>{setBusy(true);await new Promise(resolve=>setTimeout(resolve,250));if(location.search.includes('fail')){setError('La programacion cambio. Actualiza antes de confirmar.');setBusy(false);return;}window.qaWrites.push({date,ids});setAnchors(a=>({...a,...Object.fromEntries(ids.map(id=>[id,date]))}));setBusy(false);setDialog(null)};
return <main className='routes-page' style={{maxWidth:1280,margin:'auto',padding:16}}><RouteCard {...props}/>{dialog&&<RouteVisitScheduleDialog title={dialog.adding?'Agregar tienda a la ruta':'Programar visitas'} day={day} initialDate={today} stores={stores.filter(s=>dialog.ids.includes(s.id)).map(s=>({id:s.id,name:s.name,frequency:s.visit_frequency}))} busy={busy} error={error} onCancel={()=>setDialog(null)} onConfirm={confirm}/>}</main>}
createRoot(document.getElementById('root')).render(<App/>);`;
const server=await createServer({configFile:false,cacheDir:'outputs/route-calendar-qa/vite-cache',optimizeDeps:{noDiscovery:true,include:['react','react-dom','react-dom/client','react/jsx-runtime','react/jsx-dev-runtime','react-router-dom','lucide-react','leaflet','react-leaflet']},resolve:{alias:{'@':path.resolve('src')}},server:{host:'127.0.0.1',port:0},plugins:[{name:'calendar-qa',enforce:'pre',transform(code,id){const f=id.replaceAll('\\','/').split('?')[0];
if(f.endsWith('/src/main.tsx'))return main;
if(f.endsWith('/src/features/routes/dailyRouteOrders.ts'))return 'export const readDailyRouteOrder=async()=>null;export const saveDailyRouteOrder=async()=>{throw Error("No writes")};';
if(f.endsWith('/src/app/providers/AuthProvider.tsx'))return 'export function useAuth(){return {}}';
if(f.endsWith('/src/domain/routes/routeExecution.ts'))return 'export const getTodayDateKey=()=>new Date().toISOString().slice(0,10);';
if(f.endsWith('/src/lib/supabase/client.ts'))return 'export const supabase=new Proxy({},{get(){throw Error("Production forbidden")}});';return null;}}]});
let browser;
try{
await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port;console.log('Calendar QA: '+origin);
browser=await chromium.launch({channel:'msedge',headless:true,args:['--no-proxy-server']});const output=path.resolve('outputs/route-calendar-qa');await fs.mkdir(output,{recursive:true});
for(const width of [320,390,1440]){
 const context=await browser.newContext({viewport:{width,height:900}});await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
 const page=await context.newPage(),errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
 await page.goto(origin,{waitUntil:'domcontentloaded',timeout:120000});await page.getByRole('button',{name:'Programar visitas',exact:true}).waitFor({timeout:60000});
 await page.getByRole('button',{name:'Programar visitas',exact:true}).click();const dialog=page.getByRole('dialog');await dialog.waitFor();
 const today=await page.evaluate(()=>window.qaToday),next=await page.evaluate(()=>window.qaNext),wrong=await page.evaluate(()=>window.qaWrong);
 assert.equal(await dialog.locator('input[type=date]').inputValue(),today);
 await dialog.locator('input[type=date]').fill(wrong);assert.ok(await dialog.getByRole('button',{name:'Confirmar programacion'}).isDisabled());
 await dialog.getByRole('button',{name:/Usar /}).click();assert.equal(await dialog.locator('input[type=date]').inputValue(),next);
 await dialog.getByRole('button',{name:'Cancelar',exact:true}).click();assert.equal((await page.evaluate(()=>window.qaWrites)).length,0);
 await page.getByRole('button',{name:'Programar visitas',exact:true}).click();await dialog.getByRole('checkbox').nth(1).uncheck();
 await page.screenshot({path:path.join(output,width+'-calendar.png'),fullPage:true});
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'page overflow');
 assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth),'dialog overflow');
 await dialog.getByRole('button',{name:'Confirmar programacion'}).click();await dialog.waitFor({state:'detached'});
 assert.deepEqual(await page.evaluate(()=>window.qaWrites),[{date:today,ids:['a']}]);
 await page.getByRole('button',{name:'Programar visita de Super chiquis',exact:true}).click();await page.keyboard.press('Escape');assert.equal(await page.getByRole('dialog').count(),0);
 await page.getByRole('button',{name:'Agregar',exact:true}).click();await dialog.getByRole('button',{name:'Confirmar programacion'}).click();await dialog.waitFor({state:'detached'});
 assert.deepEqual((await page.evaluate(()=>window.qaWrites)).at(-1),{date:today,ids:['c']});
 await page.goto(origin+'/?readonly');await page.getByText('Ruta Roble',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Programar visitas',exact:true}).count(),0);assert.equal(await page.getByRole('button',{name:/Programar visita de/}).count(),0);
 await page.goto(origin+'/?fail');await page.getByRole('button',{name:'Programar visitas',exact:true}).click();await dialog.getByRole('button',{name:'Confirmar programacion'}).click();await dialog.getByRole('alert').filter({hasText:'La programacion cambio'}).waitFor();assert.equal((await page.evaluate(()=>window.qaWrites)).length,0);
 assert.deepEqual(errors,[]);await context.close();
}
console.log('PASS: actual route calendar UI at 320/390/1440, explicit dates, weekday correction, cancel/Escape, bulk selection, single-store/add controls, readonly profile and conflict visibility.');
}finally{await browser?.close();server.httpServer?.closeAllConnections();await server.close();}
