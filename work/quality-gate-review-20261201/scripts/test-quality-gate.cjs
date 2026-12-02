const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const {evaluate,assertReady,snapshot}=require('./quality-core.cjs');
const root=path.resolve(__dirname,'..'),pass={id:'critical',critical:true,status:'passed'};
assert.equal(evaluate([pass],true),true);
for(const status of ['failed','pending','omitted'])assert.equal(evaluate([{...pass,status}],true),false);
assert.equal(evaluate([pass],false),false);assert.equal(evaluate([],true),false);
const probe=code=>spawnSync(process.execPath,['--require',path.join(__dirname,'test-source-guard.cjs'),'-e',code],{cwd:root,env:{...process.env,MATCA_TEST_ROOT:root},encoding:'utf8'});
for(const code of ["fetch('https://example.invalid')","require('node:https').get('https://example.invalid')","require('fs').readFileSync('work/old-version/src/main.tsx')"]){const r=probe(code);assert.notEqual(r.status,0);assert.match(r.stderr,/Live network forbidden|old work copy/);}
assert.equal(probe("require('fs').readFileSync('src/main.tsx')").status,0);
const file=path.join(root,'outputs/quality/self-test-report.json'),manifest=require('./quality-manifest.json'),results=manifest.checks.map(c=>({id:c.id,critical:c.critical,status:'passed'}));
function report(patch={}){fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify({candidate:fs.realpathSync(root),sourceUnchanged:true,automatedGate:'passed',results,sourceHashes:snapshot(root),...patch}));}
try{
report({results:results.slice(1)});assert.throws(()=>assertReady(root,file),/Missing critical evidence/);
report({sourceHashes:{}});assert.throws(()=>assertReady(root,file),/changed after verification/);
report({candidate:'another-candidate'});assert.throws(()=>assertReady(root,file),/another candidate/);
report({automatedGate:'pending'});assert.throws(()=>assertReady(root,file),/blocked/);
}finally{fs.rmSync(file,{force:true});}
console.log('PASS quality gate rejects failures, omissions, missing evidence, changed source and foreign source/network.');
