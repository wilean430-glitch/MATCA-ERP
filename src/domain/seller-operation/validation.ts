import type {
  CambioProducto,
  CargaVendedor,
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
import {
  canTransition,
  paymentTransitions,
  productChangeTransitions,
  receiptTransitions,
  remissionTransitions,
  saleTransitions,
  sellerJourneyTransitions,
  sellerLoadTransitions,
  storeVisitFinalOutcomes,
  storeVisitTransitions,
} from '@/domain/seller-operation/states';

export type DomainValidationResult = {
  allowed: boolean;
  code: string;
  message: string;
  blocking: boolean;
};

export function allow(code = 'OK', message = 'Operacion permitida'): DomainValidationResult {
  return { allowed: true, code, message, blocking: false };
}

export function reject(code: string, message: string, blocking = true): DomainValidationResult {
  return { allowed: false, code, message, blocking };
}

export function combineValidations(results: DomainValidationResult[]) {
  return results.find((result) => !result.allowed) ?? allow();
}

export function validateCargaPuedeRecibirse(load: CargaVendedor): DomainValidationResult {
  if (!canTransition(sellerLoadTransitions, load.state, 'RECIBIDA')) {
    return reject('CARGA_NO_RECIBIBLE', 'La carga no puede recibirse en su estado actual.');
  }

  if (load.inventoryAppliedAt || load.receivedAt) {
    return reject('CARGA_YA_RECIBIDA', 'La carga ya fue recibida.');
  }

  return allow('CARGA_RECIBIBLE', 'La carga puede recibirse.');
}

export function validateJornadaPuedeIniciarse(journey: JornadaVendedor): DomainValidationResult {
  if (!canTransition(sellerJourneyTransitions, journey.state, 'JORNADA_INICIADA')) {
    return reject('JORNADA_NO_INICIABLE', 'La jornada no puede iniciar en su estado actual.');
  }

  return allow('JORNADA_INICIABLE', 'La jornada puede iniciarse.');
}

export function validateRutaPuedeIniciarse(route: RutaAsignada, journey: JornadaVendedor): DomainValidationResult {
  if (journey.state !== 'JORNADA_INICIADA') {
    return reject('RUTA_REQUIERE_JORNADA', 'La ruta solo puede iniciar despues de iniciar jornada.');
  }

  if (route.state !== 'ASIGNADA') {
    return reject('RUTA_NO_INICIABLE', 'La ruta no puede iniciar en su estado actual.');
  }

  return allow('RUTA_INICIABLE', 'La ruta puede iniciarse.');
}

export function validateVisitaPuedeIniciarse(visit: VisitaTienda): DomainValidationResult {
  if (!canTransition(storeVisitTransitions, visit.state, visit.state === 'REENVIADA_AL_FINAL' ? 'EN_SEGUNDO_INTENTO' : 'EN_PRIMER_INTENTO')) {
    return reject('VISITA_NO_INICIABLE', 'La visita no puede iniciarse en su estado actual.');
  }

  return allow('VISITA_INICIABLE', 'La visita puede iniciarse.');
}

export function validateVentaEditable(sale: Venta, payment?: Cobro | null): DomainValidationResult {
  if (payment?.state === 'REGISTRADO' || sale.state === 'COBRADA') {
    return reject('VENTA_BLOQUEADA_POR_COBRO', 'La venta no puede modificarse despues del cobro.');
  }

  if (sale.state === 'CANCELADA') {
    return reject('VENTA_CANCELADA', 'La venta cancelada no puede modificarse.');
  }

  return allow('VENTA_EDITABLE', 'La venta puede modificarse.');
}

export function validateVentaCancelable(sale: Venta, reason?: string | null, payment?: Cobro | null): DomainValidationResult {
  if (payment?.state === 'REGISTRADO' || sale.state === 'COBRADA') {
    return reject('VENTA_NO_CANCELABLE_POR_COBRO', 'La venta no puede cancelarse despues del cobro.');
  }

  if (sale.state !== 'CONFIRMADA' && sale.state !== 'BORRADOR') {
    return reject('VENTA_NO_CANCELABLE', 'La venta no puede cancelarse en su estado actual.');
  }

  if (!reason?.trim()) {
    return reject('CANCELACION_REQUIERE_MOTIVO', 'La cancelacion total requiere motivo obligatorio.');
  }

  return allow('VENTA_CANCELABLE', 'La venta puede cancelarse.');
}

export function validateOperacionNoBloqueadaPorCobro(payment?: Cobro | null): DomainValidationResult {
  if (payment?.state === 'REGISTRADO') {
    return reject('OPERACION_BLOQUEADA_POR_COBRO', 'La operacion no puede modificar productos despues del cobro.');
  }

  return allow('OPERACION_NO_BLOQUEADA', 'La operacion no esta bloqueada por cobro.');
}

export function validateCantidadEntera(quantity: number): DomainValidationResult {
  if (!Number.isInteger(quantity) || quantity <= 0) {
    return reject('CANTIDAD_INVALIDA', 'Solo se permiten piezas enteras mayores que cero.');
  }

  return allow('CANTIDAD_VALIDA', 'La cantidad es valida.');
}

export function validateInventarioSuficiente(
  inventory: InventarioVendedorItem[],
  items: Array<Pick<VentaItem, 'productId' | 'quantity'>>,
): DomainValidationResult {
  const totals = new Map<string, number>();
  for (const item of items) {
    const quantityValidation = validateCantidadEntera(item.quantity);
    if (!quantityValidation.allowed) return quantityValidation;
    totals.set(item.productId, (totals.get(item.productId) ?? 0) + item.quantity);
  }

  const availability = new Map<string, number>();
  for (const item of inventory) {
    availability.set(item.productId, Number(availability.get(item.productId) ?? 0) + Number(item.quantity ?? 0));
  }

  for (const [productId, requested] of totals) {
    const available = Number(availability.get(productId) ?? 0);
    if (requested > available) {
      return reject('INVENTARIO_INSUFICIENTE', `Inventario insuficiente para ${productId}. Disponible: ${available}, solicitado: ${requested}.`);
    }
  }

  return allow('INVENTARIO_SUFICIENTE', 'Existe inventario suficiente.');
}

export function validateCambioConMotivo(change: CambioProducto): DomainValidationResult {
  if (!change.reason) {
    return reject('CAMBIO_SIN_MOTIVO', 'Todo cambio requiere motivo obligatorio.');
  }

  return allow('CAMBIO_CON_MOTIVO', 'El cambio tiene motivo.');
}

export function validateCambioAfectaInventario(change: CambioProducto): DomainValidationResult {
  const stateAllowed = canTransition(productChangeTransitions, change.state, 'CONFIRMADO') || change.state === 'CONFIRMADO';
  if (!stateAllowed) {
    return reject('CAMBIO_NO_CONFIRMABLE', 'El cambio no puede afectar inventario en su estado actual.');
  }

  const motiveValidation = validateCambioConMotivo(change);
  if (!motiveValidation.allowed) return motiveValidation;

  const receivedTotal = change.receivedItems.reduce((sum, item) => sum + Number(item.quantity ?? 0), 0);
  const deliveredTotal = change.deliveredItems.reduce((sum, item) => sum + Number(item.quantity ?? 0), 0);

  if (change.receivedItems.length === 0 || receivedTotal <= 0) {
    return reject('CAMBIO_SIN_PRODUCTO_RECIBIDO', 'Todo cambio requiere producto recibido y cantidad recibida.');
  }

  if (change.deliveredItems.length === 0 || deliveredTotal <= 0) {
    return reject('CAMBIO_SIN_PRODUCTO_ENTREGADO', 'Todo cambio requiere producto entregado y cantidad entregada.');
  }

  if (receivedTotal !== deliveredTotal) {
    return reject('CAMBIO_CANTIDAD_DISTINTA', 'La cantidad recibida debe ser igual a la cantidad entregada.');
  }

  return allow('CAMBIO_COMPLETO', 'El cambio esta completo.');
}

export function validateRemisionPuedeGenerarse(remission: Remision, sale: Venta, payment?: Cobro | null): DomainValidationResult {
  if (payment?.state === 'REGISTRADO') {
    return reject('REMISION_BLOQUEADA_POR_COBRO', 'La remision no puede modificarse despues del cobro.');
  }

  if (sale.state !== 'CONFIRMADA') {
    return reject('REMISION_REQUIERE_VENTA', 'La remision requiere una venta confirmada.');
  }

  if (remission.state === 'BLOQUEADA') {
    return reject('REMISION_BLOQUEADA', 'La remision esta bloqueada.');
  }

  return allow('REMISION_GENERABLE', 'La remision puede generarse.');
}

export function validateCobroPuedeRegistrarse(payment: Cobro, sale: Venta, saldoPendiente: number): DomainValidationResult {
  if (!canTransition(paymentTransitions, payment.state, 'REGISTRADO')) {
    return reject('COBRO_NO_REGISTRABLE', 'El cobro no puede registrarse en su estado actual.');
  }

  if (sale.state !== 'CONFIRMADA') {
    return reject('COBRO_REQUIERE_VENTA', 'El cobro requiere una venta confirmada.');
  }

  if (payment.amount <= 0 || payment.amount > saldoPendiente) {
    return reject('COBRO_MONTO_INVALIDO', 'El cobro debe ser mayor que cero y no exceder el saldo pendiente.');
  }

  return allow('COBRO_REGISTRABLE', 'El cobro puede registrarse.');
}

export function validateReciboPuedeImprimirse(receipt: Recibo, payment: Cobro): DomainValidationResult {
  if (!canTransition(receiptTransitions, receipt.state, 'IMPRESO')) {
    return reject('RECIBO_YA_IMPRESO', 'El recibo solo puede imprimirse una vez.');
  }

  if (payment.state !== 'REGISTRADO') {
    return reject('RECIBO_REQUIERE_COBRO', 'El recibo requiere cobro registrado.');
  }

  return allow('RECIBO_IMPRIMIBLE', 'El recibo puede imprimirse.');
}

export function validateVisitaPuedeFinalizarse(visit: VisitaTienda): DomainValidationResult {
  if (visit.state !== 'FINALIZADA' && !canTransition(storeVisitTransitions, visit.state, 'FINALIZADA')) {
    return reject('VISITA_NO_FINALIZABLE', 'La visita no puede finalizar en su estado actual.');
  }

  if (!visit.finalOutcome || !storeVisitFinalOutcomes.includes(visit.finalOutcome)) {
    return reject('VISITA_SIN_ESTADO_FINAL', 'La visita debe cerrar con un estado final oficial.');
  }

  if (visit.finalOutcome === 'SIN_VENTA' && !visit.noSaleReason) {
    return reject('SIN_VENTA_REQUIERE_MOTIVO', 'La visita sin venta requiere motivo.');
  }

  if (visit.finalOutcome === 'TIENDA_CERRADA' && !visit.closedStorePhotoId) {
    return reject('TIENDA_CERRADA_REQUIERE_FOTO', 'La tienda cerrada requiere fotografia.');
  }

  if (visit.finalOutcome === 'NO_ESTABA_TENDERO' && !visit.tenderoAusenteReason) {
    return reject('TENDERO_AUSENTE_REQUIERE_MOTIVO', 'La ausencia del tendero requiere motivo.');
  }

  return allow('VISITA_FINALIZABLE', 'La visita puede finalizar.');
}

export function validateJornadaPuedeFinalizarse(journey: JornadaVendedor, pendingStores: number): DomainValidationResult {
  if (pendingStores > 0) {
    return reject('JORNADA_CON_TIENDAS_PENDIENTES', 'La jornada no puede finalizar con tiendas pendientes.');
  }

  if (journey.state !== 'EN_OPERACION' && journey.state !== 'RUTA_FINALIZADA') {
    return reject('JORNADA_NO_FINALIZABLE', 'La jornada no puede finalizar en su estado actual.');
  }

  return allow('JORNADA_FINALIZABLE', 'La jornada puede finalizar.');
}

export function validateStateTransition<TState extends string>(
  transitions: Record<TState, readonly TState[]>,
  currentState: TState,
  nextState: TState,
) {
  return canTransition(transitions, currentState, nextState)
    ? allow('TRANSICION_VALIDA', 'La transicion es valida.')
    : reject('TRANSICION_INVALIDA', `Transicion invalida: ${currentState} -> ${nextState}.`);
}

export const domainTransitionValidators = {
  sellerJourneyTransitions,
  sellerLoadTransitions,
  storeVisitTransitions,
  saleTransitions,
  productChangeTransitions,
  remissionTransitions,
  paymentTransitions,
  receiptTransitions,
};
