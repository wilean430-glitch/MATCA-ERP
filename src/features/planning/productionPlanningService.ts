import { applyProductionCompletionToInventory, getCachedProducts } from '@/lib/offline/localInventoryRepository';
import { offlineDb } from '@/lib/offline/db';
import { createRouteLoad } from '@/lib/offline/localRouteLoadRepository';
import { createLocalId, nowIso } from '@/lib/offline/offlineTypes';
import { enqueueOfflineOperation } from '@/lib/offline/sync-engine';
import type { PlanningDashboardData, PlanningTrend, ProductPlanningRow, RouteLoadSuggestionRow } from './planningService';

export type SmartProductionStatus = 'pending' | 'in_progress' | 'completed' | 'cancelled';
export type RouteLoadProposalStatus = 'draft' | 'ready' | 'blocked';
export type RoutePriority = 'HIGH' | 'MEDIUM' | 'LOW';

export type SmartProductionOrderItem = {
  id: string;
  productionOrderId: string;
  productId: string;
  productName: string;
  productSku: string;
  suggestedQuantity: number;
  demandSuggestedQuantity: number;
  stockAtPlanning: number;
  producedQuantity: number;
  inventoryAppliedAt?: string | null;
  inventoryMovementIds: string[];
};

export type RouteLoadProposalItem = {
  id: string;
  proposalId: string;
  productId: string;
  productName: string;
  suggestedQuantity: number;
  assignedQuantity: number;
  pendingQuantity: number;
  productPriorityScore: number;
};

export type RouteLoadProposal = {
  id: string;
  productionOrderId: string;
  routeId: string;
  routeName: string;
  priority: RoutePriority;
  status: RouteLoadProposalStatus;
  officialLoadId?: string | null;
  generatedBy?: string | null;
  generatedAt?: string | null;
  createdAt: string;
  items: RouteLoadProposalItem[];
};

export type SmartProductionOrder = {
  id: string;
  orderNumber: string;
  date: string;
  status: SmartProductionStatus;
  responsible: string;
  createdBy: string;
  startedBy?: string | null;
  finishedBy?: string | null;
  cancelledBy?: string | null;
  startedAt?: string | null;
  finishedAt?: string | null;
  cancelledAt?: string | null;
  observations: string;
  createdAt: string;
  updatedAt: string;
  items: SmartProductionOrderItem[];
  loadProposals: RouteLoadProposal[];
};

export type LoadPreparationResult = {
  allowed: boolean;
  message: string;
  missingItems: Array<{
    productId: string;
    productName: string;
    requiredQuantity: number;
    availableQuantity: number;
    missingQuantity: number;
  }>;
  proposals: RouteLoadProposal[];
};

export type OfficialLoadGenerationResult = {
  generatedAt: string;
  generatedBy: string;
  inventorySummary: Array<{
    productId: string;
    productName: string;
    available: number;
    reservedBefore: number;
    requested: number;
    assigned: number;
    pending: number;
    remaining: number;
  }>;
  routeSummary: Array<{
    routeId: string;
    routeName: string;
    priority: RoutePriority;
    requested: number;
    assigned: number;
    pending: number;
    status: 'complete' | 'partial' | 'without_seller';
    officialLoadId?: string | null;
  }>;
};

export async function listSmartProductionOrders(): Promise<SmartProductionOrder[]> {
  const orders = (await offlineDb.smartProductionOrders.toArray()).filter(row => !row.sync_unavailable_at);
  const items = (await offlineDb.smartProductionOrderItems.toArray()).filter(row => !row.sync_unavailable_at);
  const proposals = (await offlineDb.routeLoadProposals.toArray()).filter(row => !row.sync_unavailable_at);
  const proposalItems = (await offlineDb.routeLoadProposalItems.toArray()).filter(row => !row.sync_unavailable_at);

  return orders
    .map((order) => mapOrder(order, items, proposals, proposalItems))
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
}

