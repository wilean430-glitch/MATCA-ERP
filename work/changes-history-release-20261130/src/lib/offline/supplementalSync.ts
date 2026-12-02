import { offlineDb } from '@/lib/offline/db';
import { getSyncIdentity, assertSyncIdentity } from '@/lib/offline/syncIdentity';
import { parseDenueRecoverySnapshot } from '@/lib/offline/denueRecoverySnapshot';
import type { ExtraPlan } from '@/features/denue/model';

export type SupplementalSyncState = { pending: number; errors: number; contacts: number; firstSales: number };
export const emptySupplementalSync = (): SupplementalSyncState => ({pending:0,errors:0,contacts:0,firstSales:0});
type Handler = { userId:string; generation:number; flush:()=>Promise<void> };
const handlers = new Map<string,Handler>();
export function registerSupplementalSync(operatorId:string,flush:()=>Promise<void>) {
  const identity=getSyncIdentity();
  if(!identity.userId) return ()=>{};
  const key=identity.userId+':'+operatorId,handler={userId:identity.userId,generation:identity.generation,flush};
  handlers.set(key,handler);
  return ()=>{if(handlers.get(key)===handler)handlers.delete(key);};
}
export async function getSupplementalSyncState(userId:string,operatorId?:string):Promise<SupplementalSyncState> {
  const identity=getSyncIdentity(),state=emptySupplementalSync();
  if(!userId||identity.userId!==userId)return state;
  const rows=await offlineDb.recoverySnapshots.where('userId').equals(userId).toArray();
  const firstSales=new Set<string>();
  const visits=await offlineDb.visits.where('seller_id').equals(userId).toArray();
  for(const row of rows){
    if(!row.key.startsWith('denue:'))continue;
    const snapshot=parseDenueRecoverySnapshot(row,userId);
    if(!snapshot){state.errors++;continue;}
    if(operatorId&&snapshot.operatorId!==operatorId)continue;
    if(snapshot.kind==='contact'){state.contacts++;continue;}
    for(const plan of snapshot.data.plans as ExtraPlan[])for(const lead of Object.values(plan.onboardings??{})){
      if(lead.ownerId!==userId||lead.status==='trial')continue;
      const closed=visits.some(v=>v.store_id===lead.storeId&&v.operator_id===snapshot.operatorId&&!v.deleted_at
        &&v.status==='cerrada'&&v.final_outcome==='VENTA_REALIZADA');
      if(lead.pendingSync||lead.status==='sale_pending'&&closed)firstSales.add(snapshot.operatorId+':'+lead.prospectId);
    }
  }
  assertSyncIdentity(identity);
  state.firstSales=firstSales.size;state.pending=state.contacts+state.firstSales;
  return state;
}
export async function flushSupplementalSync(userId:string) {
  const identity=getSyncIdentity();
  if(identity.userId!==userId)return;
  for(const handler of handlers.values()){
    if(handler.userId!==userId||handler.generation!==identity.generation)continue;
    let timer:ReturnType<typeof setTimeout>|undefined;
    try{await Promise.race([handler.flush(),new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('Los recorridos extra aún esperan confirmación. Los datos se conservaron.')),20000);})]);}
    finally{if(timer)clearTimeout(timer);}
    assertSyncIdentity(identity);
  }
}
