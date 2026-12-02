import Dexie, { Table } from 'dexie';
import type { RouteReception, RouteReceptionItem } from '@/domain/routes/routeReceptionTypes';
import { LocalEntityBase, SyncQueueRecord } from '@/lib/offline/offlineTypes';
import type { LiquidationDraft } from '@/lib/offline/localLiquidationDraft';

export type LocalRouteAssignment = LocalEntityBase & Record<string, unknown>;
export type LocalRouteExecution = LocalEntityBase & Record<string, unknown>;
export type LocalRouteStop = LocalEntityBase & Record<string, unknown>;
export type LocalStore = LocalEntityBase & Record<string, unknown>;
export type LocalProduct = LocalEntityBase & Record<string, unknown>;
export type LocalVisit = LocalEntityBase & Record<string, unknown>;
export type LocalSale = LocalEntityBase & Record<string, unknown>;
export type LocalSaleItem = LocalEntityBase & Record<string, unknown>;
export type LocalPayment = LocalEntityBase & Record<string, unknown>;
export type LocalChange = LocalEntityBase & Record<string, unknown>;
export type LocalChangeItem = LocalEntityBase & Record<string, unknown>;
export type LocalInventoryItem = LocalEntityBase & Record<string, unknown>;
export type LocalRouteLoad = LocalEntityBase & Record<string, unknown>;
export type LocalRouteLoadItem = LocalEntityBase & Record<string, unknown>;
export type LocalRouteClosure = LocalEntityBase & Record<string, unknown>;
export type LocalRouteClosureItem = LocalEntityBase & Record<string, unknown>;
export type LocalRouteReception = LocalEntityBase & RouteReception & Record<string, unknown>;
export type LocalRouteReceptionItem = LocalEntityBase & RouteReceptionItem & Record<string, unknown>;
export type LocalSmartProductionOrder = LocalEntityBase & Record<string, unknown>;
export type LocalSmartProductionOrderItem = LocalEntityBase & Record<string, unknown>;
export type LocalRouteLoadProposal = LocalEntityBase & Record<string, unknown>;
export type LocalRouteLoadProposalItem = LocalEntityBase & Record<string, unknown>;
export type LocalProspect = LocalEntityBase & Record<string, unknown>;
export type LocalProspectFollowup = LocalEntityBase & Record<string, unknown>;
export type LocalOperator = LocalEntityBase & Record<string, unknown>;
export type LocalUserOperatorMembership = LocalEntityBase & Record<string, unknown>;
export type LocalOperatorProduct = LocalEntityBase & Record<string, unknown>;
export type LocalOperatorInventoryStock = LocalEntityBase & Record<string, unknown>;
export type LocalOperatorInventoryMovement = LocalEntityBase & Record<string, unknown>;
export type LocalOperatorInventoryTransfer = LocalEntityBase & Record<string, unknown>;
export type LocalCommercialAgreement = LocalEntityBase & Record<string, unknown>;
export type LocalSettlement = LocalEntityBase & Record<string, unknown>;
export type LocalSettlementItem = LocalEntityBase & Record<string, unknown>;
export type LocalAuthProfile = {
  user_id: string;
  profile: Record<string, unknown>;
  roles: string[];
  operatorContext?: Record<string, unknown>;
  updated_at: string;
  planningDemand?: { operatorId: string; rows: Record<string,unknown>[] };
};
export type SyncSourceRow = {
  key: string; userId: string; scope: string; table: string; recordId: string;
  hash: string; row: Record<string, unknown>; available: boolean;
};
export type SyncPullState = {
  key: string; userId: string; scope: string; protocol: 1; revision: number;
  snapshotAt: string; lastSuccessAt: string;
};

