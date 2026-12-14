const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript');
const {routeScheduleErrorMessage}=require('./test-sync-recovery.cjs').fixture().load('@/features/routes/routeScheduleError');
const source=ts.createSourceFile('StoresPage.tsx',fs.readFileSync('src/pages/StoresPage.tsx','utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
let node;function find(n){if(ts.isFunctionDeclaration(n)&&n.name?.text==='updateStore')node=n;ts.forEachChild(n,find);}find(source);assert.ok(node);
const code=ts.transpileModule(node.getText(source)+'\nupdateStore;', {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
async function run(){
 for(const canAssignRoute of [false,true])for(const calendarChanged of [false,true])for(const failure of [null,{message:'Calendar changed'},{code:'PT409',message:'Esta tienda tiene actividad hoy o una visita en curso. Revisa su cierre antes de reprogramar.'}]){
  const writes=[],events=[],feedback=[];
  const draft={name:'Store',code:'X',visit_day:'Martes',visit_frequency:'Quincenal',route_id:'route',priority:'3'};
  const globals={editingStoreId:'store',canAssignRoute,calendarChanged,visitDate:'2026-10-21',calendarDay:'Miercoles',draft,latitude:null,longitude:null,
   routeScheduleErrorMessage,firstRouteVisit:()=>{throw Error('must preserve explicit selection')},validateRouteVisit:()=>'',
   supabase:{from:table=>({select:()=>({eq:()=>({eq:()=>({limit:()=>({maybeSingle:async()=>({data:{id:'stop',is_active:true,visit_cycle_start_date:'2026-10-07'},error:null})})})})}),
    update:payload=>({eq:async()=>{writes.push({table,payload});events.push('update');return {error:null};}})}),rpc:async(name,payload)=>{events.push(name);return {error:failure};}},
   setFeedback:v=>feedback.push(v),resetForm:()=>{},loadRoutes:async()=>{},loadStores:async()=>{}};
  await vm.runInNewContext(code,globals)();
  if(canAssignRoute&&calendarChanged&&failure){assert.equal(writes.length,0);assert.match(feedback[0],failure.code==='PT409'?/Store tiene actividad hoy o una visita en curso/:/Calendar changed/);continue;}
  assert.equal(writes.length,1);const payload=writes[0].payload;
  if(canAssignRoute&&calendarChanged){assert.equal(payload.visit_day,'Miercoles');assert.equal(payload.visit_frequency,'Quincenal');assert.equal(payload.visit_cycle_start_date,'2026-10-21');assert.equal(payload.route_id,'route');assert.deepEqual(events,['schedule_route_store','update']);}
  else for(const field of ['visit_day','visit_frequency','visit_cycle_start_date','route_id'])assert.equal(Object.hasOwn(payload,field),false,'unrelated edits must preserve '+field);
 }
 console.log('PASS: actual store save preserves calendar on unrelated edits/nonmanager profiles; explicit manager changes schedule first and failures never apply the store edit.');
}
run().catch(error=>{console.error(error);process.exitCode=1;});
