const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),file=path.join(root,'backups/changes-history-release-20261130.json'),audit=JSON.parse(fs.readFileSync(file)),mode=process.argv[2],origin=process.argv[3];
assert.ok(['candidate','public'].includes(mode));assert.match(origin,/^https:\/\/matca-[a-z0-9-]+\.vercel\.app$/);
const cli=path.join(root,'.npm-cache/_npx/67eb4586ca667318/node_modules/vercel/dist/index.js'),hash=b=>crypto.createHash('sha256').update(b).digest('hex');
async function get(asset){if(mode==='public'){const r=await fetch(origin+asset,{signal:AbortSignal.timeout(30000),cache:'no-store'});assert.equal(r.status,200,asset);return r.text();}return execFileSync(process.execPath,[cli,'curl',asset,'--deployment',origin,'--','--fail','--silent','--show-error','--ssl-no-revoke','--max-time','30'],{cwd:audit.reviewSource,encoding:'utf8',maxBuffer:8000000,stdio:['ignore','pipe','pipe']});}
(async()=>{
 const html=await get('/reportes?view=cambios'),entry=html.match(/<script[^>]+src="([^"]+\.js)"/)?.[1];assert.ok(entry);
 const index=await get(entry),sw=await get('/sw.js');assert.ok(index.includes(audit.release));assert.ok(sw.includes(audit.cache));
 const assets=JSON.parse(sw.match(/const BUILD_ASSETS = (\[[^;]+\]);/)[1]),checked={};
 async function read(prefix,suffix='.js'){const asset=assets.find(x=>path.basename(x).startsWith(prefix)&&x.endsWith(suffix));assert.ok(asset,prefix+suffix);const code=await get(asset);checked[asset]=hash(code);return code;}
 const reports=await read('ReportsPage-'),css=await read('ReportsPage-','.css');
 for(const marker of ['Historial de cambios','Piezas recogidas','Piezas entregadas','Recogió de la tienda','Entregó a la tienda','change_headers','change_items','created_at','Fecha de referencia','Cambios registrados'])assert.ok(reports.includes(marker),'Missing history feature: '+marker);
 assert.ok(css.includes('changes-table'));assert.ok(index.includes('/reportes?view=cambios'),'Missing legacy redirect');
 assert.ok(!/label:\s*"Cambios",\s*path:\s*"\/cambios"/.test(index),'Standalone menu item remains');
 for(const marker of ['qaTables','qaWrites','qaSetAuth','example-change-','example-store-','changes-history-readonly-review'])assert.ok(!(index+reports).includes(marker),'Review data leaked: '+marker);
 const visit=await read('VisitPage-');assert.ok(visit.includes('Finalizar solo cambios'));
 for(const prefix of ['RouteReceptionDetailPage-','RouteReceptionPage-','routeReceptionData-','OperationalMonitorPage-','DeliveryPlanningPage-','SyncPage-'])await read(prefix);
 const map=await read('CommercialMapPage-');assert.ok(map.includes('Mi ubicación'));assert.ok(map.includes('commercial-map-browse'));
 const result={passed:true,origin,release:audit.release,entry,entrySha256:hash(index),swSha256:hash(sw),assets:checked,visitsUnchanged:audit.visitsUnchanged,liquidationsUnchanged:audit.liquidationsUnchanged,supabaseChanges:false,checkedAt:new Date().toISOString()};
 if(mode==='public'){assert.equal(result.entrySha256,audit.candidateVerification.entrySha256);assert.equal(result.swSha256,audit.candidateVerification.swSha256);assert.deepEqual(result.assets,audit.candidateVerification.assets);audit.published=true;audit.productionUrl=origin;}
 audit[mode+'Verification']=result;fs.writeFileSync(file,JSON.stringify(audit,null,2));console.log(JSON.stringify(result));
})().catch(error=>{console.error(error.message);process.exitCode=1;});
