import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createServer } from 'vite';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.MATCA_PLAYWRIGHT_MODULE || 'playwright');
const stores = [
  ['a', 'Minisuper La Frontera', 20.9703, -89.6423],
  ['b', 'Six Dolores Otero', 20.9621, -89.6359],
  ['c', 'Tienda y novedades los soles', 20.958, -89.63],
].map(([id, name, latitude, longitude], i) => ({ id, name, code: 'MATCA000' + (70 + i), visit_day: 'Lunes', visit_frequency: 'Semanal', operative_status: 'activa', owner_operator_id: 'operator', store_locations: [{ latitude, longitude, is_primary: true }] }));
const route = { id: 'route', code: 'LUNES01', name: 'Ruta Lunes Itzaes', visit_day: 'Lunes', max_stores: 15, default_seller_id: 'seller', owner_operator_id: 'operator' };
const main = `import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {RouteCard} from '@/pages/RoutesPage';import '@/styles/globals.css';
const initial=${JSON.stringify(stores)},route=${JSON.stringify(route)};window.qaCalls=[];
function App(){const [editing,setEditing]=useState(false),[selected,setSelected]=useState('');const empty=location.search.includes('empty'),noGps=location.search.includes('nogps'),long=location.search.includes('long');
const stores=initial.map(s=>({...s,name:long?s.name+' con un nombre comercial extraordinariamente largo para revisar el espacio disponible':s.name,store_locations:noGps?[]:s.store_locations}));
const assigned=empty?[]:stores.slice(0,2).map((s,i)=>({id:'stop'+i,store_id:s.id,route_id:route.id,sequence:i+1,is_active:true,stores:s}));
const props={route:{...route,max_stores:location.search.includes('full')?2:15},assignedStores:assigned,availableStores:stores.slice(2),allStores:stores,isEditing:editing,editCode:'LUNES01',editName:'Ruta Lunes Itzaes',editVisitDay:'Lunes',editMaxStores:'15',editDefaultSellerId:'seller',selectedStoreId:selected,sellers:location.search.includes('sellerMissing')?[]:[{user_id:'seller',full_name:'Cicero'}],routes:[route],routeStores:assigned,selectedDay:'Lunes',
onStartEdit:()=>setEditing(true),onCancelEdit:()=>setEditing(false),onEditCodeChange:()=>{},onEditNameChange:()=>{},onEditVisitDayChange:()=>{},onEditMaxStoresChange:()=>{},onEditDefaultSellerChange:()=>{},
onSaveEdit:async()=>{window.qaCalls.push('save');setEditing(false)},onDeleteRoute:async r=>window.qaCalls.push('delete:'+r.id),onPrepareToday:async r=>window.qaCalls.push('prepare:'+r.id),onSelectStore:(_,s)=>setSelected(s),onAddStore:async(r,s)=>window.qaCalls.push('add:'+r+':'+(s||selected)),onRemoveStore:async s=>window.qaCalls.push('remove:'+s.id),onApplyExchange:async()=>window.qaCalls.push('exchange')};
return <main className='page routes-page' style={{maxWidth:1280,margin:'auto',padding:24}}><p className='section-kicker'>PLANEACION</p><h2>Rutas</h2><RouteCard {...props}/></main>}
createRoot(document.getElementById('root')).render(<App/>);`;
const server = await createServer({ configFile: false, cacheDir: 'outputs/routes-visual-qa/vite-cache', optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-router-dom', 'leaflet', 'react-leaflet', 'lucide-react'] }, resolve: { alias: { '@': path.resolve('src') } }, server: { host: '127.0.0.1', port: 0 }, plugins: [{ name: 'routes-visual-qa', enforce: 'pre', transform(code, id) {
  const file = id.replaceAll('\\', '/').split('?')[0];
  if (file.endsWith('/src/main.tsx')) return main;
  if (file.endsWith('/src/features/routes/dailyRouteOrders.ts')) return `export const readDailyRouteOrder=async()=>null;export const saveDailyRouteOrder=async()=>{throw Error('QA does not save orders')};`;
  if (file.endsWith('/src/app/providers/AuthProvider.tsx')) return `export function useAuth(){return {}}`;
  if (file.endsWith('/src/domain/routes/routeExecution.ts')) return `export const getTodayDateKey=()=> '2026-10-16';`;
  if (file.endsWith('/src/lib/supabase/client.ts')) return `export const supabase=new Proxy({},{get(){throw Error('QA forbids production access')}});`;
  return null;
} }] });
let browser;
try {
  await server.listen(); const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  console.log('Isolated routes QA at ' + origin);
  browser = await chromium.launch({ headless: true, timeout: 30000, channel: process.env.MATCA_BROWSER_CHANNEL || 'msedge', args: ['--no-proxy-server'] });
  console.log('Browser ready');
  const out = path.resolve('outputs/routes-visual-qa'); await fs.mkdir(out, { recursive: true });
  for (const [name, viewport] of [['desktop', { width: 1440, height: 1000 }], ['mobile', { width: 390, height: 844 }], ['narrow', { width: 320, height: 740 }]]) {
    const context = await browser.newContext({ viewport });
    await context.route('**/*', r => {
      const url = new URL(r.request().url());
      return url.origin === origin || url.hostname.endsWith('.tile.openstreetmap.org') ? r.continue() : r.abort();
    });
    const page = await context.newPage(), errors = []; page.setDefaultNavigationTimeout(120000); page.on('pageerror', e => { errors.push(e.message); console.error('UI error:', e.message); });
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', {name:'Preparar operacion de hoy',exact:true}).waitFor({timeout:120000});
    await page.screenshot({ path: path.join(out, name + '-loaded.png'), fullPage: true });
    await page.locator('.route-preview-map .leaflet-interactive').first().waitFor();
    assert.equal(await page.locator('.route-preview-map path.leaflet-interactive').count(), 3, 'two stops plus planned line');
    const tiles = await page.locator('.leaflet-tile-loaded').count();
    console.log(name + ': loaded map tiles=' + tiles);
    await page.screenshot({ path: path.join(out, name + '.png'), fullPage: true });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'viewport overflow');
    await page.getByRole('button', { name: 'Centrar paradas', exact: true }).click();
    await page.getByRole('button', { name: 'Preparar operacion de hoy', exact: true }).click();
    await page.locator('.route-action-menu summary').click(); await page.getByRole('button', { name: 'Editar ruta', exact: true }).click();
    await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
    await page.locator('.route-action-menu summary').click(); await page.getByRole('button', { name: 'Editar ruta', exact: true }).click();
    await page.getByRole('button', { name: 'Guardar cambios', exact: true }).click();
    await page.locator('.route-action-menu summary').click(); await page.getByRole('button', { name: 'Eliminar ruta', exact: true }).click();
    await page.getByLabel('Agregar tienda', { exact: true }).selectOption('c');
    await page.getByRole('button', { name: 'Agregar', exact: true }).click();
    await page.getByRole('button', { name: 'Eliminar tienda de la ruta' }).first().click();
    assert.deepEqual(await page.evaluate(() => window.qaCalls), ['prepare:route', 'save', 'delete:route', 'add:route:c', 'remove:stop0']);
    await page.goto(origin + '/?nogps', { waitUntil: 'networkidle' });
    await page.getByText('Tiendas sin ubicacion GPS', { exact: true }).waitFor();
    assert.equal(await page.locator('.route-store-row').count(), 2);
    await page.screenshot({ path: path.join(out, name + '-no-gps.png'), fullPage: true });
    await page.goto(origin + '/?sellerMissing', { waitUntil: 'networkidle' });
    await page.getByText('Responsable asignado (nombre no disponible)', { exact: true }).waitFor();
    assert.equal(await page.getByText('Sin vendedor fijo', { exact: true }).count(), 0, 'missing name cannot imply that the assignment was deleted');
    await page.locator('.route-action-menu summary').click(); await page.getByRole('button', { name: 'Editar ruta', exact: true }).click();
    assert.equal(await page.getByLabel(/^Vendedor fijo/).inputValue(), 'seller', 'retains the assigned ID even if the seller catalog failed to load');
    assert.equal(await page.getByLabel(/^Vendedor fijo/).locator('option:checked').innerText(), 'Responsable actual (nombre no disponible)');
    await page.goto(origin + '/?empty', { waitUntil: 'networkidle' }); await page.getByText('Sin paradas asignadas', { exact: true }).waitFor();
    await page.goto(origin + '/?full&long', { waitUntil: 'networkidle' });
    assert.ok(await page.getByLabel('Agregar tienda', { exact: true }).isDisabled());
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'long name overflow');
    await page.screenshot({ path: path.join(out, name + '-long-full.png'), fullPage: true });
    await context.route('https://*.tile.openstreetmap.org/**', request => request.abort());
    await page.goto(origin + '/?offlineMap', { waitUntil: 'networkidle' });
    await page.getByText('Mapa base no disponible', { exact: true }).waitFor();
    assert.equal(await page.locator('.route-preview-map path.leaflet-interactive').count(), 3, 'tile failure retains actual stop markers and line');
    assert.deepEqual(errors, []); await context.close();
  }
  console.log('PASS: real route component, mobile/desktop/narrow maps, unchanged action callbacks, empty/full/no-GPS/long-name states and no production requests.');
} catch (error) { console.error(error); throw error; }
finally { await browser?.close(); server.httpServer?.closeAllConnections(); await server.close(); }
