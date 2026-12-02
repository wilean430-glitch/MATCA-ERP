const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),review=path.join(root,'work/route-combination-review-20261201'),stage=path.join(root,'work/routes-production-release-20261201');
const production=JSON.parse(fs.readFileSync(path.join(root,'backups/production-connected-release-20261130.json')));
const scope=JSON.parse(fs.readFileSync(path.join(review,'outputs-route-combination-review/scope-audit.json')));
const normalize=f=>f.replaceAll('\\','/'),hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const changed=scope.changed.map(normalize),added=scope.added.map(normalize),allowed=new Set(changed);
assert.equal(changed.length,15);assert(added.every(f=>f.startsWith('src/features/routes/combinations/')));
if(fs.existsSync(stage))throw Error('Release stage already exists');
const files=new Set([...Object.keys(production.sourceHashes),...added,'supabase/patches/route_combinations_review.sql']);
for(const f of files){const bytes=fs.readFileSync(path.join(review,f));if(production.sourceHashes[f]&&!allowed.has(f))assert.equal(hash(bytes),production.sourceHashes[f],'Unexpected source change '+f);const dest=path.join(stage,f);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,bytes)}
const release='2026.12.01-routes.production.1',cache='matca-erp-v2026-12-01-routes-production-1';
for(const[f,old,next]of [['src/lib/pwa/registerPwa.ts',production.release,release],['public/sw.js',production.cache,cache]]){const full=path.join(stage,f),text=fs.readFileSync(full,'utf8');assert(text.includes(old));fs.writeFileSync(full,text.replace(old,next))}
const sourceHashes=Object.fromEntries([...files].sort().map(f=>[f,hash(fs.readFileSync(path.join(stage,f)))]));
fs.mkdirSync(path.join(stage,'.vercel'),{recursive:true});fs.copyFileSync(path.join(root,'work/changes-history-release-20261130/.vercel/project.json'),path.join(stage,'.vercel/project.json'));
const audit={release,cache,baseline:production.baseline,production:production.release,reviewSource:stage,approvedReview:review,approval:'Usuario revisó y autorizó publicar combinación de rutas por un día y terminar/publicar Producción pendiente, aplicando ambos parches de Supabase.',applicationChanges:[...new Set([...production.applicationChanges,...changed,...added])],sourceHashes,supabasePatches:['supabase/patches/production_connected_review.sql','supabase/patches/route_combinations_review.sql'].map(f=>({file:f,sha256:sourceHashes[f],applied:false})),published:false,preparedAt:new Date().toISOString()};
fs.writeFileSync(path.join(root,'backups/routes-production-release-20261201.json'),JSON.stringify(audit,null,2));
console.log(JSON.stringify({stage,release,files:files.size,productionAndRoutesOnly:true,reviewFixturesExcluded:true}));
