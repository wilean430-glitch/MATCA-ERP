import { offlineDb } from '@/lib/offline/db';
import { createLocalId, nowIso } from '@/lib/offline/offlineTypes';
import { enqueueOfflineOperation } from '@/lib/offline/sync-engine';

export async function saveLocalRouteClosure(payload: Record<string, unknown>) {
  return offlineDb.transaction('rw', offlineDb.routeClosures, offlineDb.syncQueue, async () => {
  const matchedClosure = await findExistingRouteClosure(payload);
  const localId = String(matchedClosure?.local_id ?? matchedClosure?.id ?? payload.local_id ?? payload.id ?? createLocalId('route_closure'));
  const now = nowIso();
  const existing = (await offlineDb.routeClosures.get(localId)) ?? matchedClosure;
  if (existing?.daily_closure_status === 'closed') {
    const metadata = new Set(['id','local_id','remote_id','sync_status','sync_error','updated_at','updated_offline_at','server_updated_at']);
    if (Object.entries(payload).some(([key,value]) => !metadata.has(key) && JSON.stringify(value) !== JSON.stringify(existing[key]))) {
      throw new Error('La liquidacion ya esta cerrada. Se conservo el comprobante original sin modificarlo.');
    }
    return existing;
  }
  for (const field of ['journey_id','route_execution_id']) {
    if (existing?.[field] && payload[field] && existing[field] !== payload[field]) {
      throw new Error('Esta jornada o ejecucion ya tiene otro cierre. Revisa el cierre original antes de continuar.');
    }
  }
  const syncPayload = { ...(existing ?? {}), ...payload, id: localId };
  const record = {
    ...(existing ?? {}),
    ...payload,
    id: localId,
    local_id: localId,
    remote_id: existing?.remote_id ?? null,
    sync_status: 'pending' as const,
    created_offline_at: String(payload.created_at ?? now),
    updated_offline_at: now,
  };

  await offlineDb.routeClosures.put(record);
  await enqueueOfflineOperation({
    localId,
    entityName: 'route_closure',
    tableName: 'route_closures',
    operation: existing ? 'update' : 'insert',
    payload: syncPayload,
  });

  return record;
  });
}

export async function saveLocalRouteClosureItem(payload: Record<string, unknown>) {
  return offlineDb.transaction('rw', offlineDb.routeClosures, offlineDb.routeClosureItems, offlineDb.syncQueue, async () => {
  const closureId=String(payload.route_closure_id ?? '');
  const parent=(await offlineDb.routeClosures.toArray()).find(row => [row.id,row.local_id,row.remote_id].includes(closureId));
  if (parent?.daily_closure_status === 'closed') throw new Error('Los productos del cierre confirmado no pueden modificarse.');
  const matchedItem = await findExistingRouteClosureItem(payload);
  const localId = String(matchedItem?.local_id ?? matchedItem?.id ?? payload.local_id ?? payload.id ?? createLocalId('route_closure_item'));
  const now = nowIso();
  const existing = (await offlineDb.routeClosureItems.get(localId)) ?? matchedItem;
  const syncPayload = { ...(existing ?? {}), ...payload, id: localId };
  const record = {
    ...(existing ?? {}),
    ...payload,
    id: localId,
    local_id: localId,
    remote_id: existing?.remote_id ?? null,
    sync_status: 'pending' as const,
    created_offline_at: String(payload.created_at ?? now),
    updated_offline_at: now,
  };

  await offlineDb.routeClosureItems.put(record);
  await enqueueOfflineOperation({
    localId,
    entityName: 'route_closure_item',
    tableName: 'route_closure_items',
    operation: existing ? 'update' : 'insert',
    payload: syncPayload,
  });

  return record;
  });
}

async function findExistingRouteClosure(payload: Record<string, unknown>) {
  const requestedId = readString(payload, ['local_id', 'id']);
  if (requestedId) {
    const direct = await offlineDb.routeClosures.get(requestedId);
    if (direct) return direct;
  }
  const executionId = readString(payload, ['route_execution_id']);
  const journeyId = readString(payload, ['journey_id']);
  const routeId = readString(payload, ['route_id', 'route_plan_id']);
  const sellerId = readString(payload, ['seller_id']);
  const operatorId = readString(payload, ['operator_id']);
  const closedDate = readString(payload, ['closed_at', 'created_at']).slice(0, 10);

  const rows = await offlineDb.routeClosures.toArray();
  return rows.find((closure) => {
    if (journeyId && readString(closure, ['journey_id']) === journeyId) return true;
    if (executionId) return readString(closure, ['route_execution_id']) === executionId;
    if (journeyId && readString(closure, ['journey_id']) !== journeyId) return false;
    if (!routeId || !sellerId) return false;

    const sameRoute = readString(closure, ['route_id', 'route_plan_id']) === routeId;
    const sameSeller = readString(closure, ['seller_id']) === sellerId;
    const closureOperatorId = readString(closure, ['operator_id']);
    const sameOperator = !operatorId || !closureOperatorId || closureOperatorId === operatorId;
    const sameDate = !closedDate || readString(closure, ['closed_at', 'created_at']).slice(0, 10) === closedDate;
    return sameRoute && sameSeller && sameOperator && sameDate;
  }) ?? null;
}

async function findExistingRouteClosureItem(payload: Record<string, unknown>) {
  const requestedId = readString(payload, ['local_id', 'id']);
  if (requestedId) {
    const direct = await offlineDb.routeClosureItems.get(requestedId);
    if (direct) return direct;
  }
  const closureId = readString(payload, ['route_closure_id']);
  const productId = readString(payload, ['product_id']);
  if (!closureId || !productId) return null;

  const rows = await offlineDb.routeClosureItems.where('route_closure_id').equals(closureId).toArray();
  return rows.find((item) => readString(item, ['product_id']) === productId) ?? null;
}

function readString(record: Record<string, unknown> | null | undefined, keys: string[]) {
  if (!record) return '';
  for (const key of keys) {
    const value = record[key];
    if (value !== null && value !== undefined && String(value).trim()) return String(value);
  }
  return '';
}
