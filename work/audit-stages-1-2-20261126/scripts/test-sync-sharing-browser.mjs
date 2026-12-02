import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createServer } from './compiled-browser-fixture.mjs';
const require = createRequire(import.meta.url);
const { chromium } = require('C:/Users/Leonardo/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const source = path.resolve(process.env.MATCA_SOURCE_ROOT || 'work/sync-sharing-review-20261106');
const output = path.resolve(process.env.MATCA_OUTPUT_ROOT || 'outputs/sync-sharing-review-20261106');
const mocks = {
  '/app/providers/AuthProvider.tsx': `export const useAuth=()=>({user:{id:'qa'},roles:['Vendedor'],profile:{display_name:'Prueba'},currentOperator:{id:'op'},operatorContext:{}});`,
  '/lib/supabase/client.ts': `export const supabase={from(){throw Error('Unexpected separate query')}};`,
  '/lib/offline/syncIdentity.ts': `export const getSyncIdentity=()=>({userId:'qa',generation:1});export const assertSyncIdentity=()=>{};`,
  '/lib/offline/syncProcessor.ts': `export const getIsSyncRunning=()=>false;export const processSyncQueue=async()=>{window.qaUploads=(window.qaUploads||0)+1;return {started:true,uploaded:window.qaUploaded||0}};`,
  '/lib/offline/sync-engine.ts': `export const getSyncQueueStats=async()=>({pending:0,errors:0});`,
  '/lib/offline/incrementalPull.ts': `export const pullSharedSnapshot=async()=>{window.qaDownloads=(window.qaDownloads||0)+1;if(window.qaHold)await new Promise(resolve=>window.qaRelease=resolve);if(window.qaFail)throw Error('Conexion interrumpida');return{warnings:[]}};`,
  '/lib/offline/deviceTelemetry.ts': `export const recordSyncCycle=()=>{};export const healthErrorCategory=()=> 'other';`,
  '/lib/offline/db.ts': `export const offlineDb={};`,
  '/lib/offline/localProspectRepository.ts': `export const cacheRemoteProspects=async()=>{};`,
  '/lib/offline/localInventoryRepository.ts': `export const getCachedProducts=async()=>[];export const getLocalInventoryForSeller=async()=>[];`,
  '/lib/offline/localRouteLoadRepository.ts': `export const getCachedRouteLoadItems=async()=>[];export const getCachedRouteLoadsBySeller=async()=>[];export const receiveRouteLoad=async()=>{throw Error('No real writes allowed')};`,
  '/lib/offline/localRouteRepository.ts': `export const getCachedRouteAssignmentForRoute=async()=>null;export const saveLocalRouteExecution=async()=>{throw Error('No real writes allowed')};`,
  '/lib/offline/localJourneyRepository.ts': `export const beginSellerJourney=async()=>{throw Error('No real writes allowed')};export const finishSellerJourney=beginSellerJourney;`,
  '/domain/routes/routeClosure.ts': `export const finalizeSellerRoute=async()=>{throw Error('No real writes allowed')};export const getSellerRouteClosureDraft=async()=>null;`,
  '/domain/routes/routeExecution.ts': `export const arrivalSettings={radiusMeters:50,minSeconds:15};export const estimateRouteKilometers=()=>0;export const getPrimaryLocation=()=>null;export const getEstimatedRemainingMinutes=()=>0;export const getActiveSellerRouteExecutionOfflineFirst=async()=>null;export const getRouteAssignmentOfflineFirst=async()=>null;export const getCachedRouteExecutionForCurrentJourney=async()=>null;export const getRouteExecutionForAssignmentOfflineFirst=async()=>null;export const getRouteStopsOfflineFirst=async()=>[];export const getRouteVisitsOfflineFirst=async()=>[];export const getVisitStateForStore=()=>null;export const completeRouteExecutionOffline=async()=>{throw Error('No real writes allowed')};export const startRouteExecution=completeRouteExecutionOffline;export const updateRouteExecutionCurrentStoreOffline=completeRouteExecutionOffline;`,
};
const main = `import React from'react';import{createRoot}from'react-dom/client';import{MemoryRouter}from'react-router-dom';import{OperationPage}from'@/pages/OperationPage';import{runSyncCycle}from'@/lib/offline/syncCoordinator';import{refreshSellerActivityInBackground}from'@/lib/offline/sharedCommercialData';import'@/styles/globals.css';window.qaHold=true;window.qaManual=()=>runSyncCycle('qa');window.qaBackground=()=>refreshSellerActivityInBackground(['qa']);createRoot(document.getElementById('root')).render(<><aside>Prueba local · datos ficticios</aside><MemoryRouter><OperationPage/></MemoryRouter></>);`;
const server = await createServer({ configFile: false, cacheDir: output + '/vite-cache', resolve: { alias: { '@': source + '/src' } },
  server: { host: '127.0.0.1', port: 0, watch: { ignored: ['**/work/**', '**/outputs/**', '**/backups/**', '**/.npm-cache/**'] } },
  optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'react-router-dom', 'react/jsx-runtime', 'leaflet', 'react-leaflet', 'lucide-react', 'dexie'] },
  plugins: [{ name: 'sync-sharing-browser-qa', enforce: 'pre', transform(code, id) {
    const file = id.replaceAll('\\', '/').split('?')[0];
    if (file.endsWith('/src/main.tsx')) return main;
    for (const [suffix, replacement] of Object.entries(mocks)) if (file.endsWith('/src' + suffix)) return replacement;
  } }],
});
let browser;
try {
  await server.listen();
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--no-proxy-server'] });
  for (const width of [320, 390, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 844 } });
    await context.route('**/*', r => new URL(r.request().url()).origin === origin ? r.continue() : r.abort());
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    const heading = page.getByRole('heading', { name: 'No tienes ruta preparada para hoy' });
    await heading.waitFor(); await page.waitForFunction(() => window.qaDownloads === 1);
    await page.evaluate(() => { window.qaOriginalHeading = document.querySelector('h3'); });
    await page.evaluate(() => { window.qaHold = false; window.qaRelease(); });
    await page.waitForTimeout(650);
    assert.equal(await page.evaluate(() => window.qaDownloads), 1, 'Completion event must not cause repeated downloads');
    assert.equal(await page.evaluate(() => window.qaOriginalHeading === document.querySelector('h3')), true);
    await page.evaluate(async () => { await Promise.all([window.qaBackground(), window.qaBackground(), window.qaBackground()]); });
    assert.equal(await page.evaluate(() => window.qaDownloads), 1, 'Three field requests reuse the one confirmed snapshot');
    await page.evaluate(() => { window.qaHold = true; window.qaManualPromise = window.qaManual(); });
    await page.waitForFunction(() => window.qaDownloads === 2);
    await heading.waitFor(); assert.equal(await page.getByText('Cargando operacion...', { exact: true }).count(), 0);
    await page.evaluate(() => { window.qaFail = true; window.qaHold = false; window.qaRelease(); });
    await page.evaluate(() => window.qaManualPromise);
    await heading.waitFor(); assert.equal(await page.evaluate(() => window.qaOriginalHeading === document.querySelector('h3')), true);
    await page.evaluate(async () => { window.qaFail = false; await window.qaBackground(); });
    assert.equal(await page.evaluate(() => window.qaDownloads), 3, 'After an interrupted pull the next page request retries');
    await page.waitForTimeout(300);
    await page.evaluate(async () => { window.qaUploaded = 1; await window.qaBackground(); window.qaUploaded = 0; });
    assert.equal(await page.evaluate(() => window.qaDownloads), 4, 'Uploaded activity requires a fresh download');
    assert.deepEqual(errors, []);
    await fs.mkdir(output, { recursive: true });
    if (width === 390) await page.screenshot({ path: output + '/field-operation-mobile.png', fullPage: true });
    await context.close();
    console.log(`PASS ${width}: real OperationPage stays mounted through delayed/repeated/failed pulls; manual sync, retry and post-upload freshness`);
  }
  await fs.writeFile(output + '/browser-results.json', JSON.stringify({ passed: true, source, widths: [320, 390, 1440], actualModules: ['OperationPage', 'syncCoordinator', 'sharedRefresh', 'sharedCommercialData'], mockedNetwork: true, businessWrites: 0 }, null, 2));
} finally { await browser?.close(); server.httpServer?.closeAllConnections(); await server.close(); }
