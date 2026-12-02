import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
const origin=process.argv[2],protectedMode=process.argv.includes('--protected'),stage=path.resolve('work/module-recovery-20261118');
assert.match(origin??'',/^https:\/\/matca-[a-z0-9-]+\.vercel\.app$/);
async function read(url){if(protectedMode)return execFileSync(process.execPath,[path.resolve('.npm-cache/_npx/67eb4586ca667318/node_modules/vercel/dist/index.js'),'curl',url,'--deployment',origin,'--','--silent','--show-error'],{cwd:stage,encoding:'utf8',maxBuffer:6000000});const r=await fetch(origin+url,{cache:'no-store',signal:AbortSignal.timeout(30000)});if(!url.startsWith('/api/'))assert.equal(r.status,200,url);return r.text();}
const sw=await read('/sw.js');assert(sw.includes('matca-erp-v2026-11-18-module-recovery-1'));
const assets=JSON.parse(sw.match(/const BUILD_ASSETS = (\[[^;]+\]);/)[1]);assert(assets.length>150);
const html=await read('/mapa-comercial/clientes-nuevos');assert(html.includes('<title>MATCA ERP</title>'));
const entry=html.match(/src="(\/assets\/index-[^"]+\.js)"/)[1];
const names=['DenuePage-','DenueMap-','productionWorkspace-','AdminItineraryPage-','VisitPage-','RoutePreviewMap-','ProspectorWorkspacePage-','RouteReceptionDetailPage-','RouteReceptionPage-','routeClosure-','routeReceptionData-','journeyManifest-'];
const codes={};for(const name of names){const asset=assets.find(a=>a.split('/').at(-1).startsWith(name)&&a.endsWith('.js'));assert(asset,name);codes[name]=await read(asset);assert(!codes[name].startsWith('<!doctype'),asset);}
const combined=Object.values(codes).join('');assert(combined.includes('audited-seller-ledger-v1'));assert(codes['RouteReceptionDetailPage-'].includes('Volver a intentar'));assert(codes['RouteReceptionPage-'].includes('No se pudo verificar la lista'));const entryCode=await read(entry);assert(codes['RoutePreviewMap-'].includes('#2563eb'));assert(codes['ProspectorWorkspacePage-'].includes('store_locations'));
assert(codes['DenuePage-'].includes('Tus negocios asignados'));
assert(codes['DenuePage-'].includes('denueBusinessId'));
assert(codes['DenueMap-'].includes('openrouteservice'));
assert(codes['productionWorkspace-'].includes('denue:contact:'));
assert(codes['AdminItineraryPage-'].includes('Mi recorrido pendiente'));
assert(codes['VisitPage-'].includes('denue-first-sale:'));
for(const text of [entryCode,...Object.values(codes)])for(const forbidden of['/api/denue-review/','matca-denue-review-v1','Perfil de prueba','Demostración local · primera venta'])assert(!text.includes(forbidden),forbidden);
assert(entryCode.includes('/recorridos-extra'));assert(entryCode.includes('/mapa-comercial/clientes-nuevos'));
for(const route of['/recorridos-extra','/mi-recorrido'])assert((await read(route)).includes('<title>MATCA ERP</title>'));
const method=JSON.parse(await read('/api/road-route'));assert.equal(method.error,'Metodo no permitido.');
const api=JSON.parse(await read('/api/denue/context'));assert.equal(api.error,'Inicia sesión para continuar.');
assert(entryCode.includes('Cargar versión actual'));assert(entryCode.includes('Conéctate a internet para cargar la versión actual.'));
const result={passed:true,origin,release:'2026.11.18-module.recovery.1',offlineAssets:assets.length,entry,entrySha256:crypto.createHash('sha256').update(entryCode).digest('hex'),swSha256:crypto.createHash('sha256').update(sw).digest('hex'),authenticatedApi:true,managerAndFieldRoutes:true,realFirstSaleMarker:true,existingPersonalItineraryPreserved:true,demoArtifactsAbsent:true,verifiedAt:new Date().toISOString()};
await fs.mkdir('outputs/module-recovery-20261118',{recursive:true});await fs.writeFile('outputs/module-recovery-20261118/'+(protectedMode?'candidate':'public')+'-deployment-verification.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));
