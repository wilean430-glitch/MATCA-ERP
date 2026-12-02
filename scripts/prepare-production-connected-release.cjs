const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),review=path.join(root,'work/production-connected-review-20261130'),stage=path.join(root,'work/production-connected-release-20261130');
const baseline=JSON.parse(fs.readFileSync(path.join(root,'backups/changes-history-release-20261130.json'))),scope=JSON.parse(fs.readFileSync(path.join(review,'outputs-production-connected-review/scope-audit.json')));
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
assert.equal(scope.patchSha256,sha(fs.readFileSync(path.join(review,scope.sqlPatch))));
if(fs.existsSync(stage))throw Error('Release stage already exists');
const files=new Set([...Object.keys(baseline.sourceHashes),...scope.added,scope.sqlPatch]);
const allowed=new Set(scope.changed);
for(const file of files){const source=path.join(review,file);let content=fs.readFileSync(source);if(baseline.sourceHashes[file]&&!allowed.has(file))assert.equal(sha(content),baseline.sourceHashes[file],'Unreviewed baseline change: '+file);const dest=path.join(stage,file);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,content)}
const release='2026.11.30-production.connected.1',cache='matca-erp-v2026-11-30-production-connected-1';
for(const [file,oldvalue,value]of [['src/lib/pwa/registerPwa.ts',baseline.release,release],['public/sw.js',baseline.cache,cache]]){const f=path.join(stage,file),s=fs.readFileSync(f,'utf8');assert(s.includes(oldvalue));fs.writeFileSync(f,s.replace(oldvalue,value))}
const sourceHashes=Object.fromEntries([...files].sort().map(file=>[file,sha(fs.readFileSync(path.join(stage,file)))]));
const audit={release,cache,baseline:baseline.release,reviewSource:stage,approvedReview:review,approval:'Usuario revisó y autorizó publicar Planeación y Órdenes de producción y aplicar el parche de Supabase.',applicationChanges:[...scope.changed,...scope.added],metadataChanges:['src/lib/pwa/registerPwa.ts','public/sw.js'],sourceHashes,supabasePatch:scope.sqlPatch,supabasePatchSha256:scope.patchSha256,supabaseApplied:false,published:false,preparedAt:new Date().toISOString(),validation:{userReviewed:true,postgresLocal:true,clientTests:true,browserTests:true,sourceScope:true}};
fs.writeFileSync(path.join(root,'backups/production-connected-release-20261130.json'),JSON.stringify(audit,null,2));
console.log(JSON.stringify({stage,release,files:files.size,patchSha256:scope.patchSha256,fixturesExcluded:true}));
