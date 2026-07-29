import Dexie, { Table } from 'dexie';
import type { RouteReception, RouteReceptionItem } from '@/domain/routes/routeReceptionTypes';
import { LocalEntityBase, SyncQueueRecord } from '@/lib/offline/offlineTypes';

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
export type LocalAuthProfile = {
  user_id: string;
  profile: Record<string, unknown>;
  roles: string[];
  updated_at: string;
};

export class MatcaOfflineDb extends Dexie {
  routeAssignments!: Table<LocalRouteAssignment, string>;
  routeExecutions!: Table<LocalRouteExecution, string>;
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
  authProfiles!: Table<LocalAuthProfile, string>;
  syncQueue!: Table<SyncQueueRecord, number>;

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
  }
}

export const offlineDb = new MatcaOfflineDb();
