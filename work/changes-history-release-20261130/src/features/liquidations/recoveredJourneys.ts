import {supabase} from '@/lib/supabase/client';
import {getSyncIdentity,assertSyncIdentity} from '@/lib/offline/syncIdentity';
import {parseRecoveredJourneys,recoveryMatches,type RecoveredJourney} from '@/domain/routes/recoveredJourney';
const cache=new Map<string,RecoveredJourney>();let key='';
export async function readRecoveredJourneys(operatorId?:string,requestedId?:string,localOnly=false){
 const identity=getSyncIdentity(),next=identity.userId+':'+identity.generation;
 if(key!==next){cache.clear();key=next;}
 if(!localOnly&&identity.userId&&navigator.onLine){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
  try{
   const {data,error}=await supabase.rpc('read_recovered_journeys',{p_operator:operatorId??null,p_journey:requestedId??null}).abortSignal(controller.signal);
   assertSyncIdentity(identity);
   if(error)throw Error('No se pudo comprobar la recuperación histórica. Actualiza antes de confirmar una entrega.');
   const rows=parseRecoveredJourneys(data,operatorId,requestedId);
   for(const [id,row] of cache)if((!operatorId||row.operatorId===operatorId)&&(!requestedId||recoveryMatches(row,requestedId)))cache.delete(id);
   for(const row of rows)cache.set(row.journeyId,row);
  }finally{clearTimeout(timer);}
 }
 assertSyncIdentity(identity);
 return [...cache.values()].filter(row=>(!operatorId||row.operatorId===operatorId)&&(!requestedId||recoveryMatches(row,requestedId)));
}
