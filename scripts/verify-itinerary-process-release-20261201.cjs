const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),file=path.join(root,'backups/itinerary-process-release-20261201.json'),audit=JSON.parse(fs.readFileSync(file)),mode=process.argv[2],origin=process.argv[3];assert(['candidate','public'].includes(mode));assert.match(origin,/^https:\/\/matca-[a-z0-9-]+\.vercel\.app$/);
const cli=path.join(root,'.npm-cache/_npx/67eb4586ca667318/node_modules/vercel/dist/index.js'),hash=b=>crypto.createHash('sha256').update(b).digest('hex');
async function get(asset){if(mode==='public'){const r=await fetch(origin+asset,{signal:AbortSignal.timeout(30000),cache:'no-store'});assert.equal(r.status,200,asset);return r.text()}return execFileSync(process.execPath,[cli,'curl',asset,'--deployment',origin,'--','--fail','--silent','--show-error','--ssl-no-revoke','--max-time','30'],{cwd:audit.reviewSource,env:{...process.env,NO_UPDATE_NOTIFIER:'1'},encoding:'utf8',maxBuffer:8000000,stdio:['ignore','pipe','pipe']})}
(async()=>{
for(const[f,h]of Object.entries(audit.sourceHashes))assert.equal(hash(fs.readFileSync(path.join(audit.reviewSource,f))),h,'Release source changed '+f);
const html=await get('/ruta'),entry=html.match(/<script[^>]+src="([^"]+\.js)"/)?.[1];assert(entry);const index=await get(entry),sw=await get('/sw.js');assert(index.includes(audit.release));assert(sw.includes(audit.cache));
const assets=JSON.parse(sw.match(/const BUILD_ASSETS = (\[[^;]+\]);/)[1]),checked={};let all=index;
for(const prefix of ['RouteExecutionPage-','itineraryRepository-','itineraryModel-','RouteCombinationAdmin-','ProspectorWorkspacePage-','ProspectorItineraryAdmin-','RoutePreviewMap-']){const f=assets.find(f=>path.basename(f).startsWith(prefix)&&f.endsWith('.js'));assert(f,prefix);const code=await get(f);checked[f]=hash(code);all+=code}
for(const marker of ['Comprobar guardado','Actualizar recorrido','prospector_itinerary_context','contextFingerprint','ROUTE_CONFIRMATION_UNKNOWN','itinerary-pending:v1:'])assert(all.includes(marker),'Missing marker '+marker);
for(const marker of ['localhost:4472','X-MATCA-LOCAL-REVIEW','window.itineraryReview','/qa/fault','Calles simuladas','local-review-session-'])assert(!all.includes(marker),'Fixture leaked '+marker);
if(mode==='candidate'){
 const unauthorized=execFileSync(process.execPath,[cli,'curl','/api/road-route','--deployment',origin,'--','--silent','--show-error','--ssl-no-revoke','--max-time','30','--request','POST','--header','Content-Type: application/json','--data','{}'],{cwd:audit.reviewSource,env:{...process.env,NO_UPDATE_NOTIFIER:'1'},encoding:'utf8',maxBuffer:1000000});assert.equal(JSON.parse(unauthorized).error,'Inicia sesion para calcular el recorrido.');
}
const result={passed:true,origin,release:audit.release,entry,entrySha256:hash(index),swSha256:hash(sw),assets:checked,checkedAt:new Date().toISOString()};
if(mode==='public'){assert(audit.supabaseApplied);assert.equal(result.entrySha256,audit.candidateVerification.entrySha256);assert.equal(result.swSha256,audit.candidateVerification.swSha256);assert.deepEqual(result.assets,audit.candidateVerification.assets);audit.published=true;audit.productionUrl=origin}
audit[mode+'Verification']=result;fs.writeFileSync(file,JSON.stringify(audit,null,2));console.log(JSON.stringify({mode,passed:true,origin,release:audit.release,chunksVerified:Object.keys(checked).length}));
})().catch(e=>{console.error(e.message);process.exitCode=1});
