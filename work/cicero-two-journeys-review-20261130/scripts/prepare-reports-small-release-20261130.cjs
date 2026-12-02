const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),base=JSON.parse(fs.readFileSync(path.join(root,'backups/cargas-only-release-20261130.json'))),review=path.join(root,'work/reports-small-review-20261130'),stage=path.join(root,'work/reports-small-release-20261130');
const changes=['src/features/reports/SalesReports.tsx','src/features/reports/sales-reports.css','src/features/reports/salesReportModel.ts','src/config/navigation.ts','src/app/router.tsx','src/pages/AdminOverview.tsx'];
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
assert.equal(JSON.parse(fs.readFileSync(path.join(review,'outputs/reports-small-review/browser-results.json'))).passed,true);
assert.ok(!fs.existsSync(stage),'Release directory must be new');
const differences=[];
for(const [name,expected]of Object.entries(base.sourceHashes)){
 const original=fs.readFileSync(path.join(base.reviewSource,name));assert.equal(hash(original),expected,'Published baseline changed: '+name);
 const reviewed=fs.readFileSync(path.join(review,name));if(hash(reviewed)!==expected)differences.push(name);
 assert.ok(hash(reviewed)===expected||changes.includes(name),'Unapproved application change: '+name);
 const target=path.join(stage,name);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,reviewed);
}
assert.deepEqual(differences.sort(),changes.toSorted());
const release='2026.11.30-reports.period.history.1',cache='matca-erp-v2026-11-30-reports-period-history-1';
for(const [name,old,value]of [['src/lib/pwa/registerPwa.ts',base.release,release],['public/sw.js','matca-erp-v2026-11-30-loads-confirmation-1',cache]]){
 const file=path.join(stage,name),content=fs.readFileSync(file,'utf8');assert.ok(content.includes(old));fs.writeFileSync(file,content.replace(old,value));
}
const sourceHashes=Object.fromEntries(Object.keys(base.sourceHashes).map(name=>[name,hash(fs.readFileSync(path.join(stage,name)))]));
const audit={release,cache,reviewSource:stage,approvedReview:review,baseline:base.release,approval:'Usuario revisó y autorizó publicar el ajuste pequeño de Reportes y quitar Ventas del menú.',createdAt:new Date().toISOString(),applicationChanges:changes,metadataChanges:['src/lib/pwa/registerPwa.ts','public/sw.js'],databaseChanges:false,liquidationChangesIncluded:false,sourceHashes,published:false};
fs.writeFileSync(path.join(root,'backups/reports-small-release-20261130.json'),JSON.stringify(audit,null,2));console.log(JSON.stringify({stage,release,applicationChanges:changes,reviewedFiles:Object.keys(sourceHashes).length,databaseChanges:false}));
