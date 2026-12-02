const fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript'),assert=require('node:assert/strict');
const out='outputs/weekly-route-audit-20261113',planning=JSON.parse(fs.readFileSync(out+'/planning.json','utf8')),activity=JSON.parse(fs.readFileSync(out+'/activity.json','utf8'));
const modules=new Map();function load(name){if(modules.has(name))return modules.get(name);if(name==='@/lib/gps/distance')return{getDistanceMeters:()=>0};if(name==='@/features/routes/routeMapModel')return{selectRouteMapLocation:()=>null};const m={exports:{}};modules.set(name,m.exports);vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/'+name.slice(2)+'.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:m.exports,require:load,Date,Intl,Map,Set,console});return m.exports;}
const fixed=load('@/domain/routes/fixedRoutePlanning'),period=load('@/domain/seller-operation/journeyPeriod'),dayPlan=load('@/features/prospector/prospectorDayPlan');
const days=['2026-11-09','2026-11-10','2026-11-11','2026-11-12','2026-11-13','2026-11-14','2026-11-15'];
const dates={Lunes:days[0],Martes:days[1],Miercoles:days[2],Jueves:days[3],Viernes:days[4],Sabado:days[5],Domingo:days[6]};
const actors=['d098f850-9555-4012-8c57-be46a7ee9f6e','b414788b-c1a5-456a-8e85-ed1cff616d9c'];
const inWeek=value=>{const d=period.businessDateKey(String(value??''));return d>=days[0]&&d<=days[6];};
const visits=activity.visits.filter(v=>!v.deleted_at&&actors.includes(v.seller_id)&&inWeek(v.arrival_at)
 && !['pendiente','cancelada','cancelled','anulada'].includes(String(v.status).toLowerCase()));
const sales=activity.sales.filter(s=>!s.deleted_at&&!s.superseded_by&&actors.includes(s.seller_id)&&inWeek(s.sold_at)
 && !['cancelada','cancelado','cancelled','anulada'].includes(String(s.status).toLowerCase())&&Number(s.total)>0);
const evidence=new Map();for(const v of visits){const a=evidence.get(v.store_id)??[];a.push({kind:'visit',id:v.id,actor:v.seller_id,date:period.businessDateKey(v.arrival_at),outcome:v.final_outcome,status:v.status});evidence.set(v.store_id,a);}for(const s of sales){const a=evidence.get(s.store_id)??[];a.push({kind:'sale',id:s.id,actor:s.seller_id,date:period.businessDateKey(s.sold_at),amount:Number(s.total),visitId:s.visit_id});evidence.set(s.store_id,a);}
const stores=planning.stores.filter(s=>!s.deleted_at),byId=new Map(stores.map(s=>[s.id,s]));
const routes=planning.routes.filter(r=>r.is_active&&!r.deleted_at),groups=[],excluded=[];
for(const route of routes){const dow=fixed.normalizeVisitDay(route.visit_day),day=dates[dow];if(!day){excluded.push({route:route.name,reason:'Sin dia valido'});continue;}
 const stops=planning.stops.filter(s=>s.route_id===route.id&&s.is_active&&!s.deleted_at&&byId.has(s.store_id)).map(s=>({...s,stores:byId.get(s.store_id)}));
 const plan=dayPlan.buildProspectorDayStops({userId:route.default_seller_id??route.seller_id,route,stops,prospects:activity.prospects,stores,visits:activity.visits,workDate:day});
 const candidateIds=new Set(plan.map(s=>s.store_id));
 for(const stop of stops)if(!candidateIds.has(stop.store_id))excluded.push({route:route.name,store:stop.stores.name,id:stop.store_id,frequency:stop.stores.visit_frequency,anchor:stop.visit_cycle_start_date??stop.stores.visit_cycle_start_date,reason:'Fuera de semana, inactiva o prospecto fuera de fecha'});
 const seen=new Set();const rows=plan.filter(s=>!seen.has(s.store_id)&&seen.add(s.store_id)).map(s=>{const store=byId.get(s.store_id);return{id:s.store_id,code:store?.code??'',name:store?.name??s.stores.name,route:route.name,routeId:route.id,day,kind:s.stop_kind??'route',sequence:s.sequence,frequency:store?.visit_frequency??null,anchor:s.visit_cycle_start_date??store?.visit_cycle_start_date??null,evidence:evidence.get(s.store_id)??[]};});
 groups.push({routeId:route.id,route:route.name,day,assigned:stops.length,due:rows.length,visited:rows.filter(r=>r.evidence.length),unvisited:rows.filter(r=>!r.evidence.length),rows});
}
groups.sort((a,b)=>a.day.localeCompare(b.day)||a.route.localeCompare(b.route,'es'));
const unique=(rows)=>[...new Map(rows.map(r=>[r.id,r])).values()];
const due=unique(groups.flatMap(g=>g.rows)),unvisited=unique(groups.flatMap(g=>g.unvisited)),visited=due.filter(r=>evidence.has(r.id));
assert.equal(due.length,unvisited.length+visited.length);assert(unvisited.every(r=>!evidence.has(r.id)));
const duplicateNames=unvisited.filter(r=>sales.some(s=>s.store_id!==r.id&&byId.get(s.store_id)?.name.toLocaleLowerCase()===r.name.toLocaleLowerCase()));
const result={weekStart:days[0],weekEnd:days[6],cutoff:planning.captured_at,actors,activeRoutes:routes.length,groups,dueUnique:due.length,visitedUnique:visited.length,unvisitedUnique:unvisited.length,unvisited,activity:{visits:visits.length,sales:sales.length,adminSales:sales.filter(s=>s.seller_id===actors[0]).length,ciceroSales:sales.filter(s=>s.seller_id===actors[1]).length,otherVisitedStores:[...evidence.keys()].filter(id=>!due.some(r=>r.id===id)).map(id=>({id,name:byId.get(id)?.name??'Sin nombre'}))},excluded,duplicateNames};
fs.writeFileSync(out+'/result.json',JSON.stringify(result,null,2));
console.log(JSON.stringify({routes:groups.map(g=>({name:g.route,day:g.day,assigned:g.assigned,due:g.due,visited:g.visited.map(r=>r.name),unvisited:g.unvisited.map(r=>({name:r.name,code:r.code,kind:r.kind}))})),totals:{due:due.length,visited:visited.length,unvisited:unvisited.length},activity:result.activity,duplicates:duplicateNames},null,2));
