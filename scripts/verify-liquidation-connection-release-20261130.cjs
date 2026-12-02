const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),auditFile=path.join(root,'backups/liquidation-connection-release-20261130.json'),audit=JSON.parse(fs.readFileSync(auditFile)),mode=process.argv[2],origin=process.argv[3];
assert.ok(['candidate','public'].includes(mode));assert.match(origin,/^https:\/\/matca-[a-z0-9-]+\.vercel\.app$/);
const cli=path.join(root,'.npm-cache/_npx/67eb4586ca667318/node_modules/vercel/dist/index.js'),digest=b=>crypto.createHash('sha256').update(b).digest('hex');
async function get(asset){if(mode==='public'){const response=await fetch(origin+asset,{signal:AbortSignal.timeout(30000),cache:'no-store'});assert.equal(response.status,200,asset);return response.text();}return execFileSync(process.execPath,[cli,'curl',asset,'--deployment',origin,'--','--fail','--silent','--show-error','--ssl-no-revoke','--max-time','30'],{cwd:audit.reviewSource,encoding:'utf8',maxBuffer:8000000,stdio:['ignore','pipe','pipe']});}
(async()=>{
 const html=await get('/liquidaciones'),entry=html.match(/<script[^>]+src="([^"]+\.js)"/)?.[1];assert.ok(entry);
 const code=await get(entry),sw=await get('/sw.js');assert.ok(code.includes(audit.release));assert.ok(sw.includes(audit.cache));
 const assets=JSON.parse(sw.match(/const BUILD_ASSETS = (\[[^;]+\]);/)[1]);
 const detailAsset=assets.find(name=>/\/RouteReceptionDetailPage-[^/]+\.js$/.test(name));assert.ok(detailAsset);
 const detail=await get(detailAsset);for(const marker of ['Comparar liquidaciones','Abrir y comparar','Abrir esa liquidación','Sin dato','Lo que falta de esta jornada'])assert.ok(detail.includes(marker),marker);
 const closureAsset=assets.find(name=>/\/routeClosure-[^/]+\.js$/.test(name));assert.ok(closureAsset);const closure=await get(closureAsset);assert.ok(closure.includes('physical-count-v3'));
 const preflightAsset=assets.find(name=>/\/(?:liquidationPreflight|liquidationSnapshot)-[^/]+\.js$/.test(name));assert.ok(preflightAsset);const preflight=await get(preflightAsset);
 const combined=detail+closure+preflight+code;assert.ok(combined.includes('preview_route_liquidation'));
 for(const marker of ['window.qaState','External API forbidden in local review','liquidation-connection-demo:','supabase.invalid'])assert.ok(!combined.includes(marker),'Unexpected preview code: '+marker);
 const results={};for(const prefix of ['ReportsPage-','DeliveryPlanningPage-','RouteExecutionPage-','SyncPage-']){const file=assets.find(name=>path.basename(name).startsWith(prefix)&&name.endsWith('.js'));assert.ok(file,prefix);results[file]=digest(await get(file));}
 const result={passed:true,origin,release:audit.release,entry,entrySha256:digest(code),detailAsset,detailSha256:digest(detail),closureAsset,closureSha256:digest(closure),preflightAsset,preflightSha256:digest(preflight),offlineAssets:assets.length,otherAssets:results,checkedAt:new Date().toISOString()};
 if(mode==='public'){for(const key of ['entrySha256','detailSha256','closureSha256','preflightSha256'])assert.equal(result[key],audit.candidateVerification[key]);assert.deepEqual(results,audit.candidateVerification.otherAssets);audit.published=true;audit.productionUrl=origin;audit.deploymentStatus='published_and_verified';}
 audit[mode+'Verification']=result;fs.writeFileSync(auditFile,JSON.stringify(audit,null,2));console.log(JSON.stringify(result));
})().catch(error=>{console.error(error.message);process.exitCode=1;});
