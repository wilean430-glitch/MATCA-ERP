const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),review=path.join(root,'work/liquidacion-conexion-review-20261130'),stage=path.join(root,'work/liquidacion-conexion-release-20261130');
const base=JSON.parse(fs.readFileSync(path.join(root,'backups/reports-small-release-20261130.json'))),checked=JSON.parse(fs.readFileSync(path.join(review,'review-checks.json')));
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
for(const[file,expected]of Object.entries(checked.sourceHashes))assert.equal(hash(fs.readFileSync(path.join(review,file))),expected,'Reviewed source changed: '+file);
assert.equal(checked.comparisonReview.passed,true);assert.ok(!fs.existsSync(stage),'Release folder must be new');
const names=new Set([...Object.keys(base.sourceHashes),...Object.keys(checked.sourceHashes)]),changes=[];
for(const name of names){const from=path.join(review,name),bytes=fs.readFileSync(from),old=base.sourceHashes[name];
 if(old){assert.equal(hash(fs.readFileSync(path.join(base.reviewSource,name))),old,'Published baseline changed: '+name);if(hash(bytes)!==old){assert.ok(checked.sourceHashes[name],'Unreviewed change: '+name);changes.push(name);}}
 else changes.push(name);
 const target=path.join(stage,name);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,bytes);
}
const release='2026.11.30-liquidation.connection.compare.1',cache='matca-erp-v2026-11-30-liquidation-connection-compare-1';
for(const[name,old,value]of [['src/lib/pwa/registerPwa.ts',base.release,release],['public/sw.js',base.cache,cache]]){
 const file=path.join(stage,name),source=fs.readFileSync(file,'utf8');assert.ok(source.includes(old));fs.writeFileSync(file,source.replace(old,value));
}
const sourceHashes=Object.fromEntries([...names].map(name=>[name,hash(fs.readFileSync(path.join(stage,name)))]));
const audit={release,cache,baseline:base.release,reviewSource:stage,approvedReview:review,approval:'Usuario revisó y autorizó publicar Liquidaciones con comparación y aplicar el parche de Supabase.',applicationChanges:changes,metadataChanges:['public/sw.js','src/lib/pwa/registerPwa.ts'],sourceHashes,sqlPatchHash:checked.sourceHashes['supabase/patches/journey_liquidation_connection.sql'],published:false,supabaseApplied:false,createdAt:new Date().toISOString()};
fs.writeFileSync(path.join(root,'backups/liquidation-connection-release-20261130.json'),JSON.stringify(audit,null,2));console.log(JSON.stringify({stage,release,changes:changes.length,files:names.size,sqlPatchHash:audit.sqlPatchHash}));
