import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createServer } from 'vite';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.MATCA_PLAYWRIGHT_MODULE || 'C:/Users/Leonardo/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const text = await fs.readFile('backups/cicero-sync-recovery-original-20261020.txt', 'utf8');
const backup = JSON.parse(text.split(/\r?\n/).filter(line => line.startsWith('{')).at(-1));
const main = `import React from 'react';import {createRoot} from 'react-dom/client';import {BrowserRouter} from 'react-router-dom';
import {ProspectorWorkspacePage} from '@/pages/ProspectorWorkspacePage';import {SyncPage} from '@/pages/SyncPage';import {offlineDb} from '@/lib/offline/db';import {setSyncIdentity} from '@/lib/offline/syncIdentity';import '@/styles/globals.css';
const backup=await (await fetch('/qa-backup')).json();setSyncIdentity(backup.userId);await offlineDb.open();
await offlineDb.transaction('rw',offlineDb.tables,async()=>{for(const[name,rows]of Object.entries(backup.tables))if(offlineDb.tables.some(t=>t.name===name))await offlineDb.table(name).bulkPut(rows);await offlineDb.syncQueue.bulkPut(backup.records);});
window.qaDb=offlineDb;window.qaInitial=JSON.stringify(await offlineDb.syncQueue.toArray());
window.qaHold=new URLSearchParams(location.search).has('hold');
const original=offlineDb.inventory.toArray.bind(offlineDb.inventory);offlineDb.inventory.toArray=()=>window.qaHold?new Promise(()=>{}):original();
const queueOrder=offlineDb.syncQueue.orderBy.bind(offlineDb.syncQueue);offlineDb.syncQueue.orderBy=(...args)=>window.qaHold&&new URLSearchParams(location.search).has('sync')?{toArray:()=>new Promise(()=>{})}:queueOrder(...args);
createRoot(document.getElementById('root')).render(<BrowserRouter>{new URLSearchParams(location.search).has('sync')?<SyncPage/>:<ProspectorWorkspacePage mode="dashboard"/>}</BrowserRouter>);`;
const server = await createServer({ configFile: false, cacheDir: 'outputs/prospector-startup-qa/vite-cache',
  optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-router-dom', 'dexie', 'lucide-react'] },
  resolve: { alias: { '@': path.resolve('src') } }, server: { host: '127.0.0.1', port: 0 },
  plugins: [{ name: 'prospector-startup-qa', enforce: 'pre', transform(code, id) {
    const file = id.replaceAll('\\', '/').split('?')[0];
    if (file.endsWith('/src/main.tsx')) return main;
    if (file.endsWith('/src/app/providers/AuthProvider.tsx')) return `export const useAuth=()=>({roles:['Prospectista'],user:{id:'${backup.userId}',email:'ciceroangel42'},profile:{display_name:'Cicero'},currentOperator:{id:'9eb71413-8d16-4f6a-84cc-19dd6588f7bc'},currentMembership:{operator_id:'9eb71413-8d16-4f6a-84cc-19dd6588f7bc'},operatorContext:{memberships:[]}});`;
    if (file.endsWith('/src/lib/supabase/client.ts')) return `const never=()=>new Promise(()=>{});export const supabase={rpc:never,from:()=>{throw Error('Unexpected network read before local workspace');}};`;
    return null;
  }, configureServer(s) { s.middlewares.use('/qa-backup', (_req, res) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(backup)); }); } }] });
let browser;
try {
  await server.listen(); const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  browser = await chromium.launch({ headless: true, channel: 'msedge', args: ['--no-proxy-server'] });
  await fs.mkdir('outputs/prospector-startup-qa', { recursive: true });
  for (const [name, width] of [['mobile', 390], ['narrow', 320], ['desktop', 1440]]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const page = await context.newPage(), errors = []; page.on('pageerror', error => { errors.push(error.message); console.error('PAGE:', error.message); });
    await page.clock.install({ time: new Date(backup.exportedAt) });
    page.on('console', message => { if (message.type() === 'error') console.error('BROWSER:', message.text()); });
    await page.goto(origin + '/?hold=1', { waitUntil: 'domcontentloaded', timeout: 120000 });
    await page.getByText('Cargando Prospectista...', { exact: true }).waitFor({ timeout: 120000 });
    assert.equal(await page.getByText('Sin jornada iniciada.', { exact: true }).count(), 0);
    assert.equal(await page.getByText('$0.00', { exact: true }).count(), 0);
    await page.getByRole('alert').waitFor({ timeout: 15000 });
    assert.equal(await page.getByText('Cargando Prospectista...', { exact: true }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Comenzar nueva jornada', exact: true }).count(), 0);
    await page.screenshot({ path: 'outputs/prospector-startup-qa/' + name + '-blocked.png', fullPage: true });
    await page.evaluate(() => { window.qaHold = false; });
    await page.getByRole('button', { name: 'Reintentar', exact: true }).click();
    await page.getByRole('heading', { name: 'Mis rutas asignadas', exact: true }).waitFor({ timeout: 10000 });
    assert.equal(await page.getByRole('alert').count(), 0, JSON.stringify(await page.getByRole('alert').allTextContents()));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.equal(await page.evaluate(async () => JSON.stringify(await window.qaDb.syncQueue.toArray()) === window.qaInitial), true, 'read/retry never changes the original outbox');
    await page.screenshot({ path: 'outputs/prospector-startup-qa/' + name + '-ready.png', fullPage: true });
    assert.deepEqual(errors, []); await context.close(); console.log(name + ': stalled read, visible retry, native IndexedDB recovery and preserved outbox passed');
  }
  const context = await browser.newContext({viewport:{width:390,height:900}});
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const page=await context.newPage();
  await page.goto(origin+'/?hold=1&sync=1',{waitUntil:'domcontentloaded',timeout:120000});
  await page.getByRole('heading',{name:'Leyendo estado local...',exact:true}).waitFor({timeout:120000});
  assert.equal(await page.locator('.sync-metric strong').filter({hasText:/^0$/}).count(),0);
  await page.getByRole('heading',{name:'Lectura local pendiente',exact:true}).waitFor({timeout:15000});
  assert.equal(await page.locator('.sync-metric strong').filter({hasText:/^0$/}).count(),0);
  await page.screenshot({path:'outputs/prospector-startup-qa/sync-blocked.png',fullPage:true});
  await page.evaluate(()=>{window.qaHold=false;});await page.getByRole('button',{name:'Actualizar',exact:true}).click();
  await page.locator('.sync-metric').filter({hasText:'Sincronizados'}).getByText('609',{exact:true}).waitFor({timeout:10000});
  assert.equal(await page.evaluate(async()=>JSON.stringify(await window.qaDb.syncQueue.toArray())===window.qaInitial),true);
  await page.screenshot({path:'outputs/prospector-startup-qa/sync-ready.png',fullPage:true});
  await context.close();
  console.log('PASS: real prospectist and Sync pages with original backup, blocked reads/network, confirmed counters, 320/390/1440 viewports and no business mutations.');
} finally { await browser?.close(); server.httpServer?.closeAllConnections(); await server.close(); }
