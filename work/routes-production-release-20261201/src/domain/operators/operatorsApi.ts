import { supabase } from '@/lib/supabase/client';
import { createLocalId, nowIso } from '@/lib/offline/offlineTypes';
import { offlineDb } from '@/lib/offline/db';
import { enqueueOfflineOperation } from '@/lib/offline/sync-engine';
import { cacheRemoteRows } from '@/lib/offline/remoteCache';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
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
  await cacheRemoteRows('operators', rows);
}

export async function cacheOperatorProducts(rows: Record<string, unknown>[]) {
  await cacheRemoteRows('operatorProducts', rows);
}

export async function cacheOperatorInventoryStock(rows: Record<string, unknown>[], readStartedAt?: number) {
  await offlineDb.transaction('rw', [offlineDb.operatorInventoryStock, offlineDb.operatorInventoryMovements, offlineDb.warehouseMovements, offlineDb.syncQueue], async () => {
    const queue = await offlineDb.syncQueue.toArray();
    const movements = await offlineDb.operatorInventoryMovements.toArray();
    const warehouseMovements = await offlineDb.warehouseMovements.toArray();
    for (const row of rows) {
      if (!row.id) continue;
      const key = [row.product_id, row.owner_operator_id, row.custodian_operator_id].map(String);
      const sameStock = (movement: Record<string, unknown>) => [movement.product_id, movement.owner_operator_id, movement.custodian_operator_id].map(String).every((value, index) => value === key[index]);
      const localRows = await offlineDb.operatorInventoryStock.where('[product_id+owner_operator_id+custodian_operator_id]').equals(key).toArray();
      const local = localRows.find(stock => stock.remote_id === row.id || stock.local_id === row.id) ?? localRows[0];
      // Stock is derived from movements, not its own outbox row. Keep optimistic
      // quantities until their movements have been acknowledged by the server.
      if (movements.some(movement => movement.sync_status !== 'synced' && sameStock(movement)) ||
        warehouseMovements.some(movement => movement.sync_status !== 'synced' && String(movement.product_id) === key[0]
          && String(movement.operator_id) === key[1] && key[1] === key[2]) ||
        queue.some(item => item.entityName === 'operator_inventory_movement' && item.status !== 'synced' && sameStock(item.payload))) continue;
      if (localRows.some(stock => stock.sync_status !== 'synced' || (readStartedAt !== undefined && Date.parse(String(stock.updated_offline_at)) > readStartedAt))) continue;
      if (local?.server_updated_at && row.updated_at && Date.parse(String(local.server_updated_at)) > Date.parse(String(row.updated_at))) continue;
      await offlineDb.operatorInventoryStock.put({
        ...local, ...row, ...localMetadata(String(local?.local_id ?? row.id)),
        remote_id: String(row.id), server_updated_at: row.updated_at ?? null,
      });
      for (const duplicate of localRows) {
        if (duplicate.local_id !== local?.local_id) await offlineDb.operatorInventoryStock.delete(String(duplicate.local_id));
      }
    }
  });
}

export async function cacheCommercialAgreements(rows: Record<string, unknown>[]) {
  await cacheRemoteRows('commercialAgreements', rows);
}

export async function cacheSettlements(rows: Record<string, unknown>[]) {
  await cacheRemoteRows('settlements', rows);
}

export async function getOperators(): Promise<Operator[]> {
  const { data, error } = await supabase.from('operators').select('*').order('name');
  if (error) {
    return (await offlineDb.operators.toArray()).filter(row => !row.sync_unavailable_at)
      .sort((left, right) => String(left.name ?? '').localeCompare(String(right.name ?? ''))) as unknown as Operator[];
  }
  await cacheOperators((data ?? []) as Record<string, unknown>[]);
  return (data ?? []) as Operator[];
}

export async function getMatcaOperator() {
  const operators = await getOperators();
  return operators.find((operator) => operator.code === MATCA_OPERATOR_CODE) ?? operators[0] ?? null;
}