export async function createSmartProductionOrderFromPlanning(input: {
  planning: PlanningDashboardData;
  actor: string;
  responsible: string;
  observations?: string;
}) {
  const now = nowIso();
  const orderId = createLocalId('smart_production');
  const orderNumber = buildProductionOrderNumber(now);
  const items = input.planning.productionSuggestions
    .filter((item) => item.requiredProduction > 0)
    .map((item) => mapPlanningProductToOrderItem(orderId, item));

  if (items.length === 0) {
    throw new Error('No existen productos con produccion necesaria en la planeacion actual.');
  }

  await offlineDb.transaction('rw', [offlineDb.smartProductionOrders, offlineDb.smartProductionOrderItems, offlineDb.syncQueue], async () => {
    await offlineDb.smartProductionOrders.put({
      local_id: orderId,
      id: orderId,
      order_number: orderNumber,
      date: now.slice(0, 10),
      status: 'pending',
      responsible: input.responsible.trim() || input.actor,
      created_by: input.actor,
      started_by: null,
      finished_by: null,
      cancelled_by: null,
      started_at: null,
      finished_at: null,
      cancelled_at: null,
      observations: input.observations?.trim() ?? '',
      created_at: now,
      updated_at: now,
      sync_status: 'pending',
      created_offline_at: now,
      updated_offline_at: now,
    });

    await offlineDb.smartProductionOrderItems.bulkPut(items.map((item) => ({
      local_id: item.id,
      id: item.id,
      production_order_id: item.productionOrderId,
      product_id: item.productId,
      product_name: item.productName,
      product_sku: item.productSku,
      suggested_quantity: item.suggestedQuantity,
      demand_suggested_quantity: item.demandSuggestedQuantity,
      stock_at_planning: item.stockAtPlanning,
      produced_quantity: item.producedQuantity,
      inventory_applied_at: null,
      inventory_movement_ids: [],
      sync_status: 'pending',
      created_offline_at: now,
      updated_offline_at: now,
    })));
    await enqueueProductionOrderCascade(orderId);
  });

  return getSmartProductionOrderById(orderId);
}

export async function getSmartProductionOrderById(orderId: string) {
  const orders = await listSmartProductionOrders();
  return orders.find((order) => order.id === orderId) ?? null;
}

export async function updateSmartProductionItemQuantity(input: {
  orderId: string;
  itemId: string;
  producedQuantity: number;
}) {
  return offlineDb.transaction('rw', [offlineDb.smartProductionOrders, offlineDb.smartProductionOrderItems, offlineDb.syncQueue], async () => {
  const order = await getRawOrder(input.orderId);
  if (!order) throw new Error('No existe la orden de produccion.');
  if (order.status !== 'pending') throw new Error('Solo se pueden editar cantidades antes de iniciar produccion.');
  if (!Number.isFinite(input.producedQuantity) || input.producedQuantity < 0) {
    throw new Error('La cantidad producida debe ser mayor o igual a cero.');
  }
  const item = await offlineDb.smartProductionOrderItems.get(input.itemId);
  if (!item || item.sync_unavailable_at || String(item.production_order_id) !== input.orderId) throw new Error('El producto no pertenece a esta orden de produccion.');

  await offlineDb.smartProductionOrderItems.update(input.itemId, {
    produced_quantity: Math.round(input.producedQuantity),
    sync_status: 'pending',
    updated_offline_at: nowIso(),
  });
  await touchOrder(input.orderId);
  await enqueuePlanningRecord('smart_production_order_item', 'smart_production_order_items', 'smartProductionOrderItems', input.itemId);
  await enqueuePlanningRecord('smart_production_order', 'smart_production_orders', 'smartProductionOrders', input.orderId);
  });
}

export async function startSmartProductionOrder(orderId: string, actor: string) {
  return offlineDb.transaction('rw', [offlineDb.smartProductionOrders, offlineDb.syncQueue], async () => {
  const order = await getRawOrder(orderId);
  if (!order) throw new Error('No existe la orden de produccion.');
  if (order.status === 'in_progress') return;
  if (order.status !== 'pending') throw new Error('Solo las ordenes pendientes pueden iniciar produccion.');

  const now = nowIso();
  await offlineDb.smartProductionOrders.update(orderId, {
    status: 'in_progress',
    started_by: actor,
    started_at: now,
    sync_status: 'pending',
    updated_at: now,
    updated_offline_at: now,
  });
  await enqueuePlanningRecord('smart_production_order', 'smart_production_orders', 'smartProductionOrders', orderId);
  });
}

