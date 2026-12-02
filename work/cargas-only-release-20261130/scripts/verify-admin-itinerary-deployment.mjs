import fs from 'node:fs/promises';import path from 'node:path';import assert from 'node:assert/strict';import{execFileSync}from'node:child_process';
const origin=process.argv[2],protectedMode=process.argv.includes('--protected'),out='outputs/weekly-route-audit-20261113';
assert.match(origin??'',/^https:\/\/matca-[a-z0-9-]+\.vercel\.app$/);
async function read(url){if(protectedMode)return execFileSync(process.execPath,[path.resolve('.npm-cache/_npx/67eb4586ca667318/node_modules/vercel/dist/index.js'),'curl',url,'--deployment',origin,'--','--fail','--silent','--show-error'],{cwd:path.resolve('work/admin-itinerary-review-20261113'),encoding:'utf8',maxBuffer:5000000});const r=await fetch(origin+url,{cache:'no-store',signal:AbortSignal.timeout(30000)});assert.equal(r.status,200,url);return r.text();}
const sw=await read('/sw.js');assert(sw.includes('matca-erp-v2026-11-13-admin-itinerary-1'));const assets=JSON.parse(sw.match(/const BUILD_ASSETS = (\[[^;]+\]);/)[1]);
const names=['AdminItineraryPage-','AdminItineraryMap-','StoresPage-','VisitPage-'];
const codes=await Promise.all(names.map(async name=>{const asset=assets.find(a=>a.split('/').at(-1).startsWith(name)&&a.endsWith('.js'));assert(asset,name);return read(asset)}));
assert(codes[0].includes('Mi recorrido pendiente'));assert(codes[0].includes('admin_visit_itineraries'));assert(codes[0].includes('returnTo'));assert(codes[0].includes('/mi-recorrido'));assert(codes[0].includes('675')===false,'Quantities remain in owner-scoped database, not hardcoded public bundle');
assert(codes[1].includes('OSRM/FOSSGIS'));assert(codes[2].includes('Abrir mi recorrido'));assert(codes[2].includes('/mi-recorrido'));assert(codes[3].includes('/mi-recorrido'));
for(const route of['/mi-recorrido','/tiendas'])assert((await read(route)).includes('<title>MATCA ERP</title>'));
const result={passed:true,origin,personalItineraryChunk:true,ownerScopedRead:true,storesEntry:true,visitReturn:true,streetGeometryMap:true,businessWrites:0,verifiedAt:new Date().toISOString()};await fs.writeFile(out+'/'+(protectedMode?'candidate':'public')+'-itinerary-verification.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));
