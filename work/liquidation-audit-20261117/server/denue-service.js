import {calculateRoadRoute,RouteError} from './road-routing.js';
const actions=new Set(['context','road','draft','assign','contact','customer','first-sale']);
export function createDenueHandler({request=fetch,environment=process.env}={}){
 return async function handler(req,res){
  res.setHeader('Cache-Control','private, no-store');res.setHeader('Vary','Authorization, X-Matca-Operator');
  const action=String(req.query?.action??new URL(req.url,'https://matca.local').pathname.split('/').at(-1));
  try{
   if(!actions.has(action))return res.status(404).json({error:'Apartado no disponible.'});
   const expected=action==='context'?'GET':'POST';if(req.method!==expected){res.setHeader('Allow',expected);return res.status(405).json({error:'Método no permitido.'});}
   const auth=req.headers.authorization,operator=req.headers['x-matca-operator'];
   if(typeof auth!=='string'||!/^Bearer [\w.-]{20,6000}$/.test(auth))throw new RouteError(401,'Inicia sesión para continuar.');
   if(typeof operator!=='string'||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(operator))throw new RouteError(400,'Confirma tu operador activo.');
   const base=environment.VITE_SUPABASE_URL,anon=environment.VITE_SUPABASE_ANON_KEY;
   if(!base||!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(base)||!anon)throw new RouteError(503,'El servicio no está disponible.');
   async function rpc(name,payload){const response=await request(base+'/rest/v1/rpc/'+name,{method:'POST',headers:{'Content-Type':'application/json',apikey:anon,Authorization:auth},body:JSON.stringify(payload),signal:AbortSignal.timeout(15000)});const data=await response.json();if(!response.ok){const status=data.code==='42501'?403:data.code==='PT429'?429:data.code==='PT409'?409:response.status===401?401:409;const safe=['42501','PT409','PT429','P0001','22023'].includes(data.code);throw new RouteError(status,safe?String(data.message):'No se pudo guardar. Revisa la ficha o actualiza el recorrido.');}if(data?.error)return{error:String(data.error),matches:Array.isArray(data.matches)?data.matches:[]};return data;}
   if(action==='context')return res.status(200).json(await rpc('denue_workspace',{p_operator:operator}));
   if(!String(req.headers['content-type']??'').startsWith('application/json'))throw new RouteError(415,'Se requiere JSON.');
   const raw=typeof req.body==='string'?req.body:JSON.stringify(req.body);if(!raw||Buffer.byteLength(raw)>20000)throw new RouteError(413,'La solicitud excede el límite.');let input;try{input=JSON.parse(raw);}catch{throw new RouteError(400,'Solicitud no válida.');}if(!input||Array.isArray(input)||typeof input!=='object')throw new RouteError(400,'Solicitud no válida.');
   const call=(operation,body)=>rpc('denue_action',{p_operator:operator,p_action:operation,p_input:body});
   if(action==='road'){
    const key=environment.OPENROUTESERVICE_API_KEY;if(!key)throw new RouteError(503,'El servicio de calles no está configurado. Conservamos tu selección.');
    const context=await call('road_context',input);if(context?.error)return res.status(409).json(context);
    const result=await calculateRoadRoute({stops:context.businesses.map(b=>({storeId:b.id,kind:'prospect',position:[Number(b.lat),Number(b.lon)],due:true}))},context.origin,async(url,body)=>{const r=await request(url,{method:'POST',headers:{'Content-Type':'application/json',Authorization:key},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});if(!r.ok)throw new RouteError(503,'El servicio de calles no respondió o alcanzó su límite. Conservamos tu selección.');return r.json();});
    const road={ids:result.storeIds,positions:result.segments.flatMap(s=>s.positions),meters:result.meters,seconds:result.seconds,provider:'openrouteservice',computedAt:result.computedAt,signature:[...input.ids].sort().join('|')};
    const proposal=await call('road_save',{...input,road});return res.status(proposal?.error?409:200).json(proposal);
   }
   // No browser-provided sale evidence is trusted. The database checks its own
   // sale, payment, closed visit and inventory movement records.
   if(action==='first-sale')delete input.evidence;
   const result=await call(action,input);return res.status(result?.error?409:200).json(result);
  }catch(error){const safe=error instanceof RouteError;return res.status(safe?error.status:504).json({error:safe?error.message:'No se pudo completar la operación. Tus datos guardados se conservan.'});}
 };
}
export default createDenueHandler();
