const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
function compile(file, dependencies = {}) {
  const module = {exports:{}};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'), {
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
  }).outputText,{exports:module.exports,require:name=>dependencies[name] ?? {},Date,Map,Set});
  return module.exports;
}
const period = compile('src/domain/seller-operation/journeyPeriod.ts');
const selection = compile('src/features/seller/visit/currentJourneyVisit.ts',{'@/domain/seller-operation/journeyPeriod':period});
const progress = compile('src/features/seller/operation/sellerRouteProgress.ts');
const lifecycle = compile('src/features/seller/visit/visitLifecycle.ts',{'@/domain/seller-operation/journeyPeriod':period});
const flow = compile('src/features/seller/visit/sellerVisitFlow.ts', {
  '@/features/seller/operation/sellerRouteProgress':progress,
  '@/features/seller/visit/visitLifecycle':lifecycle,
  '@/lib/offline/offlineTypes':{createLocalId:()=> 'new-visit'}
});
const journey={id:'today',seller_id:'cicero',operator_id:'matca',started_at:'2026-10-14T21:10:57Z',status:'active'};
const historical={id:'september',seller_id:'cicero',operator_id:'matca',store_id:'bakery',route_id:'wednesday',status:'cerrada',
  arrival_at:'2026-09-17T13:38:53Z',created_at:'2026-09-17T13:38:56Z',updated_at:'2026-10-14T23:59:00Z'};
const current={...historical,id:'today-price',store_id:'price',arrival_at:'2026-10-14T22:11:54Z'};
let rows=selection.visitsInCurrentJourney([historical,current],journey);
assert.equal(rows.length,1);
assert.equal(selection.findCurrentJourneyVisit(rows,'bakery'),null,'a recently updated September visit cannot close today bakery');
assert.equal(flow.mapLocalVisitToDomain({visit:null,sellerId:'cicero',routeId:'wednesday',storeId:'bakery'}).state,'PENDIENTE');
const todayBakery={...current,id:'today-bakery',store_id:'bakery',status:'en_curso'};
rows=selection.visitsInCurrentJourney([historical,current,todayBakery,{...todayBakery,id:'other',operator_id:'other'},
  {...todayBakery,id:'deleted',deleted_at:'now'}],journey);
assert.equal(selection.findCurrentJourneyVisit(rows,'bakery').id,'today-bakery','resume an unsynced current visit, never duplicate it');
const closedToday={...todayBakery,status:'cerrada'};
rows=selection.visitsInCurrentJourney([historical,current,closedToday],journey);
assert.equal(selection.findCurrentJourneyVisit(rows,'bakery').status,'cerrada','today actual completed visit stays closed');
const stops=['price','bakery','paraiso','omar'].map((store_id,index)=>({id:store_id,store_id,sequence:index+1}));
const domain={id:'today-bakery',sellerId:'cicero',routeId:'wednesday',storeId:'bakery',state:'FINALIZADA'};
assert.equal(flow.getNextStopAfterVisit(stops,rows,domain).store_id,'paraiso');
assert.equal(flow.getNextStopAfterVisit(stops,[...rows,{...current,store_id:'paraiso'},{...current,store_id:'omar'}],domain),null,
  'a completed route cannot fall back to an already visited store');
assert.equal(selection.visitsInCurrentJourney([historical],null).length,0);
assert.equal(selection.visitsInCurrentJourney([todayBakery],{...journey,status:'completed'}).length,0);
assert.equal(selection.visitsInCurrentJourney([{...todayBakery,arrival_at:'2026-10-15T01:30:00Z'}],journey).length,1,'midnight does not split the active journey');
const directNow='2026-10-26T18:00:00Z';
const closedLastWeek={...historical,route_id:null,arrival_at:'2026-10-19T18:00:00Z',updated_at:directNow};
assert.equal(selection.visitsForDirectStoreEntry([closedLastWeek],directNow).length,0,'admin direct entry must not recover a completed visit from last week, even if recently updated');
assert.equal(flow.mapLocalVisitToDomain({visit:selection.findCurrentJourneyVisit(selection.visitsForDirectStoreEntry([closedLastWeek],directNow),'bakery'),sellerId:'admin',routeId:null,storeId:'bakery'}).state,'PENDIENTE');
const closedTodayDirect={...closedLastWeek,id:'closed-today',arrival_at:'2026-10-27T01:00:00Z'};
assert.equal(selection.visitsForDirectStoreEntry([closedTodayDirect],directNow).length,1,'Mexico business date, not UTC date, prevents same-day duplication');
const pendingDirect={...closedLastWeek,id:'pending-direct',status:'en_curso'};
assert.equal(selection.visitsForDirectStoreEntry([pendingDirect],directNow).length,0,'an old unfinished direct visit is preserved but cannot absorb a new sale');
assert.equal(selection.visitsForDirectStoreEntry([{...pendingDirect,arrival_at:directNow}],directNow)[0].id,'pending-direct','today unfinished direct visit still resumes');
assert.equal(selection.visitsForDirectStoreEntry([{...closedLastWeek,status:'FINALIZADA'}],directNow).length,0);
assert.equal(selection.visitsForDirectStoreEntry([{...pendingDirect,domain_state:'FINALIZADA'}],directNow).length,0);
assert.equal(selection.visitsForDirectStoreEntry([{...pendingDirect,deleted_at:directNow}],directNow).length,0);
const page=fs.readFileSync('src/pages/VisitPage.tsx','utf8');
assert.equal(flow.mapLocalVisitToDomain({visit:{id:'cancelled',status:'cancelada'},sellerId:'admin',routeId:'',storeId:'bakery'}).state,'FINALIZADA','legacy cancellations remain terminal and cannot absorb another sale');
assert.ok(page.includes('selectVisitEntry(entryRows,'),'entry must consider the active visit and explicit independent-repeat intent');
assert.ok(page.includes('setRouteVisits(currentJourneyVisits)'));
assert.ok(page.includes("if (mappedVisit.state === 'FINALIZADA')"),'reopening a closed page rebuilds its next-stop summary');
assert.ok(!page.includes('getNextStopByRouteOrder'));
console.log('PASS: bakery September/current visit isolation, unsynced resume, actual closed-visit protection, next-stop restoration, route completion, account scope and midnight continuity.');
