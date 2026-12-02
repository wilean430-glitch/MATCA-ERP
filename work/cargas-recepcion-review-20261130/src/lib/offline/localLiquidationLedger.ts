import { offlineDb } from '@/lib/offline/db';
import { getSyncIdentity, assertSyncIdentity } from '@/lib/offline/syncIdentity';
import { adjustedLiquidationLedger } from '@/domain/routes/liquidationLedger';
export async function getLocalLiquidationLedger(closure:Record<string,unknown>,visitIds:Set<string>) {
  const identity=getSyncIdentity();
  const states=(await offlineDb.syncPullState.toArray()).filter(s=>s.userId===identity.userId
    &&(closure.seller_id===identity.userId||s.scope.startsWith('team:1;'))).sort((a,b)=>Date.parse(b.lastSuccessAt)-Date.parse(a.lastSuccessAt));
  const reviewed=(await offlineDb.routeLoads.where('seller_id').equals(String(closure.seller_id)).toArray()).filter(l=>l.operator_id===closure.operator_id
    &&Date.parse(String(l.received_at??''))<=Date.parse(String(closure.closed_at??''))
    &&(l.delivery_review as Record<string,unknown>|undefined)?.contract==='vehicle-delivery-v1');
  const latest=states[0];if(!latest){if(reviewed.length)throw new Error('Falta descargar el historial completo de cargas y recargas. Sincroniza antes de liquidar.');return null;}
  const tables:Record<string,Record<string,unknown>[]>={};
  for(const source of await offlineDb.syncSourceRows.toArray()) {
    if(source.userId!==identity.userId||source.scope!==latest.scope||!source.available)continue;
    (tables[source.table]??=[]).push(source.row);
  }
  assertSyncIdentity(identity);
  for(const load of reviewed){
    const remoteId=String(load.remote_id??load.id);
    const source=(tables.seller_loads??[]).find(row=>row.id===remoteId);
    const sourceReview=source?.delivery_review as Record<string,unknown>|undefined;
    const localReview=load.delivery_review as Record<string,unknown>;
    if(!source||sourceReview?.contract!=='vehicle-delivery-v1'||sourceReview.revision!==localReview.revision
      ||Date.parse(String(source.received_at??''))!==Date.parse(String(load.received_at??''))
      ||(source.vehicle_settlement_id??null)!==(load.vehicle_settlement_id??null)){
      throw new Error('Falta confirmar una carga o recarga en el historial de Sync. Actualiza antes de liquidar.');
    }
    const aliases=[load.id,load.local_id,load.remote_id].filter(Boolean).map(String);
    const localItems=(await offlineDb.routeLoadItems.where('seller_load_id').anyOf(aliases).toArray()).filter(i=>!i.deleted_at&&!i.sync_unavailable_at);
    const sourceItems=(tables.seller_load_items??[]).filter(i=>i.seller_load_id===remoteId&&!i.deleted_at);
    if(!localItems.length||localItems.length!==sourceItems.length||localItems.some(item=>!sourceItems.some(i=>i.product_id===item.product_id
      &&Number(i.received_quantity)===Number(item.received_quantity)))){
      throw new Error('Faltan los productos confirmados de una carga o recarga. Sincroniza antes de liquidar.');
    }
  }
  assertSyncIdentity(identity);
  return adjustedLiquidationLedger(closure,visitIds,tables);
}
