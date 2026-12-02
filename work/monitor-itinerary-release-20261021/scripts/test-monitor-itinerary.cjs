const assert=require('node:assert/strict'),{fixture}=require('./test-sync-recovery.cjs');
const f=fixture(),{projectWorker}=f.load('@/features/monitoring/operationalMonitor');
const s={protocol:1,complete:true,routePlanningProtocol:1,userId:'admin',snapshotAt:'2026-10-20T18:00:00Z',workers:[{id:'seller',name:'QA',roles:['Prospector']}],devices:[],rows:[]};
const add=(table,row)=>s.rows.push({table,id:row.id,row});
const route={id:'r',name:'Martes',visit_day:'Martes',owner_operator_id:'op'};
add('route_assignments',{id:'assign',user_id:'seller',is_active:true,routes:route});
for(const [id,n] of [['a',1],['b',2],['p',3],['future',4]]){
 add('stores',{id,name:id,operative_status:'activa',visit_frequency:'Semanal',owner_operator_id:'op',store_locations:[{latitude:20.9,longitude:-89.6+n*.01,is_primary:true}]});
 if(n<3)add('route_stores',{id:'stop-'+id,store_id:id,route_id:'r',is_active:true,sequence:n});
 else add('prospects',{id:'prospect-'+id,store_id:id,prospectist_user_id:'seller',status:'EN_PRUEBA',suggested_route_id:'r',visit_day:'martes',first_sale_at:n===3?'2026-10-06T18:00:00Z':'2026-10-13T18:00:00Z'});
}
add('prospector_day_itineraries',{id:'order',route_id:'r',seller_id:'seller',operator_id:'op',work_date:'2026-10-20',store_ids:['b','a','p','future'],updated_at:'2026-10-20T17:00:00Z'});
add('visits',{id:'done',seller_id:'seller',operator_id:'op',route_id:'r',store_id:'b',status:'cerrada',arrival_at:'2026-10-20T17:10:00Z',departure_at:'2026-10-20T17:20:00Z',created_at:'2026-10-20T17:10:00Z'});
const original=JSON.stringify(s),v=projectWorker(s,'seller'),r=v.routes[0];
assert.deepEqual(Array.from(r.stops,x=>x.storeId),['b','a','p']);assert.equal(r.completed,1);assert.equal(r.stops.at(-1).kind,'prospect');
assert.deepEqual(Array.from(r.mapStops,x=>x.number),[1,2,3]);assert.equal(r.mapStops[0].position[0],20.9);assert.equal(r.confirmedAt,'2026-10-20T17:00:00Z');
assert.equal(JSON.stringify(s),original,'monitor never changes source or operation');
const plan=s.rows.find(e=>e.id==='order').row;
for(const change of [{seller_id:'other'},{operator_id:'other'},{work_date:'2026-10-19'},{route_id:'other'}]){
 const before={...plan};Object.assign(plan,change);const excluded=projectWorker(s,'seller').routes[0];assert.equal(excluded.confirmedAt,'');assert.deepEqual(Array.from(excluded.stops,x=>x.storeId),['a','b','p']);Object.assign(plan,before);
}
add('visits',{id:'extra',seller_id:'seller',operator_id:'op',route_id:'r',store_id:'b',status:'pendiente',arrival_at:null,created_at:'2026-10-20T17:30:00Z',idempotency_key:'admin-extra-visit:done'});
assert.equal(projectWorker(s,'seller').routes[0].completed,0);assert.equal(projectWorker(s,'seller').routes[0].stops[0].state,'Pendiente');
const p=s.rows.find(e=>e.id==='stores:p');
delete s.routePlanningProtocol;assert.equal(projectWorker(s,'seller').routes[0].stops.length,2,'old snapshot does not pretend to include trial schedule');
console.log('PASS: monitor confirmed route matches phone order/colors/calendar, future trial excluded, user/operator/day/route isolation, explicit extra visit, GPS points, no writes and old-snapshot compatibility.');
