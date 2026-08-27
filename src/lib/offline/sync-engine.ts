import { offlineDb } from '@/lib/offline/db';
import { nowIso, SyncOperation, SyncQueueRecord } from '@/lib/offline/offlineTypes';
import type { Table } from 'dexie';

const entityLocalTables: Record<string, string> = {
  product: 'products',
  prospect: 'prospects',
  prospect_followup: 'prospectFollowups',
  visit: 'visits',
  sale: 'sales',
  sale_item: 'saleItems',
  payment: 'payments',
  change: 'changes',
  change_item: 'changeItems',
  inventory: 'inventory',
  route_load: 'routeLoads',
  route_load_item: 'routeLoadItems',
  route_execution: 'routeExecutions',
  route_closure: 'routeClosures',
  route_closure_item: 'routeClosureItems',
  route_reception: 'routeReceptions',
  route_reception_item: 'routeReceptionItems',
  smart_production_order: 'smartProductionOrders',
  smart_production_order_item: 'smartProductionOrderItems',
  route_load_proposal: 'routeLoadProposals',
  route_load_proposal_item: 'routeLoadProposalItems',
  operator: 'operators',
  user_operator_membership: 'userOperatorMemberships',
  operator_product: 'operatorProducts',
  operator_inventory_movement: 'operatorInventoryMovements',
  operator_inventory_transfer: 'operatorInventoryTransfers',
  commercial_agreement: 'commercialAgreements',
  settlement: 'settlements',
  settlement_item: 'settlementItems',
};

const childEntityDependencies: Record<string, Array<{ entityName: string; field: string }>> = {
  prospect: [{ entityName: 'prospect_followup', field: 'prospect_id' }],
  route_execution: [{ entityName: 'route_closure', field: 'route_execution_id' }],
  visit: [
    { entityName: 'sale', field: 'visit_id' },
    { entityName: 'payment', field: 'visit_id' },
    { entityName: 'change', field: 'visit_id' },
    { entityName: 'inventory', field: 'visit_id' },
  ],
  sale: [{ entityName: 'sale_item', field: 'sale_id' }],
  change: [{ entityName: 'change_item', field: 'change_id' }],
  route_load: [{ entityName: 'route_load_item', field: 'seller_load_id' }],
  route_closure: [
    { entityName: 'route_closure_item', field: 'route_closure_id' },
    { entityName: 'route_reception', field: 'route_closure_id' },
  ],
  route_reception: [{ entityName: 'route_reception_item', field: 'route_reception_id' }],
  smart_production_order: [
    { entityName: 'smart_production_order_item', field: 'production_order_id' },
    { entityName: 'route_load_proposal', field: 'production_order_id' },
  ],
  route_load_proposal: [{ entityName: 'route_load_proposal_item', field: 'proposal_id' }],
  operator_inventory_transfer: [
    { entityName: 'operator_inventory_movement', field: 'reference_id' },
  ],
  settlement: [{ entityName: 'settlement_item', field: 'settlement_id' }],
};

const postgresErrorLabels: Record<string, string> = {
  '23505': 'Duplicado',
  '23503': 'Dependencia faltante',
  '23514': 'Violacion de regla de negocio',
  '23502': 'Campo obligatorio',
  '22P02': 'Formato invalido',
};

const permanentErrorCodes = new Set(['23505', '23503', '23514', '23502', '22P02']);

