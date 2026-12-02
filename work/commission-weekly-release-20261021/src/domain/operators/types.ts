import { z } from 'zod';

export const operatorTypes = ['OWNER', 'PARTNER', 'DISTRIBUTOR'] as const;
export const agreementRuleTypes = ['FIXED_PER_UNIT', 'PERCENTAGE', 'FIXED_MARGIN'] as const;
export const settlementStatuses = ['PENDING', 'PARTIAL', 'SETTLED', 'CANCELLED'] as const;
export const operatorMovementTypes = [
  'FINISHED_GOODS_ENTRY',
  'TRANSFER_OUT',
  'TRANSFER_IN',
  'LOAD',
  'LOAD_RETURN',
  'SALE',
  'CHANGE',
  'AUTHORIZED_ADJUSTMENT',
] as const;

export type OperatorType = (typeof operatorTypes)[number];
export type AgreementRuleType = (typeof agreementRuleTypes)[number];
export type SettlementStatus = (typeof settlementStatuses)[number];
export type OperatorMovementType = (typeof operatorMovementTypes)[number];

export const OperatorSchema = z.object({
  id: z.string().uuid().optional(),
  code: z.string().trim().min(1, 'Codigo obligatorio'),
  name: z.string().trim().min(1, 'Nombre obligatorio'),
  type: z.enum(operatorTypes).default('PARTNER'),
  responsible: z.string().trim().nullable().optional(),
  phone: z.string().trim().nullable().optional(),
  active: z.boolean().default(true),
  created_at: z.string().optional(),
  updated_at: z.string().optional(),
});

export const OperatorProductSchema = z.object({
  id: z.string().uuid().optional(),
  operator_id: z.string().uuid(),
  product_id: z.string().uuid(),
  can_sell: z.boolean().default(true),
  can_load: z.boolean().default(true),
  active: z.boolean().default(true),
  created_at: z.string().optional(),
  updated_at: z.string().optional(),
});

export const CommercialAgreementSchema = z.object({
  id: z.string().uuid().optional(),
  owner_operator_id: z.string().uuid(),
  seller_operator_id: z.string().uuid(),
  product_id: z.string().uuid().nullable().optional(),
  rule_type: z.enum(agreementRuleTypes),
  rule_value: z.number().nonnegative(),
  active: z.boolean().default(true),
  effective_from: z.string(),
  effective_to: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
});

export type Operator = z.infer<typeof OperatorSchema>;
export type OperatorProduct = z.infer<typeof OperatorProductSchema>;
export type CommercialAgreement = z.infer<typeof CommercialAgreementSchema>;

export type OperatorInventoryStock = {
  id?: string;
  product_id: string;
  owner_operator_id: string;
  custodian_operator_id: string;
  quantity: number;
  updated_at?: string;
  products?: { name?: string; sku?: string; sale_price?: number | null } | null;
  owner_operator?: { name?: string; code?: string } | null;
  custodian_operator?: { name?: string; code?: string } | null;
};

export type OperatorInventoryMovement = {
  id?: string;
  product_id: string;
  owner_operator_id: string;
  custodian_operator_id: string;
  quantity: number;
  direction: 'IN' | 'OUT';
  movement_type: OperatorMovementType;
  reference_type?: string | null;
  reference_id?: string | null;
  source_operator_id?: string | null;
  target_operator_id?: string | null;
  actor_user_id?: string | null;
  occurred_at?: string;
  notes?: string | null;
};

export type OperatorInventoryTransfer = {
  id?: string;
  product_id: string;
  owner_operator_id: string;
  source_operator_id: string;
  target_operator_id: string;
  quantity: number;
  status: 'DRAFT' | 'CONFIRMED' | 'CANCELLED';
  requested_by?: string | null;
  confirmed_by?: string | null;
  confirmed_at?: string | null;
  notes?: string | null;
  created_at?: string;
  updated_at?: string;
};

export type Settlement = {
  id?: string;
  owner_operator_id: string;
  seller_operator_id: string;
  status: SettlementStatus;
  period_start?: string | null;
  period_end?: string | null;
  total_sales_amount: number;
  seller_commission_amount: number;
  owner_amount: number;
  notes?: string | null;
  created_at?: string;
  updated_at?: string;
};

export type OperatorContext = {
  primaryOperator: Operator | null;
  memberships: Array<{
    id?: string;
    user_id: string;
    operator_id: string;
    role_label?: string | null;
    is_primary: boolean;
    active: boolean;
    operators?: Operator | null;
  }>;
};

export type UserOperatorMembership = OperatorContext['memberships'][number];

export type AuthenticatedOperatorStatus =
  | 'not_required'
  | 'ready'
  | 'missing_membership'
  | 'inactive_membership'
  | 'inactive_operator';

export type AuthenticatedOperatorContext = {
  memberships: UserOperatorMembership[];
  currentMembership: UserOperatorMembership | null;
  currentOperator: Operator | null;
  status: AuthenticatedOperatorStatus;
  message: string | null;
};
