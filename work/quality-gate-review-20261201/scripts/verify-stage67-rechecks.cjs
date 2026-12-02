const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
const out='outputs/verification',summary=JSON.parse(fs.readFileSync(out+'/summary.json')),reg=JSON.parse(fs.readFileSync(out+'/regressions.json'));
if(!reg.sourceUnchangedDuringTests||reg.results.some(r=>!r.passed))throw Error('Regression evidence incomplete');
const hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const source=reg.sourceHashes??reg.sourceHashesAfter??reg.after;
if(source)for(const[f,sha]of Object.entries(source))if(hash(f)!==sha)throw Error('Source changed since regressions: '+f);
const checks=[['lint',[path.join(path.dirname(require.resolve('eslint/package.json')),'bin/eslint.js'),'src','api','server']],['tooling self-test',['scripts/test-verification-tooling.cjs']]];
const rechecks=[];for(const[name,args]of checks){const run=spawnSync(process.execPath,args,{cwd:process.cwd(),encoding:'utf8',timeout:120000,maxBuffer:3000000});fs.writeFileSync(out+'/recheck-'+name.replaceAll(' ','-')+'.log',(run.stdout??'')+(run.stderr??''));rechecks.push({name,passed:run.status===0,exitCode:run.status,checkedAt:new Date().toISOString()});}
const combined=summary.results.map(r=>rechecks.find(n=>n.name===r.name)??r);
const report={passed:combined.every(r=>r.passed),candidate:process.cwd(),productionPublished:false,supabaseApplied:false,originalVerification:summary,rechecks,results:combined,regressionSuites:reg.results.length,sourceUnchangedDuringTests:reg.sourceUnchangedDuringTests,configurationHash:hash('eslint.config.js'),checkedAt:new Date().toISOString()};
fs.writeFileSync(out+'/final-checks.json',JSON.stringify(report,null,2));console.log(JSON.stringify({passed:report.passed,rechecks:report.rechecks,regressionSuites:report.regressionSuites}));process.exitCode=report.passed?0:1;