export async function finishSmartProductionOrder(orderId: string, actor: string) {
  return offlineDb.transaction('rw', [offlineDb.smartProductionOrders, offlineDb.smartProductionOrderItems,
    offlineDb.products, offlineDb.inventory, offlineDb.inventoryApplications, offlineDb.warehouseMovements, offlineDb.syncQueue], async () => {
  const order = await getRawOrder(orderId);
  if (!order) throw new Error('No existe la orden de produccion.');
  if (order.status === 'completed') return;
  if (order.status !== 'in_progress') throw new Error('Solo las ordenes en produccion pueden finalizarse.');

  const orderItems = await offlineDb.smartProductionOrderItems.where('production_order_id').equals(orderId).toArray();
  const now = nowIso();

  for (const item of orderItems) {
    if (item.inventory_applied_at) continue;

    const producedQuantity = Number(item.produced_quantity ?? 0);
    if (!Number.isFinite(producedQuantity) || producedQuantity <= 0) continue;

    const result = await applyProductionCompletionToInventory({
      productionId: orderId,
      productionNumber: String(order.order_number ?? orderId),
      actor,
      producedQuantity,
      finishedProduct: {
        productId: String(item.product_id),
        productName: String(item.product_name ?? item.product_id),
        productSku: String(item.product_sku ?? '-'),
      },
      ingredients: [],
    });

    await offlineDb.smartProductionOrderItems.update(String(item.id), {
      inventory_applied_at: result.appliedAt,
      inventory_movement_ids: result.movementIds,
      sync_status: 'pending',
      updated_offline_at: now,
    });
    await enqueuePlanningRecord('smart_production_order_item', 'smart_production_order_items', 'smartProductionOrderItems', String(item.id));
  }

  await offlineDb.smartProductionOrders.update(orderId, {
    status: 'completed',
    finished_by: actor,
    finished_at: now,
    sync_status: 'pending',
    updated_at: now,
    updated_offline_at: now,
  });
  await enqueuePlanningRecord('smart_production_order', 'smart_production_orders', 'smartProductionOrders', orderId);
  });
}

export async function cancelSmartProductionOrder(orderId: string, actor: string) {
  return offlineDb.transaction('rw', [offlineDb.smartProductionOrders, offlineDb.syncQueue], async () => {
  const order = await getRawOrder(orderId);
  if (!order) throw new Error('No existe la orden de produccion.');
  if (order.status === 'cancelled') return;
  if (order.status === 'completed') throw new Error('No se puede cancelar una orden terminada.');

  const now = nowIso();
  await offlineDb.smartProductionOrders.update(orderId, {
    status: 'cancelled',
    cancelled_by: actor,
    cancelled_at: now,
    sync_status: 'pending',
    updated_at: now,
    updated_offline_at: now,
  });
  await enqueuePlanningRecord('smart_production_order', 'smart_production_orders', 'smartProductionOrders', orderId);
  });
}

