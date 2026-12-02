const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve('work/large-lists-review-20261107');
const model=require(root+'/scripts/test-sync-recovery.cjs').fixture().load('@/features/monitoring/locationTypes');
const rows=[];
for(let i=0;i<1000;i++)for(let j=0;j<5;j++)rows.push({user_id:'u'+i,device_id:'d'+j,sequence:j,state:'active',latitude:20,longitude:-89,accuracy_m:5,located_at:'2026-11-07T18:00:00Z',received_at:new Date(Date.parse('2026-11-07T18:00:00Z')+j*1000).toISOString()});
const original=JSON.stringify(rows),indexed=model.indexLatestLocations(rows);
for(let i=0;i<1000;i++)assert.equal(indexed.get('u'+i),model.latestLocation(rows,'u'+i));
assert.equal(JSON.stringify(rows),original);
for(const times of [['bad','2026-11-07','2026-11-08'],['2026-11-07','bad','2026-11-08'],['2026-11-07','2026-11-07'],['2026-11-08','2026-11-07','bad']]){
 const edge=times.map((received_at,i)=>({...rows[0],received_at,device_id:'edge'+i}));
 assert.equal(model.indexLatestLocations(edge).get('u0'),model.latestLocation(edge,'u0'));
}
assert.equal(model.describeLocation(rows[0],'2026-11-07T18:00:00Z',0).fresh,true);
assert.equal(model.describeLocation(rows[0],'2026-11-07T18:00:00Z',91000).fresh,false);
assert.equal(model.indexLatestLocations([]).size,0);
const result={passed:true,workers:1000,locations:5000,latestAndTiesPreserved:true,malformedLegacyTimesPreserved:true,freshnessExpires:true,sourceUnchanged:true};
fs.writeFileSync('outputs/large-lists-review-20261107/location-results.json',JSON.stringify(result,null,2));console.log(result);
