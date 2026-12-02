import { offlineDb } from '@/lib/offline/db';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import { finishSellerJourney, getSellerJourneys } from '@/lib/offline/localJourneyRepository';
import { assertJourneyVisitsReady } from '@/lib/offline/journeyClosePreflight';
import { buildJourneyManifest, journeyManifestTables } from '@/lib/offline/journeyManifest';
import { saveLocalRouteClosure, saveLocalRouteClosureItem } from '@/lib/offline/localClosureRepository';
import { getLocalInventoryForSeller } from '@/lib/offline/localInventoryRepository';
import { getLocalLiquidationMoney } from '@/lib/offline/localLiquidationMoney';
import { nowIso } from '@/lib/offline/offlineTypes';
import { finalizeSellerRoute, getSellerRouteClosureDraft } from './routeClosure';

// One explicit journey, not whichever journey happens to be latest after a read.
export async function finishJourneyWithClosure(sellerId: string, journeyId: string, operatorId: string) {
  const identity = getSyncIdentity();
  if (!sellerId || identity.userId !== sellerId || !journeyId || !operatorId) {
    throw new Error('Falta confirmar la cuenta y jornada que quieres cerrar.');
  }
  const findJourney = async () => (await getSellerJourneys(sellerId)).find(row => row.id === journeyId);
  const selected = await findJourney();
  if (!selected || selected.operator_id !== operatorId) throw new Error('La jornada no corresponde a esta cuenta y operador.');
  const draft = selected.status === 'active' ? await getSellerRouteClosureDraft(sellerId, operatorId) : null;
  assertSyncIdentity(identity);
  if (draft) {
    if (draft.execution.route_id !== selected.route_id
      || Date.parse(String(draft.execution.started_at)) < Date.parse(selected.started_at)) {
      throw new Error('La ruta activa no corresponde a esta jornada. Actualiza Mi día antes de cerrarla.');
    }
    return finalizeSellerRoute(draft, 'Jornada terminada por el prospectista.', journeyId);
  }
  return offlineDb.transaction('rw', [offlineDb.sellerJourneys, offlineDb.routeClosures,
    offlineDb.routeClosureItems, offlineDb.inventory, offlineDb.products, offlineDb.operatorProducts,
    offlineDb.stores, ...journeyManifestTables], async () => {
    assertSyncIdentity(identity);
    const journey = await findJourney();
    if (!journey || journey.operator_id !== operatorId || journey.started_at !== selected.started_at) {
      throw new Error('La jornada cambió. Actualiza Mi día antes de cerrarla.');
    }
    const existing = (await offlineDb.routeClosures.toArray()).find(row => row.journey_id === journeyId && !row.deleted_at);
    if (journey.status === 'completed') {
      if (existing?.sync_manifest) return existing;
      throw new Error('Esta jornada anterior requiere revisión. No se creó un cierre con datos actuales.');
    }
    if (existing) throw new Error('La jornada ya tiene un cierre pendiente de revisión. No se reemplazó.');
    await assertJourneyVisitsReady(journey, operatorId);
    const closedAt = nowIso();
    const period = { seller_id: sellerId, operator_id: operatorId,
      started_at: journey.started_at, closed_at: closedAt };
    const manifest = await buildJourneyManifest(period);
    if (manifest.visits.some(visit => !['cerrada', 'completada'].includes(String(visit[2])) || visit[3] !== 'FINALIZADA')) {
      throw new Error('Termina las visitas abiertas antes de cerrar. Tus datos siguen guardados.');
    }
    const manifestIds = new Set(manifest.visits.map(visit => String(visit[0])));
    const visitIds = new Set((await offlineDb.visits.where('seller_id').equals(sellerId).toArray())
      .filter(row => [row.id,row.local_id,row.remote_id].some(id => id && manifestIds.has(String(id))))
      .flatMap(row => [row.id,row.local_id,row.remote_id].filter(Boolean).map(String)));
    const money = await getLocalLiquidationMoney(sellerId, visitIds,
      { ...journey, finished_at: closedAt, status: 'completed' }, operatorId);
    const inventory = await getLocalInventoryForSeller(sellerId, operatorId, false);
    const stockProducts = new Set(inventory.map(row => String(row.product_id)));
    const operatedProducts = [...manifest.saleItems.map(item => item[1]), ...manifest.changeItems.map(item => item[1])];
    if (operatedProducts.some(product => !product || !stockProducts.has(String(product)))) {
      throw new Error('Falta confirmar el inventario de los productos de esta jornada. Sincroniza antes de cerrar; no se asumió que quedaban cero piezas.');
    }
    if (inventory.some(row => !Number.isSafeInteger(Number(row.quantity)) || Number(row.quantity) < 0)) {
      throw new Error('El inventario de esta jornada necesita revisión. No se cerró ni se cambiaron cantidades.');
    }
    assertSyncIdentity(identity);
    const closure = await saveLocalRouteClosure({ ...period, journey_id: journeyId,
      route_id: journey.route_id ?? null, route_plan_id: null, route_execution_id: null, seller_load_id: null,
      status: 'closed', submitted_at: closedAt, created_at: closedAt, updated_at: closedAt,
      observations: 'Jornada sin ejecución fija. Pendiente de revisión y conteo físico.',
      assigned_stores: new Set(manifest.visits.map(visit => visit[1])).size,
      visited_stores: new Set(manifest.visits.map(visit => visit[1])).size, pending_stores: 0,
      sales_count: money.sales.length, total_sold: money.money.salesAmount,
      total_collected: money.money.registeredPayments,
      pieces_sold: manifest.saleItems.reduce((total, item) => total + Number(item[2]), 0), sync_manifest: manifest });
    for (const item of inventory) {
      await saveLocalRouteClosureItem({ route_closure_id: closure.id, product_id: item.product_id,
        quantity: Number(item.quantity), expected_quantity: Number(item.quantity), counted_quantity: null,
        created_at: closedAt, updated_at: closedAt });
    }
    await finishSellerJourney(sellerId, closedAt, journeyId);
    assertSyncIdentity(identity);
    return closure;
  });
}
