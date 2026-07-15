import type {
  RegisterRouteReceptionInput,
  RouteClosureReceptionStatus,
  RouteReceptionCreateInput,
  RouteReceptionItemCreateInput,
} from '@/domain/routes/routeReceptionTypes';
import { LocalRouteReception, LocalRouteReceptionItem, offlineDb } from '@/lib/offline/db';
import { enqueueOfflineOperation } from '@/lib/offline/sync-engine';
import { createLocalId, nowIso } from '@/lib/offline/offlineTypes';

const RECEIVED_STATUS: RouteClosureReceptionStatus = 'received';
const RECEIVED_WITH_DIFFERENCES_STATUS: RouteClosureReceptionStatus = 'received_with_discrepancies';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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

export function getLocalRouteReception(localId: string) {
  return offlineDb.routeReceptions.get(localId);
}

export function getLocalRouteReceptionByClosure(routeClosureId: string) {
  return offlineDb.routeReceptions.where('route_closure_id').equals(routeClosureId).first();
}

export function getLocalRouteReceptionsBySupervisor(supervisorId: string) {
  return offlineDb.routeReceptions.where('supervisor_id').equals(supervisorId).toArray();
}

export function getLocalRouteReceptionItems(routeReceptionId: string) {
  return offlineDb.routeReceptionItems.where('route_reception_id').equals(routeReceptionId).toArray();
}

export async function deleteLocalRouteReception(localId: string) {
  await offlineDb.transaction('rw', offlineDb.routeReceptions, offlineDb.routeReceptionItems, async () => {
    await offlineDb.routeReceptionItems.where('route_reception_id').equals(localId).delete();
    await offlineDb.routeReceptions.delete(localId);
  });
}

export async function registerLocalRouteReception(input: RegisterRouteReceptionInput) {
  validateRegisterRouteReceptionInput(input);

  const now = nowIso();
  const receptionId = createLocalId('route_reception');
  if (!isUuid(receptionId)) {
    throw new Error('No fue posible generar un identificador valido para la recepcion.');
  }

  const result = await offlineDb.transaction(
    'rw',
    offlineDb.routeClosures,
    offlineDb.routeReceptions,
    offlineDb.routeReceptionItems,
    offlineDb.syncQueue,
    async () => {
      const closure = await findRouteClosureForReception(input.route_closure_id);
      if (!closure) {
        throw new Error('No existe informacion local del cierre de ruta.');
      }

      const closureStatus = String(closure.reception_status ?? '').toLowerCase();
      if (closureStatus === RECEIVED_STATUS.toLowerCase() || closureStatus === RECEIVED_WITH_DIFFERENCES_STATUS.toLowerCase() || closure.reception_id) {
        throw new Error('Esta ruta ya fue recibida. No es posible registrarla dos veces.');
      }

      const existingReception = await offlineDb.routeReceptions.where('route_closure_id').equals(input.route_closure_id).first();
      if (existingReception) {
        throw new Error('Esta ruta ya tiene una recepcion local registrada.');
      }

      const receptionNumber = await getNextLocalReceptionNumber();
      const totalExpectedUnits = input.items.reduce((total, item) => total + item.expected_quantity, 0);
      const totalReceivedUnits = input.items.reduce((total, item) => total + item.received_quantity, 0);
      const cashDifference = input.cash_received - input.cash_expected;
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

      return { reception, items: receptionItems };
    },
  );

  return result;
}

async function findRouteClosureForReception(routeClosureId: string) {
  const direct = await offlineDb.routeClosures.get(routeClosureId);
  if (direct) return direct;

  const rows = await offlineDb.routeClosures.toArray();
  return rows.find((closure) => [closure.id, closure.local_id, closure.remote_id].some((value) => value && String(value) === routeClosureId)) ?? null;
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

  if (input.items.length === 0) {
    throw new Error('La recepcion debe incluir al menos un producto revisado.');
  }

  for (const item of input.items) {
    if (!isUuid(item.product_id)) {
      throw new Error('Uno de los productos no tiene un identificador valido.');
    }

    if (!Number.isFinite(item.expected_quantity)) {
      throw new Error('La cantidad esperada de un producto no es valida.');
    }

    if (!Number.isFinite(item.received_quantity)) {
      throw new Error('La cantidad recibida de un producto no es valida.');
    }
  }

  const totalExpectedUnits = input.items.reduce((total, item) => total + item.expected_quantity, 0);
  const totalReceivedUnits = input.items.reduce((total, item) => total + item.received_quantity, 0);
  if (!Number.isFinite(totalExpectedUnits) || !Number.isFinite(totalReceivedUnits)) {
    throw new Error('Los totales de inventario no son validos.');
  }

  if (!Number.isFinite(input.cash_expected) || input.cash_expected < 0) {
    throw new Error('El dinero esperado no es valido.');
  }

  if (!Number.isFinite(input.cash_received) || input.cash_received < 0) {
    throw new Error('El dinero recibido no es valido.');
  }
}

function isUuid(value: string) {
  return UUID_PATTERN.test(value);
}
