const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
async function run() {
  const guard = path.join(root,'scripts/test-source-guard.cjs');
  const probe = code => spawnSync(process.execPath,['--require',guard,'-e',code],{cwd:root,encoding:'utf8',env:{...process.env,MATCA_TEST_ROOT:root}});
  const valid = probe("require('fs').readFileSync('src/main.tsx');");
  assert.equal(valid.status,0,valid.stderr);
  const escaped = probe("require('fs').readFileSync('../routes-team-review-20261125/src/main.tsx');");
  assert.notEqual(escaped.status,0); assert.match(escaped.stderr,/outside candidate/);
  const fakeOldCopy = probe("require('fs').readFileSync('work/old-version/src/main.tsx');");
  assert.notEqual(fakeOldCopy.status,0); assert.match(fakeOldCopy.stderr,/old work copy/);
  const network = probe("fetch('https://example.invalid');");
  assert.notEqual(network.status,0); assert.match(network.stderr,/Live network forbidden/);
  const { ESLint } = require('eslint');
  const eslint = new ESLint({cwd:root});
  const broken = await eslint.lintText('const sample = { value: 1, value: 2 };',{filePath:'src/verification-probe.ts'});
  assert(broken[0].errorCount>0,'linter must reject an injected duplicate key');
  const clean = await eslint.lintText('const sample: number = 1;',{filePath:'src/verification-probe.ts'});
  assert.equal(clean[0].errorCount,0);
  const ignore = require('ignore')().add(fs.readFileSync('.vercelignore','utf8'));
  assert.equal(ignore.ignores('scripts/build-candidate.mjs'),false,'build helper must be included in a future deployment');
  assert.equal(ignore.ignores('scripts/test-route-permissions.cjs'),true,'test fixtures stay local');
  assert.equal(ignore.ignores('review/route-permissions.sql'),true,'unapplied SQL is not shipped with the app');
  const ts = require('typescript');
  const config = ts.readConfigFile(path.join(root,'tsconfig.server.json'),ts.sys.readFile).config;
  const parsed = ts.parseJsonConfigFileContent(config,ts.sys,root);
  assert.equal(parsed.fileNames.filter(name=>/[/\\](api|server)[/\\]/.test(name)).length,4);
  const injected = path.join(root,'outputs/verification/type-probe.js');
  const host = ts.createCompilerHost(parsed.options), originalGet = host.getSourceFile;
  host.getSourceFile = (name, ...args) => name.replaceAll('\\','/').endsWith('/type-probe.js')
    ? ts.createSourceFile(name, '/** @type {number} */ const count = "invalid";', ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
    : originalGet(name, ...args);
  const program = ts.createProgram([injected],parsed.options,host);
  assert(ts.getPreEmitDiagnostics(program).some(d=>d.code===2322),'server type check must detect an injected type error');
  fs.mkdirSync('outputs/verification',{recursive:true});
  fs.writeFileSync('outputs/verification/tooling.json',JSON.stringify({passed:true,candidate:root,tests:['correct source accepted','other release rejected','old stage rejected','live network rejected','linter rejects invalid code','TypeScript server covers all endpoints','server checker rejects injected type error']},null,2));
  console.log('PASS: verification tools detect injected faults and prevent cross-version or live-service tests.');
}
run().catch(error=>{console.error(error);process.exitCode=1;});
