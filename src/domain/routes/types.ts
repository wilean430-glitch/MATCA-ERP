export type RouteSummary = {
  combination_id?: string;
  id: string;
  code: string;
  name: string;
  owner_operator_id?: string | null;
  visit_day?: string | null;
};

export type StoreLocation = {
  id: string;
  address: string | null;
  reference: string | null;
  latitude: number | null;
  longitude: number | null;
  is_primary: boolean | null;
};

export type RouteStoreStop = {
  recovery_id?: string;
  recovery_source_date?: string;
  combination_id?: string;
  combination_completed?: boolean;
  combination_sources?: Array<{ route_id: string; source_date: string; name?: string; kind: 'route' | 'prospect' }>;
  visit_cycle_start_date?: string | null;
  stop_kind?: 'route' | 'prospect';
  prospect_id?: string;
  daily_order_date?: string;
  id: string;
  route_id: string;
  store_id: string;
  sequence: number | null;
  is_active: boolean | null;
  stores: {
    id: string;
    code: string | null;
    name: string;
    visit_day?: string | null;
    visit_frequency?: string | null;
    operative_status?: string | null;
    owner_operator_id?: string | null;
    store_locations?: StoreLocation[];
  } | null;
};

export type RouteAssignment = {
  combination_id?: string;
  id: string;
  route_id: string;
  user_id: string;
  assigned_date: string;
  is_active: boolean;
  seller_load_id?: string | null;
  routes: RouteSummary | null;
};

export type RouteVisit = {
  id: string;
  deleted_at?: string | null;
  store_id: string;
  route_id: string | null;
  seller_id: string;
  operator_id?: string | null;
  status: string;
  arrival_at: string | null;
  departure_at: string | null;
  created_at: string;
  updated_at: string;
};

export type RouteExecution = {
  id: string;
  route_assignment_id: string | null;
  route_id: string;
  seller_id: string;
  operator_id?: string | null;
  seller_load_id?: string | null;
  started_at: string | null;
  completed_at: string | null;
  current_store_id: string | null;
  route_visit_day?: string | null;
  status: 'pending' | 'active' | 'completed';
};

export type RouteProgress = {
  totalStores: number;
  completedStores: number;
  pendingStores: number;
  percent: number;
  nextStop: RouteStoreStop | null;
};
