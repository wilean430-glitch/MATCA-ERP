import { supabase } from '@/lib/supabase/client';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';

export type HistoricalLiquidation = {
 closureId:string; sellerId:string; operatorId:string; recordedAt:string; recordedBy:string;
 batchId:string; attestation:string; contract:'historical-reconciliation-v1';
};
let cacheKey='';
const cache=new Map<string,HistoricalLiquidation>();
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export function parseHistoricalLiquidations(value:unknown,closures:Record<string,unknown>[]) {
 if(!Array.isArray(value)) throw Error('No pudimos comprobar las conciliaciones históricas.');
 return value.map((raw:unknown):HistoricalLiquidation=>{
  const r=raw as HistoricalLiquidation;
  const c=closures.find(c=>[c.id,c.local_id,c.remote_id].includes(r?.closureId));
  if(!c||r.contract!=='historical-reconciliation-v1'||r.sellerId!==c.seller_id||r.operatorId!==c.operator_id
   ||!uuid.test(r.closureId)||!uuid.test(r.recordedBy)||!Number.isFinite(Date.parse(r.recordedAt))
   ||typeof r.attestation!=='string'||r.attestation.trim().length<40||typeof r.batchId!=='string')
   throw Error('La conciliación recibida no corresponde a esta jornada.');
  return r;
 });
}
export async function readHistoricalLiquidations(closures:Record<string,unknown>[],localOnly=false) {
 const identity=getSyncIdentity(),key=identity.userId+':'+identity.generation;
 if(cacheKey!==key){cache.clear();cacheKey=key;}
 const ids=[...new Set(closures.map(c=>String(c.remote_id??c.id)).filter(id=>uuid.test(id)))];
 if(!localOnly&&identity.userId&&navigator.onLine&&ids.length){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
  try{
   const {data,error}=await supabase.rpc('read_historical_liquidations',{p_closure_ids:ids}).abortSignal(controller.signal);
   assertSyncIdentity(identity);
   if(error) throw Error('No se pudieron verificar las entregas históricas. Conserva la captura y vuelve a actualizar.');
   const checked=parseHistoricalLiquidations(data,closures);
   for(const id of ids)cache.delete(id);
   for(const row of checked)cache.set(row.closureId,row);
  }finally{clearTimeout(timer);}
 }
 assertSyncIdentity(identity);
 return new Map(ids.flatMap(id=>cache.has(id)?[[id,cache.get(id)!] as const]:[]));
}
