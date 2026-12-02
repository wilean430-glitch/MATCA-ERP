import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createServer } from 'vite';
const require = createRequire(import.meta.url);
const { chromium } = require('C:/Users/Leonardo/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const output = 'outputs/planning-workspace-qa';
const productNames = ['Papa Natural 50g', 'Papa Picante 50g', 'Papa Jalapeño 50g', 'Papa Queso 50g', 'Platanitos Natural 65g', 'Platanitos Chilito-Limón 65g'];
const productionSuggestions = productNames.map((productName, index) => ({ productId: 'p' + index, productName,
  currentStock: [24, 8, 12, 35, 16, 40][index], suggestedProduction: [70, 35, 40, 30, 60, 45][index],
  requiredProduction: [46, 27, 28, 0, 44, 5][index], projectedSurplus: index === 3 ? 5 : 0,
  historicalAverage: 34, weightedAverage: 38, trend: index % 2 ? 'STABLE' : 'GROWING', trendPercent: index % 2 ? 0 : 12,
  confidence: 'ALTA', confidenceWeeks: 8, explanation: 'Demanda calculada con las últimas cuatro semanas y la existencia disponible.',
  soldQuantity: 120, changedDeliveredQuantity: 0, changedReceivedQuantity: 2 }));
const routeLoadSuggestions = ['Ruta Lunes Itzaes', 'Ruta Miércoles Mulsay'].flatMap((routeName, index) => productionSuggestions.map(item => ({
  routeId: 'r' + index, routeName, productId: item.productId, productName: item.productName, suggestedLoad: 25,
  averageConsumption: 21, weightedAverage: 23, stockoutRiskCount: 1, averageReturned: 3, trend: 'GROWING', trendPercent: 12,
  confidence: 'ALTA', storeGrowthAdjustment: 2, explanation: 'Demanda de la ruta con ajuste por tiendas activas.', recommendation: 'Mantener cobertura de la ruta.',
})));
const planning = { generatedAt: '2026-10-20T03:00:00Z', historyStartDate: '2026-07-28T12:00:00Z', historyEndDate: '2026-10-20T03:00:00Z', historyDays: 84, source: 'supabase',
  totals: { productsWithDemand: 6, suggestedProductionUnits: 280, requiredProductionUnits: 150, criticalAlerts: 1, surplusAlerts: 1 }, productionSuggestions, routeLoadSuggestions,
  routeConsumption: [{ routeId: 'r0', routeName: 'Ruta Lunes Itzaes', products: productionSuggestions.map(item => ({ ...item, averageWeeklyConsumption: 48, totalConsumption: 192 })) }],
  storeConsumption: [{ storeId: 's0', storeName: 'Six Sombrerito', routeName: 'Ruta Lunes Itzaes', totalConsumption: 40, trend: 'GROWING', trendPercent: 12, confidence: 'ALTA', isNewStore: false, products: productionSuggestions.map(item => ({ ...item, totalConsumption: 8, averageConsumption: 4 })) }],
  alerts: [{ severity: 'critical', title: 'Cobertura baja de Papa Picante', message: 'La existencia no cubre la demanda prevista de las rutas.' }, { severity: 'warning', title: 'Excedente de Papa Queso', message: 'Hay 5 piezas por encima de la demanda prevista.' }], limitations: ['La recomendación depende del historial disponible y no incluye pedidos aún no registrados.'] };
const items = productionSuggestions.slice(0, 3).map((item, index) => ({ id: 'i' + index, productId: item.productId, productName: item.productName, productSku: 'MATCA-' + index,
  suggestedQuantity: item.requiredProduction, demandSuggestedQuantity: item.suggestedProduction, producedQuantity: item.requiredProduction, stockAtPlanning: item.currentStock, inventoryMovementIds: [] }));
const orders = ['pending', 'in_progress', 'completed', 'cancelled'].map((status, index) => ({ id: 'o' + index, orderNumber: 'OP-20261020-00' + (index + 1),
  status, responsible: 'Leonardo', createdBy: 'Administrador', date: '2026-10-20', createdAt: '2026-10-20T03:00:00Z', updatedAt: '2026-10-20T03:00:00Z',
  observations: 'Abastecimiento semanal de rutas.', items: structuredClone(items), loadProposals: [], startedAt: status !== 'pending' ? '2026-10-20T03:30:00Z' : null }));
const main = `import React from 'react';import{createRoot}from'react-dom/client';import{BrowserRouter}from'react-router-dom';
import{PlanningPage}from'@/pages/PlanningPage';import{RoleNavigation}from'@/components/layout/RoleNavigation';import '@/styles/globals.css';import '@/styles/mobile-workspace.css';
createRoot(document.getElementById('root')).render(<BrowserRouter><div className="app-shell"><header className="app-header"><div><p className="brand-kicker">MATCA</p><h1>ERP Operativo</h1></div><div className="header-user"><div><strong>Leonardo</strong><span>Administrador</span></div></div></header><div className="app-frame"><RoleNavigation/><section className="app-content"><PlanningPage/></section></div></div></BrowserRouter>);`;
const planningMock = `window.qaPlanning=${JSON.stringify(planning)};export async function loadPlanningDashboardData(){if(window.qaFailData)throw Error('No se pudo consultar la demanda');return structuredClone(window.qaPlanning);}`;
const productionMock = `window.qaOrders=${JSON.stringify(orders)};window.qaCalls=[];
const wait=()=>new Promise(r=>setTimeout(r,180));
const call=async(name,input)=>{window.qaCalls.push({name,input});await wait();if(window.qaFailAction)throw Error('No se pudo guardar la operación');};
export async function listSmartProductionOrders(){if(window.qaFailOrders)throw Error('No se pudieron consultar las órdenes');return structuredClone(window.qaOrders);}
export async function createSmartProductionOrderFromPlanning(input){await call('create',input);window.qaOrders.unshift({...structuredClone(window.qaOrders[0]),id:'created',orderNumber:'OP-NUEVA'});}
export async function updateSmartProductionItemQuantity(input){await call('quantity',input);window.qaOrders.find(o=>o.id===input.orderId).items.find(i=>i.id===input.itemId).producedQuantity=input.producedQuantity;}
export async function startSmartProductionOrder(id){await call('start',id);window.qaOrders.find(o=>o.id===id).status='in_progress';}
export async function finishSmartProductionOrder(id){await call('finish',id);window.qaOrders.find(o=>o.id===id).status='completed';}
export async function prepareRouteLoadProposals(input){await call('prepare',input);const proposals=[{id:'proposal',routeId:'r0',routeName:'Ruta Lunes Itzaes',priority:'MEDIUM',status:'ready',items:[{id:'pi',productName:'Papa Natural 50g',suggestedQuantity:25,assignedQuantity:25,pendingQuantity:0}]}];window.qaOrders.find(o=>o.id===input.orderId).loadProposals=proposals;return{allowed:true,message:'Cargas preparadas.',missingItems:[],proposals};}
export async function updateRouteLoadProposalPriority(input){await call('priority',input);for(const order of window.qaOrders)for(const proposal of order.loadProposals)if(proposal.id===input.proposalId)proposal.priority=input.priority;}
export async function generateOfficialRouteLoadsFromProposals(input){await call('official',input);for(const proposal of window.qaOrders.find(o=>o.id===input.orderId).loadProposals)proposal.officialLoadId='load-1';return{generatedAt:new Date().toISOString(),generatedBy:'Leonardo',inventorySummary:[{productId:'p0',productName:'Papa Natural 50g',available:50,reservedBefore:0,requested:25,assigned:25,pending:0,remaining:25}],routeSummary:[{routeId:'r0',routeName:'Ruta Lunes Itzaes',status:'complete',assigned:25,pending:0,requested:25,priority:'MEDIUM'}]};}`;
const server = await createServer({ configFile: false, cacheDir: output + '/vite-cache-mobile',
  optimizeDeps: { force: true, noDiscovery: true, include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-router-dom', 'lucide-react'] },
  resolve: { alias: { '@': path.resolve('src') } }, server: { host: '127.0.0.1', port: 0, hmr: false, watch: { ignored: ['**/work/**','**/outputs/**','**/backups/**','**/.npm-cache/**'] } },
  plugins: [{ name: 'planning-qa', enforce: 'pre', transform(_code, id) {
    const file = id.replaceAll('\\', '/').split('?')[0];
    if (file.endsWith('/src/main.tsx')) return main;
    if (file.endsWith('/src/app/providers/AuthProvider.tsx')) return `export const useAuth=()=>({roles:['Administrador'],primaryRole:'Administrador',user:{id:'admin'},profile:{display_name:'Leonardo'}});`;
    if (file.endsWith('/src/features/planning/planningService.ts')) return planningMock;
    if (file.endsWith('/src/features/planning/productionPlanningService.ts')) return productionMock;
    return null;
  } }] });
let browser;
try {
  console.log('Starting isolated planning preview...');
  await server.listen();
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  console.log('Preview ready:', origin);
  browser = await chromium.launch({ headless: true, channel: 'msedge', args: ['--no-proxy-server'] });
  await fs.mkdir(output, { recursive: true });
  for (const width of [1440, 1024, 390, 320]) {
    const context = await browser.newContext({ viewport: { width, height: 960 } });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => { errors.push(error.message); console.error('PAGE ERROR:',error.message); });
    page.setDefaultTimeout(20000);
    console.log('Testing viewport', width);
    await page.goto(origin + '/planeacion', { waitUntil: 'networkidle', timeout: 120000 });
    await page.getByRole('heading', { name: 'Qué producir', exact: true }).waitFor();
    console.log('Planning page rendered', width);
    assert.equal(await page.locator('.planning-table tbody tr').count(), 6);
    await page.screenshot({ path: `${output}/${width}-production.png`, fullPage: true });
    await page.getByRole('checkbox', { name: 'Solo faltantes' }).check();
    assert.equal(await page.locator('.planning-table tbody tr').count(), 5);
    await page.getByRole('searchbox', { name: 'Buscar producto', exact: true }).fill('jalapeno');
    assert.equal(await page.locator('.planning-table tbody tr').count(), 1);
    await page.getByText('Ver cálculo', { exact: true }).click();
    await page.getByText('Promedio histórico', { exact: true }).waitFor();
    await page.getByRole('searchbox').fill('sin coincidencias');
    await page.getByText('No hay productos que coincidan con estos filtros.').waitFor();
    await page.getByRole('button', { name: 'Crear orden', exact: true }).click();
    await page.getByRole('dialog').waitFor();
    await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
    assert.equal(await page.evaluate(() => window.qaCalls.length), 0);
    await page.getByRole('tab', { name: 'Órdenes' }).click();
    await page.screenshot({ path: `${output}/${width}-orders.png`, fullPage: true });
    const quantity = page.getByRole('spinbutton', { name: 'Cantidad de Papa Natural 50g' });
    await quantity.fill('-1'); await quantity.blur();
    assert.equal(await quantity.getAttribute('aria-invalid'), 'true');
    assert.equal(await page.getByRole('button', { name: 'Iniciar producción', exact: true }).isDisabled(), true);
    assert.equal(await page.evaluate(() => window.qaCalls.length), 0);
    await quantity.fill('47'); await quantity.blur();
    await page.getByText('Cantidad guardada.', { exact: true }).waitFor();
    await page.evaluate(() => { window.qaFailAction = true; });
    await page.getByRole('button', { name: 'Iniciar producción', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'No se pudo guardar' }).waitFor();
    await page.evaluate(() => { window.qaFailAction = false; });
    await page.getByRole('button', { name: 'Iniciar producción', exact: true }).click();
    await page.getByRole('button', { name: 'Finalizar producción', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Finalizar producción', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Cancelar' }).click();
    assert.equal(await page.evaluate(() => window.qaCalls.filter(c => c.name === 'finish').length), 0);
    await page.getByRole('button', { name: 'Finalizar producción', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Finalizar y agregar al inventario', exact: true }).click();
    await page.getByText('Producción terminada. Inventario actualizado.').waitFor();
    await page.locator('.planning-select-label select').first().selectOption('completed');
    await page.getByRole('button', { name: 'Preparar cargas', exact: true }).click();
    await page.getByRole('button', { name: 'Generar cargas oficiales', exact: true }).waitFor();
    await page.locator('.planning-proposal summary').first().click();
    await page.getByLabel('Prioridad de Ruta Lunes Itzaes').selectOption('HIGH');
    await page.getByText('Prioridad guardada.').waitFor();
    await page.getByRole('button', { name: 'Generar cargas oficiales', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Confirmar cargas', exact: true }).click();
    await page.getByRole('heading', { name: 'Resultado de la distribución' }).waitFor();
    await page.screenshot({ path: `${output}/${width}-distribution.png`, fullPage: true });
    for (const tab of ['Plan de producción', 'Cargas por ruta', 'Análisis', 'Órdenes']) {
      await page.getByRole('tab', { name: tab }).click();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${width} ${tab}: no page overflow`);
      const bad = await page.locator('.planning-workspace button, .planning-workspace h1, .planning-workspace h2').evaluateAll(nodes => nodes.filter(node => node.scrollWidth > node.clientWidth + 2).map(node => node.textContent));
      assert.deepEqual(bad, [], 'labels fit: ' + tab);
      if (tab === 'Cargas por ruta' || tab === 'Análisis') await page.screenshot({ path: `${output}/${width}-${tab === 'Análisis' ? 'analysis' : 'routes'}.png`, fullPage: true });
    }
    await page.getByRole('tab', { name: 'Plan de producción' }).click();
    await page.getByRole('button', { name: 'Crear orden', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Crear orden', exact: true }).click();
    await page.getByText('Orden creada. Revisa las cantidades antes de iniciar la producción.').waitFor();
    assert.equal(await page.evaluate(() => window.qaCalls.filter(c => c.name === 'create').length), 1);
    await page.evaluate(() => { window.qaFailData = true; window.qaFailOrders = true; });
    await page.getByRole('button', { name: 'Actualizar planeación' }).click();
    await page.getByRole('alert').filter({ hasText: 'No se pudo consultar la demanda' }).waitFor();
    await page.evaluate(() => { window.qaFailData = false; window.qaFailOrders = false; });
    await page.getByRole('button', { name: 'Actualizar planeación' }).click();
    await page.getByRole('alert').waitFor({ state: 'hidden' });
    assert.deepEqual(errors, []);
    await context.close(); console.log(`PASS ${width}px: tabs, filters, detail, quantities, errors/retry, confirmations, production/load flow and no overflow.`);
  }
} finally { await browser?.close(); server.httpServer?.closeAllConnections(); await server.close(); }