export async function prepareRouteLoadProposals(input: {
  orderId: string;
  planning: PlanningDashboardData;
}) : Promise<LoadPreparationResult> {
  return offlineDb.transaction('rw', [offlineDb.smartProductionOrders, offlineDb.smartProductionOrderItems,
    offlineDb.routeLoadProposals, offlineDb.routeLoadProposalItems, offlineDb.products, offlineDb.syncQueue], async () => {
  const order = await getSmartProductionOrderById(input.orderId);
  if (!order) throw new Error('No existe la orden de produccion.');
  if (order.status !== 'completed') throw new Error('Solo se puede preparar carga despues de terminar produccion.');
  if (order.loadProposals.length > 0) return {
    allowed: true, message: 'La carga sugerida ya esta preparada.', missingItems: [], proposals: order.loadProposals,
  };

  const currentStockByProduct = await getCurrentStockByProduct();
  const requiredByProduct = new Map<string, { productName: string; quantity: number }>();

  for (const suggestion of input.planning.routeLoadSuggestions) {
    if (suggestion.suggestedLoad <= 0) continue;
    const current = requiredByProduct.get(suggestion.productId);
    requiredByProduct.set(suggestion.productId, {
      productName: suggestion.productName,
      quantity: Number(current?.quantity ?? 0) + suggestion.suggestedLoad,
    });
  }

  const missingItems = [...requiredByProduct.entries()]
    .map(([productId, item]) => {
      const availableQuantity = Number(currentStockByProduct.get(productId) ?? 0);
      return {
        productId,
        productName: item.productName,
        requiredQuantity: item.quantity,
        availableQuantity,
        missingQuantity: Math.max(0, item.quantity - availableQuantity),
      };
    })
    .filter((item) => item.missingQuantity > 0);

  if (missingItems.length > 0) {
    return {
      allowed: false,
      message: 'No existe inventario suficiente para preparar todas las cargas sugeridas.',
      missingItems,
      proposals: order.loadProposals,
    };
  }

  const now = nowIso();
  const suggestionsByRoute = groupBy(input.planning.routeLoadSuggestions.filter((item) => item.suggestedLoad > 0), (item) => item.routeId);

    for (const [routeId, routeSuggestions] of suggestionsByRoute.entries()) {
      const proposalId = createLocalId('route_load_proposal');
      await offlineDb.routeLoadProposals.put({
        local_id: proposalId,
        id: proposalId,
        production_order_id: input.orderId,
        route_id: routeId,
        route_name: routeSuggestions[0]?.routeName ?? routeId,
        priority: 'MEDIUM',
        status: 'ready',
        official_load_id: null,
        generated_by: null,
        generated_at: null,
        created_at: now,
        updated_at: now,
        sync_status: 'pending',
        created_offline_at: now,
        updated_offline_at: now,
      });

      await offlineDb.routeLoadProposalItems.bulkPut(routeSuggestions.map((suggestion) => {
        const itemId = createLocalId('route_load_proposal_item');
        return {
          local_id: itemId,
          id: itemId,
          proposal_id: proposalId,
          product_id: suggestion.productId,
          product_name: suggestion.productName,
          suggested_quantity: suggestion.suggestedLoad,
          assigned_quantity: 0,
          pending_quantity: suggestion.suggestedLoad,
          product_priority_score: calculateProductPriorityScore(suggestion),
          sync_status: 'pending',
          created_offline_at: now,
          updated_offline_at: now,
        };
      }));
    }
  await enqueueRouteLoadProposalCascade(input.orderId);
  const updatedOrder = await getSmartProductionOrderById(input.orderId);
  return {
    allowed: true,
    message: 'Carga sugerida preparada correctamente por ruta.',
    missingItems: [],
    proposals: updatedOrder?.loadProposals ?? [],
  };
  });
}

export async function updateRouteLoadProposalPriority(input: {
  proposalId: string;
  priority: RoutePriority;
}) {
  return offlineDb.transaction('rw', [offlineDb.routeLoadProposals, offlineDb.syncQueue], async () => {
  const proposal = await offlineDb.routeLoadProposals.get(input.proposalId);
  if (!proposal) throw new Error('No existe la propuesta de carga.');
  if (proposal.official_load_id) throw new Error('La prioridad no se puede cambiar despues de generar la carga oficial.');
  await offlineDb.routeLoadProposals.update(input.proposalId, {
    priority: input.priority,
    sync_status: 'pending',
    updated_at: nowIso(),
    updated_offline_at: nowIso(),
  });
  await enqueuePlanningRecord('route_load_proposal', 'route_load_proposals', 'routeLoadProposals', input.proposalId);
  });
}

