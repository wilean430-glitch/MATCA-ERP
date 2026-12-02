const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),file=path.join(root,'backups/cicero-historical-release-20261130.json'),audit=JSON.parse(fs.readFileSync(file)),mode=process.argv[2],origin=process.argv[3];
assert.ok(['candidate','public'].includes(mode));assert.match(origin,/^https:\/\/matca-[a-z0-9-]+\.vercel\.app$/);
const cli=path.join(root,'.npm-cache/_npx/67eb4586ca667318/node_modules/vercel/dist/index.js'),hash=b=>crypto.createHash('sha256').update(b).digest('hex');
async function get(asset){if(mode==='public'){const r=await fetch(origin+asset,{signal:AbortSignal.timeout(30000),cache:'no-store'});assert.equal(r.status,200,asset);return r.text();}
 return execFileSync(process.execPath,[cli,'curl',asset,'--deployment',origin,'--','--fail','--silent','--show-error','--ssl-no-revoke','--max-time','30'],{cwd:audit.reviewSource,encoding:'utf8',maxBuffer:8000000,stdio:['ignore','pipe','pipe']});}
(async()=>{
 const html=await get('/liquidaciones'),entry=html.match(/<script[^>]+src="([^"]+\.js)"/)?.[1];assert.ok(entry);
 const index=await get(entry),sw=await get('/sw.js');assert.ok(index.includes(audit.release));assert.ok(sw.includes(audit.cache));
 const assets=JSON.parse(sw.match(/const BUILD_ASSETS = (\[[^;]+\]);/)[1]),checked={};
 const read=async prefix=>{const asset=assets.find(x=>path.basename(x).startsWith(prefix)&&x.endsWith('.js'));assert.ok(asset,prefix);const code=await get(asset);checked[asset]=hash(code);return code;};
 const detail=await read('RouteReceptionDetailPage-'),list=await read('RouteReceptionPage-');
 assert.ok(detail.includes('Entrega histórica conciliada'));assert.ok(detail.includes('Constancia de Administración'));
 assert.ok(detail.includes('Fecha exacta de entrega física: no documentada.'));assert.ok(list.includes('Conciliada · histórica'));
 let rpcCode=detail+list+index+await read('routeReceptionData-');
 const historyAsset=assets.find(x=>path.basename(x).startsWith('historicalLiquidations-')&&x.endsWith('.js'));
 if(historyAsset){const code=await get(historyAsset);checked[historyAsset]=hash(code);rpcCode+=code;}
 assert.ok(rpcCode.includes('read_historical_liquidations'));assert.ok(rpcCode.includes('historical-reconciliation-v1'));
 for(const marker of ['window.qaState','cicero-historical-review.json','Ver cómo quedaría','External API forbidden in local review'])assert.ok(!rpcCode.includes(marker),'Preview leak: '+marker);
 for(const prefix of ['ReportsPage-','DeliveryPlanningPage-','RouteExecutionPage-','SyncPage-'])await read(prefix);
 const result={passed:true,origin,release:audit.release,entry,entrySha256:hash(index),swSha256:hash(sw),assets:checked,checkedAt:new Date().toISOString()};
 if(mode==='public'){assert.equal(result.entrySha256,audit.candidateVerification.entrySha256);assert.equal(result.swSha256,audit.candidateVerification.swSha256);assert.deepEqual(result.assets,audit.candidateVerification.assets);audit.published=true;audit.productionUrl=origin;}
 audit[mode+'Verification']=result;fs.writeFileSync(file,JSON.stringify(audit,null,2));console.log(JSON.stringify(result));
})().catch(e=>{console.error(e.message);process.exitCode=1;});
