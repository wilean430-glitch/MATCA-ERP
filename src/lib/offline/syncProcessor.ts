import { supabase } from '@/lib/supabase/client';
import { canonicalCommercialRows, isLiveCommercialRow } from '@/domain/seller-operation/journeyPeriod';
import { offlineDb } from '@/lib/offline/db';
import { isZeroSaleItem } from '@/lib/offline/saleItemState';
import {
  classifySyncError,
  enqueueOfflineOperation,
  getSyncRecordOwner,
  markSyncRecordError,
  markSyncRecordPending,
  markSyncRecordProcessing,
  markSyncRecordSynced,
  markSyncRecordWaitingForDependency,
} from '@/lib/offline/sync-engine';
import { createLocalId, nowIso, SyncQueueRecord, SyncStatus } from '@/lib/offline/offlineTypes';
import { isCurrentDataEpochConfirmed } from '@/lib/offline/dataEpoch';
import { getSaleDocumentEvidence, saleDocumentFields, saleDocumentSignature } from '@/lib/offline/saleDocumentEvidence';
import { getSyncIdentity } from '@/lib/offline/syncIdentity';
import { withSyncLease } from '@/lib/offline/syncLease';
import { recoverWithdrawnExecution } from '@/lib/offline/withdrawnExecutionRecovery';
import { applyConfirmedSyncRepairs } from '@/lib/offline/confirmedSyncRepairs';
import { atomicSaleCreationEnabled, atomicSaleUpdatesEnabled, atomicLoadReceptionEnabled, atomicSmartProductionEnabled, guardedVisitSyncEnabled } from '@/config/syncContracts';

let isSyncRunning = false;
let autoSyncStarted = false;
let autoSyncSubscribers = 0;
let stopAutoSync: (() => void) | null = null;
let autoSyncIntervalId: number | null = null;
let isSyncProcessingPaused = false;
let runningIdentity: ReturnType<typeof getSyncIdentity> | null = null;
let manualRecoveryReview = false;
let ownsSyncLease = () => false;

function assertSyncSession() {
  const identity = getSyncIdentity();
  if (!ownsSyncLease() || !runningIdentity?.userId || identity.userId !== runningIdentity.userId || identity.generation !== runningIdentity.generation) {
    throw Object.assign(new Error('La sesion cambio. Los movimientos siguen guardados para su usuario.'), { code: 'SYNC_SESSION_CHANGED' });
  }
}

