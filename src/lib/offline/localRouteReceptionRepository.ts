import {getSyncIdentity,assertSyncIdentity} from '@/lib/offline/syncIdentity';
import type {
  RegisterRouteReceptionInput,
  RouteClosureReceptionStatus,
  RouteReceptionCreateInput,
  RouteReceptionItemCreateInput,
} from '@/domain/routes/routeReceptionTypes';
import { LocalRouteClosure, LocalRouteReception, LocalRouteReceptionItem, offlineDb } from '@/lib/offline/db';
import { enqueueOfflineOperation } from '@/lib/offline/sync-engine';
import { createLocalId, nowIso } from '@/lib/offline/offlineTypes';
import { saveLocalRouteClosure } from '@/lib/offline/localClosureRepository';
import { liquidationCashDifference } from '@/domain/routes/liquidationMoney';
import { getLocalLiquidationInventory } from '@/lib/offline/localLiquidationInventory';
import { validateLiquidationCounts } from '@/domain/routes/liquidationInventory';

const RECEIVED_STATUS: RouteClosureReceptionStatus = 'received';
const RECEIVED_WITH_DIFFERENCES_STATUS: RouteClosureReceptionStatus = 'received_with_discrepancies';
const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export async function registerAndCloseLocalRouteReception(input: RegisterRouteReceptionInput, close: Record<string, unknown>) {
  const identity=getSyncIdentity();
  if(identity.userId!==input.supervisor_id)throw new Error('La cuenta cambió. Vuelve a abrir la liquidación.');
  if (close.id !== input.route_closure_id || close.daily_closure_closed_by !== input.supervisor_id
    || close.daily_closure_received_cash !== input.cash_received || close.daily_closure_status !== 'closed') {
    throw new Error('La recepcion no coincide con el cierre financiero.');
  }
  return offlineDb.transaction('rw', [offlineDb.routeClosures, offlineDb.routeExecutions,
    offlineDb.routeReceptions, offlineDb.routeReceptionItems, offlineDb.syncQueue,
    offlineDb.routeClosureItems, offlineDb.routeLoads, offlineDb.routeLoadItems], async () => {
    const existing = await findRouteClosureForReception(input.route_closure_id);
    if (existing?.daily_closure_status === 'closed') {
      if (Number(existing.daily_closure_received_cash) !== input.cash_received) throw new Error('La liquidacion ya fue cerrada con otro importe.');
      return registerLocalRouteReception(input);
    }
    if (!existing) throw new Error('Falta descargar el cierre de ruta.');
    validateLiquidationCounts(await getLocalLiquidationInventory(existing), input.items);
    const snapshot = close.daily_closure_snapshot as {
      inventoryContract?: string; receivedCash?: number;
      money?: { expectedCash: number; receivedCash: number; difference: number };
      merchandise?: { finalStock: Array<{ productId: string; quantity: number }>;
        expectedFinalStock: Array<{ productId: string; quantity: number }>;
        differences: Array<{ type: string; productId: string; quantityDifference: number }> };
      differences?: Array<{ type: string; productId?: string; quantityDifference?: number; amountDifference?: number }>;
      totals?: { inventoryDifferenceUnits: number };
      justification?: unknown;
    } | undefined;
    const counted = snapshot?.merchandise?.finalStock;
    if (!snapshot || !['physical-count-v2', 'physical-count-v3'].includes(String(snapshot.inventoryContract)) || !Array.isArray(counted)
      || counted.length !== input.items.length || new Set(counted.map(row => row.productId)).size !== counted.length
      || input.items.some(item => !counted.some(row => row.productId === item.product_id && row.quantity === item.received_quantity))
      || snapshot.receivedCash !== input.cash_received || snapshot.money?.expectedCash !== input.cash_expected
      || snapshot.money?.receivedCash !== input.cash_received
      || snapshot.money?.difference !== liquidationCashDifference(input.cash_expected, input.cash_received)) {
      throw new Error('El conteo o el dinero del resumen no coincide con el comprobante. Revisa antes de cerrar.');
    }
    const expected = snapshot.merchandise?.expectedFinalStock;
    if (!Array.isArray(expected)) throw new Error('Falta la existencia esperada del resumen.');
    validateLiquidationCounts(expected, input.items);
    const inventoryDifferences = snapshot.differences?.filter(row => row.type === 'inventory');
    const cashDifferences = snapshot.differences?.filter(row => row.type === 'cash');
    const actualDifferences = input.items.filter(row => row.received_quantity !== row.expected_quantity);
    const cashDifference = liquidationCashDifference(input.cash_expected, input.cash_received);
    if (!inventoryDifferences || inventoryDifferences.length !== actualDifferences.length
      || new Set(inventoryDifferences.map(row => row.productId)).size !== inventoryDifferences.length
      || actualDifferences.some(item => !inventoryDifferences.some(row => row.productId === item.product_id
        && row.quantityDifference === item.received_quantity - item.expected_quantity))
      || JSON.stringify(snapshot.merchandise?.differences) !== JSON.stringify(inventoryDifferences)
      || snapshot.totals?.inventoryDifferenceUnits !== actualDifferences.reduce((sum, row) => sum + Math.abs(row.received_quantity - row.expected_quantity), 0)
      || !cashDifferences || cashDifferences.length !== (cashDifference === 0 ? 0 : 1)
      || (cashDifference !== 0 && cashDifferences[0].amountDifference !== cashDifference)
      || JSON.stringify(snapshot.justification) !== JSON.stringify(close.daily_closure_justification)) {
      throw new Error('Las diferencias del resumen no coinciden con el conteo o el efectivo recibido.');
    }
    const received = await registerLocalRouteReception(input);
    await saveLocalRouteClosure({ ...close, reception_id: received.reception.id,
      reception_status: received.reception.has_discrepancies ? 'received_with_discrepancies' : 'received' });
    assertSyncIdentity(identity);
    return received;
  });
}

