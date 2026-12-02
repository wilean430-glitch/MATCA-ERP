const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),review=path.join(root,'work/cicero-historical-review-20261130'),stage=path.join(root,'work/cicero-historical-release-20261130');
const base=JSON.parse(fs.readFileSync(path.join(root,'backups/liquidation-connection-release-20261130.json')));
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const changes=['src/pages/routeReceptionData.ts','src/pages/RouteReceptionPage.tsx','src/pages/RouteReceptionDetailPage.tsx',
 'src/features/liquidations/historicalLiquidations.ts','src/features/liquidations/HistoricalLiquidationReceipt.tsx','src/features/liquidations/historical-liquidations.css'];
assert.equal(base.published,true);assert.ok(!fs.existsSync(stage),'Release directory must be new');
for(const[file,expected]of Object.entries(base.sourceHashes)){
 const bytes=fs.readFileSync(path.join(base.reviewSource,file));assert.equal(hash(bytes),expected,'Published baseline changed: '+file);
 const target=path.join(stage,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,bytes);
}
for(const file of changes){const target=path.join(stage,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(path.join(review,file),target);}
const release='2026.11.30-liquidation.historical.reconciliation.1',cache='matca-erp-v2026-11-30-liquidation-historical-reconciliation-1';
for(const[file,old,next]of [['src/lib/pwa/registerPwa.ts',base.release,release],['public/sw.js',base.cache,cache]]){
 const target=path.join(stage,file),source=fs.readFileSync(target,'utf8');assert.ok(source.includes(old));fs.writeFileSync(target,source.replace(old,next));
}
const names=new Set([...Object.keys(base.sourceHashes),...changes]);
const sourceHashes=Object.fromEntries([...names].map(file=>[file,hash(fs.readFileSync(path.join(stage,file)))]));
const audit={release,cache,baseline:base.release,reviewSource:stage,approvedReview:review,approval:'Usuario revisó y autorizó aplicar 13 constancias históricas y publicar sin tocar ventas, cobros ni inventario.',applicationChanges:changes,metadataChanges:['src/lib/pwa/registerPwa.ts','public/sw.js'],sourceHashes,supabaseApplied:true,historicalReceipts:13,protectedTablesUnchanged:17,published:false,createdAt:new Date().toISOString()};
fs.writeFileSync(path.join(root,'backups/cicero-historical-release-20261130.json'),JSON.stringify(audit,null,2));console.log(JSON.stringify({stage,release,applicationChanges:changes.length,files:names.size}));
