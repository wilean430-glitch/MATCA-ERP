const fs=require('node:fs'),assert=require('node:assert/strict'),vm=require('node:vm'),ts=require('typescript');
const base='C:/Users/Leonardo/Documents/Codex/2026-06-01/quiero-dise-ar-la-arquitectura-y/work/final-optimization-review-20261108/',groups={Produccion:'Producción',Prospector:'Prospectistas',Vendedor:'Vendedores',Supervisor:'Supervisores'};
function moduleFrom(file,mocks){const exports={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(base+file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,{exports,require:key=>mocks(key),console});return exports;}
const projection=moduleFrom('src/features/team/teamProjection.ts',()=>({teamGroups:groups}));
const people=Array.from({length:2000},(_,i)=>({user_id:'u'+i,name:'Persona '+i,full_name:'Área '+i,email:i+'@example.test',is_active:i%5!==0,roles:i%7===0?['Produccion','Vendedor','Produccion']:[Object.keys(groups)[i%4]],area:['fry','pack','label',null][i%4],weekly_salary:i%3===0?null:i%3===1?0:1500}));
const before=JSON.stringify(people),index=projection.indexTeam(people);
for(const group of Object.keys(groups))for(const status of['all','active','inactive'])for(const term of['','persona 19','ÁREA 120']){
 const expected=people.filter(p=>p.roles.includes(group)&&(status==='all'||p.is_active===(status==='active'))&&`${p.name} ${p.full_name} ${p.email??''}`.toLocaleLowerCase('es').includes(term.toLocaleLowerCase('es')));
 const actual=index.groups[group].filter(p=>(status==='all'||p.is_active===(status==='active'))&&index.search.get(p.user_id).includes(term.toLocaleLowerCase('es')));
 assert.deepEqual(structuredClone(actual),expected);
}
assert.equal(JSON.stringify(people),before);assert.equal(index.byId.size,2000);assert.equal(index.byId.get('u1').weekly_salary,0);assert.equal(index.byId.get('u0').weekly_salary,null);
let actor='admin',generation=1,result={data:{actor_id:'admin',can_view_pay:true,can_manage:true,people:people.slice(0,10)},error:null},calls=0,changeIdentity=false;
const api=moduleFrom('src/features/team/teamApi.ts',key=>key.includes('syncIdentity')?{getSyncIdentity:()=>({userId:actor,generation}),assertSyncIdentity:s=>assert.equal(s.generation,generation)}:{supabase:{rpc:async name=>{assert.equal(name,'team_directory_snapshot');calls++;if(changeIdentity)generation++;return result;}}});
(async()=>{await api.loadTeamDirectory();for(const code of['42501','PGRST302','NETWORK']){result={data:null,error:{code,message:'Rejected fixture'}};await assert.rejects(api.loadTeamDirectory(),e=>e.code===code);}
const good={actor_id:'admin',can_view_pay:true,can_manage:true,people:people.slice(0,10)};
for(const data of[{...good,can_manage:'false'},{...good,can_view_pay:'false'},{...good,people:[good.people[0],good.people[0]]},{...good,actor_id:'other'},{...good,people:[{...good.people[0],roles:null}]}]){result={data,error:null};await assert.rejects(api.loadTeamDirectory());}
result={data:good,error:null};changeIdentity=true;await assert.rejects(api.loadTeamDirectory());changeIdentity=false;actor=null;const count=calls;await assert.rejects(api.loadTeamDirectory());assert.equal(calls,count);
fs.writeFileSync('outputs/team-production-block-review-20261107/model-api-results.json',JSON.stringify({passed:true,fixturePeople:2000,allGroupsAndFiltersEquivalent:true,multipleRolesPreserved:true,unknownAndZeroSalaryDistinct:true,sourceUnchanged:true,permissionErrorCodesPreserved:true,duplicateAndMalformedSnapshotsRejected:true,lateIdentityRejected:true,realOperations:0},null,2));console.log('PASS: 2000-person projection equals original filters; null/zero wages, multi-role grouping, error codes, malformed/duplicate snapshots and identity guards.');})().catch(error=>{console.error(error);process.exitCode=1});
