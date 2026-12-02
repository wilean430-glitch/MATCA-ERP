import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const run=promisify(execFile),origin=process.argv[2],protectedMode=process.argv.includes('--protected');
assert.match(origin,/^https:\/\/matca-[a-z0-9-]+\.vercel\.app$/);
const stage=path.resolve('work/routes-team-review-20261125');
async function read(url){
  if(protectedMode)return(await run(process.execPath,[path.resolve('.npm-cache/_npx/67eb4586ca667318/node_modules/vercel/dist/index.js'),'curl',url,'--deployment',origin,'--','--silent','--show-error'],{cwd:stage,encoding:'utf8',maxBuffer:6000000})).stdout;
  const response=await fetch(origin+url,{cache:'no-store',signal:AbortSignal.timeout(30000)});assert.equal(response.status,200,url);return response.text();
}
const [sw,html]=await Promise.all([read('/sw.js'),read('/equipo/pagos')]);
assert(sw.includes('matca-erp-v2026-11-26-routes-team-1'));
const assets=JSON.parse(sw.match(/const BUILD_ASSETS = (\[[^;]+\]);/)[1]);
assert(new Set(assets).size===assets.length);assert(assets.length>100);
const entry=html.match(/src="(\/assets\/index-[^"]+\.js)"/)[1];
const named=Object.fromEntries(['RoutesPage','TeamPage','RouteExecutionPage','routeAssignments','routeExecution','StaffAdmin','productionWorkspace'].map(name=>{const asset=assets.find(a=>new RegExp('/'+name+'-[^/]+\\.js$').test(a));assert(asset,name);return[name,asset]}));
const code=Object.fromEntries(await Promise.all(Object.entries({entry,...named}).map(async([key,url])=>[key,await read(url)])));
assert(code.entry.includes('2026.11.26-routes.team.1'));
assert(code.entry.includes('save_fixed_route')||Object.values(code).some(c=>c.includes('save_fixed_route')));
assert(code.TeamPage.includes('Pagos y compensaciones'));assert(code.TeamPage.includes('Sin esquema de compensación configurado.'));
assert(code.TeamPage.includes('Apoyo y comisiones'));assert(code.TeamPage.includes('Sueldo y adelantos'));
assert(code.RouteExecutionPage.includes('Elegir ruta de hoy'));
assert(code.routeAssignments.includes('assign_fixed_route_to_user'));
assert(!code.routeAssignments.includes('reactivateError'));
assert(code.RoutesPage.includes('Tocan esta semana'));assert(code.RoutesPage.includes('No tocan esta semana'));
assert(code.RoutesPage.includes('visibility:"hidden"'));assert(code.RoutesPage.includes('dueToday!==!1'));
assert(!code.RoutesPage.includes('Asignar responsables'));
assert(code.StaffAdmin.includes('Sueldos por semana'));assert(code.StaffAdmin.includes('Historial de pagos'));
assert.equal((code.productionWorkspace.match(/new Map/g)||[]).length,3);
assert(/\.version>/.test(code.productionWorkspace));
for(const url of ['/rutas','/ruta','/equipo','/asignaciones-ruta'])assert((await read(url)).includes(entry));
if(!protectedMode){let next=0;await Promise.all(Array.from({length:6},async()=>{while(next<assets.length){const asset=assets[next++];await read(asset);}}));}
const result={passed:true,origin,release:'2026.11.26-routes.team.1',verifiedAt:new Date().toISOString(),entry,entrySha256:crypto.createHash('sha256').update(code.entry).digest('hex'),swSha256:crypto.createHash('sha256').update(sw).digest('hex'),offlineAssets:assets.length,allOfflineAssetsAccessible:!protectedMode,checks:{reviewedTeamSections:true,weeklyNumbers:true,fixedAssignmentRpc:true,sameDaySelector:true,oldAssignmentButtonRemoved:true,individualPayrollHistory:true,previousDenueProgressGuardPreserved:true},assets:named};
await fs.mkdir('outputs/routes-team-release-20261126',{recursive:true});await fs.writeFile('outputs/routes-team-release-20261126/'+(protectedMode?'candidate':'public')+'-verification.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));
