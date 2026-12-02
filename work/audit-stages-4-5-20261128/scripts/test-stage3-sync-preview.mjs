import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createServer} from './compiled-browser-fixture.mjs';
const require=createRequire(import.meta.url),{chromium}=require('C:/Users/Leonardo/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const userId='11111111-1111-4111-8111-111111111111',op='22222222-2222-4222-8222-222222222222';
const mocks={
 'src/app/providers/AuthProvider.tsx':`export const useAuth=()=>({user:{id:'${userId}'},roles:['Prospector'],currentOperator:{id:'${op}'}});`,
 'src/lib/offline/unifiedSyncStats.ts':`export const getUnifiedSyncStats=async()=>window.previewStats();`,
 'src/lib/offline/supplementalSync.ts':`export const emptySupplementalSync=()=>({pending:0,errors:0,contacts:0,firstSales:0});export const getSupplementalSyncState=async()=>window.previewStats().supplemental;export const registerSupplementalSync=()=>()=>{};export const flushSupplementalSync=async()=>{if(window.previewCase==='error')throw Error('Este resultado necesita revisión; se conserva en el dispositivo.');window.previewCase='ready';window.dispatchEvent(new CustomEvent('offline-sync-finished'));};`,
 'src/lib/offline/sync-engine.ts':`export const classifySyncError=()=>({category:'recovery',retryable:true});export const retrySyncRecord=async()=>{};`,
 'src/lib/offline/syncCoordinator.ts':`export const getIsUnifiedSyncRunning=()=>false;export const runSyncCycle=async()=>({started:true,complete:window.previewCase==='ready',remaining:window.previewStats().pending+window.previewStats().errors});`,
 'src/lib/offline/sharedRefresh.ts':`export const getSharedRefreshState=()=>({userId:'${userId}',running:false,lastSuccessAt:new Date().toISOString(),error:null,warnings:[]});`,
 'src/lib/offline/syncIdentity.ts':`export const getSyncIdentity=()=>({userId:'${userId}',generation:1});export const assertSyncIdentity=()=>{};`,
 'src/lib/offline/localReadDeadline.ts':`export const withLocalReadDeadline=p=>p;`,
 'src/lib/offline/localStorageHealth.ts':`export const getLocalStorageHealth=async()=>({persistent:true,warning:false});`,
 'src/lib/offline/localRecovery.ts':`export const createRecoveryBackup=async()=>{throw Error('Vista de prueba: usa Sync real para descargar respaldos.');};export const inspectRecoveryBackup=createRecoveryBackup;export const restoreRecoveryBackup=createRecoveryBackup;`,
 'src/lib/pwa/registerPwa.ts':`export const APP_RELEASE='Etapa 3 · revisión local';`,
 'src/components/feedback/LocalDeviceHealth.tsx':`export const LocalDeviceHealth=()=>null;`,
 'src/features/denue/api.ts':`export const setDenueScope=()=>{};export const loadDenueWorkspace=async()=>({});`,
};
const main=`import React from 'react';import{createRoot}from'react-dom/client';import{SyncPage}from'./pages/SyncPage';import'./styles/globals.css';
window.previewCase=new URLSearchParams(location.search).get('case')||'contact';window.previewStats=()=>{const contacts=window.previewCase==='contact'?1:0,firstSales=window.previewCase==='sale'?1:0,errors=window.previewCase==='error'?1:0;return{pending:contacts+firstSales,errors,synced:12,otherAccounts:0,lastSyncAt:new Date().toISOString(),records:[],supplemental:{contacts,firstSales,errors,pending:contacts+firstSales}};};
function App(){return <><header style={{padding:'14px 18px',background:'#203038',color:'#fff'}}><strong style={{color:'#7ae6c4'}}>MATCA · Vista previa local</strong><p style={{fontSize:13,margin:'5px 0'}}>Datos de prueba. No registra operaciones reales.</p><label>Ver caso <select aria-label="Caso de revisión" defaultValue={window.previewCase} style={{color:'#163238',marginLeft:8,padding:6,borderRadius:8}} onChange={e=>{window.previewCase=e.target.value;window.dispatchEvent(new CustomEvent('offline-sync-finished'));}}><option value="contact">Resultado pendiente</option><option value="sale">Primera venta pendiente</option><option value="error">Dato que necesita revisión</option><option value="ready">Todo confirmado</option></select></label></header><SyncPage/></>}createRoot(document.getElementById('root')).render(<App/>);`;
await fs.mkdir('outputs/verification/sync-preview',{recursive:true});await fs.rm('outputs/verification/sync-preview/results.json',{force:true});
const server=await createServer({cacheDir:'outputs/verification/sync-preview/build',resolve:{alias:{'@':path.resolve('src')}},plugins:[{name:'stage3-isolated-preview',enforce:'pre',transform(code,id){const file=id.replaceAll('\\','/').split('?')[0];if(file.endsWith('/src/main.tsx'))return main;for(const [name,source]of Object.entries(mocks))if(file.endsWith('/'+name))return source;}}]});
let browser;const errors=[];
try{
 await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port;
 browser=await chromium.launch({channel:'msedge',headless:true});
 for(const width of [390,1280]){const page=await browser.newPage({viewport:{width,height:1100}});page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());await page.goto(origin);await page.getByRole('heading',{name:'Estado local'}).waitFor();
  for(const scenario of ['contact','sale','error','ready']){await page.getByLabel('Caso de revisión').selectOption(scenario);await page.waitForTimeout(150);const text=await page.locator('main').innerText();if(scenario==='contact')assert(text.includes('1 resultado · 0 primeras ventas'));if(scenario==='sale')assert(text.includes('0 resultados · 1 primera venta'));if(scenario==='error')assert(text.includes('1 por revisar'));if(scenario==='ready')assert(!text.includes('Recorridos extra:'));if(scenario==='error')assert(!text.includes('Sin errores de sincronizacion.'));if(scenario==='contact'||scenario==='sale')assert(text.includes('El pendiente corresponde a un recorrido extra.'));assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));if(scenario==='sale'||scenario==='contact')await page.screenshot({path:`outputs/verification/sync-preview/${scenario}-${width}.png`,fullPage:true,timeout:60000,animations:'disabled'});}
  await page.close();
 }
 assert.deepEqual(errors,[]);await fs.writeFile('outputs/verification/sync-preview/results.json',JSON.stringify({passed:true,widths:[390,1280],scenarios:['contact','sale','error','ready'],realSyncPage:true,backendRequestsAllowed:false,realOperations:0},null,2));console.log(JSON.stringify({passed:true,preview:origin,productionPublished:false}));
}catch(error){await fs.writeFile('outputs/verification/sync-preview/results.json',JSON.stringify({passed:false,error:error.message}));throw error;}finally{await browser?.close();if(!process.argv.includes('--serve'))await server.close();}
