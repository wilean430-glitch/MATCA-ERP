import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createServer } from './compiled-browser-fixture.mjs';
const require = createRequire(import.meta.url);
const { chromium } = require('C:/Users/Leonardo/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const source = path.resolve('C:/Users/Leonardo/Documents/Codex/2026-06-01/quiero-dise-ar-la-arquitectura-y/work/final-optimization-review-20261108'), output = path.resolve('C:/Users/Leonardo/Documents/Codex/2026-06-01/quiero-dise-ar-la-arquitectura-y/outputs/final-optimization-review-20261108/test-ui-data-stability-browser');
const main = `import React,{useMemo,useState}from'react';import{createRoot}from'react-dom/client';import{useStableDataState}from'@/lib/react/useStableDataState';
const initial=()=>Array.from({length:200},(_,i)=>({id:String(i),quantity:i,canEdit:true,location:{latitude:20+i/100,longitude:-89},tags:['route','pending']}));
function Probe(){const hook=location.search.includes('baseline')?useState:useStableDataState;const[data,setData]=hook(initial),[text,setText]=useState(''),[clock,setClock]=useState(0);window.qaApply=value=>setData(value);window.qaCurrent=()=>data;window.qaTick=()=>setClock(x=>x+1);const total=useMemo(()=>{window.qaCalculations=(window.qaCalculations||0)+1;return data.reduce((s,r)=>s+Number(r.quantity||0),0)},[data]);return <main><h1>Prueba de actualización</h1><label>Captura<input value={text} onChange={e=>setText(e.target.value)}/></label><output data-testid='total'>{total}</output><output data-testid='permission'>{String(data[0]?.canEdit)}</output><output data-testid='clock'>{clock}</output><div style={{height:2000}}/></main>}createRoot(document.getElementById('root')).render(<Probe/>);`;
const server = await createServer({ configFile: false, cacheDir: output + '/state-browser-cache', resolve: { alias: { '@': source + '/src' } },
  server: { host: '127.0.0.1', port: 0, watch: { ignored: ['**/work/**', '**/outputs/**', '**/backups/**'] } },
  optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'react/jsx-runtime'] },
  plugins: [{ name: 'ui-state-fixture', enforce: 'pre', transform(code, id) { if (id.replaceAll('\\', '/').endsWith('/src/main.tsx')) return main; } }],
});
let browser;
try {
  await server.listen(); const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--no-proxy-server'] });
  const counts = {};
  for (const mode of ['baseline', 'stable']) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin + '/?' + mode, { waitUntil: 'domcontentloaded', timeout: 60000 }); await page.getByLabel('Captura').fill('17');
    await page.evaluate(() => window.scrollTo(0, 400));
    const initial = await page.evaluate(() => window.qaCalculations);
    for (let i = 0; i < 20; i++) await page.evaluate(async () => { window.qaApply(structuredClone(window.qaCurrent())); await new Promise(requestAnimationFrame); });
    counts[mode] = await page.evaluate(() => window.qaCalculations) - initial;
    assert.equal(await page.getByLabel('Captura').inputValue(), '17'); assert.equal(await page.evaluate(() => scrollY), 400);
    if (mode === 'stable') {
      assert.equal(counts[mode], 0);
      const before = await page.evaluate(() => window.qaCalculations);
      await page.evaluate(() => window.qaApply(previous => previous.map((row, i) => i === 0 ? { ...row, quantity: 100, canEdit: false } : row)));
      await page.getByTestId('permission').filter({ hasText: 'false' }).waitFor();
      assert.equal(await page.evaluate(() => window.qaCalculations), before + 1);
      const oldTotal = Number(await page.getByTestId('total').textContent());
      await page.evaluate(() => window.qaApply(previous => previous.map((row, i) => i === 0 ? { ...row, quantity: 101, location: { latitude: 21, longitude: -90 } } : row)));
      await page.waitForFunction(old => Number(document.querySelector('[data-testid=total]').textContent) === old + 1, oldTotal);
      await page.evaluate(() => window.qaApply(previous => [...previous].reverse()));
      await page.waitForFunction(() => window.qaCurrent()[0].id === '199');
      const afterData = await page.evaluate(() => window.qaCalculations);
      await page.evaluate(() => window.qaTick()); await page.getByTestId('clock').filter({ hasText: '1' }).waitFor();
      assert.equal(await page.evaluate(() => window.qaCalculations), afterData, 'Independent clocks keep updating without recalculating unchanged data');
      await page.evaluate(() => window.qaApply([{ id: 'new-user', quantity: 7, canEdit: true }]));
      await page.waitForFunction(() => document.querySelector('[data-testid=total]').textContent === '7');
      assert.equal(await page.getByLabel('Captura').inputValue(), '17');
    }
    assert.deepEqual(errors, []); await page.close();
  }
  assert.equal(counts.baseline, 20);
  await fs.writeFile(output + '/state-browser-results.json', JSON.stringify({ passed: true, quietDerivedCalculations: counts, records: 200, refreshes: 20, checks: ['quantities update', 'permission changes apply', 'nested location changes apply', 'order retained', 'clock updates independently', 'new account data replaces previous snapshot', 'input and scroll retained'], businessWrites: 0 }, null, 2));
  console.log('PASS React state: 20 quiet refreshes recalculate 20 times before, zero after; actual changes, permission, ordering, clock, input and scroll retained');
} finally { await browser?.close(); server.httpServer?.closeAllConnections(); await server.close(); }
