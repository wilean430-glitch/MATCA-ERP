const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),auditFile=path.join(root,'backups/reports-small-release-20261130.json'),audit=JSON.parse(fs.readFileSync(auditFile)),mode=process.argv[2],origin=process.argv[3];
assert.ok(['candidate','public'].includes(mode));assert.match(origin,/^https:\/\/matca-[a-z0-9-]+\.vercel\.app$/);
const cli=path.join(root,'.npm-cache/_npx/67eb4586ca667318/node_modules/vercel/dist/index.js');
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
async function get(asset){if(mode==='public'){const response=await fetch(origin+asset,{signal:AbortSignal.timeout(30000),cache:'no-store'});assert.equal(response.status,200,asset);return response.text();}return execFileSync(process.execPath,[cli,'curl',asset,'--deployment',origin,'--','--fail','--silent','--show-error','--ssl-no-revoke','--max-time','30'],{cwd:audit.reviewSource,encoding:'utf8',maxBuffer:8000000,stdio:['ignore','pipe','pipe']});}
(async()=>{
 const html=await get('/reportes'),entry=html.match(/<script[^>]+src="([^"]+\.js)"/)?.[1];assert.ok(entry);
 const code=await get(entry),sw=await get('/sw.js');assert.ok(code.includes(audit.release));assert.ok(sw.includes(audit.cache));
 const assets=JSON.parse(sw.match(/const BUILD_ASSETS = (\[[^;]+\]);/)[1]),reportAsset=assets.find(name=>/\/ReportsPage-[^/]+\.js$/.test(name));assert.ok(reportAsset);
 const report=await get(reportAsset);for(const marker of ['Historial de ventas','Muestra el mismo día, semana o mes seleccionado arriba','Nombre de tienda no disponible'])assert.ok(report.includes(marker),marker);
 for(const marker of ['readReportExample','Revisión local · Datos de ejemplo','supabase.invalid'])assert.ok(!code.includes(marker)&&!report.includes(marker),'Unexpected fixture in release');
 for(const prefix of ['RouteExecutionPage-','OperationPage-','CommercialMapPage-','SyncPage-']){const asset=assets.find(name=>path.basename(name).startsWith(prefix)&&name.endsWith('.js'));assert.ok(asset);await get(asset);}
 const result={passed:true,origin,release:audit.release,entry,entrySha256:digest(code),reportAsset,reportSha256:digest(report),offlineAssets:assets.length,checkedAt:new Date().toISOString()};
 if(mode==='public'){assert.equal(result.entrySha256,audit.candidateVerification.entrySha256);assert.equal(result.reportSha256,audit.candidateVerification.reportSha256);audit.published=true;audit.productionUrl=origin;}
 audit[mode+'Verification']=result;fs.writeFileSync(auditFile,JSON.stringify(audit,null,2));console.log(JSON.stringify(result));
})().catch(error=>{console.error(error.message);process.exitCode=1;});
