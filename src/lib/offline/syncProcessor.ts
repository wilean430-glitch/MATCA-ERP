import { supabase } from '@/lib/supabase/client';
import { offlineDb } from '@/lib/offline/db';
import {
  classifySyncError,
  enqueueOfflineOperation,
  markSyncRecordError,
  markSyncRecordPending,
  markSyncRecordProcessing,
  markSyncRecordSynced,
  markSyncRecordWaitingForDependency,
} from '@/lib/offline/sync-engine';
import { createLocalId, nowIso, SyncQueueRecord, SyncStatus } from '@/lib/offline/offlineTypes';
import { isCurrentDataEpochConfirmed } from '@/lib/offline/dataEpoch';

let isSyncRunning = false;
let autoSyncStarted = false;
let autoSyncIntervalId: number | null = null;
let isSyncProcessingPaused = false;

const syncEntities = [
  { entityName: 'product', tableName: 'products', localTable: 'products' },
  { entityName: 'prospect', tableName: 'prospects', localTable: 'prospects' },
  { entityName: 'prospect_followup', tableName: 'prospect_followups', localTable: 'prospectFollowups' },
  { entityName: 'visit', tableName: 'visits', localTable: 'visits' },
  { entityName: 'route_execution', tableName: 'route_executions', localTable: 'routeExecutions' },
  { entityName: 'sale', tableName: 'sales', localTable: 'sales' },
  { entityName: 'sale_item', tableName: 'sale_items', localTable: 'saleItems' },
  { entityName: 'payment', tableName: 'payments', localTable: 'payments' },
  { entityName: 'change', tableName: 'change_headers', localTable: 'changes' },
  { entityName: 'change_item', tableName: 'change_items', localTable: 'changeItems' },
  { entityName: 'inventory', tableName: 'movements', localTable: 'inventory' },
  { entityName: 'route_load', tableName: 'seller_loads', localTable: 'routeLoads' },
  { entityName: 'route_load_item', tableName: 'seller_load_items', localTable: 'routeLoadItems' },
  { entityName: 'route_closure', tableName: 'route_closures', localTable: 'routeClosures' },
  { entityName: 'route_closure_item', tableName: 'route_closure_items', localTable: 'routeClosureItems' },
  { entityName: 'route_reception', tableName: 'route_receptions', localTable: 'routeReceptions' },
  { entityName: 'route_reception_item', tableName: 'route_reception_items', localTable: 'routeReceptionItems' },
  { entityName: 'smart_production_order', tableName: 'smart_production_orders', localTable: 'smartProductionOrders' },
  { entityName: 'smart_production_order_item', tableName: 'smart_production_order_items', localTable: 'smartProductionOrderItems' },
  { entityName: 'route_load_proposal', tableName: 'route_load_proposals', localTable: 'routeLoadProposals' },
  { entityName: 'route_load_proposal_item', tableName: 'route_load_proposal_items', localTable: 'routeLoadProposalItems' },
  { entityName: 'operator', tableName: 'operators', localTable: 'operators' },
  { entityName: 'user_operator_membership', tableName: 'user_operator_memberships', localTable: 'userOperatorMemberships' },
  { entityName: 'operator_product', tableName: 'operator_products', localTable: 'operatorProducts' },
  { entityName: 'operator_inventory_movement', tableName: 'operator_inventory_movements', localTable: 'operatorInventoryMovements' },
  { entityName: 'operator_inventory_transfer', tableName: 'operator_inventory_transfers', localTable: 'operatorInventoryTransfers' },
  { entityName: 'commercial_agreement', tableName: 'commercial_agreements', localTable: 'commercialAgreements' },
  { entityName: 'settlement', tableName: 'settlements', localTable: 'settlements' },
  { entityName: 'settlement_item', tableName: 'settlement_items', localTable: 'settlementItems' },
] as const;

