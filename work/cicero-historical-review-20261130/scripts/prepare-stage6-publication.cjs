const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const stage=path.resolve('work/audit-stages-6-7-20261128'),status=JSON.parse(fs.readFileSync(stage+'/review/status.json'));
const sha=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
if(!status.automatedChecksPassed||!status.stage6ReadyForReview||status.regressionSuites!==94||status.browserSuites!==9)throw Error('Reviewed evidence missing');
for(const[file,hash]of Object.entries(status.sourceHashes))if(sha(stage+'/'+file)!==hash)throw Error('Reviewed source changed: '+file);
const allowed=['src/features/production/productionRepository.ts','src/features/purchases/purchasesRepository.ts','src/lib/offline/localWarehouseRepository.ts','src/lib/offline/warehouseOrderBoundary.ts'];
if(status.changedFiles.length!==allowed.length||status.changedFiles.some(file=>!allowed.includes(file)))throw Error('Unexpected runtime scope outside stage 6');
for(const[file,from,to]of [['src/lib/pwa/registerPwa.ts','2026.11.28-audit.closures.routes.1','2026.11.28-audit.warehouse.1'],['public/sw.js','matca-erp-v2026-11-28-audit-closures-routes-1','matca-erp-v2026-11-28-audit-warehouse-1']]){
 const p=stage+'/'+file,s=fs.readFileSync(p,'utf8');if(!s.includes(from))throw Error('Unexpected version '+file);fs.writeFileSync(p,s.replace(from,to));
}
const sourceHashes={};for(const dir of ['src','api','server','public']){const walk=p=>{for(const entry of fs.readdirSync(p,{withFileTypes:true})){const f=path.join(p,entry.name);if(entry.isDirectory())walk(f);else sourceHashes[path.relative(stage,f).replaceAll('\\','/')]=sha(f);}};walk(stage+'/'+dir);}
for(const file of ['package.json','package-lock.json','index.html','vite.config.ts','vercel.json','.vercelignore','eslint.config.js','tsconfig.app.json','tsconfig.server.json','scripts/build-candidate.mjs'])sourceHashes[file]=sha(stage+'/'+file);
fs.writeFileSync('backups/audit-warehouse-release-20261128.json',JSON.stringify({release:'2026.11.28-audit.warehouse.1',reviewSource:stage,approval:'Usuario revisó y autorizó publicar únicamente la etapa 6; la etapa 7 conserva su prueba de campo pendiente.',sourceHashes,changedRuntimeFiles:allowed,stage6Included:true,stage7FieldTestComplete:false,newSupabaseMigration:false,reviewedSuites:94,reviewedBrowserSuites:9},null,2));
let verifier=fs.readFileSync('scripts/verify-audit-closures-routes-release.mjs','utf8').replaceAll('work/audit-stages-4-5-20261128','work/audit-stages-6-7-20261128').replaceAll('matca-erp-v2026-11-28-audit-closures-routes-1','matca-erp-v2026-11-28-audit-warehouse-1').replaceAll('2026.11.28-audit.closures.routes.1','2026.11.28-audit.warehouse.1').replaceAll('audit-closures-routes-release-20261128','audit-warehouse-release-20261128').replace('stages6and7Included:false','stage6Included:true,stage7FieldTestComplete:false');
fs.writeFileSync('scripts/verify-audit-warehouse-release.mjs',verifier);
console.log(JSON.stringify({reviewed:true,release:'2026.11.28-audit.warehouse.1',files:Object.keys(sourceHashes).length,stage7FieldTestComplete:false}));
