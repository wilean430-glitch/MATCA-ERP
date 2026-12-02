import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';
import ts from 'typescript';
import { domainLoader } from './load-denue-domain.mjs';

export const directory=path.resolve('outputs/denue-review-20261116');
const json=async name=>JSON.parse(await fs.readFile(path.join(directory,name),'utf8'));
export async function loadModel(){const code=await fs.readFile('src/features/denue/model.ts','utf8');const box={exports:{},Date,Set,Map,Number,String,Math,Error};vm.runInNewContext(ts.transpileModule(code,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,box);return box.exports;}
export async function createReviewService({stateFile=path.join(directory,'review-state.json'),roadFetch=fetch}={}){
 const [m,catalog,snapshot,source]=await Promise.all([loadModel(),json('denue-merida.json'),json('matca-snapshot.json'),json('source-manifest.json')]);
 const context={...snapshot,review:true,source:{url:source.url,downloadedAt:source.downloadedAt,edition:'05/2026',records:catalog.length,sha256:source.sha256}};
 const onboarding=domainLoader()('@/features/denue/onboarding');
 const byId=new Map(catalog.map(b=>[b.id,b])),proposals=new Map(),roadCache=new Map();let plans=[];try{plans=JSON.parse(await fs.readFile(stateFile,'utf8')).plans;}catch(e){if(e.code!=='ENOENT')throw e;}
 let queue=Promise.resolve(),lastRoad=0;
 const persist=async next=>{const file=stateFile+'.tmp';await fs.writeFile(file,JSON.stringify({reviewOnly:true,updatedAt:new Date().toISOString(),plans:next},null,2));await fs.rename(file,stateFile);plans=next;};
 const runMutation=fn=>{const task=queue.then(fn);queue=task.catch(()=>{});return task;};
 const worker=id=>{const actor=context.workers.find(w=>w.id===id);if(!actor)throw Error('Perfil no disponible en esta revisión.');return actor;};
 const manager=actor=>{if(!m.isManager(actor))throw Error('Solo administración o supervisión puede preparar y asignar.');};
 const selected=input=>{if(!Array.isArray(input.ids)||input.ids.length<1||input.ids.length>20||new Set(input.ids).size!==input.ids.length)throw Error('Selecciona de 1 a 20 negocios distintos.');return input.ids.map(id=>{const b=byId.get(id);if(!b)throw Error('Negocio no encontrado en el DENUE oficial.');return b;});};
 const reviewed=input=>new Set(Array.isArray(input.reviewedIds)?input.reviewedIds:[]);
 const checkSelection=(input,items)=>{if(!context.routes.some(r=>r.id===input.routeId))throw Error('Ruta no disponible.');for(const b of items)m.assertSelectable(b,context,input.routeId,reviewed(input),plans,input.id);};
 const getPlan=id=>{const p=plans.find(p=>p.id===id&&p.operatorId===context.operator_id);if(!p)throw Error('Recorrido no encontrado.');return p;};
 const version=(p,input)=>{if(input.version!==p.version)throw Error('El recorrido cambió en otra pantalla. Actualiza antes de guardar.');};
 async function osrm(endpoint){const wait=Math.max(0,1100-(Date.now()-lastRoad));if(wait)await new Promise(r=>setTimeout(r,wait));lastRoad=Date.now();const response=await roadFetch('https://routing.openstreetmap.de/routed-car/'+endpoint,{headers:{'User-Agent':'MATCA-DENUE-local-review/1.0'},signal:AbortSignal.timeout(25000)});if(!response.ok)throw Error('El servicio de calles no está disponible. Conservamos tu selección.');const d=await response.json();if(d.code!=='Ok')throw Error('No se pudo trazar por calles. Revisa las ubicaciones; no se inventará un recorrido.');return d;}
 async function road(input,actor){manager(actor);const items=selected(input);checkSelection(input,items);const start=m.routePoints(context,input.routeId)[0];if(!start)throw Error('La ruta no tiene GPS de salida.');const coords=[start,...items].map(b=>[b.lon,b.lat]),key=JSON.stringify(coords);let result=roadCache.get(key);
  if(!result){const locations=coords.map(p=>p.join(',')).join(';'),matrix=await osrm('table/v1/driving/'+locations+'?annotations=duration,distance');const durations=matrix.durations;if(!Array.isArray(durations)||durations.length!==coords.length)throw Error('La matriz de calles está incompleta.');const remaining=new Set(items.map((_,i)=>i+1)),order=[0];while(remaining.size){const candidates=[...remaining].filter(i=>Number.isFinite(durations[order.at(-1)]?.[i])).sort((a,b)=>durations[order.at(-1)][a]-durations[order.at(-1)][b]);if(!candidates.length)throw Error('Hay un negocio sin acceso por calles. Revisa su GPS.');order.push(candidates[0]);remaining.delete(candidates[0]);}
   const cost=list=>list.slice(1).reduce((s,id,i)=>s+(durations[list[i]]?.[id]??Infinity),0);let current=cost(order);for(let pass=0;pass<4;pass++){let changed=false;for(let i=1;i<order.length-1;i++)for(let j=i+1;j<order.length;j++){const alternative=[...order.slice(0,i),...order.slice(i,j+1).reverse(),...order.slice(j+1)],n=cost(alternative);if(n+1<current){order.splice(0,order.length,...alternative);current=n;changed=true;}}if(!changed)break;}
   const ordered=order.map(i=>coords[i].join(',')).join(';'),d=await osrm('route/v1/driving/'+ordered+'?overview=full&geometries=geojson&steps=false&radiuses='+coords.map(()=>150).join(';')),r=d.routes?.[0];if(!r||r.distance<=0||!Number.isFinite(r.duration)||r.geometry?.coordinates?.length<2)throw Error('El servicio no devolvió un trazo válido.');
   result={ids:order.slice(1).map(i=>items[i-1].id),positions:r.geometry.coordinates.map(([lon,lat])=>[lat,lon]),meters:r.distance,seconds:r.duration,provider:'OSRM / OpenStreetMap · revisión local',computedAt:new Date().toISOString(),signature:m.signature(items.map(b=>b.id).sort())};roadCache.set(key,result);
  }
  const proposalId=crypto.randomUUID();proposals.set(proposalId,{actor:actor.id,routeId:input.routeId,result,expires:Date.now()+3600000});return{...result,proposalId};
 }
 async function dispatch(action,id,input={}){const actor=worker(id);if(action==='products'){if(!m.isManager(actor)&&!actor.roles.some(r=>m.FIELD_ROLES.includes(r)))throw Error('Perfil no comercial.');return json('products-snapshot.json');}if(action==='context'){const visible=m.visiblePlans(plans,context,actor);if(m.isManager(actor))return{context,catalog,plans:visible};if(!actor.roles.some(r=>m.FIELD_ROLES.includes(r)))throw Error('Este apartado corresponde al equipo comercial.');const routeIds=new Set(visible.map(p=>p.routeId));return{context:{...context,stores:[],stops:[],prospects:[],routes:context.routes.filter(r=>routeIds.has(r.id)),workers:[actor]},catalog:[],plans:visible};}
  if(action==='road')return road(input,actor);
  return runMutation(async()=>{let result;if(action==='draft'){manager(actor);if(typeof input.id!=='string'||!/^[-a-f0-9]{36}$/.test(input.id)||typeof input.name!=='string'||input.name.length>160)throw Error('Nombre o identificador inválido.');const items=selected(input),proposal=proposals.get(input.proposalId);if(!proposal||proposal.actor!==actor.id||proposal.routeId!==input.routeId||proposal.expires<Date.now()||proposal.result.signature!==m.signature(items.map(b=>b.id).sort()))throw Error('Calcula de nuevo el recorrido por calles.');checkSelection(input,items);result=m.validatePlan({...input,businesses:items,road:proposal.result,reviewedIds:[...reviewed(input)]},context,actor,plans);}
   else if(action==='assign'){const p=getPlan(input.id);manager(actor);version(p,input);result=m.assignPlan(p,input.assignee,context,actor,plans);}
   else if(action==='contact'){const p=getPlan(input.planId);if(typeof input.note!=='string'||input.note.length>1000||typeof input.eventId!=='string'||!/^[-a-f0-9]{36}$/.test(input.eventId))throw Error('Observaciones o identificador inválidos.');if(p.contacts.some(c=>c.eventId===input.eventId))return m.recordContact(p,input,context,actor);version(p,input);result=m.recordContact(p,input,context,actor);}
   else if(action==='customer'){
    const p=getPlan(input.planId),b=p.businesses.find(b=>b.id===input.businessId);if(!b)throw Error('Negocio no encontrado.');
    onboarding.assertOnboardingOwner(p,b.id,context,actor);version(p,input);
    const old=p.onboardings?.[b.id];if(old?.status==='trial')throw Error('Esta tienda ya está en prueba. Usa los permisos normales para editarla.');
    const otherLeads=plans.flatMap(p=>Object.values(p.onboardings??{})).filter(l=>l.businessId!==b.id);
    const effective={...context,stores:[...context.stores,...otherLeads.map(l=>({id:l.storeId,name:l.fields.commercial_name,code:'DENUE-RESERVADO',phone:l.fields.phone,status:'Ficha reservada',locations:[{lat:l.fields.latitude,lon:l.fields.longitude,primary:true}]}))]};
    const checked=onboarding.validateCustomerFields(input.fields,b,effective,actor,p,input.reviewedMatchIds??[]);
    const mode=input.mode;if(!['sale','interest','save'].includes(mode))throw Error('Acción inválida.');
    const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Mexico_City'}).format(new Date());
    if(mode==='interest'&&(!/^\d{4}-\d{2}-\d{2}$/.test(input.followUp??'')||input.followUp<today||!Number.isFinite(Date.parse(input.followUp+'T12:00:00Z'))||new Date(input.followUp+'T12:00:00Z').toISOString().slice(0,10)!==input.followUp))throw Error('Elige una fecha válida para volver a contactar.');
    const at=new Date().toISOString(),lead={businessId:b.id,storeId:old?.storeId??crypto.randomUUID(),prospectId:old?.prospectId??crypto.randomUUID(),ownerId:actor.id,operatorId:context.operator_id,source:old?.source??b,fields:checked.fields,version:(old?.version??0)+1,updatedAt:at,status:mode==='sale'?'sale_pending':old?.status??'contact',firstSaleId:null,firstSaleAt:null,nextVisit:null,trialEnd:null,suggestedRouteId:checked.routeId,pendingInterestDate:mode==='interest'?input.followUp:old?.pendingInterestDate??null,corrections:[...(old?.corrections??[])]};
    if(!old||JSON.stringify(old.fields)!==JSON.stringify(lead.fields))lead.corrections.push({actor:actor.id,at,before:old?.fields??onboarding.prefillCustomer(b,context.routes.find(r=>r.id===p.routeId)?.day??''),after:lead.fields});
    result={...p,version:p.version+1,onboardings:{...p.onboardings,[b.id]:lead},contacts:mode==='interest'?[...p.contacts,{id:b.id,outcome:'interested',note:lead.fields.notes,followUp:input.followUp,at,actor:actor.id,eventId:crypto.randomUUID()}]:p.contacts};
   }
   else if(action==='first-sale'){
    const p=getPlan(input.planId),lead=p.onboardings?.[input.businessId];if(!lead)throw Error('Confirma primero la ficha del negocio.');onboarding.assertOnboardingOwner(p,lead.businessId,context,actor);
    const linked=onboarding.confirmedFirstSale(lead,input.evidence,actor);if(linked===lead)return p;version(p,input);
    result={...p,version:p.version+1,onboardings:{...p.onboardings,[lead.businessId]:linked}};
   }
   else throw Error('Operación no disponible.');await persist([result,...plans.filter(p=>p.id!==result.id)]);return result;});
 }
 async function handler(req,res){res.setHeader('Content-Type','application/json; charset=utf-8');res.setHeader('Cache-Control','no-store');try{const host=req.headers.host;if(!/^127\.0\.0\.1:\d+$/.test(host??'')||req.headers.origin&&req.headers.origin!=='http://'+host)throw Error('La revisión solo acepta solicitudes locales del mismo origen.');const action=new URL(req.url,'http://'+host).pathname.slice(1);if(req.method!==(['context','products'].includes(action)?'GET':'POST'))throw Error('Método no permitido.');let raw='';for await(const part of req){raw+=part;if(Buffer.byteLength(raw)>65536)throw Error('Solicitud demasiado grande.');}const result=await dispatch(action,String(req.headers['x-matca-review-actor']??''),raw?JSON.parse(raw):{});res.end(JSON.stringify(result));}catch(e){res.statusCode=400;res.end(JSON.stringify({error:e.message,matches:e.matches??undefined}));}}
 return{handler,dispatch,context,catalog,model:m};
}
