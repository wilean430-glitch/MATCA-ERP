import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const run = promisify(execFile), origin = process.argv[2], protectedMode = process.argv.includes('--protected');
assert.match(origin,/^https:\/\/(matca-[a-z0-9-]+|matca-erp)\.vercel\.app$/);
const root = process.cwd(), stage = path.join(root,'work/audit-stages-4-5-20261128');
const cli = path.join(root,'.npm-cache/_npx/67eb4586ca667318/node_modules/vercel/dist/index.js');
async function read(url) {
  if(protectedMode) return (await run(process.execPath,[cli,'curl',url,'--deployment',origin,'--','--silent','--show-error'],{cwd:stage,encoding:'utf8',maxBuffer:6000000,timeout:45000})).stdout;
  const response=await fetch(origin+url,{cache:'no-store',signal:AbortSignal.timeout(25000)});
  assert.equal(response.status,200,url);return response.text();
}
const [html,sw]=await Promise.all([read('/'),read('/sw.js')]);
assert(sw.includes('matca-erp-v2026-11-28-audit-closures-routes-1'));
const entry=html.match(/src="(\/assets\/index-[^"]+\.js)"/)[1];
const entryCode=await read(entry);assert(entryCode.includes('2026.11.28-audit.closures.routes.1'));
const assets=JSON.parse(sw.match(/const BUILD_ASSETS = (\[[^;]+\]);/)[1]);assert(assets.length>100);assert.equal(new Set(assets).size,assets.length);
for(const page of ['/rutas','/ruta','/sync','/monitoreo','/equipo'])assert((await read(page)).includes(entry),page);
const important=['RoutesPage-','TeamPage-','SyncPage-','routeAssignments-','VisitPage-'];
for(const prefix of important){const asset=assets.find(a=>path.basename(a).startsWith(prefix)&&a.endsWith('.js'));assert(asset,prefix);assert((await read(asset)).length>100);}
if(!protectedMode){let cursor=0;await Promise.all(Array.from({length:6},async()=>{while(cursor<assets.length)await read(assets[cursor++]);}));
  for(const [url,status] of [['/api/road-route',405],['/api/denue/context',401]]){const response=await fetch(origin+url,{signal:AbortSignal.timeout(20000)});assert.equal(response.status,status,url);}
}
const report={passed:true,origin,protectedMode,release:'2026.11.28-audit.closures.routes.1',checkedAt:new Date().toISOString(),entry,entrySha256:crypto.createHash('sha256').update(entryCode).digest('hex'),offlineAssets:assets.length,allOfflineAssetsAccessible:!protectedMode,reviewedStage:stage,stage3Included:true,stages4and5Included:true,stages6and7Included:false};
await fs.mkdir('outputs/audit-closures-routes-release-20261128',{recursive:true});await fs.writeFile('outputs/audit-closures-routes-release-20261128/'+(protectedMode?'candidate':'public')+'.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));