export async function enqueueOfflineOperation(item: {
  localId: string;
  entityName: string;
  tableName: string;
  operation: SyncOperation;
  payload: Record<string, unknown>;
}) {
  const now = nowIso();
  const payload = await getCurrentLocalPayload(item.entityName, item.localId, item.payload);
  const existing = (await offlineDb.syncQueue.where('localId').equals(item.localId).toArray()).find(
    (record) => record.entityName === item.entityName && record.status !== 'synced',
  );

  if (existing?.id && (existing.status === 'syncing' || existing.status === 'waiting_for_dependency')) {
    await offlineDb.syncQueue.update(existing.id, {
      payload,
      updatedAt: now,
    });
    return existing.id;
  }

  if (existing?.id) {
    await offlineDb.syncQueue.update(existing.id, {
      ...item,
      payload,
      status: 'pending',
      errorMessage: null,
      updatedAt: now,
    });

    return existing.id;
  }

  return offlineDb.syncQueue.add({
    ...item,
    payload,
    status: 'pending',
    retryCount: 0,
    errorMessage: null,
    createdAt: now,
    updatedAt: now,
  });
}

export async function getPendingSyncCount() {
  return offlineDb.syncQueue.where('status').anyOf(['pending', 'syncing', 'waiting_for_dependency', 'error']).count();
}

export async function getSyncQueueSnapshot() {
  return offlineDb.syncQueue.orderBy('createdAt').toArray();
}

export async function getSyncQueueStats() {
  const records = await getSyncQueueSnapshot();
  return {
    pending: records.filter((record) => record.status === 'pending' || record.status === 'syncing' || record.status === 'waiting_for_dependency').length,
    synced: records.filter((record) => record.status === 'synced').length,
    errors: records.filter((record) => record.status === 'error').length,
    lastSyncAt: records
      .filter((record) => record.status === 'synced')
      .map((record) => record.updatedAt)
      .sort()
      .at(-1) ?? null,
    records,
  };
}

export function getLocalTableByEntity(entityName: string) {
  const tableName = entityLocalTables[entityName];
  if (!tableName) return null;

  return offlineDb.table(tableName);
}

export function classifySyncError(error: unknown) {
  const source = normalizeErrorSource(error);
  const code = getStringValue(source.code) ?? extractPart(source.raw, 'code');
  const message = getStringValue(source.message) ?? source.raw;
  const details = getStringValue(source.details) ?? extractPart(source.raw, 'details');
  const hint = getStringValue(source.hint) ?? extractPart(source.raw, 'hint');
  const endpoint = getStringValue(source.endpoint) ?? extractPart(source.raw, 'endpoint');
  const retryable = isRetryableSyncError({ code, message });

  return {
    code: code ?? null,
    label: code ? postgresErrorLabels[code] ?? 'Error desconocido' : retryable ? 'Error temporal' : 'Error desconocido',
    message: message || 'Error de sincronizacion',
    details: details ?? null,
    hint: hint ?? null,
    endpoint: endpoint ?? null,
    retryable,
    permanent: code ? permanentErrorCodes.has(code) : !retryable,
  };
}

export async function retrySyncRecord(record: SyncQueueRecord) {
  if (!record.id) return;

  const payload = await getCurrentLocalPayload(record.entityName, record.localId, record.payload);
  await offlineDb.syncQueue.update(record.id, {
    payload,
    status: 'pending',
    errorMessage: null,
    updatedAt: nowIso(),
  });
}

export async function discardSyncRecord(record: SyncQueueRecord) {
  if (!record.id) return;

  await offlineDb.transaction('rw', offlineDb.tables, async () => {
    await discardRecordTree(record, new Set<string>());
  });
}

async function getCurrentLocalPayload(entityName: string, localId: string, fallback: Record<string, unknown>) {
  const table = getLocalTableByEntity(entityName);
  if (!table) return fallback;

  const candidates = [localId, fallback.local_id, fallback.id, fallback.remote_id].filter(Boolean).map(String);
  for (const candidate of [...new Set(candidates)]) {
    const localRecord = (await table.get(candidate).catch(() => undefined)) as Record<string, unknown> | undefined;
    if (localRecord) {
      return {
        ...localRecord,
        id: String(localRecord.id ?? localRecord.remote_id ?? localRecord.local_id ?? localId),
      };
    }
  }

  const remoteId = fallback.remote_id ?? fallback.id;
  if (remoteId) {
    const byRemoteId = (await table.where('remote_id').equals(String(remoteId)).toArray().catch(() => [])) as Array<Record<string, unknown>>;
    const localRecord = byRemoteId[0];
    if (localRecord) {
      return {
        ...localRecord,
        id: String(localRecord.id ?? localRecord.remote_id ?? localRecord.local_id ?? localId),
      };
    }
  }

  return fallback;
}