export class MatcaOfflineDb extends Dexie {
  routeAssignments!: Table<LocalRouteAssignment, string>;
  routeExecutions!: Table<LocalRouteExecution, string>;
  sellerJourneys!: Table<LocalEntityBase & Record<string, unknown>, string>;
  routeStops!: Table<LocalRouteStop, string>;
  stores!: Table<LocalStore, string>;
  products!: Table<LocalProduct, string>;
  visits!: Table<LocalVisit, string>;
  sales!: Table<LocalSale, string>;
  saleItems!: Table<LocalSaleItem, string>;
  payments!: Table<LocalPayment, string>;
  changes!: Table<LocalChange, string>;
  changeItems!: Table<LocalChangeItem, string>;
  inventory!: Table<LocalInventoryItem, string>;
  routeLoads!: Table<LocalRouteLoad, string>;
  routeLoadItems!: Table<LocalRouteLoadItem, string>;
  routeClosures!: Table<LocalRouteClosure, string>;
  routeClosureItems!: Table<LocalRouteClosureItem, string>;
  routeReceptions!: Table<LocalRouteReception, string>;
  routeReceptionItems!: Table<LocalRouteReceptionItem, string>;
  smartProductionOrders!: Table<LocalSmartProductionOrder, string>;
  smartProductionOrderItems!: Table<LocalSmartProductionOrderItem, string>;
  routeLoadProposals!: Table<LocalRouteLoadProposal, string>;
  routeLoadProposalItems!: Table<LocalRouteLoadProposalItem, string>;
  prospects!: Table<LocalProspect, string>;
  prospectFollowups!: Table<LocalProspectFollowup, string>;
  operators!: Table<LocalOperator, string>;
  userOperatorMemberships!: Table<LocalUserOperatorMembership, string>;
  operatorProducts!: Table<LocalOperatorProduct, string>;
  operatorInventoryStock!: Table<LocalOperatorInventoryStock, string>;
  operatorInventoryMovements!: Table<LocalOperatorInventoryMovement, string>;
  operatorInventoryTransfers!: Table<LocalOperatorInventoryTransfer, string>;
  commercialAgreements!: Table<LocalCommercialAgreement, string>;
  settlements!: Table<LocalSettlement, string>;
  settlementItems!: Table<LocalSettlementItem, string>;
  authProfiles!: Table<LocalAuthProfile, string>;
  syncQueue!: Table<SyncQueueRecord, number>;
  commissionPayments!: Table<LocalEntityBase & Record<string, unknown>, string>;
  syncMetadata!: Table<{ key: string; owner: string; expiresAt: number; sequence?: number; value?: Record<string, unknown> }, string>;
  inventoryApplications!: Table<{ key: string; signature: string; movementIds: string[]; appliedAt: string }, string>;
  warehouseOrders!: Table<LocalEntityBase & Record<string, unknown>, string>;
  warehouseMovements!: Table<LocalEntityBase & Record<string, unknown>, string>;
  liquidationDrafts!: Table<LiquidationDraft, string>;
  recoverySnapshots!: Table<{ key: string; userId: string; value: string }, string>;
  syncSourceRows!: Table<SyncSourceRow, string>;
  syncPullState!: Table<SyncPullState, string>;