export const syncEntities = [
  { entityName: 'commission_payment', tableName: 'prospectist_commission_payments', localTable: 'commissionPayments' },
  { entityName: 'product', tableName: 'products', localTable: 'products' },
  { entityName: 'warehouse_order', tableName: 'warehouse_orders', localTable: 'warehouseOrders' },
  { entityName: 'warehouse_movement', tableName: 'warehouse_movements', localTable: 'warehouseMovements' },
  { entityName: 'prospect', tableName: 'prospects', localTable: 'prospects' },
  { entityName: 'prospect_followup', tableName: 'prospect_followups', localTable: 'prospectFollowups' },
  { entityName: 'visit', tableName: 'visits', localTable: 'visits' },
  { entityName: 'seller_journey', tableName: 'seller_journeys', localTable: 'sellerJourneys' },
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
const internalColumns = new Set(['local_id', 'remote_id', 'sync_status', 'sync_error', 'created_offline_at', 'updated_offline_at', 'document_evidence_only', 'document_evidence_synced_signature', 'seller_stock_confirmation_required', 'seller_stock_confirmed_at', 'inventory_source', 'server_updated_at', 'sync_actor_user_id', 'sync_source_user_id', 'sync_source_scope', 'sync_unavailable_at']);
const localIdPrefixes = /^(visit|sale|payment|change|inventory|route)_/;
const remoteColumnCache = new Map<string, Set<string>>();
const localAuthoritativeFieldsByEntity: Record<string, string[]> = {
  route_closure: ['route_plan_id', 'route_execution_id', 'route_id', 'seller_id', 'seller_load_id', 'id'],
};
const candidateColumnsByEntity: Record<string, string[]> = {
  warehouse_order: ['id','kind','operator_id','created_by','document','created_at','updated_at'],
  warehouse_movement: ['id','batch_id','product_id','operator_id','delta','actor_user_id','reason','notes','created_at'],
  commission_payment: ['id', 'user_id', 'requested_amount', 'paid_amount', 'note', 'created_at', 'created_by'],
  seller_journey: ['id', 'seller_id', 'operator_id', 'route_id', 'started_at', 'finished_at', 'status', 'created_at', 'updated_at'],
  route_execution: ['id', 'route_assignment_id', 'route_id', 'seller_id', 'operator_id', 'status', 'started_at', 'completed_at', 'current_store_id', 'created_at', 'updated_at'],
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
    'name',
    'contact_name',
    'assigned_to',
    'created_by',
    'converted_store_id',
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
    'visit_day',
    'trial_started_at',
    'trial_ends_at',
    'route_waiting_since',
    'route_waiting_reason',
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
    'repeat_of_visit_id',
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
    'domain_state',
    'final_outcome',
    'no_sale_reason',
    'tendero_ausente_reason',
    'closed_store_photo_id',
    'attempts',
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
    ...saleDocumentFields,
    'id',
    'deleted_at',
    'superseded_by',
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
    'deleted_at',
    'superseded_by',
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
    'seller_payment_method',
    'seller_cash_received',
    'seller_cash_change',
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
    'expected_quantity',
    'received_quantity',
    'current_quantity',
    'created_at',
    'updated_at',
  ],
  route_closure: [
    'id',
    'journey_id',
    'started_at',
    'sync_manifest',
    'route_id',
    'route_plan_id',
    'route_execution_id',
    'seller_load_id',
    'seller_id',
    'operator_id',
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
  route_closure_item: ['id', 'route_closure_id', 'product_id', 'expected_quantity', 'counted_quantity', 'created_at', 'updated_at'],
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
    'operator_id',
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
  prospect: [{ field: 'first_sale_id', parentEntity: 'sale', parentLocalTable: 'sales' }],
  visit: [{ field: 'prospect_id', parentEntity: 'prospect', parentLocalTable: 'prospects' },
    { field: 'repeat_of_visit_id', parentEntity: 'visit', parentLocalTable: 'visits' }],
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
  route_closure: [
    { field: 'route_execution_id', parentEntity: 'route_execution', parentLocalTable: 'routeExecutions' },
    { field: 'journey_id', parentEntity: 'seller_journey', parentLocalTable: 'sellerJourneys' },
  ],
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

async function ensureRemotePayloadId(record: SyncQueueRecord, payload: Record<string, unknown>) {
  if (!('id' in payload)) return;
  if (isUuid(payload.id) && !localIdPrefixes.test(String(payload.id))) return;

  if (isUuid(record.payload.remote_id)) payload.id = record.payload.remote_id;
  else if (globalThis.crypto?.subtle) {
    // UUIDv5 keeps a legacy local identifier stable across retries and tabs.
    const namespace = Uint8Array.from('6ba7b8109dad11d180b400c04fd430c8'.match(/../g)!, byte => parseInt(byte, 16));
    const name = new TextEncoder().encode(`matca:${record.tableName}:${record.localId}`);
    const bytes = new Uint8Array(namespace.length + name.length);
    bytes.set(namespace); bytes.set(name, namespace.length);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-1', bytes)).slice(0, 16);
    digest[6] = (digest[6] & 15) | 80; digest[8] = (digest[8] & 63) | 128;
    const hex = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
    payload.id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  } else payload.id = createLocalId('sync');
  const nextPayload = { ...record.payload, id: payload.id };
  await updateQueuedPayload(record, nextPayload);
  record.payload = nextPayload;
}

function normalizeRemotePayload(record: SyncQueueRecord, payload: Record<string, unknown>) {
  if (record.entityName === 'route_execution' && payload.route_assignment_id && !isUuid(payload.route_assignment_id)) payload.route_assignment_id = null;
  if (record.entityName === 'route_load') {
    const statuses: Record<string, string> = {
      pending: 'pendiente_recepcion',
      received: 'recibida_conforme',
      started: 'iniciada',
      active: 'iniciada',
      closed: 'cerrada',
      completed: 'cerrada',
      cancelled: 'cancelada',
      canceled: 'cancelada',
    };
    const status = String(payload.status ?? '').toLowerCase();
    if (statuses[status]) payload.status = statuses[status];
  }

  if (record.entityName === 'sale') {
    if (payload.client_uuid && !isUuid(payload.client_uuid)) payload.client_uuid = payload.id;
    const status = String(payload.status ?? '').toLowerCase();
    if (!status || status === 'capturado' || status === 'cobrada') {
      // The shared schema records payment separately; `sales` only accepts the
      // captured state for a completed local sale.
      payload.status = 'capturada';
    }
  }

  if (record.entityName === 'payment') {
    const status = String(payload.status ?? '').toLowerCase();
    if (!status || status === 'registrado') {
      payload.status = 'capturado';
    }
  }
}

async function discoverRemoteColumns(record: SyncQueueRecord) {
  const cached = remoteColumnCache.get(record.tableName);
  if (cached) return cached;

  const candidateColumns = [...new Set([...Object.keys(record.payload), ...(candidateColumnsByEntity[record.entityName] ?? [])])].filter(
    (column) => !internalColumns.has(column),
  );
  const validColumns = new Set(candidateColumns);

  // Probe together: hundreds of individual requests made recovery slow on phones.
  while (validColumns.size > 0) {
    // GET with zero rows preserves PostgreSQL error details; HEAD strips them.
    const { error } = await supabase.from(record.tableName).select([...validColumns].join(',')).limit(0);
    if (!error) break;
    const missing = error.message.match(/column\s+(?:[\w"]+\.)?"?(\w+)"?\s+does not exist/i)?.[1]
      ?? error.message.match(/Could not find the ['"]([^'"]+)['"] column/i)?.[1];
    if (!['42703', 'PGRST204'].includes(String(error.code)) || !missing || !validColumns.delete(missing)) {
      // Authentication/network failures must not masquerade as an empty schema.
      throw buildSyncError(record, `/rest/v1/${record.tableName}`, record.payload, error);
    }
  }
  if (!validColumns.has('id')) throw new Error(`No se pudo verificar la tabla ${record.tableName}.`);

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
  if (record.entityName === 'route_closure' && record.payload.sync_manifest && !columns.has('sync_manifest')) {
    throw syncConflict('El servidor aun no admite verificar jornadas completas. El cierre sigue guardado; no se envio sin su lista de comprobacion.');
  }
  const localRecord = await getLocalRecordForPayload(record);
  const fullStockSale = record.entityName === 'sale' && record.payload.document_evidence_only
    && await needsSellerStockConfirmation(localRecord, await offlineDb.syncQueue.toArray());
  const merged = mergeRemotePayload(fullStockSale ? { ...record, payload: { ...record.payload, document_evidence_only: false } } : record, localRecord);
  if (record.entityName === 'visit') {
    // Administrative closure metadata belongs exclusively to the reviewed server RPC.
    delete merged.administrative_closed_at;
    delete merged.administrative_closed_by;
    delete merged.administrative_close_reason;
  }
  if (record.entityName === 'prospect') {
    merged.name = merged.commercial_name || merged.name;
    merged.contact_name ??= merged.responsible;
    merged.assigned_to ??= merged.prospectist_user_id;
    merged.created_by ??= merged.prospectist_user_id;
    if (merged.first_sale_id) {
      const sale = await findLocalRecord('sales', String(merged.first_sale_id));
      // Upload the prospect first, then restore this FK after its sale is acknowledged.
      // Keep the complete local record so a failed sale remains recoverable.
      if (sale && !sale.remote_id) delete merged.first_sale_id;
      else if (sale?.remote_id) merged.first_sale_id = sale.remote_id;
    }
  }
  if (record.entityName === 'route_load_item') {
    merged.expected_quantity ??= merged.planned_quantity ?? merged.quantity ?? 0;
    const load = await offlineDb.routeLoads.get(String(merged.seller_load_id ?? ''));
    if (load?.received_at || load?.inventory_applied_at) {
      merged.received_quantity ??= merged.loaded_quantity ?? merged.quantity ?? merged.expected_quantity;
      merged.current_quantity ??= merged.received_quantity;
    }
  }
  if (record.entityName === 'route_closure_item') {
    merged.expected_quantity = merged.quantity ?? merged.expected_quantity;
    delete merged.quantity;
  }
  const payload = pickPayloadColumns(merged, [...columns]);
  const protectedFields: Record<string, string[]> = {
    visit: [...(guardedVisitSyncEnabled ? ['domain_state', 'final_outcome', 'no_sale_reason', 'tendero_ausente_reason', 'closed_store_photo_id', 'attempts'] : []),
      ...(merged.repeat_of_visit_id ? ['repeat_of_visit_id'] : [])],
    warehouse_order: ['kind','operator_id','created_by','document'],
    warehouse_movement: ['batch_id','product_id','operator_id','delta','actor_user_id','reason'],
    operator_inventory_transfer: ['product_id','owner_operator_id','source_operator_id','target_operator_id','quantity','status','requested_by','confirmed_by'],
    operator_inventory_movement: ['product_id','owner_operator_id','custodian_operator_id','quantity','direction','movement_type','reference_id','actor_user_id'],
    sale: ['total', 'subtotal', 'visit_id', 'store_id', 'seller_id'],
    sale_item: ['sale_id', 'product_id', 'quantity', 'unit_price'],
    payment: ['amount', 'seller_id', 'store_id', ...(guardedVisitSyncEnabled ? ['visit_id', 'seller_payment_method', 'seller_cash_received', 'seller_cash_change'] : [])],
    change: ['store_id', 'visit_id', 'seller_id', 'change_type'],
    change_item: ['change_id', 'product_id', 'quantity', 'direction'],
    commission_payment: ['user_id', 'requested_amount', 'paid_amount', 'created_by'],
    product: ['name', 'sku', 'current_stock', 'sale_price', 'cost_price', 'is_active'],
    inventory: ['product_id', 'quantity', 'seller_id', 'visit_id', 'store_id'],
    seller_journey: ['seller_id', 'status', 'started_at', 'finished_at'],
    route_reception: ['route_closure_id', 'supervisor_id', 'cash_expected', 'cash_received', 'total_expected_units', 'total_received_units', 'notes'],
    route_reception_item: ['route_reception_id', 'product_id', 'expected_quantity', 'received_quantity', 'discrepancy_quantity', 'discrepancy_reason'],
    route_closure_item: ['route_closure_id', 'product_id', 'expected_quantity'],
    route_closure: ['seller_id', 'journey_id', 'route_execution_id', 'sync_manifest', 'reception_id', 'reception_status',
      'daily_closure_status', 'daily_closure_closed_at', 'daily_closure_received_cash', 'daily_closure_justification', 'daily_closure_snapshot'],
  };
  const unsupported = (protectedFields[record.entityName] ?? []).filter(field => field in merged && merged[field] != null && !columns.has(field));
  if (unsupported.length) throw syncConflict(`Faltan campos en ${record.tableName}: ${unsupported.join(', ')}. La informacion local no se descarto.`);
  if (record.entityName === 'product' && ['name', 'sku'].some(field => field in payload && !String(payload[field] ?? '').trim())) {
    throw Object.assign(new Error('Actualizacion de producto invalida: nombre o SKU vacio. No se modificaron sus datos.'), { code: '23514' });
  }
  if (record.entityName === 'sale') {
    const missingEvidence = Object.keys(getSaleDocumentEvidence(merged)).filter(field => !columns.has(field));
    if (missingEvidence.length) throw new Error('Falta actualizar el esquema de comprobantes en Supabase. La evidencia sigue guardada en este equipo.');
  }
  await ensureRemotePayloadId(record, payload);
  normalizeRemotePayload(record, payload);
  if (record.entityName === 'visit' && guardedVisitSyncEnabled && typeof payload.attempts === 'string') {
    try { payload.attempts = JSON.parse(payload.attempts); }
    catch { throw syncConflict('Los intentos de la visita no son validos. Se conservaron sin enviar una visita incompleta.'); }
  }
  if (record.entityName === 'visit' && guardedVisitSyncEnabled && Array.isArray(payload.attempts)) {
    const aliases = new Set([record.localId, ...recordAliases(localRecord ?? {}), payload.id].filter(Boolean).map(String));
    payload.attempts = payload.attempts.map(attempt => attempt && typeof attempt === 'object'
      && aliases.has(String(attempt.visitId)) ? { ...attempt, visitId: payload.id } : attempt);
  }
  if (record.entityName === 'sale') record.acknowledgedDocumentSignature = saleDocumentSignature(payload);

  if (record.entityName === 'inventory') {
    payload.created_at = String(record.payload.updated_offline_at ?? record.payload.created_at ?? nowIso());
  }

  return payload;
}

function mergeRemotePayload(record: SyncQueueRecord, localRecord: Record<string, unknown> | null): Record<string, unknown> {
  if (record.entityName === 'sale' && record.payload.document_evidence_only) {
    return { id: record.payload.remote_id ?? record.localId,
      ...getSaleDocumentEvidence({ ...(localRecord ?? {}), ...record.payload }) };
  }
  if (record.entityName === 'product' && record.operation === 'update') return { ...record.payload };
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
  return String(record.localId ?? record.payload.local_id ?? record.payload.id);
}

function isValidRemoteId(record: SyncQueueRecord, remoteId: unknown) {
  if (typeof remoteId !== 'string') return false;
  if (!isUuid(remoteId)) return false;
  if (localIdPrefixes.test(remoteId)) return false;
  return true;
}

async function updateQueuedPayload(record: SyncQueueRecord, payload: Record<string, unknown>, status?: SyncStatus) {
  if (!record.id) return;
  await offlineDb.transaction('rw', offlineDb.syncQueue, async () => {
  const latest = await offlineDb.syncQueue.get(record.id!);
  if (!latest) return;
  const next = { ...latest.payload };
  for (const [key, value] of Object.entries(payload)) {
    if (JSON.stringify(latest.payload[key]) === JSON.stringify(record.payload[key])) next[key] = value;
  }
  await offlineDb.syncQueue.update(record.id!, {
    payload: next,
    ...(status ? { status } : {}),
    ...(status === 'pending' ? { errorMessage: null } : {}),
    updatedAt: nowIso(),
  });
  });
}

async function markQueuedRecordAsUpdate(record: SyncQueueRecord, remoteId: string) {
  if (!record.id) return;

  const payload = {
    ...record.payload,
    remote_id: remoteId,
  };

  await updateQueuedPayload(record, payload);

  record.operation = 'update';
  record.payload = payload;
}

function recordAliases(row: Record<string, unknown>) {
  return [row.id, row.local_id, row.remote_id].filter(Boolean).map(String);
}

function isTerminalVisit(row: Record<string, unknown>) {
  return row.domain_state === 'FINALIZADA' || ['cerrada', 'completada'].includes(String(row.status));
}

function confirmedCommercialAliases(rows: Record<string, unknown>[], amounts: string[], identities: string[]) {
  const canonical = canonicalCommercialRows(rows);
  const byRemoteId = new Map(canonical.map(row => [String(row.remote_id ?? row.id ?? row.local_id), row]));
  for (const row of rows.filter(isLiveCommercialRow)) {
    const confirmed = byRemoteId.get(String(row.remote_id ?? row.id ?? row.local_id));
    if (!confirmed || confirmed === row) continue;
    if (amounts.some(field => !Number.isFinite(Number(row[field])) || Number(row[field]) !== Number(confirmed[field]))
      || identities.some(field => row[field] != null && confirmed[field] != null && row[field] !== confirmed[field])) {
      throw syncConflict('Las copias locales de una operacion confirmada tienen datos distintos. Se conserva el cierre para revision.');
    }
  }
  return canonical;
}

async function operationalDependencyReason(record: SyncQueueRecord): Promise<string | null> {
  const local = await getLocalRecordForPayload(record);
  const source = { ...(local ?? {}), ...record.payload };
  const closing = record.entityName === 'visit' && isTerminalVisit(source);
  if (!closing && record.entityName !== 'payment' && record.entityName !== 'inventory') return null;
  const visit = closing ? source : await findLocalRecord('visits', String(source.visit_id ?? ''));
  const visitIds = new Set([closing ? record.localId : source.visit_id, ...recordAliases(visit ?? {})].filter(Boolean).map(String));
  if (!visitIds.size) return null;
  const active = (row: Record<string, unknown>) => !row.deleted_at && !row.superseded_by;
  const sales = (await offlineDb.sales.where('visit_id').anyOf([...visitIds]).toArray()).filter(active);
  const saleIds = new Set(sales.flatMap(recordAliases));
  const activeSaleIds = new Set(sales.filter(row => row.status !== 'cancelada').flatMap(recordAliases));
  const items = saleIds.size ? (await offlineDb.saleItems.where('sale_id').anyOf([...saleIds]).toArray()).filter(active) : [];
  const queue = await offlineDb.syncQueue.toArray();
  const pendingSale = queue.some(row => row.status !== 'synced' && (
    row.entityName === 'sale' && (saleIds.has(row.localId) || visitIds.has(String(row.payload.visit_id)))
    || row.entityName === 'sale_item' && saleIds.has(String(row.payload.sale_id))));
  if (pendingSale || [...sales, ...items.filter(row => activeSaleIds.has(String(row.sale_id)))].some(row => !row.remote_id || row.sync_status !== 'synced')) {
    return 'La operacion espera que se confirme la venta completa con todos sus productos.';
  }
  if (!closing) return null;
  const changes = (await offlineDb.changes.where('visit_id').anyOf([...visitIds]).toArray()).filter(active);
  const changeIds = new Set(changes.flatMap(recordAliases));
  const changeItems = changeIds.size ? (await offlineDb.changeItems.where('change_id').anyOf([...changeIds]).toArray()).filter(active) : [];
  const payments = (await offlineDb.payments.where('visit_id').anyOf([...visitIds]).toArray()).filter(row =>
    active(row) && !['cancelado', 'cancelada', 'anulado', 'anulada', 'cancelled', 'canceled'].includes(String(row.status)));
  if (queue.some(row => row.status !== 'synced' && (
    ['payment', 'change', 'inventory'].includes(row.entityName) && visitIds.has(String(row.payload.visit_id))
    || row.entityName === 'change_item' && changeIds.has(String(row.payload.change_id))))
    || [...changes, ...changeItems, ...payments].some(row => !row.remote_id || row.sync_status !== 'synced')) {
    return 'El cierre de visita espera la confirmacion de cobros, cambios e inventario. Todo sigue guardado en este equipo.';
  }
  for (const sale of [...sales, ...changes]) {
    const ids = Array.isArray(sale.inventory_movement_ids) ? sale.inventory_movement_ids.map(String) : [];
    if (ids.some(id => !queue.some(row => row.entityName === 'inventory'
      && (row.localId === id || String(row.payload.id) === id) && row.status === 'synced'))) {
      return 'El cierre espera la confirmacion de todos los movimientos de inventario de la venta o los cambios.';
    }
  }
  if (source.final_outcome === 'VENTA_REALIZADA') {
    // Keep dependency checks on every local copy; only confirmed financial identities are counted once.
    const confirmedSales = confirmedCommercialAliases(sales, ['total'], ['seller_id', 'store_id', 'sale_type']);
    const confirmedPayments = confirmedCommercialAliases(payments, ['amount'], ['seller_id', 'store_id']);
    if (confirmedSales.length !== 1 || !items.length) throw syncConflict('La visita con venta no tiene una venta completa y unica. Se conserva para revision.');
    const total = Number(confirmedSales[0].total);
    const paid = confirmedPayments.reduce((sum, payment) => sum + Number(payment.amount), 0);
    if (!Number.isFinite(total) || !Number.isFinite(paid)
      || (confirmedSales[0].sale_type !== 'credito' && Math.round(total * 100) !== Math.round(paid * 100))) {
      throw syncConflict('El cobro no coincide con la venta de esta visita. No se confirmo el cierre; revisa los datos conservados.');
    }
  }
  return null;
}

async function sendGuardedVisit(record: SyncQueueRecord, payload: Record<string, unknown>) {
  assertSyncSession();
  const local = await getLocalRecordForPayload(record);
  let packet = payload;
  if (isTerminalVisit(payload)) {
    const aliases = [...new Set([record.localId, ...recordAliases(local ?? {}), payload.id].filter(Boolean).map(String))];
    const sales = await offlineDb.sales.where('visit_id').anyOf(aliases).toArray();
    const changes = await offlineDb.changes.where('visit_id').anyOf(aliases).toArray();
    const ids = [...new Set([...sales, ...changes].filter(row => !row.deleted_at && !row.superseded_by)
      .flatMap(row => Array.isArray(row.inventory_movement_ids) ? row.inventory_movement_ids.map(String) : []))];
    const queue = await offlineDb.syncQueue.toArray();
    const remoteIds = ids.map(id => {
      const confirmed = queue.filter(row => row.entityName === 'inventory' && row.status === 'synced'
        && (row.localId === id || String(row.payload.id) === id || String(row.payload.remote_id) === id)).at(-1);
      const remoteId = String(confirmed?.payload.remote_id ?? confirmed?.payload.id ?? id);
      if (!isUuid(remoteId)) throw syncConflict('Falta la identidad confirmada de un movimiento de inventario. Se conserva el cierre para revision.');
      return remoteId;
    });
    packet = { ...payload, completion_movement_ids: [...new Set(remoteIds)] };
  }
  const { data, error } = await supabase.rpc('sync_visit', { p_visit: packet,
    p_expected_version: record.payload.server_updated_at ?? local?.server_updated_at ?? null });
  if (error) throw buildSyncError(record, '/rest/v1/rpc/sync_visit', payload, error);
  if (!data?.id || String(data.id) !== String(payload.id) || !data.updated_at) {
    throw syncConflict('El servidor no confirmo la visita completa. Se conserva para reintentar.');
  }
  record.acknowledgedServerVersion = String(data.updated_at);
  return String(data.id);
}

async function ensureVisitReference(record: SyncQueueRecord) {
  const local = await getLocalRecordForPayload(record);
  if (local?.remote_id) return;
  const payload = await getRemotePayload(record);
  const { data: existing, error } = await supabase.from('visits').select('*').eq('id', payload.id).maybeSingle();
  if (error) throw buildSyncError(record, '/rest/v1/visits', payload, error);
  if (existing && ['seller_id', 'store_id', 'operator_id'].some(field => !fieldMatches(payload[field], existing[field]))) {
    throw syncConflict('La referencia de visita pertenece a otra operacion. No se modifico.');
  }
  const bootstrap = { ...payload, status: 'en_curso', domain_state: 'EN_PRIMER_INTENTO', final_outcome: null,
    departure_at: null, no_sale_reason: null, tendero_ausente_reason: null, closed_store_photo_id: null, attempts: [] };
  const remoteId = existing ? String(existing.id) : await sendGuardedVisit(record, bootstrap);
  assertSyncSession();
  const version = String(existing?.updated_at ?? record.acknowledgedServerVersion);
  await offlineDb.transaction('rw', offlineDb.visits, offlineDb.syncQueue, async () => {
    await offlineDb.visits.update(record.localId, { remote_id: remoteId, server_updated_at: version });
    await updateQueuedPayload(record, { ...record.payload, remote_id: remoteId, server_updated_at: version });
  });
  record.payload = { ...record.payload, remote_id: remoteId, server_updated_at: version };
}

async function resolveDependencies(record: SyncQueueRecord) {
  const dependencies = dependenciesByEntity[record.entityName] ?? [];
  const columns = dependencies.length ? await discoverRemoteColumns(record) : null;
  const entity = getEntityConfig(record);
  const nextPayload = { ...record.payload };

  for (const dependency of dependencies) {
    if (!columns?.has(dependency.field)) continue;
    if (record.entityName === 'prospect' && dependency.field === 'first_sale_id') {
      const prospect = await getLocalRecordForPayload(record);
      if (!prospect?.remote_id) continue;
    }
    const dependencyValue = nextPayload[dependency.field];
    if (!dependencyValue) continue;

    const parent = await findLocalRecord(dependency.parentLocalTable, String(dependencyValue));
    if (!parent) continue;

    if (record.entityName === 'visit' && dependency.field === 'repeat_of_visit_id' && parent.sync_status !== 'synced') {
      return { ready: false, payload: nextPayload, reason: 'La visita anterior debe sincronizar su cierre antes de enviar la siguiente.' };
    }

    const parentRemoteId = parent.remote_id ? String(parent.remote_id) : null;
    // An acknowledged parent still exists remotely while a later edit is pending.
    if (!parentRemoteId) {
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

  if (guardedVisitSyncEnabled) {
    const reason = await operationalDependencyReason(record);
    if (reason) {
      if (record.entityName === 'visit') await ensureVisitReference(record);
      return { ready: false, payload: record.payload, reason };
    }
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
    if (record.acknowledgedServerVersion) changes.server_updated_at = record.acknowledgedServerVersion;
    if (record.entityName === 'sale') {
      changes.document_evidence_synced_signature = record.acknowledgedDocumentSignature ?? saleDocumentSignature(record.payload);
    }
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

    for (const record of unsynced) {
      if (entity.entityName === 'inventory' && !record.store_id) continue;
      const localId = String(record.local_id ?? record.id ?? '');
      if (!localId) continue;

      const existing = (await offlineDb.syncQueue.where('localId').equals(localId).toArray())
        .some((queued) => queued.entityName === entity.entityName && queued.status !== 'synced');
      if (existing) continue;

      await enqueueOfflineOperation({
        localId,
        entityName: entity.entityName,
        actorUserId: record.sync_actor_user_id ? String(record.sync_actor_user_id) : record.seller_id ? String(record.seller_id) : record.prospectist_user_id ? String(record.prospectist_user_id) : record.supervisor_id ? String(record.supervisor_id) : null,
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

async function queueUnsyncedSaleDocuments() {
  for (const sale of await offlineDb.sales.toArray()) {
    if (sale.sync_status !== 'synced' || !sale.remote_id) continue;
    const signature = saleDocumentSignature(sale);
    if (!signature || signature === sale.document_evidence_synced_signature) continue;
    const localId = String(sale.local_id ?? sale.id);
    const queued = await offlineDb.syncQueue.where('localId').equals(localId).toArray();
    if (queued.some(row => row.entityName === 'sale' && row.status !== 'synced')) continue;
    await enqueueOfflineOperation({
      localId, entityName: 'sale', tableName: 'sales', operation: 'update',
      actorUserId: sale.seller_id ? String(sale.seller_id) : null,
      payload: { id: sale.remote_id, remote_id: sale.remote_id, document_evidence_only: true, ...getSaleDocumentEvidence(sale) },
    });
  }
}

async function queueProspectSaleLinks(saleRecord: SyncQueueRecord, remoteId: string) {
  if (saleRecord.entityName !== 'sale') return;
  const identities = new Set([saleRecord.localId, saleRecord.payload.id, saleRecord.payload.remote_id, remoteId].filter(Boolean).map(String));
  const prospects = await offlineDb.prospects.toArray();
  for (const prospect of prospects) {
    if (!prospect.first_sale_id || !identities.has(String(prospect.first_sale_id))) continue;
    const localId = String(prospect.local_id ?? prospect.id);
    const updated = { ...prospect, first_sale_id: remoteId, sync_status: 'pending' as const, updated_offline_at: nowIso() };
    await offlineDb.prospects.update(localId, updated);
    await enqueueOfflineOperation({ localId, entityName: 'prospect', tableName: 'prospects', operation: prospect.remote_id ? 'update' : 'upsert', payload: updated });
  }
}

async function preserveDeferredProspectLink(record: SyncQueueRecord) {
  if (record.entityName !== 'prospect') return;
  const prospect = await getLocalRecordForPayload(record);
  if (!prospect?.first_sale_id) return;
  const sale = await findLocalRecord('sales', String(prospect.first_sale_id));
  if (!sale || sale.remote_id) return;
  const payload = { ...prospect, sync_status: 'pending' as const };
  await offlineDb.prospects.update(record.localId, { sync_status: 'pending' });
  await enqueueOfflineOperation({ localId: record.localId, entityName: 'prospect', tableName: 'prospects', operation: 'update', payload });
}

async function sendRecord(record: SyncQueueRecord) {
  const payload = await getRemotePayload(record);
  assertSyncSession();
  const endpoint = `/rest/v1/${record.tableName}`;
  if (record.entityName === 'visit' && guardedVisitSyncEnabled) return sendGuardedVisit(record, payload);
  if (record.entityName === 'warehouse_order' || record.entityName === 'warehouse_movement') {
    return sendWarehousePacket(record, payload);
  }
  if (record.entityName === 'operator_inventory_transfer') return sendAtomicTransfer(record, payload);
  if (record.entityName === 'operator_inventory_movement' && payload.reference_type === 'operator_inventory_transfer') {
    const transfer = await findLocalRecord('operatorInventoryTransfers', String(payload.reference_id));
    if (!transfer) throw syncConflict('Falta la transferencia completa. Se conservaron sus movimientos.');
    const parent: SyncQueueRecord = { ...record, id: undefined, localId: String(transfer.local_id),
      entityName: 'operator_inventory_transfer', tableName: 'operator_inventory_transfers', payload: transfer };
    await sendAtomicTransfer(parent, await getRemotePayload(parent));
    return String(payload.id);
  }

  if (record.entityName === 'inventory' && !payload.store_id) {
    // Warehouse/load adjustments are not store movements. Their own load
    // records are synchronized separately, so this legacy row is local-only.
    throw syncConflict('Este movimiento no tiene la referencia necesaria para subir al servidor. Se conserva localmente para revision.');
  }

  if (record.entityName === 'product' && 'current_stock' in payload) {
    const id = String(record.payload.remote_id ?? payload.id);
    const { data: remote, error } = await supabase.from(record.tableName).select('*').eq('id', id).maybeSingle();
    if (error) throw buildSyncError(record, endpoint, payload, error);
    if (!remote) {
      if (record.operation === 'update') throw syncConflict('El producto ya no esta disponible para actualizar su inventario.');
      return sendUpsertById(record, payload, endpoint);
    }
    if (record.operation !== 'update' && !record.payload.server_updated_at && Object.entries(payload).some(([key, value]) => !['id', 'created_at', 'updated_at'].includes(key) && !fieldMatches(value, remote[key]))) {
      throw syncConflict('Este equipo conserva una copia antigua del producto. No se reemplazaron sus datos ni existencias.');
    }
    if (Number(remote.current_stock) !== Number(payload.current_stock)) {
      const base = record.payload.server_updated_at;
      if (!base || base !== remote.updated_at) throw syncConflict('El inventario del almacen cambio en otro equipo. Se conserva el movimiento local para conciliacion; no se reemplazo el stock del servidor.');
      return updateRemoteRecord(record, payload, endpoint, id, String(base));
    }
    const remaining = { ...payload };
    delete remaining.current_stock;
    if (Object.keys(remaining).some(key => key !== 'id' && key !== 'updated_at')) return updateRemoteRecord(record, remaining, endpoint, id, remote.updated_at);
    return id;
  }

  if (record.entityName === 'inventory' || record.entityName === 'operator_inventory_movement' || record.entityName === 'payment' || record.entityName === 'commission_payment'
    || guardedVisitSyncEnabled && ['change', 'change_item'].includes(record.entityName)) {
    return sendImmutableMovement(record, payload, endpoint);
  }

  if (record.entityName === 'route_execution') {
    return sendRouteExecution(record, payload, endpoint);
  }
      if (atomicSmartProductionEnabled && ['smart_production_order','smart_production_order_item'].includes(record.entityName)) {
        const orderId = record.entityName === 'smart_production_order' ? record.localId : String(record.payload.production_order_id);
        return sendSmartProductionPacket(record,orderId);
      }
      if (['smart_production_order','smart_production_order_item','route_load_proposal','route_load_proposal_item'].includes(record.entityName)) {
      return sendIdempotentRouteRecord(record, payload, endpoint, [['id']]);
    }

  if (record.entityName === 'sale' || record.entityName === 'sale_item') {
    if (record.entityName === 'sale_item' && atomicSaleUpdatesEnabled) {
      const parent = await findLocalRecord('sales', String(payload.sale_id));
      if (parent?.remote_id) {
        const queued = (await offlineDb.syncQueue.toArray()).find(row => row.entityName === 'sale' && row.localId === parent.local_id && row.status !== 'synced');
        const header: SyncQueueRecord = queued ?? { ...record, id: undefined, localId: String(parent.local_id),
          entityName: 'sale', tableName: 'sales', payload: { ...parent } };
        await sendAtomicSale(header, await getRemotePayload(header), '/rest/v1/sales', String(parent.remote_id));
          const acknowledgedItem = await findLocalRecord('saleItems', record.localId);
          if (acknowledgedItem?.sync_status === 'synced' && (acknowledgedItem.deleted_at || isZeroSaleItem(acknowledgedItem))) return undefined;
          if (!acknowledgedItem?.remote_id) throw syncConflict('El servidor no confirmo la partida de esta venta.');
          record.acknowledgedServerVersion = String(acknowledgedItem.server_updated_at);
          record.payload = { ...record.payload, remote_id: acknowledgedItem.remote_id, server_updated_at: acknowledgedItem.server_updated_at };
          return String(acknowledgedItem.remote_id);
      }
    }
    return sendCommercialRecord(record, payload, endpoint);
  }

  if (record.entityName === 'seller_journey') {
    return sendIdempotentRouteRecord(record, payload, endpoint,
      payload.status === 'active' ? [['seller_id', 'status']] : []);
  }

  if (record.entityName === 'route_load') {
    return sendRouteLoad(record, payload, endpoint);
  }

  if (record.entityName === 'route_load_item') {
    return sendRouteLoadItem(record, payload, endpoint);
  }

  if (record.entityName === 'route_closure') {
    return sendRouteClosure(record, payload, endpoint);
  }

  if (record.entityName === 'route_closure_item') {
    return sendRouteClosureItem(record, payload, endpoint);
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
    const { error } = await supabase.from(record.tableName).update(updatePayload).eq('id', remoteId).select('id').single();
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

async function sendWarehousePacket(record: SyncQueueRecord, payload: Record<string, unknown>) {
  const batchId = record.entityName === 'warehouse_order' ? record.localId : String(payload.batch_id);
  if (atomicSmartProductionEnabled && await findLocalRecord('smartProductionOrders',batchId)) {
    return sendSmartProductionPacket(record,batchId);
  }
  if (atomicLoadReceptionEnabled) {
    const load = await findLocalRecord('routeLoads',batchId);
    if (load) {
      const header: SyncQueueRecord = { ...record,id:undefined,entityName:'route_load',tableName:'seller_loads',
        localId:String(load.local_id),payload:{...load} };
      await sendAtomicLoad(header,await getRemotePayload(header),'/rest/v1/seller_loads');
      return String(payload.id);
    }
  }
  const order = await offlineDb.warehouseOrders.get(batchId);
  const rows = await offlineDb.warehouseMovements.where('batch_id').equals(batchId).toArray();
  const movements = rows.map(row => Object.fromEntries(candidateColumnsByEntity.warehouse_movement
    .filter(field => row[field] !== undefined).map(field => [field, row[field]])));
  const actor = await getSyncRecordOwner(record);
  if (!actor || movements.some(row => row.actor_user_id !== actor)) throw syncConflict('El lote contiene movimientos de otra cuenta.');
  const orderPayload = order ? Object.fromEntries(candidateColumnsByEntity.warehouse_order
    .filter(field => order[field] !== undefined).map(field => [field, order[field]])) : payload;
  assertSyncSession();
  const rpc = order ? 'commit_warehouse_order' : 'apply_warehouse_batch';
  const { data, error } = await supabase.rpc(rpc, order
    ? { p_order: orderPayload, p_movements: movements, p_expected_version: order.server_updated_at ?? null }
    : { p_movements: movements });
  if (error) throw buildSyncError(record, `/rest/v1/rpc/${rpc}`, payload, error);
  assertSyncSession();
    if (order && (data?.id !== orderPayload.id || !data?.updated_at) || !order && !Array.isArray(data?.movements)) {
    throw syncConflict('El servidor no confirmo el lote completo.');
  }
    {
      if (!Array.isArray(data?.movements)) throw syncConflict('El servidor no confirmo los movimientos de la orden.');
      const confirmedIds = new Set(data.movements.map((row: { id?: unknown }) => row.id));
      if (confirmedIds.size !== movements.length || movements.some(row => !confirmedIds.has(row.id))) {
        throw syncConflict('El servidor no confirmo todos los movimientos del lote. Se conserva la cola para reintentar.');
      }
    }
  if (record.entityName === 'warehouse_order') record.acknowledgedServerVersion = String(data.updated_at);
  return String(payload.id);
}

async function sendSmartProductionPacket(record: SyncQueueRecord,orderId:string) {
  const order = await findLocalRecord('smartProductionOrders',orderId);
  if (!order) throw syncConflict('Falta la orden de produccion completa.');
  const queue = await offlineDb.syncQueue.toArray();
  const parent = queue.find(row=>row.entityName==='smart_production_order' && row.localId===String(order.local_id))
    ?? {...record,id:undefined,entityName:'smart_production_order' as const,tableName:'smart_production_orders',localId:String(order.local_id),payload:{...order}};
  const actor = await getSyncRecordOwner(record);
  if (!actor || await getSyncRecordOwner(parent)!==actor) throw syncConflict('La produccion pertenece a otra cuenta.');
  const header = await getRemotePayload(parent);
  const aliases=[...new Set([order.local_id,order.id,order.remote_id].filter(Boolean).map(String))];
  const items=await offlineDb.smartProductionOrderItems.where('production_order_id').anyOf(aliases).toArray();
  const versions: Record<string,unknown> = {[String(header.id)]:parent.payload.server_updated_at ?? order.server_updated_at ?? null};
  const details: Array<{item:Record<string,unknown>;child:SyncQueueRecord;payload:Record<string,unknown>}> = [];
  for (const item of items) {
    const child = queue.find(row=>row.entityName==='smart_production_order_item' && row.localId===String(item.local_id))
      ?? {...parent,id:undefined,entityName:'smart_production_order_item' as const,tableName:'smart_production_order_items',localId:String(item.local_id),payload:{...item}};
    if (await getSyncRecordOwner(child)!==actor) throw syncConflict('Hay productos de otra cuenta en la produccion.');
    const payload=await getRemotePayload(child);
    payload.production_order_id=header.id;
    versions[String(payload.id)]=child.payload.server_updated_at ?? item.server_updated_at ?? null;
    details.push({item,child,payload});
  }
  const movements=(await offlineDb.warehouseMovements.where('batch_id').anyOf(aliases).toArray()).map(row=>
    Object.fromEntries(candidateColumnsByEntity.warehouse_movement.filter(field=>row[field]!==undefined).map(field=>[field,row[field]])));
  if (movements.some(row=>row.actor_user_id!==actor)) throw syncConflict('El inventario de produccion tiene otro autor.');
  assertSyncSession();
  const {data,error}=await supabase.rpc('commit_smart_production',{p_order:header,p_items:details.map(row=>row.payload),p_movements:movements,p_versions:versions});
  if (error) throw buildSyncError(record,'/rest/v1/rpc/commit_smart_production',header,error);
  assertSyncSession();
  const accepted=data?.item_ids as Array<{id:string;product_id:string;updated_at:string}> | undefined;
  const confirmed=data?.movements as Array<{id:string}> | undefined;
  if (data?.id!==header.id || !data?.updated_at || !data?.operator_id || !Array.isArray(accepted) || accepted.length!==details.length
    || new Set(accepted.map(item=>item.id)).size!==details.length || details.some(row=>!accepted.some(item=>item.id===row.payload.id && item.product_id===row.payload.product_id && item.updated_at))
    || !Array.isArray(confirmed) || confirmed.length!==movements.length || new Set(confirmed.map(row=>row.id)).size!==movements.length
    || movements.some(row=>!confirmed.some(item=>item.id===row.id))) throw syncConflict('El servidor no confirmo toda la produccion y su inventario.');
  await offlineDb.transaction('rw',offlineDb.smartProductionOrders,offlineDb.smartProductionOrderItems,offlineDb.syncQueue,async()=>{
    const binding={remote_id:data.id,server_updated_at:data.updated_at,operator_id:data.operator_id};
    await offlineDb.smartProductionOrders.update(String(order.local_id),binding);
    await updateQueuedPayload(parent,{...parent.payload,...binding});
    for (const row of details) {
      const item=accepted.find(item=>item.id===row.payload.id)!;
      const metadata={remote_id:item.id,server_updated_at:item.updated_at};
      await offlineDb.smartProductionOrderItems.update(String(row.item.local_id),metadata);
      await updateQueuedPayload(row.child,{...row.child.payload,...metadata});
    }
  });
  if (record.entityName==='smart_production_order') record.acknowledgedServerVersion=String(data.updated_at);
  if (record.entityName==='smart_production_order_item') record.acknowledgedServerVersion=String(accepted.find(item=>item.id===record.payload.id)?.updated_at);
  return String(record.payload.remote_id ?? record.payload.id);
}

  async function sendAtomicTransfer(record: SyncQueueRecord, payload: Record<string, unknown>) {
  const rows = await offlineDb.operatorInventoryMovements.toArray();
  const paired = rows.filter(row => row.reference_id === record.localId || row.reference_id === payload.id);
  const outgoing = paired.find(row => row.direction === 'OUT');
  const incoming = paired.find(row => row.direction === 'IN');
  if (paired.length !== 2 || !outgoing || !incoming) throw syncConflict('La transferencia no tiene sus dos movimientos completos.');
  const packet = (row: Record<string, unknown>) => Object.fromEntries(candidateColumnsByEntity.operator_inventory_movement
    .filter(field => row[field] !== undefined).map(field => [field, row[field]]));
  assertSyncSession();
  const { data, error } = await supabase.rpc('confirm_operator_transfer', { p_transfer: payload, p_out: packet(outgoing), p_in: packet(incoming) });
  if (error) throw buildSyncError(record, '/rest/v1/rpc/confirm_operator_transfer', payload, error);
  assertSyncSession();
  if (!data?.id || !data?.updated_at) throw syncConflict('El servidor no confirmo la transferencia completa.');
  record.acknowledgedServerVersion = String(data.updated_at);
  return String(data.id);
}

async function sendUpsertById(record: SyncQueueRecord, payload: Record<string, unknown>, endpoint: string) {
  assertSyncSession();
  const { data, error } = await supabase.from(record.tableName).upsert(payload, { onConflict: 'id' }).select('*').single();
  if (error) {
    throw buildSyncError(record, endpoint, payload, error);
  }
  if (data?.updated_at) record.acknowledgedServerVersion = String(data.updated_at);
  return String(payload.id ?? record.payload.remote_id ?? record.localId);
}

function syncConflict(message: string) {
  return Object.assign(new Error(message), { code: 'SYNC_CONFLICT' });
}

function fieldMatches(left: unknown, right: unknown) {
  if (left === right || (left == null && right == null)) return true;
  if (typeof left === 'number' || typeof right === 'number') return Number(left) === Number(right);
  return false;
}

async function sendImmutableMovement(record: SyncQueueRecord, payload: Record<string, unknown>, endpoint: string, naturalKeys: string[][] = []) {
  let id = String(record.payload.remote_id ?? payload.id);
  const read = () => supabase.from(record.tableName).select('*').eq('id', id).maybeSingle();
  const acknowledge = (remote: Record<string, unknown>) => {
    const fields = record.entityName === 'change' ? ['store_id', 'visit_id', 'seller_id', 'change_type']
      : record.entityName === 'change_item' ? ['change_id', 'product_id', 'quantity', 'direction']
      : record.entityName === 'route_reception'
      ? ['route_closure_id', 'supervisor_id', 'cash_expected', 'cash_received', 'total_expected_units', 'total_received_units', 'notes']
      : record.entityName === 'route_reception_item'
      ? ['route_reception_id', 'product_id', 'expected_quantity', 'received_quantity', 'discrepancy_quantity', 'discrepancy_reason']
      : record.entityName === 'commission_payment' ? ['user_id', 'requested_amount', 'paid_amount', 'created_by'] : record.entityName === 'payment'
      ? ['amount', 'store_id', 'visit_id', 'seller_id', 'payment_method_id', 'reference', 'status', 'paid_at', 'seller_payment_method', 'seller_cash_received', 'seller_cash_change']
      : ['quantity', 'product_id', 'seller_id', 'store_id', 'visit_id', 'reason', 'owner_operator_id', 'custodian_operator_id', 'direction', 'movement_type', 'reference_id'];
    if (fields.some(field => field in payload && !routeFieldMatches(field, payload[field], remote[field]))) {
      throw syncConflict('Este movimiento ya existe con otros datos. No se sobrescribio el cobro, la recepcion ni el inventario confirmado.');
    }
    return id;
  };
  const { data, error } = await read();
  if (error) throw buildSyncError(record, endpoint, payload, error);
  if (data) return acknowledge(data);
  const acknowledgeNaturalMatch = async () => {
    if (!naturalKeys.length) return null;
    const matchedId = await findRemoteRecordByNaturalKeys(record, payload, endpoint, naturalKeys);
    if (!matchedId) return null;
    id = matchedId;
    const match = await read();
    if (match.error) throw buildSyncError(record, endpoint, payload, match.error);
    if (!match.data) throw syncConflict('El registro confirmado cambio mientras se comprobaba el reintento. Vuelve a sincronizar.');
    return acknowledge(match.data);
  };
  const match = await acknowledgeNaturalMatch();
  if (match) return match;
  assertSyncSession();
  const { error: insertError } = await supabase.from(record.tableName).insert(payload);
  if (!insertError) return id;
  // Another request can commit this exact row and close its visit between our read and insert.
  // Confirm the immutable identity before treating a terminal-state guard as a failed payment.
  const retry = await read();
  if (!retry.error && retry.data) return acknowledge(retry.data);
  if (isDuplicateSyncError(insertError)) {
    const concurrentMatch = await acknowledgeNaturalMatch();
    if (concurrentMatch) return concurrentMatch;
  }
  throw buildSyncError(record, endpoint, payload, insertError);
}

async function sendCommercialRecord(record: SyncQueueRecord, payload: Record<string, unknown>, endpoint: string) {
  const columns = await discoverRemoteColumns(record);
  const selection = [...columns].join(',');
  const readById = async (id: string) => {
    const { data, error } = await supabase.from(record.tableName).select(selection).eq('id', id).maybeSingle();
    if (error) throw buildSyncError(record, endpoint, payload, error);
    return data as Record<string, unknown> | null;
  };
  const id = String(record.payload.remote_id ?? payload.id);
  const existing = await readById(id);
  const stockSale = record.entityName === 'sale' ? await getLocalRecordForPayload(record) : null;
  const pendingSellerStock = await needsSellerStockConfirmation(stockSale, await offlineDb.syncQueue.toArray());
  if (pendingSellerStock && (existing?.deleted_at || existing?.superseded_by)) throw syncConflict('La venta original fue retirada. Se conserva su salida de inventario para revisión.');
  // Older releases queued complete, already-synced headers to recover print proof.
  // They must not resubmit historical item aliases as a financial edit.
  if (record.entityName === 'sale' && !pendingSellerStock && !record.payload.document_evidence_only && existing
    && !existing.deleted_at && !existing.superseded_by && record.payload.sync_status === 'synced'
    && Object.keys(getSaleDocumentEvidence(payload)).length
    && ['visit_id', 'store_id', 'seller_id', 'seller_operator_id', 'subtotal', 'discount_total', 'total', 'status', 'sale_type']
      .every(field => routeFieldMatches(field, payload[field], existing[field]))) {
    const local = await getLocalRecordForPayload(record);
    const aliases = new Set([record.localId, payload.id, record.payload.remote_id].filter(Boolean).map(String));
    const children = await offlineDb.saleItems.where('sale_id').anyOf([...aliases]).toArray();
    const childIds = new Set(children.map(item => String(item.local_id)));
    const pendingChild = (await offlineDb.syncQueue.toArray()).some(row => row.entityName === 'sale_item'
      && row.status !== 'synced' && (childIds.has(row.localId) || aliases.has(String(row.payload.sale_id))));
    if (local && ['synced', 'syncing'].includes(String(local.sync_status)) && !pendingChild
      && !children.some(item => item.sync_status === 'pending' || item.sync_status === 'error')) {
      const documentPayload = { ...record.payload, document_evidence_only: true };
      await updateQueuedPayload(record, documentPayload);
      record.payload = documentPayload;
    }
  }
  if (record.entityName === 'sale' && !pendingSellerStock && (record.payload.document_evidence_only ||
    (existing?.superseded_by && Object.keys(getSaleDocumentEvidence(payload)).length > 0))) {
    let target = existing;
    const seen = new Set<string>();
    while (target?.superseded_by && !seen.has(String(target.id))) {
      seen.add(String(target.id));
      target = await readById(String(target.superseded_by));
    }
    if (!target?.id || target.deleted_at || target.superseded_by) throw new Error('No se encontro la venta original para sincronizar sus comprobantes.');
    const evidence = getSaleDocumentEvidence(payload);
    const missing = Object.fromEntries(Object.entries(evidence).filter(([field]) => !target![field]));
    if (Object.keys(missing).length) {
      // Recover print evidence only: a retired phone header must never replace reconciled money or quantities.
      await updateRemoteRecord(record, missing, endpoint, String(target.id));
    }
    return String(target.id);
  }
  // A repaired duplicate is an acknowledgement/alias, never a new write.
  if (existing?.superseded_by) return String(existing.superseded_by);
  if (existing?.deleted_at) return String(existing.id);
  const keys = record.entityName === 'sale' ? [['visit_id']] : [['sale_id', 'product_id']];
  const naturalId = existing?.id ? String(existing.id) : await findRemoteRecordByNaturalKeys(record, payload, endpoint, keys);
  if (naturalId) {
    const matched = await readById(naturalId);
    if (matched?.superseded_by) return String(matched.superseded_by);
    if (matched?.deleted_at) return String(matched.id);
    if (!matched) throw syncConflict('La venta ya no esta disponible. No se genero otra copia.');
    if (record.entityName === 'sale' && atomicSaleUpdatesEnabled) {
      return sendAtomicSale(record, payload, endpoint, naturalId);
    }
    const metadata = new Set(['id', 'client_uuid', 'idempotency_key', 'created_at', 'updated_at']);
    const changedFields = Object.keys(payload).filter(field => !metadata.has(field) && !routeFieldMatches(field, payload[field], matched[field]));
    if (!changedFields.length) {
      if (matched.updated_at) record.acknowledgedServerVersion = String(matched.updated_at);
      return naturalId;
    }
    const evidence = record.entityName === 'sale' ? getSaleDocumentEvidence(payload) : {};
    const missingEvidence = Object.fromEntries(Object.entries(evidence).filter(([field]) => !matched[field]));
    if (changedFields.every(field => field in missingEvidence)) {
      return updateRemoteRecord(record, missingEvidence, endpoint, naturalId, matched.updated_at ? String(matched.updated_at) : undefined);
    }
    const base = record.payload.server_updated_at ?? (await getLocalRecordForPayload(record))?.server_updated_at;
    if (!base || base !== matched.updated_at) throw syncConflict('La venta tiene una version diferente en el servidor. Se conservaron ambas versiones para revisar; no se duplico ni reemplazo su importe o estado.');
    return updateRemoteRecord(record, payload, endpoint, naturalId, matched?.updated_at ? String(matched.updated_at) : undefined);
  }
  if (record.entityName === 'sale' && atomicSaleCreationEnabled) return sendAtomicSale(record, payload, endpoint);
  assertSyncSession();
  const { data: inserted, error } = await supabase.from(record.tableName).insert(payload).select('*').single();
  if (!error) {
    if (inserted?.updated_at) record.acknowledgedServerVersion = String(inserted.updated_at);
    return String(payload.id);
  }
  if (isDuplicateSyncError(error)) {
    const retryId = await findRemoteRecordByNaturalKeys(record, payload, endpoint, keys);
    if (retryId) return sendCommercialRecord({ ...record, payload: { ...record.payload, remote_id: retryId } }, payload, endpoint);
  }
  throw buildSyncError(record, endpoint, payload, error);
}

async function needsSellerStockConfirmation(sale: Record<string, unknown> | null, queue: SyncQueueRecord[]) {
  if (!sale) return false;
  const ids = Array.isArray(sale.inventory_movement_ids) ? sale.inventory_movement_ids.map(String) : [];
  const matches = (row: SyncQueueRecord, id: string) => [row.localId, row.payload.id, row.payload.remote_id].some(alias => alias && String(alias) === id);
  const rows = queue.filter(row => ids.some(id => matches(row, id)));
  if (rows.some(row => row.entityName === 'inventory' && row.status !== 'synced' && row.payload.reason === 'SALIDA_VENTA_VENDEDOR')) return true;
  if (sale.seller_stock_confirmation_required === true && !sale.seller_stock_confirmed_at) return true;
  if (sale.seller_stock_confirmed_at || sale.inventory_source === 'warehouse') return false;
  if (!ids.length) return false;
  if (ids.every(id => rows.some(row => matches(row, id) && row.entityName === 'inventory'
    && row.status === 'synced' && row.payload.reason === 'SALIDA_VENTA_VENDEDOR'))) return false;
  if (ids.every(id => rows.some(row => matches(row, id) && row.payload.reason === 'SALIDA_VENTA_DIRECTA'))) return false;
  for (const alias of [...new Set([sale.local_id, sale.id, sale.remote_id].filter(Boolean).map(String))]) {
    const application = await offlineDb.inventoryApplications.get('sale:' + alias);
    if (!application?.signature) continue;
    try {
      const signature: unknown = JSON.parse(String(application.signature));
      if (Array.isArray(signature) && typeof signature[0] === 'string' && signature[0].startsWith('warehouse:')) return false;
    } catch { /* A malformed legacy proof never authorizes unguarded consumption. */ }
  }
  // Old completed sales without their movement intents require review; unknown is not warehouse.
  return true;
}

async function remotePacketPayload(record: SyncQueueRecord, packetParentField?: string) {
  const payload = await getRemotePayload(record);
  for (const dependency of dependenciesByEntity[record.entityName] ?? []) {
    if (dependency.field === packetParentField) continue;
    const value = payload[dependency.field];
    if (!value) continue;
    const parent = await findLocalRecord(dependency.parentLocalTable, String(value));
    if (!parent) continue;
    if (!parent.remote_id) throw syncConflict('Falta confirmar una referencia del inventario. El paquete completo sigue guardado.');
    payload[dependency.field] = String(parent.remote_id);
  }
  return payload;
}

async function sellerStockPacket(sale: Record<string, unknown> | null, payload: Record<string, unknown>, queue: SyncQueueRecord[], owner: string | null) {
  if (!await needsSellerStockConfirmation(sale, queue)) return null;
  const ids = Array.isArray(sale!.inventory_movement_ids) ? sale!.inventory_movement_ids.map(String) : [];
  if (!ids.length || new Set(ids).size !== ids.length || payload.status === 'cancelada') {
    throw syncConflict('Falta la salida completa de inventario de esta venta. Se conserva en el teléfono para revisar.');
  }
  const packet: Array<{ queued: SyncQueueRecord; payload: Record<string, unknown> }> = [];
  for (const id of ids) {
    const rows = queue.filter(row => row.entityName === 'inventory'
      && [row.localId, row.payload.id, row.payload.remote_id].some(alias => alias && String(alias) === id));
    const row = rows.find(item => item.status !== 'synced') ?? rows[0];
    if (!row || row.errorMessage?.includes('SYNC_RECOVERY_REVIEW') && !manualRecoveryReview
      || !owner || await getSyncRecordOwner(row) !== owner) {
      throw syncConflict('La salida de inventario está incompleta o requiere revisión de su autor. La venta sigue guardada.');
    }
    const movement = await remotePacketPayload(row);
    if (movement.reason !== 'SALIDA_VENTA_VENDEDOR' || movement.seller_id !== payload.seller_id
      || movement.visit_id !== payload.visit_id || movement.store_id !== payload.store_id
      || !Number.isSafeInteger(Number(movement.quantity)) || Number(movement.quantity) >= 0) {
      throw syncConflict('La salida de inventario no coincide con el vendedor o la tienda de esta venta. No se envió un descuento parcial.');
    }
    packet.push({ queued: row, payload: movement });
  }
  return packet;
}

async function sendAtomicSale(record: SyncQueueRecord, payload: Record<string, unknown>, endpoint: string, existingId?: string) {
  const local = await getLocalRecordForPayload(record);
  if (payload.status === 'cancelada') {
    const visit = await findLocalRecord('visits', String(payload.visit_id));
    const aliases = [...new Set([payload.visit_id, ...recordAliases(visit ?? {})].filter(Boolean).map(String))];
    const payments = await offlineDb.payments.where('visit_id').anyOf(aliases).toArray();
    if (local?.inventory_applied_at || (Array.isArray(local?.inventory_movement_ids) && local.inventory_movement_ids.length)
      || payments.some(payment => !payment.deleted_at && !payment.superseded_by
        && ['capturado', 'registrado', 'confirmado'].includes(String(payment.status)) && Number(payment.amount) > 0)) {
      throw syncConflict('La venta cancelada ya tiene cobros o inventario aplicado. Se conservo para conciliacion, sin revertir dinero ni piezas.');
    }
  }
  const identities = [...new Set([record.localId, payload.id, record.payload.remote_id].filter(Boolean).map(String))];
  const allItems = await offlineDb.saleItems.where('sale_id').anyOf(identities).toArray();
  // Older cancellations zeroed the header but retained the captured detail locally.
  // Cancel the active remote detail through its atomic contract; keep the phone's audit rows intact.
  const legacyCancellation = payload.status === 'cancelada' && Number(payload.subtotal) === 0
    && Number(payload.discount_total) === 0 && Number(payload.total) === 0;
  const retiredItems = legacyCancellation ? allItems : allItems.filter(item => !item.superseded_by && (item.deleted_at || isZeroSaleItem(item)));
  const items = legacyCancellation ? [] : confirmedCommercialAliases(allItems.filter(item => !item.deleted_at && !item.superseded_by && !isZeroSaleItem(item)),
    ['quantity','unit_price','discount_amount','subtotal'], ['product_id','owner_operator_id','custodian_operator_id','commercial_agreement_id']);
  if (new Set(items.map(item => item.product_id)).size !== items.length) {
    throw syncConflict('Esta venta contiene dos partidas del mismo producto. Se conservaron sus importes y cobros para conciliar; no se envio una suma duplicada.');
  }
  if (existingId) payload.id = existingId;
  const queue = await offlineDb.syncQueue.toArray();
  const owner = await getSyncRecordOwner(record);
  if (retiredItems.length) {
    for (const item of retiredItems) {
      const intent = queue.find(row => row.entityName === 'sale_item' && row.localId === item.local_id && row.status !== 'synced');
      if (intent && (!owner || await getSyncRecordOwner(intent) !== owner)) {
          throw syncConflict('El retiro incluye partidas de otra cuenta o sin autor. Se conservaron para revision.');
      }
      if (intent?.errorMessage?.includes('SYNC_RECOVERY_REVIEW') && !manualRecoveryReview) {
        throw Object.assign(new Error('La cancelacion incluye partidas recuperadas pendientes de revision.'), { code: 'SYNC_RECOVERY_REVIEW' });
      }
    }
  }
  const details: Array<{ local: Record<string, unknown>; queued: SyncQueueRecord; payload: Record<string, unknown> }> = [];
  for (const item of items) {
    const queued = queue.find(row => row.entityName === 'sale_item' && row.localId === item.local_id && row.status !== 'synced');
    if (queued?.errorMessage?.includes('SYNC_RECOVERY_REVIEW') && !manualRecoveryReview) {
      throw Object.assign(new Error('La venta incluye una partida recuperada que requiere revision antes de enviarse.'), { code: 'SYNC_RECOVERY_REVIEW' });
    }
    if (queued && (!owner || await getSyncRecordOwner(queued) !== owner)) {
      throw syncConflict('Hay productos pendientes de otra cuenta o sin autor identificado. No se envio una venta parcial.');
    }
    const child: SyncQueueRecord = queued ?? { ...record, id: undefined, localId: String(item.local_id),
      entityName: 'sale_item', tableName: 'sale_items', payload: { ...item } };
    const itemPayload = await remotePacketPayload(child, 'sale_id');
    itemPayload.sale_id = payload.id;
    details.push({ local: item, queued: child, payload: itemPayload });
  }
  assertSyncSession();
  const stock = await sellerStockPacket(local, payload, queue, owner);
  const rpc = stock ? 'commit_seller_sale_with_items' : existingId ? 'update_sale_with_items' : 'create_sale_with_items';
  const { data, error } = await supabase.rpc(rpc, { p_sale: payload, p_items: details.map(detail => detail.payload),
    ...(stock ? { p_movements: stock.map(row => row.payload) } : {}),
    ...(existingId ? { p_expected_version: record.payload.server_updated_at ?? local?.server_updated_at ?? null,
      p_expected_items: allItems.filter(item => item.remote_id && item.server_updated_at && !item.superseded_by)
        .map(item => ({ id: item.remote_id, updated_at: item.server_updated_at })) } : {}) });
  if (error && stock && error.code === 'PGRST202') throw syncConflict('La validación del inventario de la camioneta está pendiente de habilitar en el servidor. Tu venta y sus piezas siguen guardadas para reintentar.');
  if (error) throw buildSyncError(record, `/rest/v1/rpc/${rpc}`, payload, error);
  const stockAck = data?.movement_ids as Array<{ id: string; created_at: string }> | undefined;
  if (stock && (!Array.isArray(stockAck) || stockAck.length !== stock.length
    || new Set(stockAck.map(row => row.id)).size !== stock.length
    || stock.some(row => !stockAck.some(ack => ack.id === row.payload.id && Number.isFinite(Date.parse(ack.created_at)))))) {
    throw syncConflict('El servidor no confirmó todas las salidas de inventario. La venta se conserva para reintentar sin duplicarla.');
  }
  const accepted = data?.item_ids as Array<{ id: string; product_id: string; updated_at: string }> | undefined;
  if (!data?.id || !data?.updated_at || !Array.isArray(accepted) || accepted.length !== details.length
    || new Set(accepted.map(item => item.product_id)).size !== details.length
    || details.some(detail => !accepted.some(item => item.product_id === detail.payload.product_id && item.id && item.updated_at))) {
    throw syncConflict('El servidor no confirmo la venta y todos sus productos. Se conservaron para reintentar.');
  }
  assertSyncSession();
  record.acknowledgedServerVersion = String(data.updated_at);
  const headerBinding = { remote_id: String(data.id), server_updated_at: String(data.updated_at) };
  await offlineDb.transaction('rw', offlineDb.sales, offlineDb.saleItems, offlineDb.syncQueue, async () => {
    assertSyncSession();
    if (stock) {
      for (const row of stock) {
        const latest = row.queued.id ? await offlineDb.syncQueue.get(row.queued.id) : null;
        if (!latest || (latest.revision ?? 0) !== (row.queued.revision ?? 0)
          || JSON.stringify(latest.payload) !== JSON.stringify(row.queued.payload)) {
          throw syncConflict('La salida local cambió mientras el servidor respondía. Se conservó para conciliar sin perder la modificación.');
        }
      }
      const currentSale = local ? await offlineDb.sales.get(String(local.local_id)) : null;
      if (!currentSale || [...new Set([...Object.keys(local!), ...Object.keys(currentSale)])].some(key =>
        !['sync_status','sync_error'].includes(key) && JSON.stringify(currentSale[key]) !== JSON.stringify(local![key]))) {
        throw syncConflict('La venta cambió mientras se confirmaba el inventario. Se conservó la modificación local para revisar.');
      }
      for (const detail of details) {
        const latest = await offlineDb.saleItems.get(String(detail.local.local_id));
        const intent = detail.queued.id ? await offlineDb.syncQueue.get(detail.queued.id) : null;
        if (!latest || [...new Set([...Object.keys(detail.local), ...Object.keys(latest)])].some(key =>
          !['sync_status','sync_error'].includes(key) && JSON.stringify(latest[key]) !== JSON.stringify(detail.local[key]))
          || detail.queued.id && (!intent || (intent.revision ?? 0) !== (detail.queued.revision ?? 0)
            || JSON.stringify(intent.payload) !== JSON.stringify(detail.queued.payload))) {
          throw syncConflict('Los productos cambiaron mientras se confirmaba la salida. Se conservó la modificación local sin darla por sincronizada.');
        }
      }
      for (const row of stock) {
        const acknowledged = stockAck!.find(ack => ack.id === row.payload.id)!;
        await updateQueuedPayload(row.queued, { ...row.queued.payload, remote_id: acknowledged.id, server_updated_at: acknowledged.created_at });
        await markSyncRecordSynced(row.queued);
      }
      await offlineDb.sales.update(String(local!.local_id), { seller_stock_confirmed_at: String(data.updated_at) });
    }
    // A child can send the complete packet too. Its acknowledgement must advance
    // the parent version without replacing financial edits made during the call.
    const latestHeader = local ? await offlineDb.sales.get(String(local.local_id)) : null;
    if (latestHeader && latestHeader.server_updated_at === local?.server_updated_at
      && latestHeader.remote_id === local?.remote_id) {
      await offlineDb.sales.update(String(local!.local_id), headerBinding);
    }
    if (record.id) await updateQueuedPayload(record, { ...record.payload, ...headerBinding });
    else {
      const intent = (await offlineDb.syncQueue.where('localId').equals(record.localId).toArray())
        .find(row => row.entityName === 'sale' && row.status !== 'synced');
      if (intent && intent.payload.server_updated_at === local?.server_updated_at
        && await getSyncRecordOwner(intent) === owner) {
        await updateQueuedPayload(intent, { ...intent.payload, ...headerBinding });
      }
    }
    for (const detail of details) {
      const confirmed = accepted.find(item => item.product_id === detail.payload.product_id)!;
      const localId = String(detail.local.local_id);
      const latest = await offlineDb.saleItems.get(localId);
      const latestIntent = detail.queued.id ? await offlineDb.syncQueue.get(detail.queued.id) : null;
      const sameIntent = !detail.queued.id || latestIntent && (latestIntent.revision ?? 0) === (detail.queued.revision ?? 0);
      const sameDetail = latest && [...new Set([...Object.keys(detail.local), ...Object.keys(latest)])].every(key =>
        ['sync_status', 'sync_error', 'remote_id', 'server_updated_at'].includes(key) || JSON.stringify(latest[key]) === JSON.stringify(detail.local[key]));
      if (latest && latest.server_updated_at === detail.local.server_updated_at && latest.remote_id === detail.local.remote_id) {
        await offlineDb.saleItems.update(localId, { remote_id: confirmed.id, server_updated_at: confirmed.updated_at });
      }
      await updateQueuedPayload(detail.queued, { ...detail.queued.payload, remote_id: confirmed.id, server_updated_at: confirmed.updated_at });
      if (sameIntent && sameDetail) {
        await offlineDb.saleItems.update(localId, { sync_status: 'synced', sync_error: null });
        await markSyncRecordSynced(detail.queued);
      }
    }
    if (retiredItems.length) {
      for (const original of retiredItems) {
        const localId = String(original.local_id);
        const intent = queue.find(row => row.entityName === 'sale_item' && row.localId === localId && row.status !== 'synced');
        const latestIntent = intent?.id ? await offlineDb.syncQueue.get(intent.id) : null;
        const latest = await offlineDb.saleItems.get(localId);
        const unchanged = latest && [...new Set([...Object.keys(original), ...Object.keys(latest)])].every(key =>
          ['sync_status', 'sync_error'].includes(key) || JSON.stringify(latest[key]) === JSON.stringify(original[key]));
        if (unchanged && (!intent || latestIntent && (intent.revision ?? 0) === (latestIntent.revision ?? 0))) {
          await offlineDb.saleItems.update(localId, { deleted_at: original.deleted_at ?? String(data.updated_at), sync_status: 'synced', sync_error: null });
          if (intent) await markSyncRecordSynced(intent);
        }
      }
    }
    assertSyncSession();
  });
  record.payload = { ...record.payload, ...headerBinding };
  return String(data.id);
}

async function sendRouteLoad(record: SyncQueueRecord, payload: Record<string, unknown>, endpoint: string) {
  if (atomicLoadReceptionEnabled) return sendAtomicLoad(record,payload,endpoint);
  return sendIdempotentRouteRecord(record, payload, endpoint, [
    ['load_plan_id', 'seller_id'],
  ]);
}

async function sendRouteLoadItem(record: SyncQueueRecord, payload: Record<string, unknown>, endpoint: string) {
  if (atomicLoadReceptionEnabled) {
    const load = await findLocalRecord('routeLoads',String(payload.seller_load_id));
    if (!load) throw syncConflict('Falta la asignacion completa de inventario.');
    const header: SyncQueueRecord = { ...record,id:undefined,entityName:'route_load',tableName:'seller_loads',
      localId:String(load.local_id),payload:{...load} };
    await sendAtomicLoad(header,await getRemotePayload(header),'/rest/v1/seller_loads');
    const item = await findLocalRecord('routeLoadItems',record.localId);
    if (!item?.remote_id) throw syncConflict('El servidor no confirmo el producto asignado.');
    record.acknowledgedServerVersion = String(item.server_updated_at);
    return String(item.remote_id);
  }
  return sendIdempotentRouteRecord(record, payload, endpoint, [['seller_load_id', 'product_id']]);
}

async function sendAtomicLoad(record: SyncQueueRecord,payload: Record<string,unknown>,endpoint: string) {
  const load = await findLocalRecord('routeLoads',record.localId);
  if (!load) throw syncConflict('Falta la asignacion local de inventario.');
  const aliases = [...new Set([load.local_id,load.id,load.remote_id].filter(Boolean).map(String))];
  const items = (await offlineDb.routeLoadItems.where('seller_load_id').anyOf(aliases).toArray()).filter(row=>!row.deleted_at);
  const details: Array<{local:Record<string,unknown>;child:SyncQueueRecord;payload:Record<string,unknown>}> = [];
  const queuedItems = await offlineDb.syncQueue.toArray();
  for (const item of items) {
    const queued = queuedItems.find(row => row.entityName === 'route_load_item' && row.localId === String(item.local_id));
    const child: SyncQueueRecord = queued ?? {...record,id:undefined,entityName:'route_load_item',tableName:'seller_load_items',
      localId:String(item.local_id),payload:{...item}};
    const row = await getRemotePayload(child);
    row.id=item.remote_id ?? row.id;
    row.seller_load_id=payload.id;
    details.push({local:item,child,payload:row});
  }
  let id = await getKnownRemoteRecordId(record,payload,endpoint);
  let version: unknown = record.payload.server_updated_at ?? load.server_updated_at;
  let ack: Record<string,unknown> | null = null;
  if (!id || (!load.remote_id && !version)) {
    assertSyncSession();
    const result = await supabase.rpc('create_seller_load_with_items',{p_load:{...payload,route_id:load.route_id},p_items:details.map(row=>row.payload)});
    if (result.error) throw buildSyncError(record,'/rest/v1/rpc/create_seller_load_with_items',payload,result.error);
    assertSyncSession();
    ack=result.data;
    if (!ack?.id || !ack.updated_at) throw syncConflict('El servidor no confirmo la asignacion completa.');
    id=String(ack.id); version=ack.updated_at;
  }
  const movements: Array<Record<string,unknown>> = (await offlineDb.warehouseMovements.where('batch_id').anyOf(aliases).toArray()).map(row=>({
    ...Object.fromEntries(candidateColumnsByEntity.warehouse_movement.filter(field=>row[field]!==undefined).map(field=>[field,row[field]])),batch_id:id,
  }));
  if (movements.length) {
    assertSyncSession();
    const result = await supabase.rpc('receive_seller_load',{p_load_id:id,p_movements:movements,p_expected_version:version ?? null,
      p_received_at:payload.received_at ?? null});
    if (result.error) throw buildSyncError(record,'/rest/v1/rpc/receive_seller_load',payload,result.error);
    assertSyncSession();ack=result.data;
    const confirmed = ack?.movements as Array<{id:string}> | undefined;
    if (ack?.id!==id || !ack?.updated_at || !Array.isArray(confirmed) || confirmed.length!==movements.length
      || new Set(confirmed.map(row=>row.id)).size!==movements.length || movements.some(row=>!confirmed.some(receipt=>receipt.id===row.id))) {
      throw syncConflict('El servidor no confirmo toda la recepcion. Se conservan sus movimientos.');
    }
    version=ack.updated_at;
  }
  if (ack) {
    const accepted=ack.item_ids as Array<{id:string;product_id:string;updated_at:string}> | undefined;
    if (!Array.isArray(accepted) || accepted.length!==details.length || new Set(accepted.map(row=>row.product_id)).size!==details.length
      || details.some(row=>!accepted.some(item=>item.product_id===row.payload.product_id && item.id && item.updated_at))) {
      throw syncConflict('Falta la confirmacion de los productos asignados.');
    }
    await offlineDb.transaction('rw',offlineDb.routeLoadItems,offlineDb.syncQueue,async()=>{
      for (const row of details) {
        const item=accepted.find(item=>item.product_id===row.payload.product_id)!;
        await offlineDb.routeLoadItems.update(String(row.local.local_id),{remote_id:item.id,server_updated_at:item.updated_at});
        await updateQueuedPayload(row.child,{...row.child.payload,remote_id:item.id,server_updated_at:item.updated_at});
      }
    });
    const binding = {remote_id:id,server_updated_at:version,
      ...(ack.load_plan_id ? {load_plan_id:ack.load_plan_id} : {}),
      ...('route_plan_id' in ack ? {route_plan_id:ack.route_plan_id} : {}),
      ...(ack.route_id ? {route_id:ack.route_id} : {})};
    await offlineDb.routeLoads.update(record.localId,binding);
    const queuedHeader=(await offlineDb.syncQueue.toArray()).find(row=>row.entityName==='route_load' && row.localId===record.localId);
    if (queuedHeader) await updateQueuedPayload(queuedHeader,{...queuedHeader.payload,...binding});
    record.acknowledgedServerVersion=String(version);
    if (ack.status && payload.status!==ack.status) {
      if (['iniciada','cerrada','cancelada'].includes(String(ack.status))) {
        throw syncConflict('El inventario asignado ya avanzo o se cerro en otro equipo. No se reabrio con un envio anterior.');
      }
      record.payload={...record.payload,...binding};
      const next={...payload,...('load_plan_id' in binding ? {load_plan_id:binding.load_plan_id} : {}),
        ...('route_plan_id' in binding ? {route_plan_id:binding.route_plan_id} : {})};
      return sendIdempotentRouteRecord(record,next,endpoint,[['load_plan_id','seller_id']]);
    }
    return id;
  }
  return sendIdempotentRouteRecord(record,payload,endpoint,[['load_plan_id','seller_id']]);
}

async function sendRouteClosure(record: SyncQueueRecord, payload: Record<string, unknown>, endpoint: string) {
  const closureKeys = payload.journey_id ? [['journey_id']] : [['route_execution_id']];
  if (payload.daily_closure_status === 'closed') {
    const receipt = await findLocalRecord('routeReceptions', String(payload.reception_id ?? ''));
    if (!receipt) throw syncConflict('Falta el comprobante de recepcion. El cierre financiero sigue guardado, pero no se confirmo parcialmente.');
    const receiptIds = [...new Set([receipt.id, receipt.local_id, receipt.remote_id].filter(Boolean).map(String))];
    const items = await offlineDb.routeReceptionItems.where('route_reception_id').anyOf(receiptIds).toArray();
    if (items.reduce((sum, item) => sum + Number(item.expected_quantity), 0) !== Number(receipt.total_expected_units)
      || items.reduce((sum, item) => sum + Number(item.received_quantity), 0) !== Number(receipt.total_received_units)) {
      throw syncConflict('Faltan productos del comprobante de recepcion. No se envio un cierre incompleto.');
    }
    let remoteId = await getKnownRemoteRecordId(record, payload, endpoint)
      ?? await findRemoteRecordByNaturalKeys(record, payload, endpoint, closureKeys);
    let version = record.payload.server_updated_at ?? record.acknowledgedServerVersion;
    const draft = Object.fromEntries(Object.entries(payload).filter(([field]) =>
      !field.startsWith('daily_closure_') && !['reception_id', 'reception_status', 'operational_closure_status'].includes(field)));
    if (!remoteId) {
      remoteId = await sendIdempotentRouteRecord(record, draft, endpoint, closureKeys);
      version = record.acknowledgedServerVersion;
    } else if (!version) {
      const { data: current, error } = await supabase.from(record.tableName).select('*').eq('id', remoteId).maybeSingle();
      if (error) throw buildSyncError(record, endpoint, payload, error);
      if (!current) throw syncConflict('El cierre ya no esta disponible. Se conservaron los datos locales para revision.');
      // Recover only an identical draft; a confirmed RPC replay validates its receipt on the server.
      if (current.daily_closure_status !== 'closed') {
        remoteId = await sendIdempotentRouteRecord(record, draft, endpoint, closureKeys);
        version = record.acknowledgedServerVersion;
      }
    }
    const receiptPayload = Object.fromEntries(candidateColumnsByEntity.route_reception
      .filter(field => receipt[field] !== undefined).map(field => [field, receipt[field]]));
    receiptPayload.id = receipt.remote_id ?? receipt.id;
    receiptPayload.route_closure_id = remoteId;
    const itemPayloads = items.map(item => ({
      ...Object.fromEntries(candidateColumnsByEntity.route_reception_item.filter(field => item[field] !== undefined).map(field => [field, item[field]])),
      id: item.remote_id ?? item.id, route_reception_id: receiptPayload.id,
    }));
    const closePayload = { ...payload };
    const snapshot = payload.daily_closure_snapshot as Record<string, unknown> | undefined;
    if (snapshot?.identity && typeof snapshot.identity === 'object') {
      closePayload.daily_closure_snapshot = { ...snapshot, identity: { ...snapshot.identity,
        closureId:remoteId, routeId:payload.route_id, sellerId:payload.seller_id,
        routeExecutionId:payload.route_execution_id ?? null } };
    }
    assertSyncSession();
    const { data, error } = await supabase.rpc('confirm_route_liquidation', {
      p_closure_id: remoteId, p_receipt: receiptPayload, p_items: itemPayloads,
      p_close: closePayload, p_expected_version: version ?? null,
    });
    if (error) throw buildSyncError(record, '/rest/v1/rpc/confirm_route_liquidation', payload, error);
    if (data?.id !== remoteId || !data?.updated_at || !data?.reception_id) throw syncConflict('El servidor no confirmo todos los datos de la liquidacion. Se conservaron para reintentar.');
    if (payload.sync_manifest) {
      const seal = data.server_seal;
      const manifest = payload.sync_manifest as Record<string, unknown>;
      if (seal?.contract !== 'journey-v1' || !/^[a-f0-9]{32}$/.test(String(seal.hash ?? ''))
        || !Number.isFinite(Date.parse(String(seal.verifiedAt ?? '')))
        || ['visits', 'sales', 'payments', 'movements'].some(key => !Array.isArray(manifest[key])
          || seal[key] !== (manifest[key] as unknown[]).length)) {
        throw syncConflict('Falta la confirmacion del servidor de que la jornada esta completa. El comprobante sigue guardado para reintentar, sin duplicarlo.');
      }
    }
    const returnedAt = String(data.inventory_returned_at ?? ''), returnedThrough = String(data.inventory_closed_through_at ?? '');
    if (snapshot?.inventoryContract === 'physical-count-v3'
      && (!Number.isFinite(Date.parse(returnedAt)) || !Number.isFinite(Date.parse(returnedThrough))
        || Date.parse(returnedThrough) !== Date.parse(String(payload.closed_at)))) {
      throw syncConflict('La oficina todavía no confirmó la devolución de esta jornada. El comprobante se conserva para verificarlo sin duplicar la entrega.');
    }
    assertSyncSession();
    record.acknowledgedServerVersion = String(data.updated_at);
    await offlineDb.routeClosures.update(record.localId, { reception_id: String(data.reception_id) });
    await offlineDb.routeReceptions.update(String(receipt.local_id), { remote_id: String(data.reception_id),
      ...(returnedAt && returnedThrough ? { inventory_returned_at: returnedAt, inventory_closed_through_at: returnedThrough } : {}) });
    return String(data.id);
  }
  return sendIdempotentRouteRecord(record, payload, endpoint, [
    ['journey_id'],
    ['route_execution_id'],
    ['route_id', 'seller_id', 'closed_at'],
  ]);
}

async function sendRouteClosureItem(record: SyncQueueRecord, payload: Record<string, unknown>, endpoint: string) {
  return sendIdempotentRouteRecord(record, payload, endpoint, [['route_closure_id', 'product_id']]);
}

async function sendRouteReception(record: SyncQueueRecord, payload: Record<string, unknown>, endpoint: string) {
  const closure = await findLocalRecord('routeClosures', String(payload.route_closure_id ?? ''));
  if (closure?.daily_closure_status === 'closed' && closure.sync_status !== 'synced') {
    throw Object.assign(new Error('La recepcion espera la confirmacion completa de la liquidacion.'), { code: 'SYNC_DEPENDENCY_PENDING' });
  }
  return sendImmutableMovement(record, payload, endpoint, [['route_closure_id']]);
}

async function sendRouteReceptionItem(record: SyncQueueRecord, payload: Record<string, unknown>, endpoint: string) {
  return sendImmutableMovement(record, payload, endpoint, [['route_reception_id', 'product_id']]);
}

async function sendRouteExecution(record: SyncQueueRecord, payload: Record<string, unknown>, endpoint: string) {
  if (record.payload.sync_unavailable_at || record.payload.deleted_at) {
    throw syncConflict('Esta ejecucion fue retirada. No se recreo ni confirmo desde un envio atrasado.');
  }
  const routeId = String(payload.route_id ?? '');
  const sellerId = String(payload.seller_id ?? '');
  if (routeId && sellerId && payload.started_at && Number.isFinite(new Date(String(payload.started_at)).getTime())) {
    const { data, error } = await supabase.from(record.tableName)
      .select('id,status,started_at,completed_at,current_store_id')
      .eq('route_id', routeId).eq('seller_id', sellerId).eq('status', 'completed')
      .is('deleted_at', null).lte('started_at', payload.started_at).gte('completed_at', payload.started_at)
      .limit(1).maybeSingle();
    if (error) throw buildSyncError(record, endpoint, payload, error);
    if (data?.id) {
      // A delayed phone update within an already closed execution is an alias,
      // not permission to reopen or replace the confirmed closing timestamp.
      await offlineDb.routeExecutions.update(record.localId, {
        status: 'completed', started_at: data.started_at, completed_at: data.completed_at, current_store_id: null,
      });
      return String(data.id);
    }
  }

  const getKnownRemoteId = async () => {
    if (isValidRemoteId(record, record.payload.remote_id)) return String(record.payload.remote_id);

    const localRecord = await getLocalRecordForPayload(record);
    if (isValidRemoteId(record, localRecord?.remote_id)) return String(localRecord?.remote_id);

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
      .is('deleted_at', null)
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
    const { data: current, error: readError } = await supabase.from(record.tableName).select('*').eq('id', remoteId).maybeSingle();
    if (readError) throw buildSyncError(record, endpoint, payload, readError);
    if (!current) throw syncConflict('La ejecucion de ruta ya no esta disponible o no tienes acceso. Se conservo el movimiento pendiente; no se creo otra copia.');
    if (current.deleted_at || record.payload.sync_unavailable_at || record.payload.deleted_at) {
      throw syncConflict('Esta ejecucion de ruta fue retirada. El envio pendiente no la reactivo.');
    }
    if (current.route_id !== routeId || current.seller_id !== sellerId) {
      throw syncConflict('La ejecucion pertenece a otra ruta o vendedor. No se modifico.');
    }
    if (current.started_at && payload.started_at && !routeFieldMatches('started_at', current.started_at, payload.started_at)) {
      throw syncConflict('Ya existe otra salida de ruta. Se conservaron ambos registros para revision sin cambiar el inicio confirmado.');
    }
    if (current?.status === 'completed') {
      await offlineDb.routeExecutions.update(record.localId, {
        status: 'completed', started_at: current.started_at, completed_at: current.completed_at, current_store_id: null,
      });
      return remoteId;
    }
    assertSyncSession();
    const updatePayload = { ...payload };
    delete updatePayload.id;
    let query = supabase.from(record.tableName).update(updatePayload).eq('id', remoteId);
    if (current?.updated_at) query = query.eq('updated_at', current.updated_at);
    const { data, error } = await query.select('id,updated_at').single();
    if (error?.code === 'PGRST116' || !error && data?.id !== remoteId) {
      throw syncConflict('La ejecucion cambio en otro equipo o dejo de estar disponible. El cambio local sigue pendiente.');
    }
    if (error) throw buildSyncError(record, `${endpoint}?id=eq.${remoteId}`, updatePayload, error);
    if (data.updated_at) record.acknowledgedServerVersion = String(data.updated_at);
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

  assertSyncSession();
  if (record.payload.sync_unavailable_at || record.payload.deleted_at) {
    throw syncConflict('Esta ejecucion fue retirada. No se recreo desde un envio atrasado.');
  }
  const { data, error } = await supabase.from(record.tableName).insert(payload).select('id,updated_at').single();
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

  if (data?.id !== payload.id) throw syncConflict('El servidor no confirmo la ejecucion de ruta. El movimiento sigue guardado.');
  if (data.updated_at) record.acknowledgedServerVersion = String(data.updated_at);
  return String(data.id);
}

async function sendIdempotentRouteRecord(
  record: SyncQueueRecord,
  payload: Record<string, unknown>,
  endpoint: string,
  naturalKeys: string[][],
) {
  const update = async (remoteId: string) => {
    const { data: current, error } = await supabase.from(record.tableName).select('*').eq('id', remoteId).maybeSingle();
    if (error) throw buildSyncError(record, endpoint, payload, error);
    if (!current) throw syncConflict('El registro de ruta ya no esta disponible. No se creo otra copia; sincroniza y revisa el acceso.');
    const ignored = new Set(['id', 'created_at', 'updated_at', 'client_uuid', 'device_id', 'sync_status']);
    const differs = Object.entries(payload).some(([key, value]) => !ignored.has(key) && !routeFieldMatches(key, value, current[key]));
    if (!differs) {
      if (current.updated_at) record.acknowledgedServerVersion = String(current.updated_at);
      return remoteId;
    }
    if (current.deleted_at) throw syncConflict('Este registro de ruta fue retirado. El envio atrasado no lo reactivo.');
    if (record.entityName === 'route_load' && ['cerrada', 'cancelada'].includes(String(current.status)) && payload.status !== current.status) {
      throw syncConflict('Esta carga ya esta cerrada o cancelada. No se puede reabrir desde un envio pendiente.');
    }
    if (record.entityName === 'route_closure' && (
      current.daily_closure_status === 'closed' && payload.daily_closure_status !== 'closed'
      || ['received', 'received_with_discrepancies'].includes(String(current.reception_status))
        && payload.reception_status !== current.reception_status
    )) throw syncConflict('Esta liquidacion ya fue recibida o cerrada. No se reemplazo por un estado anterior.');
    if (!record.payload.server_updated_at || record.payload.server_updated_at !== current.updated_at) {
      throw syncConflict('La carga o liquidacion cambio en otro equipo. Se conservo la version confirmada y el cambio local sigue pendiente de revision.');
    }
    await markQueuedRecordAsUpdate(record, remoteId);
    return updateRemoteRecord(record, payload, endpoint, remoteId, String(current.updated_at));
  };
  const knownRemoteId = await getKnownRemoteRecordId(record, payload, endpoint);
  if (knownRemoteId) {
    return update(knownRemoteId);
  }

  const existingId = await findRemoteRecordByNaturalKeys(record, payload, endpoint, naturalKeys);
  if (existingId) {
    return update(existingId);
  }

  assertSyncSession();
  const { data, error } = await supabase.from(record.tableName).insert(payload).select('*').single();
  if (!error) {
    if (data?.updated_at) record.acknowledgedServerVersion = String(data.updated_at);
    return String(payload.id ?? record.payload.remote_id ?? record.localId);
  }

  if (isDuplicateSyncError(error)) {
    const duplicateId = await findRemoteRecordByNaturalKeys(record, payload, endpoint, naturalKeys);
    if (duplicateId) {
      return update(duplicateId);
    }
  }

  throw buildSyncError(record, endpoint, payload, error);
}

function routeFieldMatches(field: string, left: unknown, right: unknown): boolean {
  if (fieldMatches(left, right)) return true;
  if (field.endsWith('_at') && typeof left === 'string' && typeof right === 'string') {
    const timestamp = Date.parse(left);
    return Number.isFinite(timestamp) && timestamp === Date.parse(right);
  }
  if (left && right && typeof left === 'object' && typeof right === 'object') {
    const leftObject = left as Record<string, unknown>, rightObject = right as Record<string, unknown>;
    return Object.keys(leftObject).length === Object.keys(rightObject).length
      && Object.keys(leftObject).every(key => key in rightObject && routeFieldMatches(key, leftObject[key], rightObject[key]));
  }
  return false;
}

async function getKnownRemoteRecordId(record: SyncQueueRecord, payload: Record<string, unknown>, endpoint: string) {
  if (isValidRemoteId(record, record.payload.remote_id)) return String(record.payload.remote_id);

  const localRecord = await getLocalRecordForPayload(record);
  if (isValidRemoteId(record, localRecord?.remote_id)) return String(localRecord?.remote_id);

  if (record.operation !== 'insert' && isValidRemoteId(record, payload.id)) {
    const remoteId = String(payload.id);
    const { data, error } = await supabase.from(record.tableName).select('id').eq('id', remoteId).maybeSingle();
    if (error) throw buildSyncError(record, `${endpoint}?id=eq.${remoteId}`, payload, error);
    if (data?.id) return String(data.id);
  }

  return null;
}

async function findRemoteRecordByNaturalKeys(
  record: SyncQueueRecord,
  payload: Record<string, unknown>,
  endpoint: string,
  keyGroups: string[][],
) {
  for (const keyGroup of keyGroups) {
    const entries = keyGroup
      .map((key) => [key, payload[key]] as const)
      .filter(([, value]) => value !== undefined && value !== null && String(value).trim() !== '');

    if (entries.length !== keyGroup.length) continue;

    let query = supabase.from(record.tableName).select('id').limit(1) as any;
    if (record.entityName === 'sale' || record.entityName === 'sale_item' || record.entityName === 'seller_journey') {
      query = query.is('deleted_at', null);
    }
    for (const [key, value] of entries) {
      query = query.eq(key, value);
    }

    const { data, error } = await query.maybeSingle();
    if (error) throw buildSyncError(record, `${endpoint}?${entries.map(([key, value]) => `${key}=eq.${value}`).join('&')}`, payload, error);
    if (data?.id) return String(data.id);
  }

  return null;
}

async function updateRemoteRecord(record: SyncQueueRecord, payload: Record<string, unknown>, endpoint: string, remoteId: string, expectedVersion?: string) {
  assertSyncSession();
  const updatePayload = { ...payload };
  delete updatePayload.id;
  // Generated by the server; even assigning the same value is forbidden.
  if (record.tableName === 'sales') delete updatePayload.sale_number;

  let query = supabase.from(record.tableName).update(updatePayload).eq('id', remoteId);
  if (expectedVersion) query = query.eq('updated_at', expectedVersion);
  const { data, error } = await query.select('*').single();
  if (error?.code === 'PGRST116' && expectedVersion) throw syncConflict('Otro equipo modifico este registro mientras se sincronizaba. El cambio local sigue guardado.');
  if (error) throw buildSyncError(record, `${endpoint}?id=eq.${remoteId}`, updatePayload, error);
  if (data?.updated_at) record.acknowledgedServerVersion = String(data.updated_at);
  return remoteId;
}

function isDuplicateSyncError(error: unknown) {
  if (!error || typeof error !== 'object') return false;
  return String((error as Record<string, unknown>).code ?? '') === '23505';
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

export type SyncRunResult = { started: boolean; uploaded?: number; blockedByDataEpoch?: boolean;
  reason?: 'busy' | 'offline' | 'paused' | 'session' | 'data_epoch' };

export async function processSyncQueue(options: { errorsOnly?: boolean; retryErrors?: boolean } = {}): Promise<SyncRunResult> {
  const run = () => withSyncLease(async owns => {
    ownsSyncLease = owns;
    return processSyncQueueUnlocked(options);
  }, { started: false, reason: 'busy' } as SyncRunResult);
  if (navigator.locks?.request) {
    return navigator.locks.request('matca-commercial-sync', { ifAvailable: true }, lock =>
      lock ? run() : Promise.resolve<SyncRunResult>({ started: false, reason: 'busy' }));
  }
  return run();
}

async function processSyncQueueUnlocked(options: { errorsOnly?: boolean; retryErrors?: boolean } = {}): Promise<SyncRunResult> {
  if (!isCurrentDataEpochConfirmed()) {
    return { started: false, blockedByDataEpoch: true, reason: 'data_epoch' };
  }

  if (isSyncProcessingPaused) return { started: false, reason: 'paused' };
  if (isSyncRunning) return { started: false, reason: 'busy' };
  if (!navigator.onLine) return { started: false, reason: 'offline' };

  isSyncRunning = true;
  manualRecoveryReview = Boolean(options.retryErrors || options.errorsOnly);
  runningIdentity = getSyncIdentity();

  try {
    const { data: { session }, error } = await supabase.auth.getSession();
    if (error || !session || session.user.id !== runningIdentity.userId) return { started: false, reason: 'session' };
    assertSyncSession();
    {
      if (manualRecoveryReview) await applyConfirmedSyncRepairs(assertSyncSession);
      const recoveryCandidates = await offlineDb.syncQueue.where('status').anyOf(manualRecoveryReview ? ['error', 'pending'] : ['pending']).toArray();
      for (const record of recoveryCandidates) {
        await recoverWithdrawnExecution(record, runningIdentity.userId!, async (oldId, journey) => {
          const { data: previous, error: previousError } = await supabase.from('route_executions').select('id').eq('id', oldId).maybeSingle();
          if (previousError || previous) return false;
          const { data: current, error: journeyError } = await supabase.from('seller_journeys').select('*')
            .eq('id', String(journey.remote_id ?? journey.id)).maybeSingle();
          return !journeyError && current?.seller_id === runningIdentity?.userId && current?.status === 'active'
            && !current.deleted_at && !current.finished_at && current.route_id === journey.route_id
            && current.operator_id === journey.operator_id && routeFieldMatches('started_at', current.started_at, journey.started_at);
        }, assertSyncSession);
      }
    }
    await offlineDb.syncQueue.where('status').equals('syncing').modify({
      status: 'pending',
      updatedAt: nowIso(),
    });
    await ensurePendingRecordsAreQueued();
    await queueUnsyncedSaleDocuments();

    const attempted = new Set<number>();
    let uploaded = 0;
    for (let pass = 0; pass < syncEntities.length + 1; pass += 1) {
      const records = (await offlineDb.syncQueue
        .where('status')
        .anyOf(options.errorsOnly || options.retryErrors ? ['error', 'pending', 'waiting_for_dependency'] : ['pending', 'waiting_for_dependency'])
        .sortBy('createdAt')).sort((left, right) => {
          const leftOrder = syncOrder.get(left.entityName as SyncEntityName) ?? Number.MAX_SAFE_INTEGER;
          const rightOrder = syncOrder.get(right.entityName as SyncEntityName) ?? Number.MAX_SAFE_INTEGER;
          if (leftOrder !== rightOrder) return leftOrder - rightOrder;
          return left.createdAt.localeCompare(right.createdAt);
        });

      let progressed = false;
      for (const snapshot of records) {
        if (isSyncProcessingPaused || !isCurrentDataEpochConfirmed()) break;
        const record = snapshot.id ? await offlineDb.syncQueue.get(snapshot.id) : snapshot;
        if (!record || record.status === 'synced' || (record.id && attempted.has(record.id))) continue;
        const owner = await getSyncRecordOwner(record);
        if (owner && owner !== runningIdentity.userId) continue;
        if (!options.retryErrors && !options.errorsOnly && record.nextAttemptAt && Date.parse(record.nextAttemptAt) > Date.now()) continue;

        try {
          assertSyncSession();
          if (!owner) throw Object.assign(new Error('No se pudo identificar la cuenta que creo este movimiento. Se conserva para revision; no se enviara desde otra cuenta.'), { code: 'SYNC_OWNER_UNKNOWN' });
          const dependencyState = await resolveDependencies(record);

          if (!dependencyState.ready) {
            await markSyncRecordWaitingForDependency(record, dependencyState.reason ?? 'waiting for dependency');
            continue;
          }

          if (record.status === 'waiting_for_dependency') {
            await markSyncRecordPending(record);
          }

          if (record.id) attempted.add(record.id);

          await markSyncRecordProcessing(record);
          await markLocalEntityStatus(record, 'syncing');
          const remoteId = await sendRecord(record);
          assertSyncSession();
          const acknowledged = await offlineDb.transaction('rw', offlineDb.tables, async () => {
          const latest = record.id ? await offlineDb.syncQueue.get(record.id) : null;
          if (latest && remoteId && ((latest.revision ?? 0) !== (record.revision ?? 0) || JSON.stringify(latest.payload) !== JSON.stringify(record.payload))) {
            // A user edit arriving during the request needs its own acknowledgement.
            const entity = getEntityConfig(record);
            const version = record.acknowledgedServerVersion ? { server_updated_at: record.acknowledgedServerVersion } : {};
            if (entity) await getLocalTable(entity.localTable).update(record.localId, { remote_id: remoteId, sync_status: 'pending', ...version });
            await offlineDb.syncQueue.update(record.id!, { operation: 'update', payload: { ...latest.payload, id: remoteId, remote_id: remoteId, ...version }, status: 'pending', errorMessage: null });
            return false;
          }
          await markLocalEntityStatus(record, 'synced', undefined, remoteId);
          await markSyncRecordSynced(record);
          return true;
          });
          if (remoteId) {
            await propagateRemoteIdToChildren(record, remoteId);
          }
          if (acknowledged) {
            await preserveDeferredProspectLink(record);
            if (remoteId) await queueProspectSaleLinks(record, remoteId);
          }
          uploaded += 1;
          progressed = true;
        } catch (error) {
          if (record.id) attempted.add(record.id);
          const classification = classifySyncError(error);
          await offlineDb.transaction('rw', offlineDb.tables, async () => {
          const latest = record.id ? await offlineDb.syncQueue.get(record.id) : null;
          if (latest && (latest.revision ?? 0) !== (record.revision ?? 0)) {
            await markLocalEntityStatus(latest, 'pending');
            await markSyncRecordPending(latest);
            return;
          }
          if (error && typeof error === 'object' && 'code' in error && error.code === 'SYNC_DEPENDENCY_PENDING') {
            await markLocalEntityStatus(record, 'pending');
            await markSyncRecordWaitingForDependency(record, error instanceof Error ? error.message : 'La liquidacion espera su confirmacion completa.');
          } else if (classification.retryable) {
            await markLocalEntityStatus(record, 'pending');
            await markSyncRecordPending(record, error);
          } else {
            await markLocalEntityStatus(record, 'error', error);
            await markSyncRecordError(record, error);
          }
          });
          if (getSyncIdentity().generation !== runningIdentity.generation || !ownsSyncLease()) break;
        }
      }
      if (!progressed || isSyncProcessingPaused || !isCurrentDataEpochConfirmed()) break;
    }

    return { started: true, uploaded };
  } finally {
    isSyncRunning = false;
    runningIdentity = null;
    manualRecoveryReview = false;
    notifySyncFinished();
  }
}

export async function retryErroredSyncQueue() {
  return processSyncQueue({ errorsOnly: true });
}

export function startAutoSync() {
  autoSyncSubscribers += 1;
  let disposed = false;
  const release = () => {
    if (disposed) return;
    disposed = true;
    autoSyncSubscribers = Math.max(0, autoSyncSubscribers - 1);
    if (autoSyncSubscribers === 0) { stopAutoSync?.(); stopAutoSync = null; }
  };
  if (autoSyncStarted) {
    return release;
  }

  autoSyncStarted = true;

  const run = () => {
    if (isSyncProcessingPaused || isSyncRunning || !isCurrentDataEpochConfirmed()) return;
    void processSyncQueue().catch(error => {
      console.error('[sync] automatic synchronization failed; pending data retained', error);
      notifySyncFinished();
    });
  };

  window.addEventListener('online', run);
  window.addEventListener('focus', run);
  const onVisible = () => { if (document.visibilityState === 'visible') run(); };
  document.addEventListener('visibilitychange', onVisible);
  autoSyncIntervalId = window.setInterval(run, 15000);
  run();

  stopAutoSync = () => {
    window.removeEventListener('online', run);
    window.removeEventListener('focus', run);
    document.removeEventListener('visibilitychange', onVisible);
    if (autoSyncIntervalId !== null) {
      window.clearInterval(autoSyncIntervalId);
      autoSyncIntervalId = null;
    }
    autoSyncStarted = false;
  };
  return release;
}