type SyncEntityName = (typeof syncEntities)[number]['entityName'];
const syncOrder = new Map(syncEntities.map((entity, index) => [entity.entityName, index]));
const internalColumns = new Set(['local_id', 'remote_id', 'sync_status', 'sync_error', 'created_offline_at', 'updated_offline_at']);
const localIdPrefixes = /^(visit|sale|payment|change|inventory|route)_/;
const remoteColumnCache = new Map<string, Set<string>>();
const localAuthoritativeFieldsByEntity: Record<string, string[]> = {
  route_closure: ['route_plan_id', 'route_execution_id', 'route_id', 'seller_id', 'seller_load_id', 'id'],
};
const candidateColumnsByEntity: Record<string, string[]> = {
  route_execution: ['id', 'route_id', 'seller_id', 'status', 'started_at', 'completed_at', 'current_store_id', 'created_at', 'updated_at'],
  product: [
    'id',
    'item_type',
    'sku',
    'name',
    'flavor',
    'presentation',
    'size_grams',
    'minimum_stock',
    'is_sellable',
    'internal_code',
    'barcode',
    'category',
    'brand',
    'unit',
    'weight',
    'cost_price',
    'sale_price',
    'iva_percent',
    'photo_path',
    'description',
    'stock_max',
    'current_stock',
    'is_production',
    'is_raw_material',
    'is_active',
    'owner_operator_id',
    'created_at',
    'updated_at',
  ],
  prospect: [
    'id',
    'prospectist_user_id',
    'store_id',
    'status',
    'detected_at',
    'first_visit_at',
    'first_sale_id',
    'first_sale_at',
    'follow_up_due_at',
    'second_visit_at',
    'lost_reason',
    'suggested_route_id',
    'commercial_name',
    'responsible',
    'phone',
    'address',
    'reference',
    'latitude',
    'longitude',
    'notes',
    'duplicate_flag',
    'duplicate_reason',
    'created_at',
    'updated_at',
  ],
  prospect_followup: [
    'id',
    'prospect_id',
    'assigned_user_id',
    'due_at',
    'status',
    'result',
    'visit_id',
    'rescheduled_for',
    'observations',
    'created_at',
    'updated_at',
  ],
  visit: [
    'id',
    'client_uuid',
    'visit_number',
    'store_id',
    'prospect_id',
    'seller_id',
    'route_id',
    'route_plan_id',
    'operator_id',
    'route_plan_stop_id',
    'status',
    'arrival_at',
    'departure_at',
    'arrival_latitude',
    'arrival_longitude',
    'departure_latitude',
    'departure_longitude',
    'device_id',
    'idempotency_key',
    'created_at',
    'updated_at',
  ],
  sale: [
    'id',
    'client_uuid',
    'visit_id',
    'store_id',
    'seller_id',
    'seller_operator_id',
    'prospect_id',
    'sale_number',
    'sale_type',
    'status',
    'subtotal',
    'discount_total',
    'total',
    'sold_at',
    'idempotency_key',
    'created_at',
    'updated_at',
  ],
  sale_item: [
    'id',
    'sale_id',
    'product_id',
    'owner_operator_id',
    'custodian_operator_id',
    'commercial_agreement_id',
    'settlement_status',
    'quantity',
    'unit_price',
    'discount_amount',
    'subtotal',
    'created_at',
    'updated_at',
  ],
  payment: [
    'id',
    'client_uuid',
    'visit_id',
    'store_id',
    'seller_id',
    'payment_method_id',
    'amount',
    'reference',
    'status',
    'paid_at',
    'idempotency_key',
    'created_at',
    'updated_at',
  ],
  change: ['id', 'store_id', 'visit_id', 'seller_id', 'change_type', 'created_at', 'updated_at'],
  change_item: ['id', 'change_id', 'product_id', 'quantity', 'direction', 'created_at', 'updated_at'],
  inventory: ['id', 'store_id', 'visit_id', 'seller_id', 'product_id', 'quantity', 'reason', 'notes', 'created_at'],
  route_load: [
    'id',
    'load_plan_id',
    'route_plan_id',
    'seller_id',
    'operator_id',
    'status',
    'loaded_at',
    'received_at',
    'inventory_applied_at',
    'inventory_movement_ids',
    'inventory_reserved_at',
    'inventory_reserved_by',
    'source_proposal_id',
    'source_production_order_id',
    'created_at',
    'updated_at',
  ],
  route_load_item: [
    'id',
    'seller_load_id',
    'product_id',
    'owner_operator_id',
    'custodian_operator_id',
    'quantity',
    'planned_quantity',
    'loaded_quantity',
    'reserved_quantity',
    'created_at',
    'updated_at',
  ],
  route_closure: [
    'id',
    'route_id',
    'route_plan_id',
    'route_execution_id',
    'seller_load_id',
    'seller_id',
    'status',
    'closed_at',
    'observations',
    'notes',
    'assigned_stores',
    'visited_stores',
    'pending_stores',
    'sales_count',
    'total_sold',
    'total_collected',
    'pieces_sold',
    'reception_status',
    'reception_id',
    'operational_closure_status',
    'daily_closure_status',
    'daily_closure_closed_at',
    'daily_closure_closed_by',
    'daily_closure_closed_by_name',
    'daily_closure_received_cash',
    'daily_closure_cash_difference',
    'daily_closure_justification',
    'daily_closure_snapshot',
    'created_at',
    'updated_at',
  ],
  route_closure_item: ['id', 'route_closure_id', 'product_id', 'quantity', 'created_at', 'updated_at'],
  route_reception: [
    'id',
    'reception_number',
    'route_closure_id',
    'supervisor_id',
    'received_by',
    'received_at',
    'total_expected_units',
    'total_received_units',
    'cash_expected',
    'cash_received',
    'cash_difference',
    'has_discrepancies',
    'notes',
    'created_at',
    'updated_at',
  ],
  route_reception_item: [
    'id',
    'route_reception_id',
    'product_id',
    'expected_quantity',
    'received_quantity',
    'discrepancy_quantity',
    'discrepancy_reason',
  ],
  smart_production_order: [
    'id',
    'order_number',
    'date',
    'status',
    'responsible',
    'created_by',
    'started_by',
    'finished_by',
    'cancelled_by',
    'started_at',
    'finished_at',
    'cancelled_at',
    'observations',
    'created_at',
    'updated_at',
  ],
  smart_production_order_item: [
    'id',
    'production_order_id',
    'product_id',
    'product_name',
    'product_sku',
    'suggested_quantity',
    'demand_suggested_quantity',
    'stock_at_planning',
    'produced_quantity',
    'inventory_applied_at',
    'inventory_movement_ids',
    'created_at',
    'updated_at',
  ],
  route_load_proposal: [
    'id',
    'production_order_id',
    'route_id',
    'route_name',
    'priority',
    'status',
    'official_load_id',
    'generated_by',
    'generated_at',
    'created_at',
    'updated_at',
  ],
  route_load_proposal_item: [
    'id',
    'proposal_id',
    'product_id',
    'product_name',
    'suggested_quantity',
    'assigned_quantity',
    'pending_quantity',
    'product_priority_score',
    'created_at',
    'updated_at',
  ],
  operator: ['id', 'code', 'name', 'type', 'responsible', 'phone', 'active', 'created_at', 'updated_at'],
  user_operator_membership: [
    'id',
    'user_id',
    'operator_id',
    'role_label',
    'is_primary',
    'active',
    'created_at',
    'updated_at',
  ],
  operator_product: ['id', 'operator_id', 'product_id', 'can_sell', 'can_load', 'active', 'created_at', 'updated_at'],
  operator_inventory_movement: [
    'id',
    'product_id',
    'owner_operator_id',
    'custodian_operator_id',
    'quantity',
    'direction',
    'movement_type',
    'reference_type',
    'reference_id',
    'source_operator_id',
    'target_operator_id',
    'actor_user_id',
    'occurred_at',
    'notes',
    'created_at',
  ],
  operator_inventory_transfer: [
    'id',
    'product_id',
    'owner_operator_id',
    'source_operator_id',
    'target_operator_id',
    'quantity',
    'status',
    'requested_by',
    'confirmed_by',
    'confirmed_at',
    'notes',
    'created_at',
    'updated_at',
  ],
  commercial_agreement: [
    'id',
    'owner_operator_id',
    'seller_operator_id',
    'product_id',
    'rule_type',
    'rule_value',
    'active',
    'effective_from',
    'effective_to',
    'notes',
    'created_at',
    'updated_at',
  ],
  settlement: [
    'id',
    'owner_operator_id',
    'seller_operator_id',
    'status',
    'period_start',
    'period_end',
    'total_sales_amount',
    'seller_commission_amount',
    'owner_amount',
    'created_by',
    'settled_by',
    'settled_at',
    'notes',
    'created_at',
    'updated_at',
  ],
  settlement_item: [
    'id',
    'settlement_id',
    'sale_id',
    'sale_item_id',
    'product_id',
    'quantity',
    'sale_amount',
    'seller_commission_amount',
    'owner_amount',
    'agreement_id',
    'created_at',
  ],
};