export async function markSyncRecordWaitingForDependency(record: SyncQueueRecord, reason: string) {
  if (!record.id) return;

  await offlineDb.syncQueue.update(record.id, {
    status: 'waiting_for_dependency',
    errorMessage: reason,
    updatedAt: nowIso(),
  });
}

export async function markSyncRecordPending(record: SyncQueueRecord) {
  if (!record.id) return;

  await offlineDb.syncQueue.update(record.id, {
    status: 'pending',
    errorMessage: null,
    updatedAt: nowIso(),
  });
}

export async function markSyncRecordProcessing(record: SyncQueueRecord) {
  if (!record.id) return;

  await offlineDb.syncQueue.update(record.id, {
    status: 'syncing',
    updatedAt: nowIso(),
  });
}

export async function markSyncRecordSynced(record: SyncQueueRecord) {
  if (!record.id) return;

  await offlineDb.syncQueue.update(record.id, {
    status: 'synced',
    errorMessage: null,
    updatedAt: nowIso(),
  });
}

export async function markSyncRecordError(record: SyncQueueRecord, error: unknown) {
  if (!record.id) return;

  await offlineDb.syncQueue.update(record.id, {
    status: 'error',
    retryCount: record.retryCount + 1,
    errorMessage: formatSyncError(error),
    updatedAt: nowIso(),
  });
}

async function deleteLocalRecord(table: Table, record: SyncQueueRecord) {
  const candidates = [
    record.localId,
    record.payload.local_id,
    record.payload.id,
    record.payload.remote_id,
  ].filter(Boolean).map(String);

  for (const candidate of [...new Set(candidates)]) {
    await table.delete(candidate).catch(() => undefined);
  }

  const remoteId = record.payload.remote_id ?? record.payload.id;
  if (remoteId) {
    const byRemoteId = (await table.where('remote_id').equals(String(remoteId)).toArray().catch(() => [])) as Array<Record<string, unknown>>;
    await Promise.all(
      byRemoteId
        .map((row) => row.local_id ?? row.id)
        .filter(Boolean)
        .map((id) => table.delete(String(id)).catch(() => undefined)),
    );
  }
}

async function discardRecordTree(record: SyncQueueRecord, visited: Set<string>) {
  const visitKey = getRecordVisitKey(record);
  if (visitKey && visited.has(visitKey)) return;
  if (visitKey) visited.add(visitKey);

  const childRecords = await findChildSyncRecords(record);

  for (const childRecord of childRecords) {
    await discardRecordTree(childRecord, visited);
  }

  await deleteChildLocalRecords(record, visited);

  const localTable = getLocalTableByEntity(record.entityName);
  if (localTable) {
    await deleteLocalRecord(localTable, record);
  }

  if (record.id) {
    await offlineDb.syncQueue.delete(record.id);
  }
}

async function findQueuedRecordForLocalRow(entityName: string, localId: string, row: Record<string, unknown>) {
  const identities = new Set(
    [
      localId,
      row.local_id,
      row.id,
      row.remote_id,
    ]
      .filter(Boolean)
      .map(String),
  );
  const queued = (await offlineDb.syncQueue.where('entityName').equals(entityName).toArray()) as SyncQueueRecord[];

  return queued.find((record) => {
    const recordIdentities = getRecordIdentities(record);
    return [...identities].some((identity) => record.localId === identity || recordIdentities.has(identity));
  }) ?? null;
}

