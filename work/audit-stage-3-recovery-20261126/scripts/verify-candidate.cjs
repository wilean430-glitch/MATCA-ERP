const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname,'..');
const commands = [
  ['lint', [path.join(path.dirname(require.resolve('eslint/package.json')),'bin/eslint.js'),'src','api','server']],
  ['client types', [require.resolve('typescript/bin/tsc'),'-p','tsconfig.app.json','--noEmit','--incremental','false']],
  ['server types', [require.resolve('typescript/bin/tsc'),'-p','tsconfig.server.json']],
  ['tooling self-test', ['scripts/test-verification-tooling.cjs']],
  ['security', ['--require','./scripts/test-source-guard.cjs','scripts/test-route-permissions.cjs']],
  ['build', ['scripts/build-candidate.mjs']],
  ['regressions', ['scripts/run-regressions.cjs']],
];
fs.mkdirSync(path.join(root,'outputs/verification'),{recursive:true});
const results=[];
for (const [name,args] of commands) {
  console.log('VERIFY '+name+' — '+root);
  const run=spawnSync(process.execPath,args,{cwd:root,encoding:'utf8',timeout:name==='regressions'?600000:120000,maxBuffer:8*1024*1024});
  fs.writeFileSync(path.join(root,'outputs/verification',name.replaceAll(' ','-')+'.log'),(run.stdout||'')+(run.stderr||'')+(run.error?.message||''));
  results.push({name,passed:run.status===0,exitCode:run.status});
  console.log((run.status===0?'PASS ':'FAIL ')+name);
}
const report={candidate:root,baseline:require('../audit-baseline.json').release,verifiedAt:new Date().toISOString(),productionPublished:false,supabaseApplied:false,passed:results.every(r=>r.passed),results};
fs.writeFileSync(path.join(root,'outputs/verification/summary.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify(report,null,2));
process.exitCode=report.passed?0:1;