export async function generateOfficialRouteLoadsFromProposals(input: {
  orderId: string;
  planning: PlanningDashboardData;
  actor: string;
}): Promise<OfficialLoadGenerationResult> {
  return offlineDb.transaction('rw', [offlineDb.smartProductionOrders, offlineDb.smartProductionOrderItems,
    offlineDb.routeLoadProposals, offlineDb.routeLoadProposalItems, offlineDb.products,
    offlineDb.routeLoads, offlineDb.routeLoadItems, offlineDb.routeAssignments, offlineDb.syncQueue], async () => {
  const order = await getSmartProductionOrderById(input.orderId);
  if (!order) throw new Error('No existe la orden de produccion.');
  if (order.status !== 'completed') throw new Error('Solo se pueden generar cargas oficiales desde una orden terminada.');
  if (order.loadProposals.length === 0) throw new Error('Primero prepara la carga sugerida.');

  const generatedAt = nowIso();
  const stockByProduct = await getCurrentStockByProduct();
  const reservedByProduct = await getReservedStockByProduct();
  const availableByProduct = new Map(
    [...stockByProduct.entries()].map(([productId, quantity]) => [productId, Math.max(0, quantity - Number(reservedByProduct.get(productId) ?? 0))]),
  );
  const assignmentsByRoute = await getAssignedSellerByRoute();
  const planningByRouteProduct = new Map(input.planning.routeLoadSuggestions.map((suggestion) => [`${suggestion.routeId}:${suggestion.productId}`, suggestion]));
  const allocationLines = order.loadProposals.flatMap((proposal) =>
    proposal.items.map((item) => ({
      proposal,
      item,
      requested: item.suggestedQuantity,
      assigned: proposal.officialLoadId ? item.assignedQuantity : 0,
      pending: proposal.officialLoadId ? item.pendingQuantity : item.suggestedQuantity,
      score: item.productPriorityScore || calculateProductPriorityScore(planningByRouteProduct.get(`${proposal.routeId}:${item.productId}`)),
    })),
  );
  const newLines = allocationLines.filter(line => !line.proposal.officialLoadId && assignmentsByRoute.has(line.proposal.routeId));
  const byProduct = groupBy(newLines, (line) => line.item.productId);

  for (const [productId, lines] of byProduct.entries()) {
    let remaining = Number(availableByProduct.get(productId) ?? 0);
    const sortedLines = [...lines].sort((left, right) => {
      const priorityDiff = getPriorityWeight(right.proposal.priority) - getPriorityWeight(left.proposal.priority);
      if (priorityDiff !== 0) return priorityDiff;
      return right.score - left.score;
    });

    for (const line of sortedLines) {
      const assigned = Math.min(line.requested, Math.max(0, remaining));
      line.assigned = assigned;
      line.pending = line.requested - assigned;
      remaining -= assigned;
    }
  }

  const linesByProposal = groupBy(allocationLines, (line) => line.proposal.id);
  const routeSummary: OfficialLoadGenerationResult['routeSummary'] = [];

  for (const proposal of order.loadProposals) {
    const proposalLines = linesByProposal.get(proposal.id) ?? [];
    const assignment = assignmentsByRoute.get(proposal.routeId) ?? null;
    const sellerId = assignment?.sellerId ?? null;
    const assignedItems = proposalLines
      .filter((line) => line.assigned > 0)
      .map((line) => ({
        productId: line.item.productId,
        quantity: line.assigned,
      }));
    const requested = proposalLines.reduce((sum, line) => sum + line.requested, 0);
    const assigned = proposalLines.reduce((sum, line) => sum + line.assigned, 0);
    const pending = proposalLines.reduce((sum, line) => sum + line.pending, 0);
    let officialLoadId: string | null = proposal.officialLoadId ?? null;
    let status: OfficialLoadGenerationResult['routeSummary'][number]['status'] = pending > 0 ? 'partial' : 'complete';

    // A retry reuses the committed allocation; current stock must not rewrite it.
    if (officialLoadId) {
      routeSummary.push({ routeId: proposal.routeId, routeName: proposal.routeName, priority: proposal.priority,
        requested, assigned, pending, status, officialLoadId });
      continue;
    }
    if (!sellerId) {
      status = 'without_seller';
    } else if (!officialLoadId && assignedItems.length > 0) {
      const result = await createRouteLoad({
        sellerId,
        actor: input.actor,
        operatorId: assignment?.operatorId ?? null,
        routePlanId: proposal.routeId,
        loadPlanId: proposal.id,
        items: assignedItems,
      });
      officialLoadId = String(result.routeLoad.id);
      await offlineDb.routeLoads.update(officialLoadId, {
        inventory_reserved_at: generatedAt,
        inventory_reserved_by: input.actor,
        source_proposal_id: proposal.id,
        source_production_order_id: input.orderId,
        sync_status: 'pending',
        updated_at: generatedAt,
        updated_offline_at: generatedAt,
      });
      await offlineDb.routeLoadItems
        .where('seller_load_id')
        .equals(officialLoadId)
        .modify((item) => {
          item.reserved_quantity = Number(item.quantity ?? item.loaded_quantity ?? item.planned_quantity ?? 0);
          item.sync_status = 'pending';
        });
      await enqueuePlanningRecord('route_load', 'seller_loads', 'routeLoads', officialLoadId);
      const officialItems = await offlineDb.routeLoadItems.where('seller_load_id').equals(officialLoadId).toArray();
      for (const item of officialItems) {
        await enqueuePlanningRecord('route_load_item', 'seller_load_items', 'routeLoadItems', String(item.id ?? item.local_id));
      }
    }

    await offlineDb.routeLoadProposals.update(proposal.id, {
      status: status === 'without_seller' ? 'blocked' : 'ready',
      official_load_id: officialLoadId,
      generated_by: input.actor,
      generated_at: generatedAt,
      sync_status: 'pending',
      updated_at: generatedAt,
      updated_offline_at: generatedAt,
    });
    await enqueuePlanningRecord('route_load_proposal', 'route_load_proposals', 'routeLoadProposals', proposal.id);

    for (const line of proposalLines) {
      await offlineDb.routeLoadProposalItems.update(line.item.id, {
        assigned_quantity: line.assigned,
        pending_quantity: line.pending,
        product_priority_score: line.score,
        sync_status: 'pending',
        updated_offline_at: generatedAt,
      });
      await enqueuePlanningRecord('route_load_proposal_item', 'route_load_proposal_items', 'routeLoadProposalItems', line.item.id);
    }

    routeSummary.push({
      routeId: proposal.routeId,
      routeName: proposal.routeName,
      priority: proposal.priority,
      requested,
      assigned,
      pending,
      status,
      officialLoadId,
    });
  }

  return {
    generatedAt,
    generatedBy: input.actor,
    inventorySummary: buildInventorySummary(newLines, stockByProduct, reservedByProduct),
    routeSummary,
  };
  });
}

