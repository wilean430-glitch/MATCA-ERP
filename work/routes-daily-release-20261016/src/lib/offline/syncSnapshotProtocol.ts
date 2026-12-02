export const syncSnapshotTables = [
  'products', 'stores', 'operators', 'user_operator_memberships', 'operator_products',
  'operator_inventory_stock', 'commercial_agreements', 'settlements', 'settlement_items',
  'prospects', 'prospect_followups', 'route_assignments', 'route_stores', 'sales', 'sale_items',
  'payments', 'visits', 'seller_journeys', 'route_executions', 'change_headers', 'change_items',
  'movements', 'seller_loads', 'seller_load_items', 'route_closures', 'route_closure_items',
  'route_receptions', 'route_reception_items', 'prospectist_commission_payments',
  'smart_production_orders', 'smart_production_order_items', 'route_load_proposals',
  'route_load_proposal_items', 'warehouse_orders', 'warehouse_movements',
] as const;
export type SyncSnapshotTable = typeof syncSnapshotTables[number];
export type SnapshotOptions = { includeTeam?: boolean; includePlanning?: boolean };
export const snapshotScope = (options: SnapshotOptions) => `team:${Number(!!options.includeTeam)};planning:${Number(!!options.includePlanning)}`;
export const snapshotRowKey = (userId: string, scope: string, table: string, id: string) => JSON.stringify([userId, scope, table, id]);
export const snapshotStateKey = (userId: string, scope: string) => JSON.stringify([userId, scope]);
