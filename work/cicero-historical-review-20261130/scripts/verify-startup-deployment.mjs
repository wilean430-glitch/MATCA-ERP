import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
const origin = process.argv[2];
assert.match(origin || '', /^https:\/\/matca-[a-z0-9-]+\.vercel\.app$/);
const release = process.argv[3] || '2026.11.06-startup.performance.1';
const cache = process.argv[4] || 'matca-erp-v2026-11-06-startup-performance-1';
const outputDirectory = process.argv[5] || 'outputs/lazy-startup-review-20261106';
async function read(asset) {
  const response = await fetch(origin + asset, { cache: 'no-store', signal: AbortSignal.timeout(30000) });
  assert.equal(response.status, 200, asset + ' must be available');
  return { response, text: await response.text() };
}
const { text: html } = await read('/');
const entry = html.match(/<script[^>]+src="([^"]+\.js)"/)[1];
const { text: code } = await read(entry);
assert.ok(code.includes(release), 'Correct production release');
assert.ok(Buffer.byteLength(code) < 1000000, 'Startup entry retains reviewed split');
const { text: sw, response: swResponse } = await read('/sw.js');
assert.ok(sw.includes(cache), 'Independent production cache');
assert.match(swResponse.headers.get('cache-control') || '', /no-cache|max-age=0/);
const assets = JSON.parse(sw.match(/const BUILD_ASSETS = (\[[^;]+\]);/)[1]);
assert.ok(assets.length > 50, 'Deferred pages included in offline shell');
assert.equal(new Set(assets).size, assets.length);
const remaining = [...assets];
await Promise.all(Array.from({ length: 8 }, async () => {
  while (remaining.length) {
    const asset = remaining.pop();
    const response = await fetch(origin + asset, { method: 'HEAD', signal: AbortSignal.timeout(30000) });
    assert.equal(response.status, 200, 'Missing installed offline asset: ' + asset);
    assert.match(response.headers.get('content-type') || '', asset.endsWith('.js') ? /javascript/ : asset.endsWith('.css') ? /css/ : /./);
  }
}));
for (const route of ['/ruta', '/produccion', '/reportes', '/sync']) {
  const { text } = await read(route);
  assert.ok(text.includes(entry), 'Deep link returns coherent app shell: ' + route);
}
const result = { origin, release, cache, entry, bytes: Buffer.byteLength(code), sha256: createHash('sha256').update(code).digest('hex'), swSha256: createHash('sha256').update(sw).digest('hex'), offlineAssetsVerified: assets.length, verifiedAt: new Date().toISOString() };
await fs.writeFile(outputDirectory + '/' + (origin === 'https://matca-erp.vercel.app' ? 'public' : 'candidate') + '-verification.json', JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
