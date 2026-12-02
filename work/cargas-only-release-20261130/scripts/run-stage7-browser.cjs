const fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process');
const root=process.cwd(),out='outputs/verification/stage7-browser';fs.mkdirSync(out,{recursive:true});
const allTests=['test-auth-resume-browser.mjs','test-production-scoped-regression-browser.mjs','test-field-stability-browser.mjs','test-module-recovery-browser.mjs','test-sales-reports-browser.mjs','test-stage45-review.mjs','test-stage3-sync-preview.mjs','test-monitor-itinerary-browser.mjs','test-operational-monitor-browser.mjs'];
const previous=process.argv.includes('--retry-failed')?JSON.parse(fs.readFileSync(out+'/results.json')):null;
const tests=previous?allTests.filter(suite=>!previous.results.some(r=>r.suite===suite&&r.passed)):allTests;
if(previous)fs.writeFileSync(out+'/initial-results.json',JSON.stringify(previous,null,2));
let cursor=0;const results=previous?previous.results.filter(r=>r.passed):[];
async function worker(){while(cursor<tests.length){const name=tests[cursor++],start=Date.now();
 const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/SUPABASE|VERCEL|TOKEN|SECRET|API_KEY|MATCA_/.test(key.toUpperCase())));
 env.NODE_OPTIONS='--require '+JSON.stringify(path.resolve('scripts/test-browser-source-guard.cjs'));env.MATCA_TEST_ROOT=root;
 env.MATCA_PLAYWRIGHT_MODULE='C:/Users/Leonardo/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright';
 const result=await new Promise(resolve=>{let stdout='',stderr='';const child=spawn(process.execPath,['scripts/'+name],{cwd:root,env,stdio:['ignore','pipe','pipe']});child.stdout.on('data',s=>stdout+=s);child.stderr.on('data',s=>stderr+=s);const timeout=setTimeout(()=>child.kill(),180000);child.on('error',e=>stderr+=String(e));child.on('close',exitCode=>{clearTimeout(timeout);resolve({suite:name,passed:exitCode===0,exitCode,elapsedMs:Date.now()-start,stdout,stderr});});});
 fs.writeFileSync(out+'/'+name+'.log',result.stdout+result.stderr);const{stdout,stderr,...compact}=result;results.push(compact);console.log(JSON.stringify(compact));if(!result.passed)console.log((stdout+stderr).slice(-1800));
 }}
Promise.all([worker(),worker()]).then(()=>{const report={passed:results.every(r=>r.passed),candidate:root,productionPublished:false,realOperations:0,externalRequestsAllowed:false,physicalAndroid:false,fullDayFieldTest:false,results};fs.writeFileSync(out+'/results.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));process.exitCode=report.passed?0:1;});
