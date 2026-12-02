import type { AuthenticatedOperatorContext, Operator, UserOperatorMembership } from '@/domain/operators/types';
import { applyStoreOwnerScope, getCurrentStoreOwnerId, getStoreOwnerScope } from '@/domain/stores/storeOwnership';

type OperatorScopeInput = {
  currentOperator?: Operator | null;
  currentMembership?: UserOperatorMembership | null;
  operatorContext?: AuthenticatedOperatorContext | null;
};

export function getCurrentRouteOwnerId(input: OperatorScopeInput) {
  return getCurrentStoreOwnerId(input);
}

export function getRouteOwnerScope(input: OperatorScopeInput) {
  return getStoreOwnerScope(input);
}

export function getRequiredRouteOwnerId(input: OperatorScopeInput) {
  const ownerId = getCurrentRouteOwnerId(input);
  if (!ownerId) {
    return {
      ownerId: null,
      error: 'No se encontro un operador activo para asignar la ruta. Contacta al administrador.',
    };
  }

  return { ownerId, error: null };
}

type RouteOwnerScopedQuery = any;

export function applyRouteOwnerScope(query: RouteOwnerScopedQuery, ownerIds: string[]): RouteOwnerScopedQuery {
  return applyStoreOwnerScope(query, ownerIds);
}
