const assert=require('node:assert/strict');
const {fixture}=require('./test-sync-recovery.cjs');
const f=fixture({moduleOverrides:{'@/domain/seller-operation':{}}}),progress=f.load('@/features/seller/operation/sellerRouteProgress');
const routes=f.load('@/domain/routes/routeExecution'),trial=f.load('@/features/prospector/prospectTrial');
const flow=f.load('@/features/seller/visit/sellerVisitFlow'),selection=f.load('@/features/seller/visit/currentJourneyVisit');
const old={id:'old',seller_id:'seller',operator_id:'operator',route_id:'tuesday',store_id:'esquinita',
  status:'cerrada',domain_state:'FINALIZADA',final_outcome:'NO_ESTABA_TENDERO',
  created_at:'2026-10-21T00:21:00Z',arrival_at:'2026-10-21T00:21:00Z',departure_at:'2026-10-21T00:25:00Z',
  attempts:[{id:'one'},{id:'two'}]};
const extra={...old,id:'extra',idempotency_key:'admin-extra-visit:old',status:'pendiente',domain_state:'PENDIENTE',
  final_outcome:null,created_at:'2026-10-21T02:00:00Z',arrival_at:null,departure_at:null,attempts:[]};
const stops=['esquinita','next'].map((store_id,i)=>({id:store_id,store_id,sequence:i+1}));
const history=JSON.stringify(old);
for(const calc of [progress.calculateSellerRouteProgress,routes.calculateRouteProgress]){
  assert.equal(calc(stops,[old]).nextStop.store_id,'next');
  assert.equal(calc(stops,[old,extra]).nextStop.store_id,'esquinita');
  assert.equal(calc(stops,[old,{...extra,status:'cerrada',domain_state:'FINALIZADA'}]).nextStop.store_id,'next');
  for(const patch of [{idempotency_key:null},{seller_id:'foreign'},{operator_id:'foreign'},
    {route_id:'foreign'},{store_id:'foreign'},{created_at:'2026-10-20T20:00:00Z'},{deleted_at:'now'}]){
    assert.ok(progress.effectiveRouteVisits([old,{...extra,...patch}]).some(v=>v.id==='old'),'invalid linkage never supersedes original');
  }
}
assert.equal(JSON.stringify(old),history,'previous result and both attempts unchanged');
const selected=selection.findCurrentJourneyVisit([old,extra],'esquinita');
assert.equal(selected.id,'extra');
const domain=flow.mapLocalVisitToDomain({visit:selected,sellerId:'seller',routeId:'tuesday',storeId:'esquinita'});
assert.equal(domain.state,'PENDIENTE');assert.equal(domain.attempts.length,0);assert.equal(domain.startedAt,null);
const prospect={id:'p',prospectist_user_id:'seller',store_id:'esquinita',suggested_route_id:'tuesday',
  status:'EN_PRUEBA',visit_day:'martes',first_sale_at:'2026-10-07T00:53:25Z'};
const before=trial.trialSchedule(prospect,[old],'2026-10-20'),after=trial.trialSchedule(prospect,[old,extra],'2026-10-20');
assert.equal(before.dueToday,true,'an absent decision-maker does not complete the trial follow-up');assert.equal(after.dueToday,true);assert.equal(after.onTodaysPlan,true);
assert.equal(after.nextDue,before.nextDue,'additional visit does not rewrite quincenal calendar');
const completed={...old,final_outcome:'SIN_VENTA',no_sale_reason:'No compra'};
const completedBefore=trial.trialSchedule(prospect,[completed],'2026-10-20');
const completedAfter=trial.trialSchedule(prospect,[completed,extra],'2026-10-20');
assert.equal(completedBefore.dueToday,false,'a completed follow-up respects the next fortnight');
assert.equal(completedAfter.dueToday,true,'an explicit extra visit reopens today after a completed follow-up');
assert.equal(completedAfter.nextDue,completedBefore.nextDue,'the extra authorization preserves the normal calendar');
assert.equal(trial.trialSchedule(prospect,[old,extra],'2026-10-21').dueToday,false,'not on Wednesday');
assert.equal(f.writes.length,0);
console.log('PASS: explicit additional prospect visit becomes pending today, preserves two attempts and terminal parent, rejects cross-scope/stale linkage, selects new pending visit and preserves trial calendar without financial writes.');
