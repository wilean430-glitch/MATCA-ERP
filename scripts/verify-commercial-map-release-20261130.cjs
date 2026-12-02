const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),file=path.join(root,'backups/commercial-map-release-20261130.json'),audit=JSON.parse(fs.readFileSync(file)),mode=process.argv[2],origin=process.argv[3];
assert.ok(['candidate','public'].includes(mode));assert.match(origin,/^https:\/\/matca-[a-z0-9-]+\.vercel\.app$/);
const cli=path.join(root,'.npm-cache/_npx/67eb4586ca667318/node_modules/vercel/dist/index.js'),hash=b=>crypto.createHash('sha256').update(b).digest('hex');
async function get(asset){
 if(mode==='public'){const r=await fetch(origin+asset,{signal:AbortSignal.timeout(30000),cache:'no-store'});assert.equal(r.status,200,asset);return r.text();}
 return execFileSync(process.execPath,[cli,'curl',asset,'--deployment',origin,'--','--fail','--silent','--show-error','--ssl-no-revoke','--max-time','30'],{cwd:audit.reviewSource,encoding:'utf8',maxBuffer:8000000,stdio:['ignore','pipe','pipe']});
}
(async()=>{
 const html=await get('/mapa-comercial'),entry=html.match(/<script[^>]+src="([^"]+\.js)"/)?.[1];assert.ok(entry);
 const index=await get(entry),sw=await get('/sw.js');assert.ok(index.includes(audit.release));assert.ok(sw.includes(audit.cache));
 const assets=JSON.parse(sw.match(/const BUILD_ASSETS = (\[[^;]+\]);/)[1]),checked={};
 async function read(prefix,suffix='.js'){const asset=assets.find(x=>path.basename(x).startsWith(prefix)&&x.endsWith(suffix));assert.ok(asset,prefix+suffix);const code=await get(asset);checked[asset]=hash(code);return code;}
 const commercial=await read('CommercialMapPage-'),css=await read('CommercialMapPage-','.css');
 for(const text of ['Mi ubicación','Ver tiendas','Tú estás aquí','get_commercial_store_map','watchPosition','clearWatch','commercial-map-browse'])assert.ok(commercial.includes(text),'Missing map feature: '+text);
 for(const text of ['commercial-store-pin','commercial-map-gps-control'])assert.ok(css.includes(text),'Missing map styling: '+text);
 for(const text of ['example-operator','example-admin','qaMap','qaReads','Tienda de ejemplo','commercial-map-readonly-review'])assert.ok(!(index+commercial).includes(text),'Review fixture leak: '+text);
 // Read the unchanged operational screens too: their lazy chunks must remain available.
 for(const prefix of ['OperationalMonitorPage-','ReportsPage-','DeliveryPlanningPage-','RouteExecutionPage-','SyncPage-'])await read(prefix);
 const result={passed:true,origin,release:audit.release,entry,entrySha256:hash(index),swSha256:hash(sw),assets:checked,monitoringSourceUnchanged:audit.monitoringUnchanged,checkedAt:new Date().toISOString()};
 if(mode==='public'){assert.equal(result.entrySha256,audit.candidateVerification.entrySha256);assert.equal(result.swSha256,audit.candidateVerification.swSha256);assert.deepEqual(result.assets,audit.candidateVerification.assets);audit.published=true;audit.productionUrl=origin;}
 audit[mode+'Verification']=result;fs.writeFileSync(file,JSON.stringify(audit,null,2));console.log(JSON.stringify(result));
})().catch(e=>{console.error(e.message);process.exitCode=1;});
