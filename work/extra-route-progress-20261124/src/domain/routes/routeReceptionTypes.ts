export type RouteClosureReceptionStatus =
  | 'pending'
  | 'received'
  | 'received_with_discrepancies'
  | 'cancelled';

export type RouteReception = {
  id: string;
  reception_number: string;
  route_closure_id: string;
  supervisor_id: string;
  received_by: string;
  received_at: string;
  total_expected_units: number;
  total_received_units: number;
  cash_expected: number;
  cash_received: number;
  cash_difference: number;
  has_discrepancies: boolean;
  notes: string | null;
  created_at: string;
  updated_at: string;
};

export type RouteReceptionItem = {
  id: string;
  route_reception_id: string;
  product_id: string;
  expected_quantity: number;
  received_quantity: number;
  discrepancy_quantity: number;
  discrepancy_reason: string | null;
};

export type RouteReceptionCreateInput = Omit<RouteReception, 'id' | 'created_at' | 'updated_at'> &
  Partial<Pick<RouteReception, 'id' | 'created_at' | 'updated_at'>>;

export type RouteReceptionItemCreateInput = Omit<RouteReceptionItem, 'id'> & Partial<Pick<RouteReceptionItem, 'id'>>;

export type RouteClosureReceptionFields = {
  reception_status: RouteClosureReceptionStatus | null;
  reception_id: string | null;
};

export type RouteReceptionInventoryMovementDraft = {
  route_reception_id: string;
  product_id: string;
  expected_quantity: number;
  received_quantity: number;
  discrepancy_quantity: number;
};

export type RegisterRouteReceptionItemInput = {
  product_id: string;
  expected_quantity: number;
  received_quantity: number;
  discrepancy_reason?: string | null;
};

export type RegisterRouteReceptionInput = {
  route_closure_id: string;
  supervisor_id: string;
  supervisor_roles: string[];
  cash_expected: number;
  cash_received: number;
  notes: string;
  items: RegisterRouteReceptionItemInput[];
};