function mapPlanningProductToOrderItem(orderId: string, item: ProductPlanningRow): SmartProductionOrderItem {
  const id = createLocalId('smart_production_item');
  return {
    id,
    productionOrderId: orderId,
    productId: item.productId,
    productName: item.productName,
    productSku: '',
    suggestedQuantity: item.requiredProduction,
    demandSuggestedQuantity: item.suggestedProduction,
    stockAtPlanning: item.currentStock,
    producedQuantity: item.requiredProduction,
    inventoryAppliedAt: null,
    inventoryMovementIds: [],
  };
}

function mapOrder(
  order: Record<string, unknown>,
  allItems: Record<string, unknown>[],
  allProposals: Record<string, unknown>[],
  allProposalItems: Record<string, unknown>[],
): SmartProductionOrder {
  const id = String(order.id ?? order.local_id);
  const proposals = allProposals
    .filter((proposal) => String(proposal.production_order_id ?? '') === id)
    .map((proposal) => mapProposal(proposal, allProposalItems));

  return {
    id,
    orderNumber: String(order.order_number ?? id),
    date: String(order.date ?? ''),
    status: normalizeStatus(order.status),
    responsible: String(order.responsible ?? ''),
    createdBy: String(order.created_by ?? ''),
    startedBy: stringOrNull(order.started_by),
    finishedBy: stringOrNull(order.finished_by),
    cancelledBy: stringOrNull(order.cancelled_by),
    startedAt: stringOrNull(order.started_at),
    finishedAt: stringOrNull(order.finished_at),
    cancelledAt: stringOrNull(order.cancelled_at),
    observations: String(order.observations ?? ''),
    createdAt: String(order.created_at ?? order.created_offline_at ?? ''),
    updatedAt: String(order.updated_at ?? order.updated_offline_at ?? ''),
    items: allItems
      .filter((item) => String(item.production_order_id ?? '') === id)
      .map(mapOrderItem),
    loadProposals: proposals,
  };
}

function mapOrderItem(item: Record<string, unknown>): SmartProductionOrderItem {
  return {
    id: String(item.id ?? item.local_id),
    productionOrderId: String(item.production_order_id ?? ''),
    productId: String(item.product_id ?? ''),
    productName: String(item.product_name ?? item.product_id ?? ''),
    productSku: String(item.product_sku ?? ''),
    suggestedQuantity: Number(item.suggested_quantity ?? 0),
    demandSuggestedQuantity: Number(item.demand_suggested_quantity ?? 0),
    stockAtPlanning: Number(item.stock_at_planning ?? 0),
    producedQuantity: Number(item.produced_quantity ?? 0),
    inventoryAppliedAt: stringOrNull(item.inventory_applied_at),
    inventoryMovementIds: Array.isArray(item.inventory_movement_ids) ? item.inventory_movement_ids.map(String) : [],
  };
}

