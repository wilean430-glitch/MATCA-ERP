import { supabase } from '@/lib/supabase/client';
import { createLocalId, nowIso } from '@/lib/offline/offlineTypes';
import { offlineDb } from '@/lib/offline/db';
import { enqueueOfflineOperation } from '@/lib/offline/sync-engine';
import { assertPositiveQuantity, assertStockAvailable, calculateSellerCommission } from '@/domain/operators/operatorPolicies';
import type {
  CommercialAgreement,
  Operator,
  OperatorContext,
  OperatorInventoryStock,
  OperatorInventoryTransfer,
  OperatorProduct,
  Settlement,
} from '@/domain/operators/types';

const MATCA_OPERATOR_CODE = 'MATCA';

function localMetadata(id: string) {
  const now = nowIso();
  return {
    local_id: id,
    remote_id: id,
    sync_status: 'synced' as const,
    created_offline_at: now,
    updated_offline_at: now,
  };
}

function pendingMetadata(id: string) {
  const now = nowIso();
  return {
    local_id: id,
    remote_id: null,
    sync_status: 'pending' as const,
    created_offline_at: now,
    updated_offline_at: now,
  };
}

export async function cacheOperators(rows: Record<string, unknown>[]) {
  await offlineDb.operators.bulkPut(rows.filter((row) => row.id).map((row) => ({ ...row, ...localMetadata(String(row.id)) })));
}

export async function cacheOperatorProducts(rows: Record<string, unknown>[]) {
  await offlineDb.operatorProducts.bulkPut(rows.filter((row) => row.id).map((row) => ({ ...row, ...localMetadata(String(row.id)) })));
}

export async function cacheOperatorInventoryStock(rows: Record<string, unknown>[]) {
  await offlineDb.operatorInventoryStock.bulkPut(rows.filter((row) => row.id).map((row) => ({ ...row, ...localMetadata(String(row.id)) })));
}

export async function cacheCommercialAgreements(rows: Record<string, unknown>[]) {
  await offlineDb.commercialAgreements.bulkPut(rows.filter((row) => row.id).map((row) => ({ ...row, ...localMetadata(String(row.id)) })));
}

export async function cacheSettlements(rows: Record<string, unknown>[]) {
  await offlineDb.settlements.bulkPut(rows.filter((row) => row.id).map((row) => ({ ...row, ...localMetadata(String(row.id)) })));
}

export async function getOperators(): Promise<Operator[]> {
  const { data, error } = await supabase.from('operators').select('*').order('name');
  if (error) {
    return (await offlineDb.operators.orderBy('name').toArray()) as unknown as Operator[];
  }
  await cacheOperators((data ?? []) as Record<string, unknown>[]);
  return (data ?? []) as Operator[];
}

export async function getMatcaOperator() {
  const operators = await getOperators();
  return operators.find((operator) => operator.code === MATCA_OPERATOR_CODE) ?? operators[0] ?? null;
}

export async function getOperatorContext(userId: string): Promise<OperatorContext> {
  const { data, error } = await supabase
    .from('user_operator_memberships')
    .select('*, operators(*)')
    .eq('user_id', userId)
    .eq('active', true)
    .order('is_primary', { ascending: false });

  if (error) {
    const memberships = (await offlineDb.userOperatorMemberships.where('user_id').equals(userId).toArray()) as unknown as OperatorContext['memberships'];
    const primaryOperator = memberships.find((membership) => membership.is_primary)?.operators ?? null;
    return { memberships, primaryOperator };
  }

  await offlineDb.userOperatorMemberships.bulkPut(
    (data ?? []).map((row) => ({
      ...row,
      ...localMetadata(String(row.id)),
    })),
  );

  const memberships = (data ?? []) as OperatorContext['memberships'];
  return {
    memberships,
    primaryOperator: memberships.find((membership) => membership.is_primary)?.operators ?? memberships[0]?.operators ?? null,
  };
}

export async function createPartnerOperator(input: {
  code: string;
  name: string;
  responsible?: string | null;
  phone?: string | null;
}) {
  const payload = {
    code: input.code.trim().toUpperCase(),
    name: input.name.trim(),
    type: 'PARTNER',
    responsible: input.responsible?.trim() || null,
    phone: input.phone?.trim() || null,
    active: true,
  };

  const { data, error } = await supabase.from('operators').insert(payload).select().single();
  if (error) throw error;
  await cacheOperators([data as Record<string, unknown>]);
  return data as Operator;
}