const dependenciesByEntity: Record<string, Array<{ field: string; parentEntity: string; parentLocalTable: (typeof syncEntities)[number]['localTable' ] }>> = {
  prospect_followup: [{ field: 'prospect_id', parentEntity: 'prospect', parentLocalTable: 'prospects' }],
  sale: [
    { field: 'visit_id', parentEntity: 'visit', parentLocalTable: 'visits' },
    { field: 'prospect_id', parentEntity: 'prospect', parentLocalTable: 'prospects' },
  ],
  sale_item: [{ field: 'sale_id', parentEntity: 'sale', parentLocalTable: 'sales' }],
  payment: [{ field: 'visit_id', parentEntity: 'visit', parentLocalTable: 'visits' }],
  change: [{ field: 'visit_id', parentEntity: 'visit', parentLocalTable: 'visits' }],
  change_item: [{ field: 'change_id', parentEntity: 'change', parentLocalTable: 'changes' }],
  inventory: [{ field: 'visit_id', parentEntity: 'visit', parentLocalTable: 'visits' }],
  route_load_item: [{ field: 'seller_load_id', parentEntity: 'route_load', parentLocalTable: 'routeLoads' }],
  route_closure: [{ field: 'route_execution_id', parentEntity: 'route_execution', parentLocalTable: 'routeExecutions' }],
  route_closure_item: [{ field: 'route_closure_id', parentEntity: 'route_closure', parentLocalTable: 'routeClosures' }],
  route_reception: [{ field: 'route_closure_id', parentEntity: 'route_closure', parentLocalTable: 'routeClosures' }],
  route_reception_item: [{ field: 'route_reception_id', parentEntity: 'route_reception', parentLocalTable: 'routeReceptions' }],
  smart_production_order_item: [{ field: 'production_order_id', parentEntity: 'smart_production_order', parentLocalTable: 'smartProductionOrders' }],
  route_load_proposal: [{ field: 'production_order_id', parentEntity: 'smart_production_order', parentLocalTable: 'smartProductionOrders' }],
  route_load_proposal_item: [{ field: 'proposal_id', parentEntity: 'route_load_proposal', parentLocalTable: 'routeLoadProposals' }],
  user_operator_membership: [{ field: 'operator_id', parentEntity: 'operator', parentLocalTable: 'operators' }],
  operator_product: [
    { field: 'operator_id', parentEntity: 'operator', parentLocalTable: 'operators' },
    { field: 'product_id', parentEntity: 'product', parentLocalTable: 'products' },
  ],
  operator_inventory_movement: [
    { field: 'product_id', parentEntity: 'product', parentLocalTable: 'products' },
    { field: 'owner_operator_id', parentEntity: 'operator', parentLocalTable: 'operators' },
    { field: 'custodian_operator_id', parentEntity: 'operator', parentLocalTable: 'operators' },
  ],
  operator_inventory_transfer: [
    { field: 'product_id', parentEntity: 'product', parentLocalTable: 'products' },
    { field: 'owner_operator_id', parentEntity: 'operator', parentLocalTable: 'operators' },
    { field: 'source_operator_id', parentEntity: 'operator', parentLocalTable: 'operators' },
    { field: 'target_operator_id', parentEntity: 'operator', parentLocalTable: 'operators' },
  ],
  commercial_agreement: [
    { field: 'owner_operator_id', parentEntity: 'operator', parentLocalTable: 'operators' },
    { field: 'seller_operator_id', parentEntity: 'operator', parentLocalTable: 'operators' },
  ],
  settlement: [
    { field: 'owner_operator_id', parentEntity: 'operator', parentLocalTable: 'operators' },
    { field: 'seller_operator_id', parentEntity: 'operator', parentLocalTable: 'operators' },
  ],
  settlement_item: [{ field: 'settlement_id', parentEntity: 'settlement', parentLocalTable: 'settlements' }],
};