function mapProposal(proposal: Record<string, unknown>, allItems: Record<string, unknown>[]): RouteLoadProposal {
  const id = String(proposal.id ?? proposal.local_id);
  return {
    id,
    productionOrderId: String(proposal.production_order_id ?? ''),
    routeId: String(proposal.route_id ?? ''),
    routeName: String(proposal.route_name ?? proposal.route_id ?? ''),
    priority: normalizePriority(proposal.priority),
    status: normalizeProposalStatus(proposal.status),
    officialLoadId: stringOrNull(proposal.official_load_id),
    generatedBy: stringOrNull(proposal.generated_by),
    generatedAt: stringOrNull(proposal.generated_at),
    createdAt: String(proposal.created_at ?? proposal.created_offline_at ?? ''),
    items: allItems
      .filter((item) => String(item.proposal_id ?? '') === id)
      .map((item) => ({
        id: String(item.id ?? item.local_id),
        proposalId: id,
        productId: String(item.product_id ?? ''),
        productName: String(item.product_name ?? item.product_id ?? ''),
        suggestedQuantity: Number(item.suggested_quantity ?? 0),
        assignedQuantity: Number(item.assigned_quantity ?? 0),
        pendingQuantity: Number(item.pending_quantity ?? item.suggested_quantity ?? 0),
        productPriorityScore: Number(item.product_priority_score ?? 0),
      })),
  };
}

async function getRawOrder(orderId: string) {
  const order = await offlineDb.smartProductionOrders.get(orderId);
  return order?.sync_unavailable_at ? undefined : order;
}

async function touchOrder(orderId: string) {
  const now = nowIso();
  await offlineDb.smartProductionOrders.update(orderId, {
    sync_status: 'pending',
    updated_at: now,
    updated_offline_at: now,
  });
}

async function enqueueProductionOrderCascade(orderId: string) {
  await enqueuePlanningRecord('smart_production_order', 'smart_production_orders', 'smartProductionOrders', orderId);
  const items = await offlineDb.smartProductionOrderItems.where('production_order_id').equals(orderId).toArray();
  for (const item of items) {
    await enqueuePlanningRecord('smart_production_order_item', 'smart_production_order_items', 'smartProductionOrderItems', String(item.id ?? item.local_id));
  }
}

async function enqueueRouteLoadProposalCascade(orderId: string) {
  const proposals = await offlineDb.routeLoadProposals.where('production_order_id').equals(orderId).toArray();
  for (const proposal of proposals) {
    const proposalId = String(proposal.id ?? proposal.local_id);
    await enqueuePlanningRecord('route_load_proposal', 'route_load_proposals', 'routeLoadProposals', proposalId);
    const items = await offlineDb.routeLoadProposalItems.where('proposal_id').equals(proposalId).toArray();
    for (const item of items) {
      await enqueuePlanningRecord('route_load_proposal_item', 'route_load_proposal_items', 'routeLoadProposalItems', String(item.id ?? item.local_id));
    }
  }
}

async function enqueuePlanningRecord(entityName: string, tableName: string, localTableName: string, recordId: string) {
  const table = offlineDb.table(localTableName);
  const record = await table.get(recordId) as Record<string, unknown> | undefined;
  if (!record) throw new Error('No se encontro el registro de planeacion que se debe sincronizar.');

  const localId = String(record.local_id ?? record.id ?? recordId);
  await table.update(localId, {
    sync_status: 'pending',
    updated_offline_at: String(record.updated_offline_at ?? nowIso()),
  });

  await enqueueOfflineOperation({
    localId,
    entityName,
    tableName,
    operation: record.remote_id ? 'update' : 'upsert',
    payload: {
      ...record,
      id: String(record.id ?? localId),
    },
  });
}

async function getCurrentStockByProduct() {
  const products = await getCachedProducts();
  return new Map(products.map((product) => [
    String(product.id ?? product.local_id ?? product.remote_id ?? ''),
    Number(product.current_stock ?? 0),
  ]));
}

