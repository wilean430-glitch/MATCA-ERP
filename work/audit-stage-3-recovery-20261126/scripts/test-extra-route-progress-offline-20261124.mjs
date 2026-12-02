import fs from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {seedOnboardingReview} from './test-denue-onboarding.mjs';
import {domainLoader} from './load-denue-domain.mjs';
const file='outputs/denue-review-20261116/offline-test-state.json',seed=await seedOnboardingReview(file),domain=domainLoader();
const rows=new Map(),navigator={onLine:false},scope={userId:seed.field.id,operatorId:seed.c.operator_id,roles:seed.field.roles,generation:1};
let active=scope;
const table={get:async k=>structuredClone(rows.get(k)),put:async r=>rows.set(r.key,structuredClone(r)),delete:async k=>rows.delete(k),where:key=>({equals:value=>({toArray:async()=>structuredClone([...rows.values()].filter(r=>r[key]===value))})})};
const empty={where:()=>({equals:()=>({toArray:async()=>[]})}),toArray:async()=>[]};
const db={recoverySnapshots:table,visits:empty,sales:empty,payments:empty,saleItems:empty,transaction:async(...args)=>args.at(-1)()};
const module={exports:{}},assertScope=s=>{if(s!==active)throw Error('Cambió la cuenta');};
const code=ts.transpileModule(await fs.readFile('work/extra-route-progress-20261124/src/features/denue/productionWorkspace.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
vm.runInNewContext(code,{module,exports:module.exports,navigator,console,setTimeout,require:id=>id==='@/lib/offline/db'?{offlineDb:db}:id==='@/lib/offline/syncIdentity'?{getSyncIdentity:()=>({userId:active.userId}),assertSyncIdentity:i=>{if(i.userId!==active.userId)throw Error('Cuenta cambió');}}:id==='./api'?{assertDenueScope:assertScope}:domain('@/features/denue/'+id.replace('./',''))});
const api=module.exports,cacheKey='denue:workspace:'+scope.userId+':'+scope.operatorId,initial={context:seed.c,catalog:[],plans:[seed.plan]};
try{
 rows.set(cacheKey,{key:cacheKey,userId:scope.userId,value:JSON.stringify(initial)});
 const body={planId:seed.plan.id,id:seed.plan.businesses[0].id,version:seed.plan.version,outcome:'not_interested',note:'No le interesa hoy',followUp:null,eventId:crypto.randomUUID()};
 const saved=await api.saveContact(scope,body,()=>{throw Error('No debe enviar sin señal');});assert.equal(saved.contacts.length,1);assert.equal(rows.size,2);
 const offline=await api.loadWorkspace(scope,()=>{throw Error('Sin señal');},()=>{throw Error('No enviar');});assert.equal(offline.plans[0].contacts.length,1);assert(offline.warning);
 navigator.onLine=true;let uploaded=0;
 const synced=await api.loadWorkspace(scope,async()=>structuredClone(initial),async b=>{uploaded++;assert.equal(b.eventId,body.eventId);return domain('@/features/denue/model').recordContact(seed.plan,b,seed.c,seed.field);});
 assert.equal(uploaded,1);assert.equal(rows.size,1);assert.equal(synced.plans[0].contacts.length,1);
 await api.loadWorkspace(scope,async()=>synced,async()=>{throw Error('Duplicó el resultado');});assert.equal(rows.size,1);

 let resolveOld;const delayed=api.loadWorkspace(scope,()=>new Promise(resolve=>{resolveOld=resolve;}),()=>{throw Error('No upload');});while(!resolveOld)await new Promise(resolve=>setTimeout(resolve,0));
 const draft={...structuredClone(seed.plan),id:crypto.randomUUID(),version:1};await api.storePlan(scope,draft);resolveOld({...structuredClone(initial),plans:[]});const preserved=await delayed;assert(preserved.plans.some(p=>p.id===draft.id),'Acknowledged draft must survive old context');assert(JSON.parse(rows.get(cacheKey).value).plans.some(p=>p.id===draft.id),'Cache must retain it too');
 await api.storePlan(scope,{...draft,version:3,status:'assigned'});await api.storePlan(scope,{...draft,version:2,status:'draft'});const newest=JSON.parse(rows.get(cacheKey).value).plans.find(p=>p.id===draft.id);assert.equal(newest.version,3);assert.equal(newest.status,'assigned');
 navigator.onLine=false;active={...scope,operatorId:crypto.randomUUID()};await assert.rejects(api.loadWorkspace(active,()=>{throw Error('Sin señal');},()=>{}),/Sin conexión/);
 active=scope;navigator.onLine=true;await assert.rejects(api.loadWorkspace(scope,()=>{throw Object.assign(Error('Sin permiso'),{status:403});},()=>{}),/Sin permiso/);
 active={...scope,userId:seed.admin.id};await assert.rejects(api.loadWorkspace(scope,()=>{},()=>{}),/Cambió la cuenta/);
 await fs.writeFile('outputs/denue-review-20261116/production-offline-tests.json',JSON.stringify({passed:true,durableContact:true,reloadWithoutDuplicates:true,ackDeletesOnlySentEvent:true,accountAndOperatorIsolation:true,permissionFailureDoesNotUseCache:true,financialWrites:false},null,2));
 console.log('PASS: stale context cannot erase saved draft or cache, late old plan cannot overwrite assignment; offline contact durability, reload, one upload, isolated accounts/operators, revoked permission rejected.');
}finally{await fs.rm(file,{force:true});}