export async function saveLocalRouteReception(payload: RouteReceptionCreateInput) {
  const localId = payload.id ?? createLocalId('route_reception');
  const now = nowIso();
  const existing = await offlineDb.routeReceptions.get(localId);
  const record: LocalRouteReception = {
    ...(existing ?? {}),
    ...payload,
    id: localId,
    local_id: localId,
    remote_id: existing?.remote_id ?? null,
    sync_status: existing?.sync_status ?? 'pending',
    created_at: payload.created_at ?? String(existing?.created_at ?? now),
    updated_at: payload.updated_at ?? now,
    created_offline_at: existing?.created_offline_at ?? now,
    updated_offline_at: now,
  };

  await offlineDb.routeReceptions.put(record);
  return record;
}

export async function saveLocalRouteReceptionItem(payload: RouteReceptionItemCreateInput) {
  const localId = payload.id ?? createLocalId('route_reception_item');
  const now = nowIso();
  const existing = await offlineDb.routeReceptionItems.get(localId);
  const record: LocalRouteReceptionItem = {
    ...(existing ?? {}),
    ...payload,
    id: localId,
    local_id: localId,
    remote_id: existing?.remote_id ?? null,
    sync_status: existing?.sync_status ?? 'pending',
    created_offline_at: existing?.created_offline_at ?? now,
    updated_offline_at: now,
  };

  await offlineDb.routeReceptionItems.put(record);
  return record;
}

export async function getLocalRouteReception(localId: string) {
  const row = await offlineDb.routeReceptions.get(localId);
  return row && !row.sync_unavailable_at ? row : undefined;
}

export async function getLocalRouteReceptionByClosure(routeClosureId: string) {
  return (await offlineDb.routeReceptions.where('route_closure_id').equals(routeClosureId).toArray()).find(row => !row.sync_unavailable_at);
}

export async function getLocalRouteReceptionsBySupervisor(supervisorId: string) {
  return (await offlineDb.routeReceptions.where('supervisor_id').equals(supervisorId).toArray()).filter(row => !row.sync_unavailable_at);
}

export async function getLocalRouteReceptionItems(routeReceptionId: string) {
  return (await offlineDb.routeReceptionItems.where('route_reception_id').equals(routeReceptionId).toArray()).filter(row => !row.sync_unavailable_at);
}

export async function deleteLocalRouteReception(localId: string) {
  await offlineDb.transaction('rw', offlineDb.routeReceptions, offlineDb.routeReceptionItems, async () => {
    await offlineDb.routeReceptionItems.where('route_reception_id').equals(localId).delete();
    await offlineDb.routeReceptions.delete(localId);
  });
}