export async function getInventoryTransferTargets(sourceOperatorId:string): Promise<Pick<Operator,'id'|'code'|'name'|'active'>[]> {
  const identity=getSyncIdentity();
  if (!identity.userId) throw new Error('Inicia sesion para consultar destinos.');
  if (typeof navigator!=='undefined' && !navigator.onLine) {
    const rows=await offlineDb.operators.toArray();
    assertSyncIdentity(identity);
    return rows.filter(row => !row.sync_unavailable_at).filter(row=>row.active && row.id!==sourceOperatorId).map(row=>({id:String(row.id),code:String(row.code),name:String(row.name),active:true}));
  }
  const {data,error}=await supabase.rpc('list_inventory_transfer_targets',{p_source:sourceOperatorId});
  assertSyncIdentity(identity);
  if (error) throw error;
  await cacheOperators(data ?? []);
  assertSyncIdentity(identity);
  return data ?? [];
}

export async function getOperatorContext(userId: string): Promise<OperatorContext> {
  const identity = getSyncIdentity();
  const cached = async () => {
    const memberships = (await offlineDb.userOperatorMemberships.where('user_id').equals(userId).toArray())
      .filter(row => !row.sync_unavailable_at)
      .filter(row => row.active && (row.operators as { active?: boolean } | undefined)?.active !== false) as unknown as OperatorContext['memberships'];
    assertSyncIdentity(identity);
    return { memberships, primaryOperator: memberships.find(row => row.is_primary)?.operators ?? memberships[0]?.operators ?? null };
  };
  if (typeof navigator !== 'undefined' && !navigator.onLine) return cached();
  const { data, error } = await supabase
    .from('user_operator_memberships')
    .select('*, operators(*)')
    .eq('user_id', userId)
    .eq('active', true)
    .order('is_primary', { ascending: false });

  assertSyncIdentity(identity);

  if (error) {
    return cached();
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
    return (await offlineDb.operatorProducts.where('operator_id').equals(operatorId).toArray()).filter(row => !row.sync_unavailable_at) as unknown as OperatorProduct[];
  }

  await cacheOperatorProducts((data ?? []) as Record<string, unknown>[]);
  return (data ?? []) as OperatorProduct[];
}

export async function getOperatorInventoryStock(operatorId: string): Promise<OperatorInventoryStock[]> {
  const readStartedAt = Date.now();
  const { data, error } = await supabase
    .from('operator_inventory_stock')
    .select('*, products(name, sku, sale_price), owner_operator:operators!operator_inventory_stock_owner_operator_id_fkey(name, code), custodian_operator:operators!operator_inventory_stock_custodian_operator_id_fkey(name, code)')
    .eq('custodian_operator_id', operatorId)
    .order('updated_at', { ascending: false });

  if (error) {
    return (await offlineDb.operatorInventoryStock.where('custodian_operator_id').equals(operatorId).toArray()).filter(row => !row.sync_unavailable_at) as unknown as OperatorInventoryStock[];
  }

  await cacheOperatorInventoryStock((data ?? []) as Record<string, unknown>[], readStartedAt);
  return (await offlineDb.operatorInventoryStock.where('custodian_operator_id').equals(operatorId).toArray()).filter(row => !row.sync_unavailable_at) as unknown as OperatorInventoryStock[];
}

async function assertWarehouseActor(actorUserId:string,operatorId:string) {
  const identity=getSyncIdentity();
  if (!identity.userId || identity.userId!==actorUserId) throw new Error('El movimiento debe pertenecer a la cuenta actual.');
  const profile=await offlineDb.authProfiles.get(actorUserId);
  const admin=profile?.roles.includes('Administrador');
  if (!admin && !profile?.roles.some(role=>['Supervisor','Produccion','Socio'].includes(role))) throw new Error('Este perfil no puede modificar inventario de almacen.');
  if (!admin) {
    const context=await getOperatorContext(actorUserId);
    if (!context.memberships.some(row=>row.operator_id===operatorId && row.active && row.operators?.active!==false)) throw new Error('No tienes acceso al operador de este inventario.');
  }
  assertSyncIdentity(identity);
  return identity;
}