async function findChildSyncRecords(record: SyncQueueRecord) {
  const identities = getRecordIdentities(record);
  const childDependencies = childEntityDependencies[record.entityName] ?? [];
  const children: SyncQueueRecord[] = [];

  for (const dependency of childDependencies) {
    const queued = (await offlineDb.syncQueue.where('entityName').equals(dependency.entityName).toArray()) as SyncQueueRecord[];
    children.push(...queued.filter((child) => identities.has(String(child.payload[dependency.field] ?? ''))));
  }

  return children;
}

async function deleteChildLocalRecords(record: SyncQueueRecord, visited: Set<string>) {
  const identities = getRecordIdentities(record);
  const childDependencies = childEntityDependencies[record.entityName] ?? [];

  for (const dependency of childDependencies) {
    const table = getLocalTableByEntity(dependency.entityName);
    if (!table) continue;

    for (const identity of identities) {
      const rows = (await table.where(dependency.field).equals(identity).toArray().catch(() => [])) as Array<Record<string, unknown>>;
      for (const row of rows) {
        const childLocalId = String(row.local_id ?? row.id ?? '');
        if (!childLocalId) continue;

        const queuedChild = await findQueuedRecordForLocalRow(dependency.entityName, childLocalId, row);
        if (queuedChild) {
          await discardRecordTree(queuedChild, visited);
          continue;
        }

        await discardRecordTree({
          localId: childLocalId,
          entityName: dependency.entityName,
          tableName: '',
          operation: 'delete',
          payload: row,
          status: 'error',
          retryCount: 0,
          errorMessage: null,
          createdAt: String(row.created_offline_at ?? nowIso()),
          updatedAt: String(row.updated_offline_at ?? nowIso()),
        }, visited);
      }
    }
  }
}

function getRecordVisitKey(record: SyncQueueRecord) {
  const identity = record.localId ?? record.payload.local_id ?? record.payload.id ?? record.payload.remote_id;
  return identity ? `${record.entityName}:${String(identity)}` : null;
}

function getRecordIdentities(record: SyncQueueRecord) {
  return new Set(
    [
      record.localId,
      record.payload.local_id,
      record.payload.id,
      record.payload.remote_id,
    ]
      .filter(Boolean)
      .map(String),
  );
}

function normalizeErrorSource(error: unknown): Record<string, unknown> & { raw: string } {
  if (typeof error === 'object' && error !== null) {
    return {
      ...(error as Record<string, unknown>),
      raw: JSON.stringify(error),
    };
  }

  return {
    raw: String(error ?? ''),
  };
}

function getStringValue(value: unknown) {
  return typeof value === 'string' && value.trim() ? value : null;
}

function extractPart(raw: unknown, key: string) {
  if (typeof raw !== 'string') return null;

  const match = raw.match(new RegExp(`${key}=([^|]+)`));
  return match?.[1]?.trim() ?? null;
}

function isRetryableSyncError(error: { code?: string | null; message?: string | null }) {
  if (error.code && permanentErrorCodes.has(error.code)) return false;

  const message = (error.message ?? '').toLowerCase();
  return (
    message.includes('timeout') ||
    message.includes('fetch failed') ||
    message.includes('network') ||
    message.includes('internet') ||
    message.includes('failed to fetch') ||
    /\b5\d\d\b/.test(message)
  );
}

function formatSyncError(error: unknown) {
  if (error instanceof Error) return error.message;

  if (typeof error === 'object' && error !== null) {
    const source = error as Record<string, unknown>;
    const parts = [
      source.message,
      source.code ? `code=${source.code}` : null,
      source.details ? `details=${source.details}` : null,
      source.hint ? `hint=${source.hint}` : null,
      source.endpoint ? `endpoint=${source.endpoint}` : null,
      source.payload ? `payload=${JSON.stringify(source.payload)}` : null,
    ].filter(Boolean);

    return parts.join(' | ') || JSON.stringify(source);
  }

  return String(error);
}