export async function registerLocalRouteReception(input: RegisterRouteReceptionInput) {
  const identity=getSyncIdentity();
  if(identity.userId!==input.supervisor_id)throw new Error('La cuenta cambió. Vuelve a abrir la liquidación.');
  validateRegisterRouteReceptionInput(input);

  const now = nowIso();
  const receptionId = createLocalId('route_reception');
  if (!isUuid(receptionId)) {
    throw new Error('No fue posible generar un identificador valido para la recepcion.');
  }

  const result = await offlineDb.transaction(
    'rw',
    [offlineDb.routeClosures,
    offlineDb.routeExecutions,
    offlineDb.routeReceptions,
    offlineDb.routeReceptionItems,
    offlineDb.syncQueue],
    async () => {
      const closure = await findRouteClosureForReception(input.route_closure_id);
      if (!closure) {
        throw new Error('No existe informacion local del cierre de ruta.');
      }

      const closureStatus = String(closure.reception_status ?? '').toLowerCase();
      const closureIds = [...new Set([input.route_closure_id, closure.local_id, closure.id, closure.remote_id].filter(Boolean).map(String))];
      const existingReceptionByClosure = await offlineDb.routeReceptions.where('route_closure_id').anyOf(closureIds).first();
      const existingReceptionById = closure.reception_id ? await offlineDb.routeReceptions.get(String(closure.reception_id)) : null;
      const existingReception = existingReceptionByClosure ?? existingReceptionById ?? null;
      if (existingReception) {
        const receptionIds = [...new Set([existingReception.local_id, existingReception.id, existingReception.remote_id].filter(Boolean).map(String))];
        const existingItems = await offlineDb.routeReceptionItems.where('route_reception_id').anyOf(receptionIds).toArray();
        if (Number(existingReception.cash_expected) !== input.cash_expected || Number(existingReception.cash_received) !== input.cash_received
          || String(existingReception.notes ?? '').trim() !== input.notes.trim()
          || receptionItemsSignature(existingItems) !== receptionItemsSignature(input.items)) {
          throw new Error('Esta liquidacion ya tiene una recepcion con otros datos. Se conservo la recepcion anterior; sincroniza y revisa las diferencias antes de continuar.');
        }
        return { reception: existingReception, items: existingItems };
      }

      if (closure.reception_id || closureStatus === RECEIVED_STATUS || closureStatus === RECEIVED_WITH_DIFFERENCES_STATUS) {
        throw new Error('La jornada ya figura como recibida, pero falta descargar su comprobante en este equipo. Sincroniza antes de continuar; no se creo otra recepcion.');
      }

      const receptionNumber = await getNextLocalReceptionNumber();
      const totalExpectedUnits = input.items.reduce((total, item) => total + item.expected_quantity, 0);
      const totalReceivedUnits = input.items.reduce((total, item) => total + item.received_quantity, 0);
      const cashDifference = liquidationCashDifference(input.cash_expected, input.cash_received);
      const hasDiscrepancies = cashDifference !== 0 || input.items.some((item) => item.received_quantity !== item.expected_quantity);
      const receptionStatus = hasDiscrepancies ? RECEIVED_WITH_DIFFERENCES_STATUS : RECEIVED_STATUS;

      const reception: LocalRouteReception = {
        id: receptionId,
        local_id: receptionId,
        remote_id: null,
        reception_number: receptionNumber,
        route_closure_id: input.route_closure_id,
        supervisor_id: input.supervisor_id,
        received_by: input.supervisor_id,
        received_at: now,
        total_expected_units: totalExpectedUnits,
        total_received_units: totalReceivedUnits,
        cash_expected: input.cash_expected,
        cash_received: input.cash_received,
        cash_difference: cashDifference,
        has_discrepancies: hasDiscrepancies,
        notes: input.notes,
        created_at: now,
        updated_at: now,
        sync_status: 'pending',
        created_offline_at: now,
        updated_offline_at: now,
      };

      const receptionItems: LocalRouteReceptionItem[] = input.items.map((item) => {
        const itemId = createLocalId('route_reception_item');
        if (!isUuid(itemId)) {
          throw new Error('No fue posible generar un identificador valido para un producto recibido.');
        }

        return {
          id: itemId,
          local_id: itemId,
          remote_id: null,
          route_reception_id: receptionId,
          product_id: item.product_id,
          expected_quantity: item.expected_quantity,
          received_quantity: item.received_quantity,
          discrepancy_quantity: item.received_quantity - item.expected_quantity,
          discrepancy_reason: item.discrepancy_reason ?? null,
          sync_status: 'pending',
          created_offline_at: now,
          updated_offline_at: now,
        };
      });

      await offlineDb.routeReceptions.add(reception);
      await offlineDb.routeReceptionItems.bulkAdd(receptionItems);
      await offlineDb.routeClosures.put({
        ...closure,
        reception_id: receptionId,
        reception_status: receptionStatus,
        received_at: now,
        received_by: input.supervisor_id,
        updated_at: now,
        updated_offline_at: now,
      });

      await enqueueOfflineOperation({
        localId: reception.local_id,
        entityName: 'route_reception',
        tableName: 'route_receptions',
        operation: 'upsert',
        payload: reception,
      });

      for (const item of receptionItems) {
        await enqueueOfflineOperation({
          localId: item.local_id,
          entityName: 'route_reception_item',
          tableName: 'route_reception_items',
          operation: 'upsert',
          payload: item,
        });
      }

      assertSyncIdentity(identity);
      return { reception, items: receptionItems };
    },
  );

  return result;
}

