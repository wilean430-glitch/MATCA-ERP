const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const stage=path.resolve('work/audit-stages-4-5-20261128'),status=JSON.parse(fs.readFileSync(stage+'/review/status.json'));
const sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
if(!status.passed||status.suites!==90)throw Error('Reviewed verification missing');
for(const[file,hash]of Object.entries(status.sourceHashes))if(sha(stage+'/'+file)!==hash)throw Error('Reviewed source changed: '+file);
if(sha(stage+'/'+status.migration)!==status.migrationSha256)throw Error('Reviewed migration changed');
for(const[file,from,to]of [['src/lib/pwa/registerPwa.ts','2026.11.28-audit.recovery.1','2026.11.28-audit.closures.routes.1'],['public/sw.js','matca-erp-v2026-11-28-audit-recovery-1','matca-erp-v2026-11-28-audit-closures-routes-1']]){
 const p=stage+'/'+file,s=fs.readFileSync(p,'utf8');if(!s.includes(from))throw Error('Unexpected release '+file);fs.writeFileSync(p,s.replace(from,to));
}
const sourceHashes={};for(const dir of ['src','api','server','public']){const walk=p=>{for(const entry of fs.readdirSync(p,{withFileTypes:true})){const f=path.join(p,entry.name);if(entry.isDirectory())walk(f);else sourceHashes[path.relative(stage,f).replaceAll('\\','/')]=sha(f);}};walk(stage+'/'+dir);}
for(const f of ['package.json','package-lock.json','index.html','vite.config.ts','vercel.json','.vercelignore','tsconfig.app.json','tsconfig.server.json','scripts/build-candidate.mjs'])sourceHashes[f]=sha(stage+'/'+f);
fs.writeFileSync('backups/audit-closures-routes-release-20261128.json',JSON.stringify({release:'2026.11.28-audit.closures.routes.1',reviewSource:stage,approval:'Usuario revisó y autorizó publicar etapas 4 y 5 y aplicar su migración; etapas 6 y 7 solo preparación local.',sourceHashes,migration:status.migration,migrationSha256:status.migrationSha256,reviewedSuites:status.suites},null,2));
let verifier=fs.readFileSync('scripts/verify-audit-recovery-release.mjs','utf8').replaceAll('work/audit-stage-3-recovery-20261126','work/audit-stages-4-5-20261128').replaceAll('matca-erp-v2026-11-28-audit-recovery-1','matca-erp-v2026-11-28-audit-closures-routes-1').replaceAll('2026.11.28-audit.recovery.1','2026.11.28-audit.closures.routes.1').replaceAll('audit-recovery-release-20261128','audit-closures-routes-release-20261128').replace('stages4and5Included:false','stages4and5Included:true,stages6and7Included:false');
fs.writeFileSync('scripts/verify-audit-closures-routes-release.mjs',verifier);
console.log(JSON.stringify({reviewed:true,files:Object.keys(sourceHashes).length,release:'2026.11.28-audit.closures.routes.1',stages6and7Included:false}));
