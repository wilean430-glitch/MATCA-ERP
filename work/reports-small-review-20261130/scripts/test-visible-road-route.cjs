const assert=require('node:assert/strict');
const {fixture}=require('./test-sync-recovery.cjs');
const f=fixture({online:false});
const {visibleRoadRoute}=f.load('@/features/routes/visibleRoadRoute');
const {routeWeekPresentation}=f.load('@/features/routes/routeWeekPresentation');
const stops=[{id:'row1',storeId:'one',name:'Semanal',number:4,dueToday:true,position:[20,-89]},
 {id:'row2',storeId:'two',name:'Otra semana',number:7,dueToday:false,position:[21,-89]},
 {id:'row3',storeId:'three',name:'Hoy sin GPS',number:11,dueToday:true,position:null}];
const road={storeIds:['one','three','two'],positions:{one:[20,-89],three:null,two:[21,-89]},
 missingStoreIds:['three'],skippedStoreIds:['two'],meters:999,seconds:999,
 segments:[{fromStoreId:null,toStoreId:'one',kind:'route',positions:[[20,-89]],meters:12,seconds:4}]};
const before=JSON.stringify({stops,road});const shown=visibleRoadRoute(road,stops);
assert.deepEqual(Array.from(shown.storeIds),['one','three']);assert.equal(shown.segments.length,1,'valid street geometry survives a weekly filter');
assert.equal(shown.meters,12);assert.equal(shown.seconds,4);assert.deepEqual(Array.from(shown.missingStoreIds),['three']);
assert.equal(shown.positions.two,undefined);assert.equal(JSON.stringify({stops,road}),before);
assert.equal(visibleRoadRoute(road,[stops[2],stops[0]]),null,'reject genuinely stale eligible ordering');
assert.equal(visibleRoadRoute(road,[{...stops[0],position:[22,-89]}]),null,'reject changed GPS');
assert.equal(visibleRoadRoute(null,stops),null);
assert.equal(visibleRoadRoute(road,[stops[0],stops[0]]),null);
const p=routeWeekPresentation(stops);assert.deepEqual(Array.from(p.due.map(s=>s.number)),[1,2]);
assert.equal(p.other.length,1);
console.log('PASS: weekly eligibility and displayed numbering agree with road geometry; no membership, GPS or persisted order mutation.');