async function getReservedStockByProduct() {
  const routeLoads = await offlineDb.routeLoads.toArray();
  const reservedLoadIds = new Set(
    routeLoads
      .filter((load) => load.inventory_reserved_at && !load.inventory_applied_at && load.status !== 'cancelled')
      .map((load) => String(load.id ?? load.local_id)),
  );
  const items = await offlineDb.routeLoadItems.toArray();
  const reserved = new Map<string, number>();

  for (const item of items) {
    if (!reservedLoadIds.has(String(item.seller_load_id ?? ''))) continue;
    const productId = String(item.product_id ?? '');
    if (!productId) continue;
    const quantity = Number(item.reserved_quantity ?? item.quantity ?? item.loaded_quantity ?? item.planned_quantity ?? 0);
    reserved.set(productId, Number(reserved.get(productId) ?? 0) + quantity);
  }

  return reserved;
}

async function getAssignedSellerByRoute() {
  const assignments = await offlineDb.routeAssignments.toArray();
  const map = new Map<string, { sellerId: string; operatorId: string | null }>();

  for (const assignment of assignments) {
    if (assignment.is_active === false) continue;
    const routeId = String(assignment.route_id ?? '');
    const sellerId = String(assignment.user_id ?? '');
    const route = assignment.routes;
    const normalizedRoute = Array.isArray(route) ? route[0] : route;
    const operatorId = normalizedRoute && typeof normalizedRoute === 'object'
      ? String((normalizedRoute as Record<string, unknown>).owner_operator_id ?? '') || null
      : null;
    if (routeId && sellerId && !map.has(routeId)) map.set(routeId, { sellerId, operatorId });
  }

  return map;
}

function buildProductionOrderNumber(now: string) {
  const suffix = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `OPR-${now.slice(0, 10).replace(/-/g, '')}-${suffix}`;
}

function normalizeStatus(value: unknown): SmartProductionStatus {
  if (value === 'in_progress' || value === 'completed' || value === 'cancelled') return value;
  return 'pending';
}

function normalizeProposalStatus(value: unknown): RouteLoadProposalStatus {
  if (value === 'ready' || value === 'blocked') return value;
  return 'draft';
}

function normalizePriority(value: unknown): RoutePriority {
  if (value === 'HIGH' || value === 'LOW') return value;
  return 'MEDIUM';
}

function getPriorityWeight(priority: RoutePriority) {
  if (priority === 'HIGH') return 3;
  if (priority === 'MEDIUM') return 2;
  return 1;
}

function calculateProductPriorityScore(suggestion?: RouteLoadSuggestionRow) {
  if (!suggestion) return 1;
  const trendScore = suggestion.trend === 'GROWING' ? 3 : suggestion.trend === 'STABLE' ? 2 : 1;
  const riskScore = suggestion.stockoutRiskCount * 4;
  const confidenceScore = suggestion.confidence === 'ALTA' ? 3 : suggestion.confidence === 'MEDIA' ? 2 : 1;
  const demandScore = Math.min(10, Math.ceil(suggestion.suggestedLoad / 10));
  return trendScore + riskScore + confidenceScore + demandScore;
}

function buildInventorySummary(
  lines: Array<{ item: RouteLoadProposalItem; requested: number; assigned: number; pending: number }>,
  stockByProduct: Map<string, number>,
  reservedByProduct: Map<string, number>,
): OfficialLoadGenerationResult['inventorySummary'] {
  const byProduct = groupBy(lines, (line) => line.item.productId);

  return [...byProduct.entries()].map(([productId, productLines]) => {
    const requested = productLines.reduce((sum, line) => sum + line.requested, 0);
    const assigned = productLines.reduce((sum, line) => sum + line.assigned, 0);
    const pending = productLines.reduce((sum, line) => sum + line.pending, 0);
    const available = Number(stockByProduct.get(productId) ?? 0);
    const reservedBefore = Number(reservedByProduct.get(productId) ?? 0);
    return {
      productId,
      productName: productLines[0]?.item.productName ?? productId,
      available,
      reservedBefore,
      requested,
      assigned,
      pending,
      remaining: Math.max(0, available - reservedBefore - assigned),
    };
  }).sort((left, right) => right.pending - left.pending || right.requested - left.requested);
}

function stringOrNull(value: unknown) {
  return typeof value === 'string' && value.trim() ? value : null;
}

function groupBy<T>(items: T[], keyFactory: (item: T) => string) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyFactory(item);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return groups;
}
