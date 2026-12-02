import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import ts from 'typescript';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.MATCA_PLAYWRIGHT_MODULE || 'playwright');
const source = await fs.readFile('src/lib/supabase/boundedFetch.ts', 'utf8');
const compile = value => ts.transpileModule(value, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const old = source.replace(/if \(!response\.body \|\| \[101, 103, 204, 205, 304\]\.includes\(response\.status\)\) return response;/, 'if (!response.body) return response;');
assert.notEqual(old, source, 'exercise the original response-body guard');
const browser = await chromium.launch({ headless: true, channel: process.env.MATCA_BROWSER_CHANNEL || 'msedge', timeout: 30000 });
try {
  const page = await browser.newPage();
  const result = await page.evaluate(async ({ before, after }) => {
    const originalFetch = globalThis.fetch;
    const results = [];
    try {
      for (const status of [204, 205, 304]) {
        for (const [version, code] of [['before', before], ['after', after]]) {
          let calls = 0;
          const mobile = new Response(null, { status });
          Object.defineProperty(mobile, 'body', { value: new Response('').body });
          globalThis.fetch = async () => { calls++; return mobile; };
          const boundedFetch = new Function('exports', code + '\nreturn exports.boundedFetch;')({});
          try { const response = await boundedFetch('https://local.test', { method: 'PATCH' }); results.push({ version, status, calls, error: null, sameResponse: response === mobile, text: await response.text() }); }
          catch (error) { results.push({ version, status, calls, error: error.message }); }
        }
      }
    } finally { globalThis.fetch = originalFetch; }
    return results;
  }, { before: compile(old), after: compile(source) });
  for (const row of result) {
    assert.equal(row.calls, 1, 'no automatic retry');
    if (row.version === 'before') assert.match(row.error, /null body status cannot have body/);
    else { assert.equal(row.error, null); assert.equal(row.sameResponse, true); assert.equal(row.text, ''); }
  }
  console.log('PASS: Chromium reproduces the exact reported null-body error before the patch; 204/205/304 succeed afterward, without duplicate requests or production access.');
} finally { await browser.close(); }
