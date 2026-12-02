import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { build, loadConfigFromFile } from 'vite';
const require = createRequire(import.meta.url);
const ts = require('typescript');
const { chromium } = require(process.env.MATCA_PLAYWRIGHT_MODULE || 'playwright');
const stage = path.resolve('C:/Users/Leonardo/Documents/Codex/2026-06-01/quiero-dise-ar-la-arquitectura-y/work/final-optimization-review-20261108');
const output = path.resolve('C:/Users/Leonardo/Documents/Codex/2026-06-01/quiero-dise-ar-la-arquitectura-y/outputs/final-optimization-review-20261108/navigation');
const router = await fs.readFile(stage + '/src/app/router.tsx', 'utf8');
const baseline = await fs.readFile('C:/Users/Leonardo/Documents/Codex/2026-06-01/quiero-dise-ar-la-arquitectura-y/work/projection-queue-review-20261107/src/app/router.tsx', 'utf8');
function routeDefinition(text) {
  const source = ts.createSourceFile('router.tsx', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let result;
  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'router') result = node.initializer.getText(source);
    ts.forEachChild(node, visit);
  }
  visit(source); return result;
}
assert.equal(routeDefinition(router), routeDefinition(baseline), 'All route paths, role checks, redirects and page props must remain identical');
const pages = new Map();
for (const match of router.matchAll(/const (\w+) = deferredPage\(\(\) => import\('([^']+)'\)/g)) {
  const names = pages.get(match[2]) || []; names.push(match[1]); pages.set(match[2], names);
}
assert.equal([...pages.values()].flat().length, 55);
const loaded = await loadConfigFromFile({ command: 'build', mode: 'production' }, stage + '/vite.config.ts');
const qaMain = `import React from 'react';import{createRoot}from'react-dom/client';import{RouterProvider}from'react-router-dom';import{router}from'@/app/router';import'@/styles/globals.css';window.qaNavigate=router.navigate;createRoot(document.getElementById('root')).render(<RouterProvider router={router}/>);`;
await build({ ...loaded.config, configFile: false, root: stage, logLevel: 'error',
  build: { outDir: output + '/fixture', emptyOutDir: true, manifest: true },
  plugins: [{ name: 'isolated-startup-fixture', enforce: 'pre', transform(code, id) {
    const file = id.replaceAll('\\', '/').split('?')[0];
    if (file.endsWith('/src/main.tsx')) return qaMain;
    if (file.endsWith('/src/app/providers/AuthProvider.tsx')) return `import{useState,useEffect}from'react';window.qaRole='Administrador';window.qaUser='a';export function useAuth(){const[,update]=useState(0);useEffect(()=>{const f=()=>update(x=>x+1);window.addEventListener('qa-auth',f);return()=>window.removeEventListener('qa-auth',f)},[]);return{user:window.qaUser?{id:window.qaUser}:null,roles:[window.qaRole],primaryRole:window.qaRole,isLoading:false}};`;
    if (file.endsWith('/src/components/layout/AppShell.tsx')) return `import{useEffect}from'react';import{Outlet}from'react-router-dom';export function AppShell(){useEffect(()=>{window.qaShellMounts=(window.qaShellMounts||0)+1},[]);return <><header>MATCA · Revisión con datos ficticios</header><Outlet/></>}`;
    if (file.endsWith('/src/pages/LoginPage.tsx')) return `export function LoginPage(){return <h1>Login de prueba</h1>}`;
    for (const [module, names] of pages) if (file.endsWith('/src/' + module.slice(2) + '.tsx')) {
      const components = names.map(name => `function ${name}(props){const[value,setValue]=useState('');return <section data-testid="${name}"><h1>${name}</h1><label>Cantidad<input value={value} onChange={e=>setValue(e.target.value)}/></label><output>{JSON.stringify(props)}</output><div style={{height:1500}}/></section>}`);
      return `import{useState}from'react';window.qaImports=(window.qaImports||[]).concat(${JSON.stringify(names)});${components.join('\n')};${names[0].startsWith('Recipe') ? 'export default ' + names[0] + ';' : 'export{' + names.join(',') + '};'}`;
    }
    return null;
  } }, ...loaded.config.plugins],
});

const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
let serving = output + '/fixture';
let blockChunk = null, delayChunk = null, releaseChunk;
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (blockChunk && url.pathname.includes(blockChunk)) { res.writeHead(503); res.end('Temporary failure'); return; }
  if (delayChunk && url.pathname.includes(delayChunk)) await new Promise(resolve => { releaseChunk = resolve; });
  try {
    const file = path.join(serving, url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname));
    let data; try { data = await fs.readFile(file); } catch { if (path.extname(url.pathname)) throw Error('Missing asset'); data = await fs.readFile(serving + '/index.html'); }
    res.setHeader('Content-Type', types[path.extname(file)] || 'text/html'); res.setHeader('Cache-Control', 'no-store'); res.end(data);
  } catch { res.writeHead(404); res.end('Not found'); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;
let browser;
const checks = [];
try {
  browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--no-proxy-server'] });
  for (const width of [320, 390, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, serviceWorkers: 'block' });
    await context.route('**/*', r => new URL(r.request().url()).origin === origin ? r.continue() : r.abort());
    const page = await context.newPage();
    await page.goto(origin + '/login');
    assert.deepEqual(await page.evaluate(() => window.qaImports || []), [], 'Login must not evaluate operational pages');
    await page.evaluate(() => window.qaNavigate('/prospectos'));
    await page.getByTestId('RoleHomePage').waitFor();
    assert.ok(!(await page.evaluate(() => window.qaImports)).includes('ProspectorWorkspacePage'), 'Denied role cannot evaluate page code');
    await page.evaluate(() => { window.qaRole = 'Prospector'; window.dispatchEvent(new Event('qa-auth')); window.qaNavigate('/prospectos'); });
    await page.getByTestId('ProspectorWorkspacePage').waitFor();
    await page.getByLabel('Cantidad').fill('17');
    await page.evaluate(() => { window.scrollTo(0, 350); window.dispatchEvent(new Event('focus')); document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('qa-auth')); });
    assert.equal(await page.getByLabel('Cantidad').inputValue(), '17');
    assert.equal(await page.evaluate(() => window.qaShellMounts), 1);
    assert.equal(await page.evaluate(() => scrollY), 350);
    // A revoked old route settles before the user chooses an allowed new route (v7 uses transitions).
    await page.evaluate(() => { window.qaRole = 'Produccion'; window.dispatchEvent(new Event('qa-auth')); });
    await page.getByTestId('RoleHomePage').waitFor();
    await page.evaluate(() => window.qaNavigate('/produccion/pagos'));
    await page.getByTestId('StaffWorkspace').waitFor();
    assert.equal(await page.locator('output').textContent(), '{"view":"pay"}', 'Page props survive deferred loading');
    await page.evaluate(() => window.qaNavigate('/reportes'));
    await page.getByTestId('RoleHomePage').waitFor();
    assert.ok(!(await page.evaluate(() => window.qaImports)).includes('ReportsPage'));
    await page.evaluate(() => { window.qaUser = null; window.dispatchEvent(new Event('qa-auth')); });
    await page.getByRole('heading', { name: 'Login de prueba' }).waitFor();
    await context.close();
    checks.push(`${width}: login loads no pages, role gates precede imports, draft/scroll/shell retained, production props and logout`);
  }
  // Load failure has a local fallback. Retry must recover without reloading the shell.
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();
  blockChunk = 'ProductsPage-';
  await page.goto(origin + '/productos');
  await page.getByRole('alert', { name: 'Pantalla no disponible' }).waitFor();
  blockChunk = null;
  await page.getByRole('button', { name: 'Reintentar pantalla' }).click();
  await page.getByTestId('ProductsPage').waitFor();
  assert.equal(await page.evaluate(() => window.qaShellMounts), 1);
  await page.evaluate(() => window.qaNavigate('/'));
  await page.getByTestId('RoleHomePage').waitFor();
  await page.evaluate(() => window.qaNavigate('/productos'));
  await page.getByTestId('ProductsPage').waitFor();
  assert.equal(await page.getByRole('alert').count(), 0, 'A successful retry remains usable after leaving and returning');
  delayChunk = 'ReportsPage-';
  await page.evaluate(() => window.qaNavigate('/reportes'));
  await page.getByRole('status').waitFor();
  await page.evaluate(() => { window.qaRole = 'Prospector'; window.dispatchEvent(new Event('qa-auth')); });
  await page.getByTestId('RoleHomePage').waitFor();
  delayChunk = null; releaseChunk?.();
  assert.equal(await page.getByTestId('ReportsPage').count(), 0, 'Late page resolution must not restore revoked access');
  await context.close();
  checks.push('failed chunk retries without shell reload; permission revocation during import cannot restore page');

  // The real production build, not the stub fixture: install ALL assets, then lose network.
  serving = stage + '/dist';
  const offline = await browser.newContext();
  await offline.route('**/*', r => new URL(r.request().url()).origin === origin ? r.continue() : r.abort());
  const realPage = await offline.newPage();
  const pageErrors = []; realPage.on('pageerror', error => pageErrors.push(error.message));
  await realPage.goto(origin + '/login');
  await realPage.waitForFunction(() => Boolean(navigator.serviceWorker.controller), undefined, { timeout: 30000 }).catch(async error => {
    console.log('PWA DIAGNOSTIC', await realPage.evaluate(async () => ({ body: document.body.innerText, registrations: (await navigator.serviceWorker.getRegistrations()).map(r => ({ scope: r.scope, active: r.active?.state, installing: r.installing?.state, waiting: r.waiting?.state })), assets: performance.getEntriesByType('resource').map(r => r.name) })), pageErrors);
    throw error;
  });
  const shell = await fs.readFile(stage + '/dist/sw.js', 'utf8');
  const assets = JSON.parse(shell.match(/const BUILD_ASSETS = (\[[^;]+\]);/)[1]);
  assert.ok(assets.filter(a => a.endsWith('.js')).length > 50);
  const missing = await realPage.evaluate(async assets => {
    const absent = []; for (const asset of assets) if (!(await caches.match(asset))) absent.push(asset); return absent;
  }, assets);
  assert.deepEqual(missing, [], 'Every deferred JS and CSS must be installed before offline use');
  await offline.setOffline(true);
  // These pages were never opened. Import the actual code offline, without mounting or business writes.
  const modules = ['ProspectorWorkspacePage-', 'RouteExecutionPage-', 'VisitPage-', 'StaffWorkspace-', 'ReportsPage-', 'CommercialMapPage-'];
  for (const name of modules) {
    const asset = assets.find(a => path.basename(a).startsWith(name) && a.endsWith('.js')); assert.ok(asset, name);
    const exported = await realPage.evaluate(async asset => Object.keys(await import(asset)), asset); assert.ok(exported.length > 0);
  }
  await realPage.reload({ waitUntil: 'domcontentloaded' });
  await realPage.getByRole('button', { name: /Entrar|Iniciar sesi/i }).waitFor();
  assert.deepEqual(pageErrors, []);
  await realPage.screenshot({ path: output + '/offline-login-mobile.png', fullPage: true });
  await offline.close();
  checks.push('REAL BUILD: every emitted JS/CSS cached; six unopened operational pages import offline; offline reload works, no runtime errors');
  await fs.writeFile(output + '/browser-results.json', JSON.stringify({ passed: true, fixtureUsesFictitiousData: true, businessWrites: 0, checks }, null, 2));
  for (const check of checks) console.log('PASS ' + check);
} finally { releaseChunk?.(); await browser?.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
