const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript'),crypto=require('node:crypto');
async function run(){const saved=new Map(),calls=[],network={onLine:true};let actor='worker',lost=true,broken=false;
const storage={get length(){return saved.size},key:i=>[...saved.keys()][i]??null,getItem:k=>saved.get(k)??null,setItem:(k,v)=>{if(broken)throw Error('storage');saved.set(k,v)},removeItem:k=>saved.delete(k)};
const client={rpc:async(name,args)=>{calls.push({name,args});if(lost){lost=false;return{error:{message:'Respuesta perdida'},data:null}}return{error:null,data:{id:args.p_id,ok:true}}}};
const load=()=>{const exports={};vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/features/production/staffApi.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,{exports,crypto,localStorage:storage,navigator:network,require:p=>p.includes('syncIdentity')?{getSyncIdentity:()=>({userId:actor}),assertSyncIdentity:i=>assert.equal(i.userId,actor)}:{supabase:client}});return exports};
let api=load();const command={action:'payment',amount:300};await assert.rejects(api.staffCommand(command),/Respuesta perdida/);const first=calls[0].args.p_id;assert.equal(saved.size,1);
api=load();await api.staffCommand(command);assert.equal(calls[1].args.p_id,first,'retry identity survives reload');assert.equal(saved.size,0);
await api.staffCommand(command);assert.notEqual(calls[2].args.p_id,first,'next intentional payment has new identity');
lost=true;await assert.rejects(api.staffCommand(command),/Respuesta perdida/);const confirmedId=calls.at(-1).args.p_id;
const rpc=client.rpc;client.rpc=async(name,args)=>name==='production_staff_snapshot'?{data:{actor_id:actor,staff:[],tasks:[],products:[],weeks:[],requests:[],payments:[{id:confirmedId}]},error:null}:rpc(name,args);
await api.loadStaffWorkspace();assert.equal(saved.size,0,'a confirmed read reconciles a lost payment response');
await api.staffCommand(command);assert.notEqual(calls.at(-1).args.p_id,confirmedId,'a later same-amount advance is intentional, not a stale retry');
const count=calls.length;
network.onLine=false;await assert.rejects(api.staffCommand({action:'request',amount:200}),/conexión/);assert.equal(calls.length,count,'offline never submits');network.onLine=true;
broken=true;await assert.rejects(api.staffCommand({action:'start',task_id:'t'}),/respaldo/);assert.equal(calls.length,count);broken=false;
actor=null;await assert.rejects(api.staffCommand(command),/sesión/);assert.equal(calls.length,count);
console.log('PASS: durable lost-response retry, fresh intentional identity, offline/storage/session fail closed; no duplicate payment.');}
run().catch(e=>{console.error(e);process.exitCode=1});
