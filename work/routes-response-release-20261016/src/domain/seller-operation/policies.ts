import type {
  CambioProducto,
  Cobro,
  InventarioVendedorItem,
  JornadaVendedor,
  Recibo,
  Remision,
  RutaAsignada,
  Venta,
  VentaItem,
  VisitaTienda,
} from '@/domain/seller-operation/entities';
import type { SellerOperationCommand } from '@/domain/seller-operation/commands';
import type { SellerOperationRole } from '@/domain/seller-operation/entities';
import { validateOperacionPermitidaPorRol } from '@/domain/seller-operation/permissions';
import {
  combineValidations,
  validateCambioAfectaInventario,
  validateCambioConMotivo,
  validateCobroPuedeRegistrarse,
  validateInventarioSuficiente,
  validateJornadaPuedeFinalizarse,
  validateJornadaPuedeIniciarse,
  validateReciboPuedeImprimirse,
  validateRemisionPuedeGenerarse,
  validateRutaPuedeIniciarse,
  validateVentaCancelable,
  validateVentaEditable,
  validateVisitaPuedeFinalizarse,
  validateVisitaPuedeIniciarse,
  type DomainValidationResult,
} from '@/domain/seller-operation/validation';

export type SellerOperationDecision = {
  allowed: boolean;
  validations: DomainValidationResult[];
};

function decision(validations: DomainValidationResult[]): SellerOperationDecision {
  return {
    allowed: validations.every((validation) => validation.allowed),
    validations,
  };
}

export function evaluateCommandPermission(role: SellerOperationRole, command: SellerOperationCommand) {
  return validateOperacionPermitidaPorRol(role, command);
}

export function evaluateStartJourney(role: SellerOperationRole, journey: JornadaVendedor) {
  return decision([
    validateOperacionPermitidaPorRol(role, 'INICIAR_JORNADA'),
    validateJornadaPuedeIniciarse(journey),
  ]);
}

export function evaluateStartRoute(role: SellerOperationRole, route: RutaAsignada, journey: JornadaVendedor) {
  return decision([
    validateOperacionPermitidaPorRol(role, 'INICIAR_RUTA'),
    validateRutaPuedeIniciarse(route, journey),
  ]);
}

export function evaluateStartVisit(role: SellerOperationRole, visit: VisitaTienda) {
  return decision([
    validateOperacionPermitidaPorRol(role, 'INICIAR_VISITA'),
    validateVisitaPuedeIniciarse(visit),
  ]);
}

export function evaluateSaleEdit(
  role: SellerOperationRole,
  sale: Venta,
  inventory: InventarioVendedorItem[],
  items: Pick<VentaItem, 'productId' | 'quantity'>[],
  payment?: Cobro | null,
) {
  return decision([
    validateOperacionPermitidaPorRol(role, sale.state === 'BORRADOR' ? 'REGISTRAR_VENTA' : 'EDITAR_VENTA'),
    validateVentaEditable(sale, payment),
    validateInventarioSuficiente(inventory, items),
  ]);
}

export function evaluateSaleCancellation(
  role: SellerOperationRole,
  sale: Venta,
  reason: string,
  payment?: Cobro | null,
) {
  return decision([
    validateOperacionPermitidaPorRol(role, 'CANCELAR_VENTA'),
    validateVentaCancelable(sale, reason, payment),
  ]);
}

export function evaluateProductChange(role: SellerOperationRole, change: CambioProducto) {
  return decision([
    validateOperacionPermitidaPorRol(role, 'REGISTRAR_CAMBIO'),
    validateCambioConMotivo(change),
    validateCambioAfectaInventario(change),
  ]);
}

export function shouldReturnedProductReenterSellerInventory(change: CambioProducto) {
  return change.reason === 'CAMBIO_SABOR';
}

export function evaluateRemissionGeneration(role: SellerOperationRole, remission: Remision, sale: Venta, payment?: Cobro | null) {
  return decision([
    validateOperacionPermitidaPorRol(role, 'GENERAR_REMISION'),
    validateRemisionPuedeGenerarse(remission, sale, payment),
  ]);
}

export function evaluatePaymentRegistration(role: SellerOperationRole, payment: Cobro, sale: Venta, saldoPendiente: number) {
  return decision([
    validateOperacionPermitidaPorRol(role, 'REGISTRAR_COBRO'),
    validateCobroPuedeRegistrarse(payment, sale, saldoPendiente),
  ]);
}

export function evaluateReceiptPrint(role: SellerOperationRole, receipt: Recibo, payment: Cobro) {
  return decision([
    validateOperacionPermitidaPorRol(role, 'IMPRIMIR_RECIBO'),
    validateReciboPuedeImprimirse(receipt, payment),
  ]);
}

export function evaluateVisitFinalization(role: SellerOperationRole, visit: VisitaTienda) {
  return decision([
    validateOperacionPermitidaPorRol(role, 'FINALIZAR_VISITA'),
    validateVisitaPuedeFinalizarse(visit),
  ]);
}

export function evaluateJourneyFinalization(role: SellerOperationRole, journey: JornadaVendedor, pendingStores: number) {
  return decision([
    validateOperacionPermitidaPorRol(role, 'FINALIZAR_JORNADA'),
    validateJornadaPuedeFinalizarse(journey, pendingStores),
  ]);
}

export function getFirstBlockingValidation(validations: DomainValidationResult[]) {
  return combineValidations(validations);
}
