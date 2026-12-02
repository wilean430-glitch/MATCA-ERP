import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createServer } from './compiled-browser-fixture.mjs';
const require = createRequire(import.meta.url);
const { chromium } = require('C:/Users/Leonardo/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const source = path.resolve('C:/Users/Leonardo/Documents/Codex/2026-06-01/quiero-dise-ar-la-arquitectura-y/work/final-optimization-review-20261108');
const output = path.resolve('C:/Users/Leonardo/Documents/Codex/2026-06-01/quiero-dise-ar-la-arquitectura-y/outputs/final-optimization-review-20261108/test-field-day-cache-browser/cache');
const main = `import React,{useState}from'react';import{createRoot}from'react-dom/client';
import{offlineDb as db}from'@/lib/offline/db';import{setSyncIdentity}from'@/lib/offline/syncIdentity';import{projectSyncSnapshot}from'@/lib/offline/syncSnapshotProjection';import'@/styles/globals.css';
const actor='11111111-1111-4111-8111-111111111111',stamp='2026-11-06T12:00:00Z';setSyncIdentity(actor);
window.qaPuts=0;db.use({stack:'dbcore',name:'measure-browser-products',create(core){return{...core,table(name){const table=core.table(name);return{...table,mutate(request){if(name==='products'&&['put','add'].includes(request.type))window.qaPuts+=request.values.length;return table.mutate(request)}}}}}});
const products=Array.from({length:200},(_,i)=>({id:crypto.randomUUID(),name:'Papa de prueba '+i,details:{grams:50,tags:['matca','prueba']},created_at:stamp,updated_at:stamp}));
window.qaId=products[0].id;window.qaSamples=products;
window.qaProject=()=>db.transaction('rw',db.tables,()=>projectSyncSnapshot({products},{userId:actor,scope:'team:0;planning:0',readStartedAt:Date.now()+1000}));
window.qaRead=()=>db.products.get(products[0].id);
window.qaPending=()=>db.syncQueue.put({localId:products[0].id,entityName:'product',tableName:'products',operation:'update',payload:{id:products[0].id,name:'Edicion local pendiente'},status:'pending',createdAt:stamp,updatedAt:stamp});
window.qaStart=db.open();
function Review(){const[value,setValue]=useState('');return <main className='page'><p>Revisión local · datos ficticios</p><h1>Guardado sin trabajo repetido</h1><label>Captura de prueba<input value={value} onChange={e=>setValue(e.target.value)}/></label><p>Los productos se revisan usando el almacenamiento real del navegador.</p></main>}createRoot(document.getElementById('root')).render(<Review/>);`;
const server = await createServer({ configFile: false, cacheDir: output + '/browser-cache', resolve: { alias: { '@': source + '/src' } },
  server: { host: '127.0.0.1', port: 0, watch: { ignored: ['**/work/**', '**/outputs/**', '**/backups/**', '**/.npm-cache/**'] } },
  optimizeDeps: { include: ['react', 'react-dom/client', 'react/jsx-runtime', 'dexie'] },
  plugins: [{ name: 'local-cache-native-browser', enforce: 'pre', transform(code, id) {
    const file = id.replaceAll('\\', '/').split('?')[0];
    if (file.endsWith('/src/main.tsx')) return main;
    if (file.endsWith('/src/lib/supabase/client.ts')) return `export const supabase={from(){throw Error('No network queries allowed')},rpc(){throw Error('No live commands allowed')}};`;
  } }],
});
let browser;
try {
  await server.listen(); const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--no-proxy-server'] });
  for (const width of [390, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 844 } });
    await context.route('**/*', r => new URL(r.request().url()).origin === origin ? r.continue() : r.abort());
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    await page.getByLabel('Captura de prueba').fill('17'); await page.evaluate(() => window.qaStart);
    await page.evaluate(() => window.qaProject()); assert.equal(await page.evaluate(() => window.qaPuts), 200);
    const before = await page.evaluate(() => window.qaRead());
    await page.evaluate(async () => { window.qaPuts = 0; await window.qaProject(); });
    assert.equal(await page.evaluate(() => window.qaPuts), 0, 'Real IndexedDB skips identical product rewrites');
    assert.deepEqual(await page.evaluate(() => window.qaRead()), before);
    await page.evaluate(async () => { window.qaSamples[0].details.grams = 65; await window.qaProject(); });
    assert.equal((await page.evaluate(() => window.qaRead())).details.grams, 65);
    assert.equal(await page.evaluate(() => window.qaPuts), 1);
    await page.evaluate(async () => { await window.qaPending(); window.qaSamples[0].name='Cambio remoto que debe esperar'; await window.qaProject(); });
    assert.equal((await page.evaluate(() => window.qaRead())).name, before.name, 'Real pending queue protects capture');
    await context.setOffline(true);
    await page.evaluate(() => window.qaProject());
    assert.equal(await page.getByLabel('Captura de prueba').inputValue(), '17');
    assert.deepEqual(errors, []);
    if (width === 390) await page.screenshot({ path: output + '/native-cache-mobile.png', fullPage: true });
    await context.close();
    console.log(`PASS ${width}: native IndexedDB, 200 unchanged products produce zero puts; nested change writes one; pending rows and typed capture survive offline projection`);
  }
  await fs.writeFile(output + '/browser-results.json', JSON.stringify({ passed: true, nativeIndexedDB: true, widths: [390, 1440], initialProductWrites: 200, quietProductWrites: 0, changedProductWrites: 1, pendingRowsProtected: true, offlineCapturePreserved: true, businessDataChanges: 0 }, null, 2));
} finally { await browser?.close(); server.httpServer?.closeAllConnections(); await server.close(); }