export async function getOperatorProducts(operatorId: string): Promise<OperatorProduct[]> {
  const { data, error } = await supabase
    .from('operator_products')
    .select('*, products(*)')
    .eq('operator_id', operatorId)
    .eq('active', true);

  if (error) {
    return (await offlineDb.operatorProducts.where('operator_id').equals(operatorId).toArray()) as unknown as OperatorProduct[];
  }

  await cacheOperatorProducts((data ?? []) as Record<string, unknown>[]);
  return (data ?? []) as OperatorProduct[];
}

export async function getOperatorInventoryStock(operatorId: string): Promise<OperatorInventoryStock[]> {
  const { data, error } = await supabase
    .from('operator_inventory_stock')
    .select('*, products(name, sku, sale_price), owner_operator:operators!operator_inventory_stock_owner_operator_id_fkey(name, code), custodian_operator:operators!operator_inventory_stock_custodian_operator_id_fkey(name, code)')
    .eq('custodian_operator_id', operatorId)
    .order('updated_at', { ascending: false });

  if (error) {
    return (await offlineDb.operatorInventoryStock.where('custodian_operator_id').equals(operatorId).toArray()) as unknown as OperatorInventoryStock[];
  }

  await cacheOperatorInventoryStock((data ?? []) as Record<string, unknown>[]);
  return (data ?? []) as OperatorInventoryStock[];
}

export async function registerFinishedGoodsEntry(input: {
  operatorId: string;
  productId: string;
  quantity: number;
  actorUserId: string;
  notes?: string | null;
}) {
  assertPositiveQuantity(input.quantity);
  const movementId = createLocalId('operator_movement');
  const now = nowIso();
  const movement = {
    id: movementId,
    product_id: input.productId,
    owner_operator_id: input.operatorId,
    custodian_operator_id: input.operatorId,
    quantity: input.quantity,
    direction: 'IN',
    movement_type: 'FINISHED_GOODS_ENTRY',
    actor_user_id: input.actorUserId,
    occurred_at: now,
    notes: input.notes ?? null,
  };

  await offlineDb.operatorInventoryMovements.put({ ...movement, ...pendingMetadata(movementId) });
  await applyLocalOperatorStockDelta({
    productId: input.productId,
    ownerOperatorId: input.operatorId,
    custodianOperatorId: input.operatorId,
    delta: input.quantity,
  });
  await enqueueOfflineOperation({
    localId: movementId,
    entityName: 'operator_inventory_movement',
    tableName: 'operator_inventory_movements',
    operation: 'insert',
    payload: movement,
  });

  return movement;
}

export async function registerOperatorTransfer(input: {
  productId: string;
  ownerOperatorId: string;
  sourceOperatorId: string;
  targetOperatorId: string;
  quantity: number;
  actorUserId: string;
  notes?: string | null;
}) {
  const sourceStock = await getStockFor(input.productId, input.ownerOperatorId, input.sourceOperatorId);
  assertStockAvailable(sourceStock, input.quantity);

  const transferId = createLocalId('operator_transfer');
  const now = nowIso();
  const transfer: OperatorInventoryTransfer = {
    id: transferId,
    product_id: input.productId,
    owner_operator_id: input.ownerOperatorId,
    source_operator_id: input.sourceOperatorId,
    target_operator_id: input.targetOperatorId,
    quantity: input.quantity,
    status: 'CONFIRMED',
    requested_by: input.actorUserId,
    confirmed_by: input.actorUserId,
    confirmed_at: now,
    notes: input.notes ?? null,
    created_at: now,
    updated_at: now,
  };
  const outMovementId = createLocalId('operator_movement');
  const inMovementId = createLocalId('operator_movement');
  const outMovement = {
    id: outMovementId,
    product_id: input.productId,
    owner_operator_id: input.ownerOperatorId,
    custodian_operator_id: input.sourceOperatorId,
    quantity: input.quantity,
    direction: 'OUT',
    movement_type: 'TRANSFER_OUT',
    reference_type: 'operator_inventory_transfer',
    reference_id: transferId,
    source_operator_id: input.sourceOperatorId,
    target_operator_id: input.targetOperatorId,
    actor_user_id: input.actorUserId,
    occurred_at: now,
    notes: input.notes ?? null,
  };
  const inMovement = {
    ...outMovement,
    id: inMovementId,
    custodian_operator_id: input.targetOperatorId,
    direction: 'IN',
    movement_type: 'TRANSFER_IN',
  };

  await offlineDb.transaction(
    'rw',
    [offlineDb.operatorInventoryTransfers, offlineDb.operatorInventoryMovements, offlineDb.operatorInventoryStock, offlineDb.syncQueue],
    async () => {
      await offlineDb.operatorInventoryTransfers.put({ ...transfer, ...pendingMetadata(transferId) });
      await offlineDb.operatorInventoryMovements.bulkPut([
        { ...outMovement, ...pendingMetadata(outMovementId) },
        { ...inMovement, ...pendingMetadata(inMovementId) },
      ]);
      await applyLocalOperatorStockDelta({
        productId: input.productId,
        ownerOperatorId: input.ownerOperatorId,
        custodianOperatorId: input.sourceOperatorId,
        delta: -input.quantity,
      });
      await applyLocalOperatorStockDelta({
        productId: input.productId,
        ownerOperatorId: input.ownerOperatorId,
        custodianOperatorId: input.targetOperatorId,
        delta: input.quantity,
      });
    },
  );
  await enqueueOfflineOperation({
    localId: transferId,
    entityName: 'operator_inventory_transfer',
    tableName: 'operator_inventory_transfers',
    operation: 'insert',
    payload: transfer as unknown as Record<string, unknown>,
  });
  await enqueueOfflineOperation({
    localId: outMovementId,
    entityName: 'operator_inventory_movement',
    tableName: 'operator_inventory_movements',
    operation: 'insert',
    payload: outMovement,
  });
  await enqueueOfflineOperation({
    localId: inMovementId,
    entityName: 'operator_inventory_movement',
    tableName: 'operator_inventory_movements',
    operation: 'insert',
    payload: inMovement,
  });

  return transfer;
}

