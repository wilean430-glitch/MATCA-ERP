import type { AuthenticatedOperatorContext, Operator, UserOperatorMembership } from '@/domain/operators/types';

const EMPTY_UUID = '00000000-0000-0000-0000-000000000000';

type OperatorScopeInput = {
  currentOperator?: Operator | null;
  currentMembership?: UserOperatorMembership | null;
  operatorContext?: AuthenticatedOperatorContext | null;
};

export function getCurrentStoreOwnerId(input: OperatorScopeInput) {
  return input.currentOperator?.id ?? input.currentMembership?.operator_id ?? input.operatorContext?.currentOperator?.id ?? input.operatorContext?.currentMembership?.operator_id ?? null;
}

export function getStoreOwnerScope(input: OperatorScopeInput) {
  const ids = new Set<string>();

  for (const membership of input.operatorContext?.memberships ?? []) {
    if (membership.active === true && membership.operator_id) ids.add(membership.operator_id);
  }

  const currentOwnerId = getCurrentStoreOwnerId(input);
  if (currentOwnerId) ids.add(currentOwnerId);

  return [...ids];
}

export function getRequiredStoreOwnerId(input: OperatorScopeInput) {
  const ownerId = getCurrentStoreOwnerId(input);
  if (!ownerId) {
    return {
      ownerId: null,
      error: 'No se encontro un operador activo para asignar la tienda. Contacta al administrador.',
    };
  }

  return { ownerId, error: null };
}

type StoreOwnerScopedQuery = any;

export function applyStoreOwnerScope(query: StoreOwnerScopedQuery, ownerIds: string[]): StoreOwnerScopedQuery {
  const uniqueOwnerIds = [...new Set(ownerIds.filter(Boolean))];

  if (uniqueOwnerIds.length === 0) {
    return query.eq('owner_operator_id', EMPTY_UUID);
  }

  if (uniqueOwnerIds.length === 1) {
    return query.eq('owner_operator_id', uniqueOwnerIds[0]);
  }

  return query.in('owner_operator_id', uniqueOwnerIds);
}
