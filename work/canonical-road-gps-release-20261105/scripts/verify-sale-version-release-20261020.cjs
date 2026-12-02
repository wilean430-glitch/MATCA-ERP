const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
async function run() {
  const dist = process.argv[2] || 'work/sale-version-release-20261020/dist';
  const cacheVersion = process.argv[3] || 'matca-erp-v2026-10-20-sales-version-1';
  const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
  const files = ['/', '/sw.js', ...[...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(match => match[1])];
  const results = [];
  for (const file of files) {
    const response = await fetch('https://matca-erp.vercel.app' + file, { cache: 'no-store' });
    assert.equal(response.status, 200, file);
    const bytes = Buffer.from(await response.arrayBuffer());
    const local = fs.readFileSync(path.join(dist, file === '/' ? 'index.html' : file.slice(1)));
    const hash = buffer => createHash('sha256').update(buffer).digest('hex');
    assert.equal(hash(bytes), hash(local), 'public artifact differs: ' + file);
    if (file === '/sw.js') assert.ok(bytes.toString().includes(cacheVersion));
    results.push({ file, status: response.status, sha256: hash(bytes), matchesLocal: true });
  }
  console.log(JSON.stringify(results));
}
run().catch(error => { console.error(error); process.exitCode = 1; });