export async function getCommercialAgreements(): Promise<CommercialAgreement[]> {
  const { data, error } = await supabase.from('commercial_agreements').select('*').eq('active', true);
  if (error) {
    return (await offlineDb.commercialAgreements.where('active').equals(1).toArray()) as unknown as CommercialAgreement[];
  }
  await cacheCommercialAgreements((data ?? []) as Record<string, unknown>[]);
  return (data ?? []) as CommercialAgreement[];
}

export async function getSettlementsForOperator(operatorId: string): Promise<Settlement[]> {
  const { data, error } = await supabase
    .from('settlements')
    .select('*')
    .or(`owner_operator_id.eq.${operatorId},seller_operator_id.eq.${operatorId}`)
    .order('created_at', { ascending: false });

  if (error) {
    return (await offlineDb.settlements
      .where('owner_operator_id')
      .equals(operatorId)
      .or('seller_operator_id')
      .equals(operatorId)
      .toArray()) as unknown as Settlement[];
  }

  await cacheSettlements((data ?? []) as Record<string, unknown>[]);
  return (data ?? []) as Settlement[];
}

export async function previewSettlementItem(input: {
  agreement: CommercialAgreement;
  quantity: number;
  saleAmount: number;
}) {
  const sellerCommission = calculateSellerCommission({
    ruleType: input.agreement.rule_type,
    ruleValue: input.agreement.rule_value,
    quantity: input.quantity,
    saleAmount: input.saleAmount,
  });

  return {
    sellerCommission,
    ownerAmount: Math.max(0, input.saleAmount - sellerCommission),
  };
}

async function getStockFor(productId: string, ownerOperatorId: string, custodianOperatorId: string) {
  return (await offlineDb.operatorInventoryStock
    .where('[product_id+owner_operator_id+custodian_operator_id]')
    .equals([productId, ownerOperatorId, custodianOperatorId])
    .first()
    .catch(() => null)) as OperatorInventoryStock | null;
}

async function applyLocalOperatorStockDelta(input: {
  productId: string;
  ownerOperatorId: string;
  custodianOperatorId: string;
  delta: number;
}) {
  const id = `${input.productId}:${input.ownerOperatorId}:${input.custodianOperatorId}`;
  const existing = (await offlineDb.operatorInventoryStock.get(id).catch(() => null)) as Record<string, unknown> | null;
  const quantity = Number(existing?.quantity ?? 0) + Number(input.delta);

  if (quantity < 0) {
    throw new Error('La operacion dejaria inventario negativo.');
  }

  await offlineDb.operatorInventoryStock.put({
    ...(existing ?? {}),
    local_id: id,
    id,
    product_id: input.productId,
    owner_operator_id: input.ownerOperatorId,
    custodian_operator_id: input.custodianOperatorId,
    quantity,
    sync_status: 'synced',
    created_offline_at: String(existing?.created_offline_at ?? nowIso()),
    updated_offline_at: nowIso(),
    updated_at: nowIso(),
  });
}
