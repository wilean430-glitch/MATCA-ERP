import { offlineDb } from '@/lib/offline/db';
import { canonicalCommercialRows, isInJourneyPeriod } from '@/domain/seller-operation/journeyPeriod';
import { getSyncIdentity } from '@/lib/offline/syncIdentity';

type Row = Record<string, unknown>;
export const journeyManifestTables = [offlineDb.visits, offlineDb.sales, offlineDb.saleItems,
  offlineDb.payments, offlineDb.changes, offlineDb.changeItems, offlineDb.syncQueue, offlineDb.syncSourceRows, offlineDb.syncPullState];
const aliases = (row: Row) => [row.id, row.local_id, row.remote_id].filter(Boolean).map(String);
const id = (row: Row) => String(row.remote_id ?? row.id ?? row.local_id ?? '');
const text = (value: unknown) => value == null || value === '' ? null : String(value);
const date = (value: unknown) => value ? new Date(String(value)).toISOString() : null;
const number = (value: unknown) => {
  const result = Number(value ?? 0);
  if (!Number.isFinite(result)) throw new Error('La jornada contiene una cantidad no valida.');
  return result;
};
const active = (rows: Row[]) => canonicalCommercialRows(rows).filter(row => !row.sync_unavailable_at
  && !['anulado', 'anulada', 'anulado_por_admin'].includes(String(row.status ?? '').toLowerCase()));

export function journeyManifestDifferences(expected: Row, actual: Row) {
  const collections = ['visits', 'sales', 'saleItems', 'payments', 'changes', 'changeItems', 'movements'];
  const bag = (value: unknown) => Array.isArray(value) ? JSON.stringify(value.map(row => JSON.stringify(row)).sort()) : null;
  const differences = collections.filter(key => bag(expected[key]) !== bag(actual[key]));
  if (['contract', 'sellerId', 'operatorId', 'startedAt', 'finishedAt'].some(key => expected[key] !== actual[key])) differences.unshift('period');
  return differences;
}

export async function getJourneyManifestIssue(closure: Row) {
  if (!closure.sync_manifest || closure.daily_closure_status === 'closed') return null;
  const issue = {type:'sync' as const,code:'JOURNEY_DATA_INCOMPLETE',message:''};
  try {
    const actual = await buildJourneyManifest(closure);
    const missing = journeyManifestDifferences(closure.sync_manifest as Row, actual);
    if (!missing.length) return null;
    const labels: Record<string, string> = {period:'periodo',visits:'visitas',sales:'ventas',saleItems:'productos vendidos',
      payments:'cobros',changes:'cambios',changeItems:'productos de cambios',movements:'movimientos de inventario'};
    const expected = closure.sync_manifest as Row;
    const detail = missing.map(key => {
      if (!Array.isArray(expected[key]) || !Array.isArray(actual[key as keyof typeof actual])) return labels[key];
      const original = (expected[key] as unknown[]).length, here = (actual[key as keyof typeof actual] as unknown[]).length;
      return `${labels[key]}: la lista original tiene ${original} y este equipo tiene ${here}${original === here ? ', pero algún dato es distinto' : ''}`;
    });
    return {...issue,message:`Esta copia todavía no coincide con la jornada: ${detail.join('; ')}. Actualiza este equipo. Si la oficina también informa datos faltantes, sincroniza el celular que realizó la jornada. Tu conteo se conserva.`};
  } catch (error) {
    return {...issue,message:error instanceof Error ? error.message : 'No fue posible verificar los datos completos de la jornada. Sincroniza y revisa el celular de origen.'};
  }
}