function pickPayloadColumns(payload: Record<string, unknown>, columns: string[]) {
  const output: Record<string, unknown> = {};

  for (const column of columns) {
    if (payload[column] !== undefined) output[column] = payload[column];
  }

  return output;
}

function isUuid(value: unknown) {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function ensureRemotePayloadId(record: SyncQueueRecord, payload: Record<string, unknown>) {
  if (!('id' in payload)) return;
  if (isUuid(payload.id) && !localIdPrefixes.test(String(payload.id))) return;

  payload.id = isUuid(record.payload.remote_id) ? record.payload.remote_id : createLocalId('sync');
}

function normalizeRemotePayload(record: SyncQueueRecord, payload: Record<string, unknown>) {
  if (record.entityName === 'sale' && (payload.status === 'capturado' || !payload.status)) {
    payload.status = 'capturada';
  }
}

async function discoverRemoteColumns(record: SyncQueueRecord) {
  const cached = remoteColumnCache.get(record.tableName);
  if (cached) return cached;

  const candidateColumns = [...new Set([...Object.keys(record.payload), ...(candidateColumnsByEntity[record.entityName] ?? [])])].filter(
    (column) => !internalColumns.has(column),
  );
  const validColumns = new Set<string>();

  for (const column of candidateColumns) {
    const { error } = await supabase.from(record.tableName).select(column, { head: true }).limit(0);
    if (!error) validColumns.add(column);
  }

  remoteColumnCache.set(record.tableName, validColumns);
  return validColumns;
}

async function getLocalRecordForPayload(record: SyncQueueRecord) {
  const entity = syncEntities.find((item) => item.entityName === record.entityName);
  if (!entity) return null;

  const table = offlineDb.table(entity.localTable);
  const candidates = [record.localId, record.payload.local_id, record.payload.id].filter(Boolean).map(String);

  for (const candidate of candidates) {
    const localRecord = (await table.get(candidate)) as Record<string, unknown> | undefined;
    if (localRecord) return localRecord;
  }

  const remoteId = record.payload.remote_id;
  if (!remoteId) return null;

  const byRemoteId = (await table.where('remote_id').equals(String(remoteId)).toArray().catch(() => [])) as Array<Record<string, unknown>>;
  return byRemoteId[0] ?? null;
}

async function getRemotePayload(record: SyncQueueRecord) {
  const columns = await discoverRemoteColumns(record);
  const localRecord = await getLocalRecordForPayload(record);
  const payload = pickPayloadColumns(mergeRemotePayload(record, localRecord), [...columns]);
  ensureRemotePayloadId(record, payload);
  normalizeRemotePayload(record, payload);

  if (record.entityName === 'inventory') {
    payload.created_at = String(record.payload.updated_offline_at ?? record.payload.created_at ?? nowIso());
  }

  return payload;
}

function mergeRemotePayload(record: SyncQueueRecord, localRecord: Record<string, unknown> | null) {
  const merged = { ...(localRecord ?? {}), ...record.payload };
  if (!localRecord) return merged;

  for (const field of localAuthoritativeFieldsByEntity[record.entityName] ?? []) {
    if (localRecord[field] !== undefined && localRecord[field] !== null) {
      merged[field] = localRecord[field];
    }
  }

  return merged;
}

function getEntityConfig(record: Pick<SyncQueueRecord, 'entityName'>) {
  return syncEntities.find((entity) => entity.entityName === record.entityName);
}

function getLocalTable(localTable: (typeof syncEntities)[number]['localTable']) {
  return offlineDb.table(localTable);
}

async function findLocalRecord(localTable: (typeof syncEntities)[number]['localTable'], id: string) {
  const table = getLocalTable(localTable);
  const byLocalId = (await table.get(id)) as Record<string, unknown> | undefined;
  if (byLocalId) return byLocalId;

  const rows = (await table.where('remote_id').equals(id).toArray().catch(() => [])) as Array<Record<string, unknown>>;
  return rows[0] ?? null;
}

function getRecordLocalIdentity(record: SyncQueueRecord) {
  return String(record.payload.local_id ?? record.payload.id ?? record.localId);
}

function isValidRemoteId(record: SyncQueueRecord, remoteId: unknown) {
  if (typeof remoteId !== 'string') return false;
  if (!isUuid(remoteId)) return false;
  if (localIdPrefixes.test(remoteId)) return false;
  return true;
}

async function updateQueuedPayload(record: SyncQueueRecord, payload: Record<string, unknown>, status?: SyncStatus) {
  if (!record.id) return;

  await offlineDb.syncQueue.update(record.id, {
    payload,
    ...(status ? { status } : {}),
    ...(status === 'pending' ? { errorMessage: null } : {}),
    updatedAt: nowIso(),
  });
}

async function markQueuedRecordAsUpdate(record: SyncQueueRecord, remoteId: string) {
  if (!record.id) return;

  const payload = {
    ...record.payload,
    remote_id: remoteId,
  };

  await offlineDb.syncQueue.update(record.id, {
    operation: 'update',
    payload,
    status: 'pending',
    errorMessage: null,
    updatedAt: nowIso(),
  });

  record.operation = 'update';
  record.payload = payload;
}

async function resolveDependencies(record: SyncQueueRecord) {
  const dependencies = dependenciesByEntity[record.entityName] ?? [];
  const entity = getEntityConfig(record);
  const nextPayload = { ...record.payload };

  for (const dependency of dependencies) {
    const dependencyValue = nextPayload[dependency.field];
    if (!dependencyValue) continue;

    const parent = await findLocalRecord(dependency.parentLocalTable, String(dependencyValue));
    if (!parent) continue;

    const parentRemoteId = parent.remote_id ? String(parent.remote_id) : null;
    const parentStatus = parent.sync_status ? String(parent.sync_status) : null;

    if (parentStatus !== 'synced' || !parentRemoteId) {
      return {
        ready: false,
        payload: nextPayload,
        reason: `${record.entityName} waiting for ${dependency.parentEntity}.${dependency.field}=${String(dependencyValue)}`,
      };
    }

    if (String(dependencyValue) !== parentRemoteId) {
      nextPayload[dependency.field] = parentRemoteId;

      if (entity) {
        await getLocalTable(entity.localTable).update(record.localId, {
          [dependency.field]: parentRemoteId,
          updated_offline_at: nowIso(),
        });
      }
    }
  }

  if (JSON.stringify(nextPayload) !== JSON.stringify(record.payload)) {
    await updateQueuedPayload(record, nextPayload, record.status === 'waiting_for_dependency' ? 'pending' : undefined);
    record.payload = nextPayload;
  }

  return {
    ready: true,
    payload: nextPayload,
    reason: null,
  };
}

async function propagateRemoteIdToChildren(parentRecord: SyncQueueRecord, remoteId: string) {
  const parentLocalId = getRecordLocalIdentity(parentRecord);
  const childDependencies = Object.entries(dependenciesByEntity).flatMap(([childEntity, dependencies]) =>
    dependencies
      .filter((dependency) => dependency.parentEntity === parentRecord.entityName)
      .map((dependency) => ({ childEntity, ...dependency })),
  );

  for (const dependency of childDependencies) {
    const childConfig = getEntityConfig({ entityName: dependency.childEntity });
    if (!childConfig) continue;

    const childTable = getLocalTable(childConfig.localTable);
    const childRows =
      childConfig.localTable === 'inventory'
        ? []
        : ((await childTable.where(dependency.field).equals(parentLocalId).toArray().catch(() => [])) as Array<Record<string, unknown>>);

    for (const child of childRows) {
      const childLocalId = String(child.local_id ?? child.id ?? '');
      if (!childLocalId) continue;

      await childTable.update(childLocalId, {
        [dependency.field]: remoteId,
        updated_offline_at: nowIso(),
      });
    }

    const queuedChildren = (await offlineDb.syncQueue
      .where('entityName')
      .equals(dependency.childEntity)
      .toArray()) as SyncQueueRecord[];

    for (const childRecord of queuedChildren) {
      if (childRecord.status === 'synced') continue;
      if (String(childRecord.payload[dependency.field] ?? '') !== parentLocalId) continue;

      await updateQueuedPayload(
        childRecord,
        {
          ...childRecord.payload,
          [dependency.field]: remoteId,
        },
        childRecord.status === 'waiting_for_dependency' ? 'pending' : childRecord.status,
      );
    }
  }
}

async function markLocalEntityStatus(record: SyncQueueRecord, status: SyncStatus, error?: unknown, remoteId?: string | null) {
  const entity = getEntityConfig(record);
  if (!entity) return;

  const changes: Record<string, unknown> = {
    sync_status: status,
    updated_offline_at: new Date().toISOString(),
  };

  if (status === 'synced') {
    changes.remote_id = String(remoteId ?? record.payload.remote_id ?? record.payload.id ?? record.localId);
    changes.sync_error = null;
  }

  if (status === 'error') {
    changes.sync_error = formatSyncError(error);
  }

  await getLocalTable(entity.localTable).update(record.localId, changes);
}

async function ensurePendingRecordsAreQueued() {
  for (const entity of syncEntities) {
    const table = getLocalTable(entity.localTable);
    const records = (await table.toArray()) as Array<Record<string, unknown>>;
    const unsynced = records.filter((record) => record.sync_status === 'pending' || record.sync_status === 'error');

    if (entity.entityName === 'inventory') continue;

    for (const record of unsynced) {
      const localId = String(record.local_id ?? record.id ?? '');
      if (!localId) continue;

      await enqueueOfflineOperation({
        localId,
        entityName: entity.entityName,
        tableName: entity.tableName,
        operation: record.remote_id ? 'update' : 'upsert',
        payload: {
          ...record,
          id: String(record.id ?? record.remote_id ?? localId),
        },
      });
    }
  }
}

async function sendRecord(record: SyncQueueRecord) {
  const payload = await getRemotePayload(record);
  const endpoint = `/rest/v1/${record.tableName}`;

  if (record.entityName === 'route_execution') {
    return sendRouteExecution(record, payload, endpoint);
  }

  if (record.entityName === 'route_reception') {
    return sendRouteReception(record, payload, endpoint);
  }

  if (record.entityName === 'route_reception_item') {
    return sendRouteReceptionItem(record, payload, endpoint);
  }

  if (record.operation === 'insert' || record.operation === 'upsert') {
    return sendUpsertById(record, payload, endpoint);
  }

  if (record.operation === 'update') {
    const remoteId = record.payload.remote_id;
    if (!isValidRemoteId(record, remoteId)) {
      const { error } = await supabase.from(record.tableName).upsert(payload, { onConflict: 'id' });
      if (error) throw buildSyncError(record, endpoint, payload, error);
      return String(payload.id ?? record.localId);
    }

    const updatePayload = { ...payload };
    delete updatePayload.id;
    const { error } = await supabase.from(record.tableName).update(updatePayload).eq('id', remoteId);
    if (error) throw buildSyncError(record, `${endpoint}?id=eq.${remoteId}`, updatePayload, error);
    return String(remoteId);
  }

  if (record.operation === 'delete') {
    const remoteId = record.payload.id ?? record.payload.remote_id;
    if (!remoteId) throw new Error(`Missing remote id for ${record.entityName} delete`);

    const { error } = await supabase.from(record.tableName).delete().eq('id', remoteId);
    if (error) throw buildSyncError(record, endpoint, payload, error);
    return String(remoteId);
  }

  return String(payload.id ?? record.payload.remote_id ?? record.localId);
}

async function sendUpsertById(record: SyncQueueRecord, payload: Record<string, unknown>, endpoint: string) {
  const { error } = await supabase.from(record.tableName).upsert(payload, { onConflict: 'id' });
  if (error) {
    throw buildSyncError(record, endpoint, payload, error);
  }
  return String(payload.id ?? record.payload.remote_id ?? record.localId);
}

async function sendRouteReception(record: SyncQueueRecord, payload: Record<string, unknown>, endpoint: string) {
  return sendUpsertById(record, payload, endpoint);
}

async function sendRouteReceptionItem(record: SyncQueueRecord, payload: Record<string, unknown>, endpoint: string) {
  return sendUpsertById(record, payload, endpoint);
}

async function sendRouteExecution(record: SyncQueueRecord, payload: Record<string, unknown>, endpoint: string) {
  const routeId = String(payload.route_id ?? '');
  const sellerId = String(payload.seller_id ?? '');

  const getKnownRemoteId = async () => {
    if (isValidRemoteId(record, record.payload.remote_id)) return String(record.payload.remote_id);

    const localRecord = await getLocalRecordForPayload(record);
    if (isValidRemoteId(record, localRecord?.remote_id)) return String(localRecord?.remote_id);

    if (record.operation !== 'insert' && isValidRemoteId(record, payload.id)) return String(payload.id);

    return null;
  };

  const findActiveExecution = async () => {
    if (!routeId || !sellerId) return null;

    const { data, error } = await supabase
      .from(record.tableName)
      .select('id')
      .eq('route_id', routeId)
      .eq('seller_id', sellerId)
      .eq('status', 'active')
      .maybeSingle();

    if (error) throw buildSyncError(record, endpoint, payload, error);
    return data?.id ? String(data.id) : null;
  };

  const findExecutionById = async () => {
    if (!isValidRemoteId(record, payload.id)) return null;

    const remoteId = String(payload.id);
    const { data, error } = await supabase.from(record.tableName).select('id').eq('id', remoteId).maybeSingle();

    if (error) throw buildSyncError(record, `${endpoint}?id=eq.${remoteId}`, payload, error);
    return data?.id ? String(data.id) : null;
  };

  const updateExistingExecution = async (remoteId: string) => {
    const updatePayload = { ...payload };
    delete updatePayload.id;
    const { error } = await supabase.from(record.tableName).update(updatePayload).eq('id', remoteId);
    if (error) throw buildSyncError(record, `${endpoint}?id=eq.${remoteId}`, updatePayload, error);
    return remoteId;
  };

  const knownRemoteId = await getKnownRemoteId();
  if (knownRemoteId) {
    await markQueuedRecordAsUpdate(record, knownRemoteId);
    return updateExistingExecution(knownRemoteId);
  }

  if (routeId && sellerId) {
    const existingId = await findActiveExecution();
    if (existingId) {
      await markQueuedRecordAsUpdate(record, existingId);
      return updateExistingExecution(existingId);
    }
  }

  const existingId = await findExecutionById();
  if (existingId) {
    await markQueuedRecordAsUpdate(record, existingId);
    return updateExistingExecution(existingId);
  }

  const { error } = await supabase.from(record.tableName).insert(payload);
  if (error) {
    const source = typeof error === 'object' && error !== null ? (error as unknown as Record<string, unknown>) : {};
    if (source.code === '23505' && source.message && String(source.message).includes('idx_route_executions_one_active_per_seller')) {
      const existingId = await findActiveExecution();
      if (existingId) {
        await markQueuedRecordAsUpdate(record, existingId);
        return updateExistingExecution(existingId);
      }
    }

    throw buildSyncError(record, endpoint, payload, error);
  }

  return String(payload.id ?? record.payload.remote_id ?? record.localId);
}

function buildSyncError(record: SyncQueueRecord, endpoint: string, payload: Record<string, unknown>, error: unknown) {
  const source = typeof error === 'object' && error !== null ? (error as Record<string, unknown>) : { message: String(error) };

  return {
    ...source,
    entity: record.entityName,
    table: record.tableName,
    endpoint,
    operation: record.operation,
    payload,
  };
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

function notifySyncFinished() {
  window.dispatchEvent(new CustomEvent('offline-sync-finished'));
}

export function getIsSyncRunning() {
  return isSyncRunning;
}

export function setSyncProcessingPaused(paused: boolean) {
  isSyncProcessingPaused = paused;
}

export function getIsSyncProcessingPaused() {
  return isSyncProcessingPaused;
}

export async function processSyncQueue(options: { errorsOnly?: boolean } = {}) {
  if (!isCurrentDataEpochConfirmed()) {
    return { started: false, blockedByDataEpoch: true };
  }

  if (isSyncProcessingPaused || isSyncRunning || !navigator.onLine) {
    return { started: false };
  }

  isSyncRunning = true;

  try {
    await offlineDb.syncQueue.where('status').equals('syncing').modify({
      status: 'pending',
      updatedAt: nowIso(),
    });
    await ensurePendingRecordsAreQueued();

    const records = (await offlineDb.syncQueue
      .where('status')
      .anyOf(options.errorsOnly ? ['error'] : ['pending', 'waiting_for_dependency'])
      .sortBy('createdAt')).sort((left, right) => {
        const leftOrder = syncOrder.get(left.entityName as SyncEntityName) ?? Number.MAX_SAFE_INTEGER;
        const rightOrder = syncOrder.get(right.entityName as SyncEntityName) ?? Number.MAX_SAFE_INTEGER;
        if (leftOrder !== rightOrder) return leftOrder - rightOrder;
        return left.createdAt.localeCompare(right.createdAt);
      });

    for (const record of records) {
      if (isSyncProcessingPaused || !isCurrentDataEpochConfirmed()) break;

      try {
        const dependencyState = await resolveDependencies(record);

        if (!dependencyState.ready) {
          await markSyncRecordWaitingForDependency(record, dependencyState.reason ?? 'waiting for dependency');
          continue;
        }

        if (record.status === 'waiting_for_dependency') {
          await markSyncRecordPending(record);
        }

        await markSyncRecordProcessing(record);
        await markLocalEntityStatus(record, 'syncing');
        const remoteId = await sendRecord(record);
        await markLocalEntityStatus(record, 'synced', undefined, remoteId);
        if (remoteId) {
          await propagateRemoteIdToChildren(record, remoteId);
        }
        await markSyncRecordSynced(record);
      } catch (error) {
        const classification = classifySyncError(error);

        if (classification.retryable) {
          await markLocalEntityStatus(record, 'pending');
          await markSyncRecordPending(record);
        } else {
          await markLocalEntityStatus(record, 'error', error);
          await markSyncRecordError(record, error);
        }
      }
    }

    return { started: true };
  } finally {
    isSyncRunning = false;
    notifySyncFinished();
  }
}

export async function retryErroredSyncQueue() {
  return processSyncQueue({ errorsOnly: true });
}

export function startAutoSync() {
  if (autoSyncStarted) {
    return () => {};
  }

  if (!isCurrentDataEpochConfirmed()) {
    return () => {};
  }

  autoSyncStarted = true;

  const run = () => {
    if (isSyncProcessingPaused || isSyncRunning || !isCurrentDataEpochConfirmed()) return;
    void processSyncQueue();
  };

  window.addEventListener('online', run);
  autoSyncIntervalId = window.setInterval(run, 15000);
  run();

  return () => {
    window.removeEventListener('online', run);
    if (autoSyncIntervalId !== null) {
      window.clearInterval(autoSyncIntervalId);
      autoSyncIntervalId = null;
    }
    autoSyncStarted = false;
  };
}
