import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import{execFile}from'node:child_process';
import{promisify}from'node:util';
const run=promisify(execFile),origin=process.argv[2],protectedMode=process.argv.includes('--protected');
assert.match(origin,/^https:\/\/(matca-[a-z0-9-]+|matca-erp)\.vercel\.app$/);
const root=process.cwd(),stage=path.join(root,'work/cargas-only-release-20261130');
const cli=path.join(root,'.npm-cache/_npx/67eb4586ca667318/node_modules/vercel/dist/index.js');
async function read(url){
 if(protectedMode)return(await run(process.execPath,[cli,'curl',url,'--deployment',origin,'--','--silent','--show-error'],{cwd:stage,encoding:'utf8',maxBuffer:6000000,timeout:45000})).stdout;
 const response=await fetch(origin+url,{cache:'no-store',signal:AbortSignal.timeout(25000)});assert.equal(response.status,200,url);return response.text();
}
const[html,sw]=await Promise.all([read('/'),read('/sw.js')]);
assert(sw.includes('matca-erp-v2026-11-30-loads-confirmation-1'));
const entry=html.match(/src="(\/assets\/index-[^"]+\.js)"/)[1],code=await read(entry);
assert(code.includes('2026.11.30-loads.confirmation.1'));
assert(code.includes('kvccjejzoyboeombabhs.supabase.co'),'production Supabase configuration must be present');
const assets=JSON.parse(sw.match(/const BUILD_ASSETS = (\[[^;]+\]);/)[1]);assert(assets.length>100);assert.equal(new Set(assets).size,assets.length);
for(const url of ['/carga','/inventario','/liquidaciones','/ruta','/sync'])assert((await read(url)).includes(entry),url);
const loadsAsset=assets.find(a=>a.includes('/DeliveryPlanningPage-')&&a.endsWith('.js'));assert(loadsAsset);
const loadsCode=await read(loadsAsset);assert(loadsCode.includes('Entregar mercancía'));assert(!loadsCode.includes('Ruta de referencia'));assert(!loadsCode.includes('VehicleDeliverySummary'));
const audit=JSON.parse(await fs.readFile('backups/cargas-only-release-20261130.json','utf8'));
for(const file of audit.unchangedLiquidationFiles){
 const[actual,previous]=await Promise.all([fs.readFile(path.join(stage,file)),fs.readFile(path.join(root,'work/audit-stages-6-7-20261128',file))]);
 assert.equal(crypto.createHash('sha256').update(actual).digest('hex'),crypto.createHash('sha256').update(previous).digest('hex'),file);
}
if(!protectedMode){let next=0;await Promise.all(Array.from({length:6},async()=>{while(next<assets.length)await read(assets[next++]);}));}
const report={passed:true,origin,protectedMode,release:'2026.11.30-loads.confirmation.1',entry,entrySha256:crypto.createHash('sha256').update(code).digest('hex'),offlineAssets:assets.length,allOfflineAssetsAccessible:!protectedMode,liquidationChangesIncluded:false,checkedAt:new Date().toISOString()};
await fs.mkdir('outputs/cargas-only-release-20261130',{recursive:true});await fs.writeFile('outputs/cargas-only-release-20261130/'+(protectedMode?'candidate':'public')+'.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));