export async function registerFinishedGoodsEntry(input: {
  operatorId: string;
  productId: string;
  quantity: number;
  actorUserId: string;
  notes?: string | null;
}) {
  assertPositiveQuantity(input.quantity);
  const identity=await assertWarehouseActor(input.actorUserId,input.operatorId);
  return offlineDb.transaction('rw', [offlineDb.products,offlineDb.warehouseMovements,offlineDb.operatorInventoryStock, offlineDb.syncQueue], async () => {
  assertSyncIdentity(identity);
  const product=await offlineDb.products.get(input.productId);
  if (!product || Boolean(product.sync_unavailable_at) || product.owner_operator_id!==input.operatorId) throw new Error('El producto no pertenece a este operador.');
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

  const warehouseMovement={id:movementId,batch_id:movementId,product_id:input.productId,operator_id:input.operatorId,
    delta:input.quantity,actor_user_id:input.actorUserId,reason:'ENTRADA_PRODUCCION',notes:input.notes ?? null,created_at:now,...pendingMetadata(movementId)};
  await offlineDb.warehouseMovements.put(warehouseMovement);
  await offlineDb.products.update(input.productId,{current_stock:Number(product.current_stock ?? 0)+input.quantity,updated_offline_at:now});
  await applyLocalOperatorStockDelta({
    productId: input.productId,
    ownerOperatorId: input.operatorId,
    custodianOperatorId: input.operatorId,
    delta: input.quantity,
  });
  await enqueueOfflineOperation({
    localId: movementId,
    entityName: 'warehouse_movement',
    tableName: 'warehouse_movements',
    operation: 'insert',
    payload: warehouseMovement,
  });

  return movement;
  });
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
  assertPositiveQuantity(input.quantity);
  if (input.sourceOperatorId===input.targetOperatorId) throw new Error('El origen y el destino deben ser diferentes.');
  const identity=await assertWarehouseActor(input.actorUserId,input.sourceOperatorId);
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
      assertSyncIdentity(identity);
      const sourceStock = await getStockFor(input.productId, input.ownerOperatorId, input.sourceOperatorId);
      assertStockAvailable(sourceStock, input.quantity);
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
    },
  );

  return transfer;
}

export async function getCommercialAgreements(): Promise<CommercialAgreement[]> {
  const { data, error } = await supabase.from('commercial_agreements').select('*').eq('active', true);
  if (error) {
    return (await offlineDb.commercialAgreements.where('active').equals(1).toArray()).filter(row => !row.sync_unavailable_at) as unknown as CommercialAgreement[];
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
      .toArray()).filter(row => !row.sync_unavailable_at) as unknown as Settlement[];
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
  const rows = await offlineDb.operatorInventoryStock
    .where('[product_id+owner_operator_id+custodian_operator_id]')
    .equals([productId, ownerOperatorId, custodianOperatorId])
    .toArray()
    .catch(() => []);
  return (rows.find(row => !row.sync_unavailable_at) ?? null) as unknown as OperatorInventoryStock | null;
}

async function applyLocalOperatorStockDelta(input: {
  productId: string;
  ownerOperatorId: string;
  custodianOperatorId: string;
  delta: number;
}) {
  const id = `${input.productId}:${input.ownerOperatorId}:${input.custodianOperatorId}`;
  const existing = await getStockFor(input.productId, input.ownerOperatorId, input.custodianOperatorId) as unknown as Record<string, unknown> | null;
  const quantity = Number(existing?.quantity ?? 0) + Number(input.delta);

  if (quantity < 0) {
    throw new Error('La operacion dejaria inventario negativo.');
  }

  await offlineDb.operatorInventoryStock.put({
    ...(existing ?? {}),
    local_id: String(existing?.local_id ?? id),
    id: existing?.id ?? id,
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
