const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),base=path.join(root,'work/final-optimization-review-20261108'),stage=path.join(root,'work/admin-sync-review-20261113');
const changed=['src/features/seller/visit/currentJourneyVisit.ts','src/lib/offline/localSalesRepository.ts','src/lib/offline/syncProcessor.ts','src/lib/offline/confirmedSyncRepairs.ts','src/lib/offline/directWarehouseAvailability.ts','src/lib/offline/localRecovery.ts','src/pages/VisitPage.tsx','src/domain/products/productsApi.ts','src/features/products/ProductEditorScreen.tsx'];
if(!fs.existsSync(stage))fs.cpSync(base,stage,{recursive:true,filter:s=>!['node_modules','dist','.vercel','.git','work','outputs','backups','.npm-cache'].includes(path.basename(s))});
for(const f of changed){fs.mkdirSync(path.dirname(path.join(stage,f)),{recursive:true});fs.copyFileSync(path.join(root,f),path.join(stage,f));}
// Keep the unrelated reprogramming preview local; release only the visit/Sync fix.
const visitFile=path.join(stage,'src/pages/VisitPage.tsx');
fs.writeFileSync(visitFile,fs.readFileSync(visitFile,'utf8').split(/\r?\n/).filter(line=>!line.includes("import { RecoveryProposal }")&&!line.includes("import { businessDateKey }")&&!line.includes('<RecoveryProposal key={domainVisit.id}')).join('\n'));
const release='2026.11.13-admin.sync.stock.1',cache='matca-erp-v2026-11-13-admin-sync-stock-1';
for(const [f,from,to] of [['src/lib/pwa/registerPwa.ts','2026.11.08-optimization.integrated.1',release],['public/sw.js','matca-erp-v2026-11-08-optimization-integrated-1',cache]]){
 const file=path.join(stage,f),old=fs.readFileSync(file,'utf8');assert(old.includes(from)||old.includes(to));fs.writeFileSync(file,old.replaceAll(from,to));
}
const files=[...changed,'src/lib/pwa/registerPwa.ts','public/sw.js'];
fs.mkdirSync(path.join(root,'backups'),{recursive:true});
fs.writeFileSync(path.join(root,'backups/admin-sync-review-20261113.json'),JSON.stringify({release,cache,reviewSource:stage,sourceHashes:Object.fromEntries(files.map(f=>[f,crypto.createHash('sha256').update(fs.readFileSync(path.join(stage,f))).digest('hex')])),databaseMigration:'20261108145240_sync_repair_receipts',serverRepair:'admin-sync-20261108',status:'prepared; validation pending',productionApplied:false},null,2));
console.log(JSON.stringify({stage,release,files:files.length}));
