import type { AuthenticatedOperatorContext, Operator, UserOperatorMembership } from '@/domain/operators/types';

type OperatorScopeInput = {
  currentOperator?: Operator | null;
  currentMembership?: UserOperatorMembership | null;
  operatorContext?: AuthenticatedOperatorContext | null;
};

export function getCurrentOperationOperatorId(input: OperatorScopeInput) {
  return input.currentOperator?.id ?? input.currentMembership?.operator_id ?? input.operatorContext?.currentOperator?.id ?? input.operatorContext?.currentMembership?.operator_id ?? null;
}

export function storeBelongsToOperator(store: Record<string, unknown> | null | undefined, operatorId: string | null | undefined) {
  if (!store || !operatorId) return false;
  return String(store.owner_operator_id ?? '') === operatorId;
}

export function routeBelongsToOperator(route: Record<string, unknown> | null | undefined, operatorId: string | null | undefined) {
  if (!route || !operatorId) return false;
  return String(route.owner_operator_id ?? '') === operatorId;
}

export function getProductOperatorFields(input: {
  product: Record<string, unknown> | null | undefined;
  operatorId: string | null | undefined;
  operatorProducts: Record<string, unknown>[];
  ability: 'can_sell' | 'can_load';
}) {
  const productId = String(input.product?.id ?? input.product?.local_id ?? input.product?.remote_id ?? '');
  const ownerOperatorId = String(input.product?.owner_operator_id ?? input.operatorId ?? '');
  const custodianOperatorId = String(input.operatorId ?? '');
  const permission = input.operatorProducts.find((item) => {
    return (
      String(item.product_id ?? '') === productId &&
      String(item.operator_id ?? '') === custodianOperatorId &&
      item.active !== false &&
      item[input.ability] !== false
    );
  });

  const productIsOwnedByOperator = ownerOperatorId && ownerOperatorId === custodianOperatorId;
  const allowed = Boolean(productId && custodianOperatorId && (permission || productIsOwnedByOperator));

  return {
    allowed,
    productId,
    owner_operator_id: ownerOperatorId || null,
    custodian_operator_id: custodianOperatorId || null,
    commercial_agreement_id: permission?.commercial_agreement_id ? String(permission.commercial_agreement_id) : null,
  };
}

export function filterProductsForOperator(input: {
  products: Record<string, unknown>[];
  operatorId: string | null | undefined;
  operatorProducts: Record<string, unknown>[];
  ability: 'can_sell' | 'can_load';
}) {
  if (!input.operatorId) return [];

  return input.products.filter((product) => getProductOperatorFields({
    product,
    operatorId: input.operatorId,
    operatorProducts: input.operatorProducts,
    ability: input.ability,
  }).allowed);
}
