import fs from 'node:fs/promises';import assert from 'node:assert/strict';
const origin='https://matca-erp.vercel.app',out='outputs/commission-route-layout-20261113';
async function read(url){const r=await fetch(origin+url,{signal:AbortSignal.timeout(30000)});assert.equal(r.status,200);return r.text();}
const sw=await read('/sw.js'),assets=JSON.parse(sw.match(/const BUILD_ASSETS = (\[[^;]+\]);/)[1]);
const names=['ProspectistManagementPage-','OperationalMonitorPage-','ProspectorItineraryAdmin-'];
const codes=await Promise.all(names.map(name=>{const asset=assets.find(a=>a.split('/').at(-1).startsWith(name)&&a.endsWith('.js'));assert(asset);return read(asset);}));
assert(codes[0].includes('Comisiones y pagos'));assert(!codes[0].includes('Permitir optimizar el recorrido'));assert(!codes[0].includes('Paradas que conservan su lugar'));
assert(codes[1].includes('Configurar recorrido'));assert(codes[2].includes('Permitir optimizar el recorrido'));assert(codes[2].includes('Cambios sin guardar'));
for(const route of['/prospectistas','/monitoreo/b414788b-c1a5-456a-8e85-ed1cff616d9c'])assert((await read(route)).includes('<title>MATCA ERP</title>'));
const result={passed:true,origin,moneyOnly:true,monitorRouteSettings:true,routeSettingsLazyChunk:true,realBusinessWrites:0,verifiedAt:new Date().toISOString()};
await fs.writeFile(out+'/layout-public-verification.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));