// Natural sale/line keys survive legacy phone UUID aliases. Array multiplicity
// is retained: a duplicate payment or movement must not disappear in the seal.
export async function buildJourneyManifest(closure: Row) {
  return offlineDb.transaction('r', journeyManifestTables, async () => {
    const sellerId = String(closure.seller_id ?? '');
    const operatorId = String(closure.operator_id ?? '');
    const startedAt = String(closure.started_at ?? '');
    const finishedAt = String(closure.closed_at ?? '');
    if (!sellerId || !operatorId || !Number.isFinite(Date.parse(startedAt))
      || !Number.isFinite(Date.parse(finishedAt)) || Date.parse(startedAt) > Date.parse(finishedAt)) {
      throw new Error('Falta el periodo y operador exactos de la jornada para verificarla.');
    }
    const period = { seller_id: sellerId, started_at: startedAt, finished_at: finishedAt, status: 'completed' as const };
    const within = (value: unknown) => isInJourneyPeriod(value ? String(value) : null, period);
    const allVisits = active(await offlineDb.visits.where('seller_id').equals(sellerId).toArray());
    const operatorVisits = allVisits.filter(row => row.operator_id === operatorId);
    const allVisitIds = new Map(operatorVisits.flatMap(row => aliases(row).map(key => [key, id(row)] as const)));
    const visits = operatorVisits.filter(row => within(row.arrival_at ?? row.created_at));
    const visitIds = new Map(visits.flatMap(row => aliases(row).map(key => [key, id(row)] as const)));
    const sales = active(await offlineDb.sales.where('seller_id').equals(sellerId).toArray())
      .filter(row => visitIds.has(String(row.visit_id)) && within(row.sold_at ?? row.created_at)
        && (!row.seller_operator_id || row.seller_operator_id === operatorId));
    const saleVisits = new Map(sales.flatMap(row => aliases(row).map(key => [key, visitIds.get(String(row.visit_id))!] as const)));
    const items = active(await offlineDb.saleItems.toArray()).filter(row => saleVisits.has(String(row.sale_id)));
    const payments = active(await offlineDb.payments.where('seller_id').equals(sellerId).toArray())
      .filter(row => allVisitIds.has(String(row.visit_id)) && within(row.paid_at ?? row.created_at));
    const changes = active(await offlineDb.changes.toArray())
      .filter(row => row.seller_id === sellerId && visitIds.has(String(row.visit_id)));
    const changeIds = new Map(changes.flatMap(row => aliases(row).map(key => [key, id(row)] as const)));
    const changeItems = active(await offlineDb.changeItems.toArray()).filter(row => changeIds.has(String(row.change_id)));
    const movements = new Map<string, Row>();
    const userId = getSyncIdentity().userId;
    const latestSource = (await offlineDb.syncPullState.toArray()).filter(state => state.userId === userId
      && (sellerId === userId || state.scope.startsWith('team:1;')))
      .sort((a, b) => Date.parse(b.lastSuccessAt) - Date.parse(a.lastSuccessAt))[0];
    for (const source of await offlineDb.syncSourceRows.toArray()) {
      if (source.userId === userId && source.available && source.table === 'movements'
        && (!latestSource || source.scope === latestSource.scope)) movements.set(id(source.row), source.row);
    }
    for (const queued of await offlineDb.syncQueue.toArray()) {
      if (queued.entityName === 'inventory' && queued.tableName === 'movements' && queued.actorUserId === userId
        && queued.status !== 'synced') {
        movements.set(id(queued.payload), queued.payload);
      } else if (queued.entityName === 'inventory' && queued.tableName === 'movements'
        && queued.actorUserId === userId && !movements.has(id(queued.payload))) {
        movements.set(id(queued.payload), queued.payload);
      }
    }
    const activeMovements = [...movements.values()].filter(row => visitIds.has(String(row.visit_id)));
    return {
      contract: 'journey-v1', sellerId, operatorId, startedAt: date(startedAt), finishedAt: date(finishedAt),
      visits: visits.map(row => [id(row), text(row.store_id), text(row.status), text(row.domain_state), text(row.final_outcome), date(row.arrival_at), date(row.departure_at)]),
      sales: sales.map(row => [visitIds.get(String(row.visit_id)), text(row.store_id), text(row.sale_type ?? 'contado'),
        ['capturado', 'cobrada', ''].includes(String(row.status ?? '')) ? 'capturada' : text(row.status),
        number(row.subtotal), number(row.discount_total), number(row.total), date(row.sold_at)]),
      saleItems: items.map(row => [saleVisits.get(String(row.sale_id)), text(row.product_id), number(row.quantity), number(row.unit_price), number(row.discount_amount), number(row.subtotal)]),
      payments: payments.map(row => [allVisitIds.get(String(row.visit_id)), text(row.store_id), !row.status || row.status === 'registrado' ? 'capturado' : text(row.status), number(row.amount), date(row.paid_at), text(row.reference), text(row.payment_method_id),
        text(row.seller_payment_method), row.seller_cash_received == null ? null : number(row.seller_cash_received),
        row.seller_cash_change == null ? null : number(row.seller_cash_change)]),
      changes: changes.map(row => [id(row), visitIds.get(String(row.visit_id)), text(row.store_id), text(row.change_type)]),
      changeItems: changeItems.map(row => [changeIds.get(String(row.change_id)), text(row.product_id), text(row.direction), number(row.quantity)]),
      movements: activeMovements.map(row => [id(row), visitIds.get(String(row.visit_id)), text(row.product_id), number(row.quantity), text(row.reason), text(row.seller_id)]),
    };
  });
}
