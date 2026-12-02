const assert=require('node:assert/strict'),fs=require('node:fs'),{fixture}=require('./test-sync-recovery.cjs');
async function run(){let calls=0,handler;const f=fixture({moduleOverrides:{'@/lib/supabase/client':{supabase:{rpc:(name,args)=>{assert.equal(name,'prospectist_compensation_snapshot');calls++;return handler(args);}}}}});
const api=f.load('@/features/commissions/compensationApi'),identity=f.load('@/lib/offline/syncIdentity');
const person={userId:'seller',operatorId:'op',name:'Cicero',startDate:'2026-10-19',openingBalance:0,reconciliation:'Anterior pagado',
generated:624,weeklyGenerated:624,weeklySupport:350,supportTotal:350,paid:150,weeklyPaid:150,pending:824,credit:0,overdue:824,incompleteSales:0,
days:[{date:'2026-10-19',pieces:118,commission:177},{date:'2026-10-20',pieces:146,commission:219},{date:'2026-10-21',pieces:152,commission:228}],
supports:[{date:'2026-10-19',amount:350}],payments:[{id:'p',date:'2026-10-20T03:12:30Z',paid:150,requested:150,note:'Pagado',applies:true}]};
const packet=()=>({protocol:1,complete:true,actorId:f.control.userId,snapshotAt:'2026-10-24T20:00:00Z',people:[structuredClone(person)]});
assert.equal(api.commissionWeekStart('2026-10-19T05:59:59Z'),'2026-10-12');
assert.equal(api.commissionWeekStart('2026-10-19T06:00:00Z'),'2026-10-19');
assert.equal(api.commissionWeekStart('2027-01-01T12:00:00Z'),'2026-12-28');
assert.match(api.commissionDateLabel('2026-10-19'),/lunes.*19/);
assert.equal(api.validateCompensation(packet(),f.control.userId,'seller').people[0].pending,824);
for(const mutate of [p=>p.complete=false,p=>p.actorId='other',p=>p.people[0].pending=NaN,p=>p.people[0].days[0].date='2026-02-31',p=>p.people.push(p.people[0]),p=>p.people[0].payments.push(p.people[0].payments[0])]){
 const p=packet();mutate(p);assert.throws(()=>api.validateCompensation(p,f.control.userId,'seller'));
}
assert.throws(()=>api.validateCompensation(packet(),f.control.userId,'other'));
let p=packet();p.people.push({...person,userId:'second',name:'Ana',overdue:0,pending:350});assert.equal(api.compensationReminderRows(p).length,1,'Monday support is not automatically overdue');
p.people[1].overdue=40;assert.equal(api.compensationReminderRows(p).length,2,'one list of people, not one notification per person');
let resolve;handler=()=>new Promise(r=>{resolve=r;});
const a=api.readCompensation('seller'),b=api.readCompensation('seller');assert.equal(calls,1,'concurrent same-scope queries coalesce');
resolve({data:packet(),error:null});assert.equal((await a).people[0].paid,150);await b;
const late=api.readCompensation('seller');identity.setSyncIdentity('other');resolve({data:packet(),error:null});await assert.rejects(late,{code:'SYNC_SESSION_CHANGED'});
identity.setSyncIdentity(f.control.userId);handler=()=>Promise.resolve({data:null,error:{code:'42501',message:'Permiso revocado'}});await assert.rejects(api.readCompensation('seller'),{code:'42501'});
const page=fs.readFileSync('src/pages/ProspectorWorkspacePage.tsx','utf8');assert.doesNotMatch(page,/intelligence\.commissionAmount\s*\+\s*intelligence\.weeklySupport/);assert.match(page,/if \(!compensation\.ready\)/);
assert.match(fs.readFileSync('src/pages/OperationalMonitorPage.tsx','utf8'),/tab === 'Resumen'[\s\S]*CommissionHistory/);
console.log('PASS: Monday/Mexico boundaries, chronological labels, snapshot integrity, one aggregated reminder, requests versus real payments, query coalescing, permission/identity failures and shared financial source.');}
run().catch(e=>{console.error(e);process.exitCode=1;});
