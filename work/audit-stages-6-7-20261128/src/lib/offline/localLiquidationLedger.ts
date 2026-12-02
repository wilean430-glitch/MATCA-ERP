import { offlineDb } from '@/lib/offline/db';
import { getSyncIdentity, assertSyncIdentity } from '@/lib/offline/syncIdentity';
import { adjustedLiquidationLedger } from '@/domain/routes/liquidationLedger';
export async function getLocalLiquidationLedger(closure:Record<string,unknown>,visitIds:Set<string>) {
  const identity=getSyncIdentity();
  const states=(await offlineDb.syncPullState.toArray()).filter(s=>s.userId===identity.userId
    &&(closure.seller_id===identity.userId||s.scope.startsWith('team:1;'))).sort((a,b)=>Date.parse(b.lastSuccessAt)-Date.parse(a.lastSuccessAt));
  const latest=states[0];if(!latest)return null;
  const tables:Record<string,Record<string,unknown>[]>={};
  for(const source of await offlineDb.syncSourceRows.toArray()) {
    if(source.userId!==identity.userId||source.scope!==latest.scope||!source.available)continue;
    (tables[source.table]??=[]).push(source.row);
  }
  assertSyncIdentity(identity);
  return adjustedLiquidationLedger(closure,visitIds,tables);
}