  constructor() {
    super('matca-erp-offline');

    this.version(2).stores({
      routeAssignments: 'local_id, remote_id, user_id, route_id, assigned_date, sync_status',
      routeExecutions: 'local_id, remote_id, route_id, seller_id, status, sync_status',
      routeStops: 'local_id, remote_id, route_id, store_id, sequence, sync_status',
      stores: 'local_id, remote_id, id, code, name, sync_status',
      products: 'local_id, remote_id, id, name, sync_status',
      visits: 'local_id, remote_id, store_id, route_id, seller_id, status, sync_status',
      sales: 'local_id, remote_id, visit_id, store_id, seller_id, sync_status',
      saleItems: 'local_id, remote_id, sale_id, product_id, sync_status',
      payments: 'local_id, remote_id, visit_id, store_id, seller_id, sync_status',
      changes: 'local_id, remote_id, visit_id, store_id, seller_id, sync_status',
      changeItems: 'local_id, remote_id, change_id, product_id, sync_status',
      inventory: 'local_id, product_id, seller_id, sync_status',
      routeClosures: 'local_id, remote_id, route_id, seller_id, status, sync_status',
      routeClosureItems: 'local_id, remote_id, route_closure_id, product_id, sync_status',
      syncQueue: '++id, localId, entityName, tableName, status, createdAt',
    });

    this.version(3).stores({
      routeAssignments: 'local_id, remote_id, user_id, route_id, assigned_date, sync_status',
      routeExecutions: 'local_id, remote_id, route_id, seller_id, status, sync_status',
      routeStops: 'local_id, remote_id, route_id, store_id, sequence, sync_status',
      stores: 'local_id, remote_id, id, code, name, sync_status',
      products: 'local_id, remote_id, id, name, sync_status',
      visits: 'local_id, remote_id, store_id, route_id, seller_id, status, sync_status',
      sales: 'local_id, remote_id, visit_id, store_id, seller_id, sync_status',
      saleItems: 'local_id, remote_id, sale_id, product_id, sync_status',
      payments: 'local_id, remote_id, visit_id, store_id, seller_id, sync_status',
      changes: 'local_id, remote_id, visit_id, store_id, seller_id, sync_status',
      changeItems: 'local_id, remote_id, change_id, product_id, sync_status',
      inventory: 'local_id, [product_id+seller_id], product_id, seller_id, sync_status',
      routeClosures: 'local_id, remote_id, route_id, seller_id, status, sync_status',
      routeClosureItems: 'local_id, remote_id, route_closure_id, product_id, sync_status',
      syncQueue: '++id, localId, entityName, tableName, status, createdAt',
    });

    this.version(4).stores({
      routeAssignments: 'local_id, remote_id, user_id, route_id, assigned_date, sync_status',
      routeExecutions: 'local_id, remote_id, route_id, seller_id, status, sync_status',
      routeStops: 'local_id, remote_id, route_id, store_id, sequence, sync_status',
      stores: 'local_id, remote_id, id, code, name, sync_status',
      products: 'local_id, remote_id, id, name, sync_status',
      visits: 'local_id, remote_id, store_id, route_id, seller_id, status, sync_status',
      sales: 'local_id, remote_id, visit_id, store_id, seller_id, sync_status',
      saleItems: 'local_id, remote_id, sale_id, product_id, sync_status',
      payments: 'local_id, remote_id, visit_id, store_id, seller_id, sync_status',
      changes: 'local_id, remote_id, visit_id, store_id, seller_id, sync_status',
      changeItems: 'local_id, remote_id, change_id, product_id, sync_status',
      inventory: 'local_id, [product_id+seller_id], product_id, seller_id, sync_status',
      routeClosures: 'local_id, remote_id, route_id, seller_id, status, sync_status',
      routeClosureItems: 'local_id, remote_id, route_closure_id, product_id, sync_status',
      authProfiles: 'user_id, updated_at',
      syncQueue: '++id, localId, entityName, tableName, status, createdAt',
    });

    this.version(5).stores({
      routeAssignments: 'local_id, remote_id, user_id, route_id, assigned_date, sync_status',
      routeExecutions: 'local_id, remote_id, route_id, seller_id, status, sync_status',
      routeStops: 'local_id, remote_id, route_id, store_id, sequence, sync_status',
      stores: 'local_id, remote_id, id, code, name, sync_status',
      products: 'local_id, remote_id, id, name, sync_status',
      visits: 'local_id, remote_id, store_id, route_id, seller_id, status, sync_status',
      sales: 'local_id, remote_id, visit_id, store_id, seller_id, sync_status',
      saleItems: 'local_id, remote_id, sale_id, product_id, sync_status',
      payments: 'local_id, remote_id, visit_id, store_id, seller_id, sync_status',
      changes: 'local_id, remote_id, visit_id, store_id, seller_id, sync_status',
      changeItems: 'local_id, remote_id, change_id, product_id, sync_status',
      inventory: 'local_id, [product_id+seller_id], product_id, seller_id, sync_status',
      routeClosures: 'local_id, remote_id, route_id, seller_id, status, reception_status, reception_id, sync_status',
      routeClosureItems: 'local_id, remote_id, route_closure_id, product_id, sync_status',
      routeReceptions: 'local_id, remote_id, route_closure_id, supervisor_id, received_at, sync_status',
      routeReceptionItems: 'local_id, remote_id, route_reception_id, product_id, sync_status',
      authProfiles: 'user_id, updated_at',
      syncQueue: '++id, localId, entityName, tableName, status, createdAt',
    });

    this.version(6).stores({
      routeAssignments: 'local_id, remote_id, user_id, route_id, assigned_date, sync_status',
      routeExecutions: 'local_id, remote_id, route_id, seller_id, status, sync_status',
      routeStops: 'local_id, remote_id, route_id, store_id, sequence, sync_status',
      stores: 'local_id, remote_id, id, code, name, sync_status',
      products: 'local_id, remote_id, id, name, sync_status',
      visits: 'local_id, remote_id, store_id, route_id, seller_id, status, sync_status',
      sales: 'local_id, remote_id, visit_id, store_id, seller_id, sync_status',
      saleItems: 'local_id, remote_id, sale_id, product_id, sync_status',
      payments: 'local_id, remote_id, visit_id, store_id, seller_id, sync_status',
      changes: 'local_id, remote_id, visit_id, store_id, seller_id, sync_status',
      changeItems: 'local_id, remote_id, change_id, product_id, sync_status',
      inventory: 'local_id, [product_id+seller_id], product_id, seller_id, sync_status',
      routeLoads: 'local_id, remote_id, seller_id, status, sync_status',
      routeLoadItems: 'local_id, remote_id, seller_load_id, product_id, sync_status',
      routeClosures: 'local_id, remote_id, route_id, route_execution_id, seller_id, status, reception_status, reception_id, sync_status',
      routeClosureItems: 'local_id, remote_id, route_closure_id, product_id, sync_status',
      routeReceptions: 'local_id, remote_id, route_closure_id, supervisor_id, received_at, sync_status',
      routeReceptionItems: 'local_id, remote_id, route_reception_id, product_id, sync_status',
      authProfiles: 'user_id, updated_at',
      syncQueue: '++id, localId, entityName, tableName, status, createdAt',
    });

    this.version(7).stores({
      routeAssignments: 'local_id, remote_id, user_id, route_id, assigned_date, sync_status',
      routeExecutions: 'local_id, remote_id, route_id, seller_id, status, sync_status',
      routeStops: 'local_id, remote_id, route_id, store_id, sequence, sync_status',
      stores: 'local_id, remote_id, id, code, name, sync_status',
      products: 'local_id, remote_id, id, name, sync_status',
      visits: 'local_id, remote_id, store_id, route_id, seller_id, status, sync_status',
      sales: 'local_id, remote_id, visit_id, store_id, seller_id, sync_status',
      saleItems: 'local_id, remote_id, sale_id, product_id, sync_status',
      payments: 'local_id, remote_id, visit_id, store_id, seller_id, sync_status',
      changes: 'local_id, remote_id, visit_id, store_id, seller_id, sync_status',
      changeItems: 'local_id, remote_id, change_id, product_id, sync_status',
      inventory: 'local_id, [product_id+seller_id], product_id, seller_id, sync_status',
      routeLoads: 'local_id, remote_id, seller_id, status, sync_status',
      routeLoadItems: 'local_id, remote_id, seller_load_id, product_id, sync_status',
      routeClosures: 'local_id, remote_id, route_id, route_execution_id, seller_id, status, reception_status, reception_id, sync_status',
      routeClosureItems: 'local_id, remote_id, route_closure_id, product_id, sync_status',
      routeReceptions: 'local_id, remote_id, route_closure_id, supervisor_id, received_at, sync_status',
      routeReceptionItems: 'local_id, remote_id, route_reception_id, product_id, sync_status',
      authProfiles: 'user_id, updated_at',
      syncQueue: '++id, localId, entityName, tableName, status, createdAt',
    });

    this.version(8).stores({
      routeAssignments: 'local_id, remote_id, user_id, route_id, assigned_date, sync_status',
      routeExecutions: 'local_id, remote_id, route_id, seller_id, status, sync_status',
      routeStops: 'local_id, remote_id, route_id, store_id, sequence, sync_status',
      stores: 'local_id, remote_id, id, code, name, sync_status',
      products: 'local_id, remote_id, id, name, sync_status',
      visits: 'local_id, remote_id, store_id, route_id, seller_id, status, sync_status',
      sales: 'local_id, remote_id, visit_id, store_id, seller_id, sync_status',
      saleItems: 'local_id, remote_id, sale_id, product_id, sync_status',
      payments: 'local_id, remote_id, visit_id, store_id, seller_id, sync_status',
      changes: 'local_id, remote_id, visit_id, store_id, seller_id, sync_status',
      changeItems: 'local_id, remote_id, change_id, product_id, sync_status',
      inventory: 'local_id, [product_id+seller_id], product_id, seller_id, sync_status',
      routeLoads: 'local_id, remote_id, seller_id, status, sync_status',
      routeLoadItems: 'local_id, remote_id, seller_load_id, product_id, sync_status',
      routeClosures: 'local_id, remote_id, route_id, route_execution_id, seller_id, status, reception_status, reception_id, sync_status',
      routeClosureItems: 'local_id, remote_id, route_closure_id, product_id, sync_status',
      routeReceptions: 'local_id, remote_id, route_closure_id, supervisor_id, received_at, sync_status',
      routeReceptionItems: 'local_id, remote_id, route_reception_id, product_id, sync_status',
      smartProductionOrders: 'local_id, order_number, date, status, created_by, started_by, finished_by, created_at',
      smartProductionOrderItems: 'local_id, production_order_id, product_id',
      routeLoadProposals: 'local_id, production_order_id, route_id, status, created_at',
      routeLoadProposalItems: 'local_id, proposal_id, product_id',
      authProfiles: 'user_id, updated_at',
      syncQueue: '++id, localId, entityName, tableName, status, createdAt',
    });

    this.version(9).stores({
      routeAssignments: 'local_id, remote_id, user_id, route_id, assigned_date, sync_status',
      routeExecutions: 'local_id, remote_id, route_id, seller_id, status, sync_status',
      routeStops: 'local_id, remote_id, route_id, store_id, sequence, sync_status',
      stores: 'local_id, remote_id, id, code, name, sync_status',
      products: 'local_id, remote_id, id, name, sync_status',
      visits: 'local_id, remote_id, store_id, route_id, seller_id, prospect_id, status, sync_status',
      sales: 'local_id, remote_id, visit_id, store_id, seller_id, prospect_id, sync_status',
      saleItems: 'local_id, remote_id, sale_id, product_id, sync_status',
      payments: 'local_id, remote_id, visit_id, store_id, seller_id, sync_status',
      changes: 'local_id, remote_id, visit_id, store_id, seller_id, sync_status',
      changeItems: 'local_id, remote_id, change_id, product_id, sync_status',
      inventory: 'local_id, [product_id+seller_id], product_id, seller_id, sync_status',
      routeLoads: 'local_id, remote_id, seller_id, status, sync_status',
      routeLoadItems: 'local_id, remote_id, seller_load_id, product_id, sync_status',
      routeClosures: 'local_id, remote_id, route_id, route_execution_id, seller_id, status, reception_status, reception_id, sync_status',
      routeClosureItems: 'local_id, remote_id, route_closure_id, product_id, sync_status',
      routeReceptions: 'local_id, remote_id, route_closure_id, supervisor_id, received_at, sync_status',
      routeReceptionItems: 'local_id, remote_id, route_reception_id, product_id, sync_status',
      smartProductionOrders: 'local_id, order_number, date, status, created_by, started_by, finished_by, created_at',
      smartProductionOrderItems: 'local_id, production_order_id, product_id',
      routeLoadProposals: 'local_id, production_order_id, route_id, status, created_at',
      routeLoadProposalItems: 'local_id, proposal_id, product_id',
      prospects: 'local_id, remote_id, id, prospectist_user_id, status, store_id, phone, sync_status',
      prospectFollowups: 'local_id, remote_id, id, prospect_id, assigned_user_id, status, due_at, sync_status',
      authProfiles: 'user_id, updated_at',
      syncQueue: '++id, localId, entityName, tableName, status, createdAt',
    });

    this.version(10).stores({
      routeAssignments: 'local_id, remote_id, user_id, route_id, assigned_date, sync_status',
      routeExecutions: 'local_id, remote_id, route_id, seller_id, status, sync_status',
      routeStops: 'local_id, remote_id, route_id, store_id, sequence, sync_status',
      stores: 'local_id, remote_id, id, code, name, sync_status',
      products: 'local_id, remote_id, id, owner_operator_id, name, sync_status',
      visits: 'local_id, remote_id, store_id, route_id, seller_id, prospect_id, operator_id, status, sync_status',
      sales: 'local_id, remote_id, visit_id, store_id, seller_id, seller_operator_id, prospect_id, sync_status',
      saleItems: 'local_id, remote_id, sale_id, product_id, owner_operator_id, custodian_operator_id, settlement_status, sync_status',
      payments: 'local_id, remote_id, visit_id, store_id, seller_id, sync_status',
      changes: 'local_id, remote_id, visit_id, store_id, seller_id, sync_status',
      changeItems: 'local_id, remote_id, change_id, product_id, sync_status',
      inventory: 'local_id, [product_id+seller_id], product_id, seller_id, sync_status',
      routeLoads: 'local_id, remote_id, seller_id, operator_id, status, sync_status',
      routeLoadItems: 'local_id, remote_id, seller_load_id, product_id, owner_operator_id, custodian_operator_id, sync_status',
      routeClosures: 'local_id, remote_id, route_id, route_execution_id, seller_id, status, reception_status, reception_id, sync_status',
      routeClosureItems: 'local_id, remote_id, route_closure_id, product_id, sync_status',
      routeReceptions: 'local_id, remote_id, route_closure_id, supervisor_id, received_at, sync_status',
      routeReceptionItems: 'local_id, remote_id, route_reception_id, product_id, sync_status',
      smartProductionOrders: 'local_id, order_number, date, status, created_by, started_by, finished_by, created_at',
      smartProductionOrderItems: 'local_id, production_order_id, product_id',
      routeLoadProposals: 'local_id, production_order_id, route_id, status, created_at',
      routeLoadProposalItems: 'local_id, proposal_id, product_id',
      prospects: 'local_id, remote_id, id, prospectist_user_id, status, store_id, phone, sync_status',
      prospectFollowups: 'local_id, remote_id, id, prospect_id, assigned_user_id, status, due_at, sync_status',
      operators: 'local_id, remote_id, id, code, type, active, sync_status',
      userOperatorMemberships: 'local_id, remote_id, id, user_id, operator_id, is_primary, active, sync_status',
      operatorProducts: 'local_id, remote_id, id, operator_id, product_id, active, sync_status',
      operatorInventoryStock: 'local_id, remote_id, id, [product_id+owner_operator_id+custodian_operator_id], product_id, owner_operator_id, custodian_operator_id, sync_status',
      operatorInventoryMovements: 'local_id, remote_id, id, product_id, owner_operator_id, custodian_operator_id, movement_type, sync_status',
      operatorInventoryTransfers: 'local_id, remote_id, id, product_id, owner_operator_id, source_operator_id, target_operator_id, status, sync_status',
      commercialAgreements: 'local_id, remote_id, id, owner_operator_id, seller_operator_id, product_id, active, sync_status',
      settlements: 'local_id, remote_id, id, owner_operator_id, seller_operator_id, status, sync_status',
      settlementItems: 'local_id, remote_id, id, settlement_id, sale_id, sale_item_id, product_id, sync_status',
      authProfiles: 'user_id, updated_at',
      syncQueue: '++id, localId, entityName, tableName, status, createdAt',
    });

    this.version(11).stores({
      routeAssignments: 'local_id, remote_id, user_id, route_id, assigned_date, sync_status',
      routeExecutions: 'local_id, remote_id, route_id, seller_id, status, sync_status',
      routeStops: 'local_id, remote_id, route_id, store_id, sequence, sync_status',
      stores: 'local_id, remote_id, id, owner_operator_id, code, name, sync_status',
      products: 'local_id, remote_id, id, owner_operator_id, name, sync_status',
      visits: 'local_id, remote_id, store_id, route_id, seller_id, prospect_id, operator_id, status, sync_status',
      sales: 'local_id, remote_id, visit_id, store_id, seller_id, seller_operator_id, prospect_id, sync_status',
      saleItems: 'local_id, remote_id, sale_id, product_id, owner_operator_id, custodian_operator_id, settlement_status, sync_status',
      payments: 'local_id, remote_id, visit_id, store_id, seller_id, sync_status',
      changes: 'local_id, remote_id, visit_id, store_id, seller_id, sync_status',
      changeItems: 'local_id, remote_id, change_id, product_id, sync_status',
      inventory: 'local_id, [product_id+seller_id], product_id, seller_id, sync_status',
      routeLoads: 'local_id, remote_id, seller_id, operator_id, status, sync_status',
      routeLoadItems: 'local_id, remote_id, seller_load_id, product_id, owner_operator_id, custodian_operator_id, sync_status',
      routeClosures: 'local_id, remote_id, route_id, route_execution_id, seller_id, status, reception_status, reception_id, sync_status',
      routeClosureItems: 'local_id, remote_id, route_closure_id, product_id, sync_status',
      routeReceptions: 'local_id, remote_id, route_closure_id, supervisor_id, received_at, sync_status',
      routeReceptionItems: 'local_id, remote_id, route_reception_id, product_id, sync_status',
      smartProductionOrders: 'local_id, order_number, date, status, created_by, started_by, finished_by, created_at',
      smartProductionOrderItems: 'local_id, production_order_id, product_id',
      routeLoadProposals: 'local_id, production_order_id, route_id, status, created_at',
      routeLoadProposalItems: 'local_id, proposal_id, product_id',
      prospects: 'local_id, remote_id, id, prospectist_user_id, status, store_id, phone, sync_status',
      prospectFollowups: 'local_id, remote_id, id, prospect_id, assigned_user_id, status, due_at, sync_status',
      operators: 'local_id, remote_id, id, code, type, active, sync_status',
      userOperatorMemberships: 'local_id, remote_id, id, user_id, operator_id, is_primary, active, sync_status',
      operatorProducts: 'local_id, remote_id, id, operator_id, product_id, active, sync_status',
      operatorInventoryStock: 'local_id, remote_id, id, [product_id+owner_operator_id+custodian_operator_id], product_id, owner_operator_id, custodian_operator_id, sync_status',
      operatorInventoryMovements: 'local_id, remote_id, id, product_id, owner_operator_id, custodian_operator_id, movement_type, sync_status',
      operatorInventoryTransfers: 'local_id, remote_id, id, product_id, owner_operator_id, source_operator_id, target_operator_id, status, sync_status',
      commercialAgreements: 'local_id, remote_id, id, owner_operator_id, seller_operator_id, product_id, active, sync_status',
      settlements: 'local_id, remote_id, id, owner_operator_id, seller_operator_id, status, sync_status',
      settlementItems: 'local_id, remote_id, id, settlement_id, sale_id, sale_item_id, product_id, sync_status',
      authProfiles: 'user_id, updated_at',
      syncQueue: '++id, localId, entityName, tableName, status, createdAt',
    });

    this.version(12).stores({
      routeAssignments: 'local_id, remote_id, user_id, route_id, assigned_date, sync_status',
      routeExecutions: 'local_id, remote_id, route_id, seller_id, status, sync_status',
      routeStops: 'local_id, remote_id, route_id, store_id, sequence, sync_status',
      stores: 'local_id, remote_id, id, owner_operator_id, code, name, sync_status',
      products: 'local_id, remote_id, id, owner_operator_id, name, sync_status',
      visits: 'local_id, remote_id, store_id, route_id, seller_id, prospect_id, operator_id, status, sync_status',
      sales: 'local_id, remote_id, visit_id, store_id, seller_id, seller_operator_id, prospect_id, sync_status',
      saleItems: 'local_id, remote_id, sale_id, product_id, owner_operator_id, custodian_operator_id, settlement_status, sync_status',
      payments: 'local_id, remote_id, visit_id, store_id, seller_id, sync_status',
      changes: 'local_id, remote_id, visit_id, store_id, seller_id, sync_status',
      changeItems: 'local_id, remote_id, change_id, product_id, sync_status',
      inventory: 'local_id, [product_id+seller_id], product_id, seller_id, sync_status',
      routeLoads: 'local_id, remote_id, seller_id, operator_id, status, sync_status',
      routeLoadItems: 'local_id, remote_id, seller_load_id, product_id, owner_operator_id, custodian_operator_id, sync_status',
      routeClosures: 'local_id, remote_id, route_id, route_execution_id, seller_id, operator_id, status, reception_status, reception_id, sync_status',
      routeClosureItems: 'local_id, remote_id, route_closure_id, product_id, sync_status',
      routeReceptions: 'local_id, remote_id, route_closure_id, supervisor_id, received_at, sync_status',
      routeReceptionItems: 'local_id, remote_id, route_reception_id, product_id, sync_status',
      smartProductionOrders: 'local_id, order_number, date, status, created_by, started_by, finished_by, created_at',
      smartProductionOrderItems: 'local_id, production_order_id, product_id',
      routeLoadProposals: 'local_id, production_order_id, route_id, status, created_at',
      routeLoadProposalItems: 'local_id, proposal_id, product_id',
      prospects: 'local_id, remote_id, id, prospectist_user_id, status, store_id, phone, sync_status',
      prospectFollowups: 'local_id, remote_id, id, prospect_id, assigned_user_id, status, due_at, sync_status',
      operators: 'local_id, remote_id, id, code, type, active, sync_status',
      userOperatorMemberships: 'local_id, remote_id, id, user_id, operator_id, is_primary, active, sync_status',
      operatorProducts: 'local_id, remote_id, id, operator_id, product_id, active, sync_status',
      operatorInventoryStock: 'local_id, remote_id, id, [product_id+owner_operator_id+custodian_operator_id], product_id, owner_operator_id, custodian_operator_id, sync_status',
      operatorInventoryMovements: 'local_id, remote_id, id, product_id, owner_operator_id, custodian_operator_id, movement_type, sync_status',
      operatorInventoryTransfers: 'local_id, remote_id, id, product_id, owner_operator_id, source_operator_id, target_operator_id, status, sync_status',
      commercialAgreements: 'local_id, remote_id, id, owner_operator_id, seller_operator_id, product_id, active, sync_status',
      settlements: 'local_id, remote_id, id, owner_operator_id, seller_operator_id, status, sync_status',
      settlementItems: 'local_id, remote_id, id, settlement_id, sale_id, sale_item_id, product_id, sync_status',
      authProfiles: 'user_id, updated_at',
      syncQueue: '++id, localId, entityName, tableName, status, createdAt',
    });
    this.version(13).stores({
      sellerJourneys: 'local_id, remote_id, seller_id, operator_id, route_id, status, sync_status',
    });
    this.version(14).stores({
      syncMetadata: 'key',
      commissionPayments: 'local_id, remote_id, user_id, sync_status',
    });
    this.version(15).stores({ inventoryApplications: 'key' });
    this.version(16).stores({
      warehouseOrders: 'local_id, remote_id, kind, operator_id, created_by, sync_status',
      warehouseMovements: 'local_id, remote_id, batch_id, product_id, operator_id, sync_status',
    });
    this.version(17).stores({ liquidationDrafts: 'key, userId, operatorId, closureId, updatedAt' });
    this.version(18).stores({ recoverySnapshots: 'key, userId' });
    this.version(19).stores({
      syncSourceRows: 'key, userId, [userId+scope], table, recordId',
      syncPullState: 'key, userId, [userId+scope]',
    });
  }
}

export const offlineDb = new MatcaOfflineDb();
