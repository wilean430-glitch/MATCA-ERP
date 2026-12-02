const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
const calls = [];
let history = {}, failure = null, emptyWrite = false, noCount = false;
const allowed = new Set(['visits','route_assignments','route_executions','route_plans','load_plans','suggested_orders',
  'demand_forecasts','supervisor_sessions','seller_journeys','route_closures','route_load_proposals','route_daily_orders',
  'prospector_day_itineraries','prospector_route_controls','additional_journey_requests','prospects','stores']);
const supabase = { from(table) {
  let action = 'read', selected, filter, patch;
  const query = {
    select(fields, options) { selected = { fields, options }; return this; },
    eq(column, value) { filter = { column, value }; return this; },
    delete() { action = 'delete'; return this; },
    update(value) { action = 'update'; patch = value; return this; },
    then(resolve, reject) { return Promise.resolve().then(() => {
      calls.push({ table, action, selected, filter, patch });
      if (failure === table) return { error: { code: '42501', message: 'Permission denied' } };
      if (action === 'read') {
        assert.ok(allowed.has(table), 'only actual schema references are queried');
        const column = table === 'prospects' ? 'suggested_route_id' : 'route_id';
        assert.equal(filter.column, column); assert.equal(selected.fields, column);
        assert.deepEqual(structuredClone(selected.options), { count: 'exact', head: true });
        return { count: noCount ? null : history[table] ?? 0, error: null };
      }
      assert.equal(table, 'routes', 'never delete child assignments before parent');
      return { data: emptyWrite ? [] : [{ id: filter.value }], error: null };
    }).then(resolve, reject); },
  }; return query;
} };
const moduleObject = { exports: {} };
const code = ts.transpileModule(fs.readFileSync(path.join(root, 'src/domain/routes/routeRemoval.ts'), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
vm.runInNewContext(code, { exports: moduleObject.exports, require: () => ({ supabase }) });
const api = moduleObject.exports;

async function run() {
  assert.equal((await api.getRouteHistoricalReferences('route')).length, 0);
  await api.deleteUnusedRoute('route');
  assert.equal(calls.filter(call => call.action === 'delete').length, 1);
  for (const table of allowed) {
    history = { [table]: 1 };
    const before = calls.filter(call => call.action === 'delete').length;
    await assert.rejects(api.deleteUnusedRoute('route'), /historial/);
    assert.equal(calls.filter(call => call.action === 'delete').length, before);
  }
  history = {}; failure = 'visits';
  await assert.rejects(api.getRouteHistoricalReferences('route'), /Permission denied/);
  failure = 'routes';
  await assert.rejects(api.deleteUnusedRoute('route'), /Permission denied/);
  assert.ok(!calls.some(call => call.table === 'route_stores'), 'parent failure leaves children untouched');
  failure = null; emptyWrite = true;
  await assert.rejects(api.deleteUnusedRoute('route'), /no confirmo/);
  await assert.rejects(api.archiveUsedRoute('route'), /no confirmo/);
  emptyWrite = false; noCount = true;
  await assert.rejects(api.getRouteHistoricalReferences('route'), /no confirmo/);
  noCount = false;
  await api.archiveUsedRoute('route');
  const archive = calls.at(-1);
  assert.deepEqual(Object.keys(archive.patch), ['is_active', 'deleted_at']);
  assert.equal(archive.patch.is_active, false);
  assert.equal(archive.action, 'update');
  const source = fs.readFileSync(path.join(root, 'src/pages/RoutesPage.tsx'), 'utf8');
  assert.match(source, /async function deleteRoute\(route: Route\)\s*\{\s*setRemovalRoute\(route\);/,
    'button immediately opens dialog before any network work');
  assert.ok(!source.includes("from('route_stores').delete().eq('route_id', routeId)"));
  console.log('PASS: current schema references, all historical dependency guards, visible errors, parent-only delete, zero-row acknowledgement and archive preservation.');
  if (process.argv.includes('--browser')) await browserTest();
}

async function browserTest() {
  const { chromium } = require('playwright');
  const esbuild = require('esbuild');
  const result = await esbuild.build({ stdin: { contents: `
    import React from 'react'; import { createRoot } from 'react-dom/client';
    import { RouteRemovalDialog } from './src/features/routes/RouteRemovalDialog';
    window.cancelCount=0; window.removed=[]; window.writes=[];
    window.openDialog=()=>createRoot(document.getElementById('root')).render(React.createElement(RouteRemovalDialog,
      {route:{id:'r1',name:'Ruta de prueba con nombre largo'},onCancel:()=>window.cancelCount++,onRemoved:a=>window.removed.push(a)}));
    window.openDialog();`, resolveDir: root, loader: 'tsx' },
    bundle: true, write: false, outfile: 'qa.js', jsx: 'automatic', loader: { '.css': 'empty' },
    plugins: [{ name: 'mock-route-removal', setup(build) {
      build.onResolve({ filter: /^@\/domain\/routes\/routeRemoval$/ }, () => ({ path: 'mock', namespace: 'mock' }));
      build.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({ contents: `
        export const getRouteHistoricalReferences=()=>new Promise((resolve,reject)=>{window.completeCheck=resolve;window.failCheck=reject;});
        export const routeRemovalError=e=>e.message;
        export const archiveUsedRoute=id=>{window.writes.push('archive');return new Promise((resolve,reject)=>{window.finishWrite=resolve;window.failWrite=reject;});};
        export const deleteUnusedRoute=id=>{window.writes.push('delete');return new Promise((resolve,reject)=>{window.finishWrite=resolve;window.failWrite=reject;});};` }));
    } }],
  });
  const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
  const output = path.join(root, 'work/route-removal-qa'); fs.mkdirSync(output, { recursive: true });
  try {
    for (const width of [320, 390, 1440]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      await page.setContent('<html><body style="font-family:Arial"><div id="root"></div></body></html>');
      await page.addStyleTag({ content: fs.readFileSync(path.join(root, 'src/features/routes/route-removal-dialog.css'), 'utf8') });
      await page.addScriptTag({ content: result.outputFiles[0].text });
      await page.getByRole('status').waitFor();
      assert.equal(await page.locator('dialog').evaluate(el => el.open), true);
      assert.equal(await page.evaluate(() => window.writes.length), 0);
      await page.evaluate(() => window.completeCheck([]));
      await page.getByRole('button', { name: 'Eliminar definitivamente' }).waitFor();
      assert.equal(await page.locator('dialog').evaluate(el => el.scrollWidth <= el.clientWidth), true);
      await page.screenshot({ path: path.join(output, `dialog-${width}.png`) });
      await page.getByRole('button', { name: 'Eliminar definitivamente' }).click();
      assert.equal(await page.getByRole('button', { name: 'Guardando...' }).isDisabled(), true);
      assert.equal(await page.evaluate(() => window.writes.length), 1);
      await page.evaluate(() => window.failWrite(new Error('Fallo de red')));
      await page.getByRole('alert').waitFor();
      assert.match(await page.getByRole('alert').textContent(), /Fallo de red/);
      await page.getByRole('button', { name: 'Cancelar' }).click();
      assert.equal(await page.evaluate(() => window.cancelCount), 1);
      assert.equal(await page.evaluate(() => window.removed.length), 0);
      await page.close();
    }
    const page = await browser.newPage();
    await page.setContent('<div id="root"></div>'); await page.addScriptTag({ content: result.outputFiles[0].text });
    await page.getByRole('status').waitFor();
    await page.evaluate(() => window.failCheck(new Error('Sin conexion')));
    await page.getByRole('alert').waitFor();
    await page.getByRole('button', { name: 'Reintentar' }).click();
    await page.getByRole('status').waitFor();
    await page.evaluate(() => window.completeCheck([{ label:'visitas', table:'visits', column:'route_id', count:2 }]));
    await page.getByRole('button', { name: 'Archivar ruta', exact: true }).click();
    await page.evaluate(() => window.finishWrite());
    await page.waitForFunction(() => window.removed.length === 1);
    assert.deepEqual(await page.evaluate(() => window.writes), ['archive']);
    assert.deepEqual(await page.evaluate(() => window.removed), [true]);
    await page.close();
    console.log('PASS: real dialog at 320/390/1440, immediate feedback, confirm-only writes, busy lock, error/cancel, retry and archive confirmation.');
  } finally { await browser.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