async function findRouteClosureForReception(routeClosureId: string) {
  const direct = await offlineDb.routeClosures.get(routeClosureId);
  if (direct) return direct;

  const rows = await offlineDb.routeClosures.toArray();
  const existing = rows.find((closure) => [closure.id, closure.local_id, closure.remote_id].some((value) => value && String(value) === routeClosureId));
  if (existing) return existing;

  const executions = await offlineDb.routeExecutions.toArray();
  const execution = executions.find((current) =>
    String(current.status ?? '').toLowerCase() === 'completed' &&
    [current.id, current.local_id, current.remote_id].some((value) => value && String(value) === routeClosureId),
  );
  if (!execution) return null;

  const now = nowIso();
  const completedAt = typeof execution.completed_at === 'string' && execution.completed_at ? execution.completed_at : now;
  const closure: LocalRouteClosure = {
    id: routeClosureId,
    local_id: routeClosureId,
    remote_id: null,
    route_id: String(execution.route_id ?? ''),
    route_execution_id: String(execution.id ?? execution.local_id ?? routeClosureId),
    seller_load_id: typeof execution.seller_load_id === 'string' ? execution.seller_load_id : null,
    seller_id: String(execution.seller_id ?? ''),
    operator_id: typeof execution.operator_id === 'string' ? execution.operator_id : null,
    status: 'closed',
    reception_status: 'pending',
    closed_at: completedAt,
    created_at: completedAt,
    updated_at: now,
    sync_status: 'pending' as const,
    created_offline_at: now,
    updated_offline_at: now,
  };

  await offlineDb.routeClosures.put(closure);
  await enqueueOfflineOperation({
    localId: closure.local_id,
    entityName: 'route_closure',
    tableName: 'route_closures',
    operation: 'upsert',
    payload: closure,
  });

  return closure;
}

async function getNextLocalReceptionNumber() {
  const receptions = await offlineDb.routeReceptions.toArray();
  const maxNumber = receptions.reduce((max, reception) => {
    const match = String(reception.reception_number ?? '').match(/^REC-(\d{6})$/);
    if (!match) return max;
    return Math.max(max, Number(match[1]));
  }, 0);

  const nextNumber = `REC-${String(maxNumber + 1).padStart(6, '0')}`;
  const exists = receptions.some((reception) => reception.reception_number === nextNumber);
  if (exists) {
    throw new Error('No fue posible generar un numero unico de recepcion.');
  }

  return nextNumber;
}

function validateRegisterRouteReceptionInput(input: RegisterRouteReceptionInput) {
  if (!isUuid(input.route_closure_id)) {
    throw new Error('El cierre de ruta no tiene un identificador valido.');
  }

  if (!isUuid(input.supervisor_id)) {
    throw new Error('El supervisor no tiene un identificador valido.');
  }

  if (!input.supervisor_roles.some((role) => role === 'Administrador' || role === 'Supervisor')) {
    throw new Error('Solo Administrador o Supervisor pueden registrar una recepcion.');
  }


  const productIds = new Set<string>();
  for (const item of input.items) {
    if (!isUuid(item.product_id)) {
      throw new Error('Uno de los productos no tiene un identificador valido.');
    }
    if (productIds.has(item.product_id)) throw new Error('Un producto esta repetido en la recepcion.');
    productIds.add(item.product_id);

    if (!Number.isSafeInteger(item.expected_quantity) || item.expected_quantity < 0) {
      throw new Error('La cantidad esperada de un producto no es valida.');
    }

    if (!Number.isSafeInteger(item.received_quantity) || item.received_quantity < 0) {
      throw new Error('La cantidad recibida de un producto no es valida.');
    }
  }

  const totalExpectedUnits = input.items.reduce((total, item) => total + item.expected_quantity, 0);
  const totalReceivedUnits = input.items.reduce((total, item) => total + item.received_quantity, 0);
  if (!Number.isSafeInteger(totalExpectedUnits) || !Number.isSafeInteger(totalReceivedUnits)) {
    throw new Error('Los totales de inventario no son validos.');
  }

  if (!Number.isFinite(input.cash_expected) || input.cash_expected < 0) {
    throw new Error('El dinero esperado no es valido.');
  }

  if (!Number.isFinite(input.cash_received) || input.cash_received < 0) {
    throw new Error('El dinero recibido no es valido.');
  }
  liquidationCashDifference(input.cash_expected, input.cash_received);
}

function receptionItemsSignature(items: RegisterRouteReceptionInput['items']) {
  return JSON.stringify(items.map(item => [item.product_id, Number(item.expected_quantity), Number(item.received_quantity),
    String(item.discrepancy_reason ?? '').trim()]).sort((left, right) => String(left[0]).localeCompare(String(right[0]))));
}

function isUuid(value: string) {
  return UUID_PATTERN.test(value);
}
