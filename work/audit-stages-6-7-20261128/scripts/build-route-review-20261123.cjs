const fs=require('fs'),assert=require('assert/strict');
const dir='outputs/route-organization-20261123/map/',base=JSON.parse(fs.readFileSync(dir+'alternating-plan.json')),snapshot=JSON.parse(fs.readFileSync('outputs/route-organization-20261123/snapshot.json'));
const stores=structuredClone(base.stores),byId=new Map(stores.map(s=>[s.id,s])),routes=[];
const monday=Date.parse('2026-11-23T00:00:00Z'),weekOf=date=>{const t=Date.parse(date+'T00:00:00Z'),day=(new Date(t).getUTCDay()+6)%7;return ((Math.round((t-day*86400000-monday)/604800000)%2)+2)%2===0?'A':'B';};
for(const r of base.routes){for(const id of r.members){const s=byId.get(id),raw=snapshot.stores.find(x=>x.id===id),stop=snapshot.stops.find(x=>x.store_id===id&&x.route_id===r.originalRouteId&&x.is_active&&!x.deleted_at);s.sourcePortfolio=r.id;s.anchor=stop?.visit_cycle_start_date||raw?.visit_cycle_start_date||null;s.sourceRouteId=r.originalRouteId;s.phaseSource=s.anchor?'Fecha guardada':'Fase propuesta';}}
const names=['Itzaes','Los Cocos','Sur-oriente','Serapio–Kukulcán','Mulsay','Roble'];
for(const [i,r]of base.routes.slice(0,6).entries())routes.push({id:r.id,name:names[i],day:r.day,members:r.members,sourceIds:[r.id],note:'Cartera original conservada; altas cercanas propuestas.',responsible:null});
for(const day of ['Jueves','Viernes','Sábado']){const rr=base.routes.filter(r=>r.day===day);routes.push({id:'review-'+day,name:day==='Viernes'?'Sur · sectores A/B':day==='Jueves'?'Jueves · cartera A/B':'Poniente · cartera A/B',day,members:rr.flatMap(r=>r.members),sourceIds:rr.map(r=>r.id),responsible:null,note:day==='Viernes'?'Sur y Sur-centro se agrupan en una ruta con dos sectores alternados.':day==='Jueves'?'Se conserva la ruta actual. Norte-centro alterna como sector; hay tiendas originales alejadas entre sí.':'Piedra de Agua y Poniente alternan por sector. No se consideran una zona compacta.'});}
for(const r of routes){let balance=0;for(const id of r.members){const s=byId.get(id),source=base.routes.find(x=>x.id===s.sourcePortfolio);s.proposed=r.id;
 if(s.trial){s.weeks=[];s.schedule='Seguimiento propio';s.phaseSource='Calendario de prospecto';continue;}
 if(s.frequency==='Semanal'){s.weeks=['A','B'];s.schedule='Semanal · A y B';continue;}
 let phase=s.anchor?weekOf(s.anchor):source.slot;
 if(!phase)phase=balance++%2===0?'A':'B';
 // Keep Saturday anchored portfolio together; alternate the other sector.
 if(r.day==='Sábado'&&!s.anchor)phase=source.slot==='A'?'B':'A';
 s.weeks=[phase];s.schedule=s.frequency==='Quincenal'?'Quincenal · '+phase:s.frequency==='Ocasional'?'Ocasional · propuesta '+phase:'Frecuencia por confirmar · propuesta '+phase;
}}
const ids=routes.flatMap(r=>r.members);assert.equal(ids.length,121);assert.equal(new Set(ids).size,121);
for(const s of stores.filter(s=>s.current.length))assert(routes.some(r=>r.members.includes(s.id)&&r.sourceIds.includes(s.sourcePortfolio)));
for(const s of stores.filter(s=>ids.includes(s.id)&&s.frequency==='Semanal'))assert.deepEqual(s.weeks,['A','B']);
for(const s of stores.filter(s=>s.frequency==='Quincenal'&&s.anchor&&ids.includes(s.id)))assert.deepEqual(s.weeks,[weekOf(s.anchor)]);
const D={schema:3,referenceMonday:'2026-11-23',routes,stores,coverage:{matca:130,portfolio:121,outside:9,otherOperator:1},weeklyPreserved:stores.filter(s=>ids.includes(s.id)&&s.frequency==='Semanal').length};
fs.writeFileSync(dir+'review-plan.json',JSON.stringify(D));
const p='C:/Users/Leonardo/.codex/visualizations/2026/08/31/01a0590d-e0af-77e0-ac9e-aadbcec84b87/mapa-rutas-revision.html';
const original=fs.readFileSync('C:/Users/Leonardo/.codex/visualizations/2026/08/31/01a0590d-e0af-77e0-ac9e-aadbcec84b87/mapa-rutas-por-dia.html','utf8');
let fragment=fs.readFileSync(p,'utf8');
fragment=fragment.replace('/* D3_RESOURCE */',()=>original.match(/<script>([\s\S]*?)<\/script>/)[1]).replace('/* PLAN_RESOURCE */null',()=>JSON.stringify(D)).replace('/* TILES_RESOURCE */[]',()=>original.match(/const TILES=(.*);\n/)[1]);
assert(Buffer.byteLength(fragment)<1000000);fs.writeFileSync(p,fragment);
const wrapper=fs.readFileSync(dir+'preview-daily.html','utf8'),start=wrapper.indexOf('<section id="matca-daily-map">'),end=wrapper.lastIndexOf('</main>');assert(start>=0&&end>start);fs.writeFileSync(dir+'preview-review.html',wrapper.slice(0,start)+fragment+wrapper.slice(end));
console.log(JSON.stringify({bytes:Buffer.byteLength(fragment),routes:routes.length,coverage:D.coverage,weeklyPreserved:D.weeklyPreserved,needsFrequency:stores.filter(s=>ids.includes(s.id)&&!s.trial&&!s.frequency).length}));
