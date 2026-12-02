import type {
  CargaVendedor,
  JornadaVendedor,
  RutaAsignada,
  Venta,
  VisitaTienda,
} from '@/domain/seller-operation/entities';
import type { SellerOperationCommand } from '@/domain/seller-operation/commands';
import {
  assignedRouteTransitions,
  canTransition,
  sellerJourneyTransitions,
  sellerLoadTransitions,
  storeVisitTransitions,
} from '@/domain/seller-operation/states';
import {
  allow,
  reject,
  validateCargaPuedeRecibirse,
  validateJornadaPuedeFinalizarse,
  validateJornadaPuedeIniciarse,
  validateRutaPuedeIniciarse,
  validateVisitaPuedeFinalizarse,
  validateVisitaPuedeIniciarse,
  type DomainValidationResult,
} from '@/domain/seller-operation/validation';

export type SellerNextAction =
  | 'ESPERAR_RUTA'
  | 'RECIBIR_CARGA'
  | 'INICIAR_JORNADA'
  | 'INICIAR_RUTA'
  | 'INICIAR_VISITA'
  | 'REGISTRAR_VENTA'
  | 'REGISTRAR_CAMBIOS'
  | 'GENERAR_REMISION'
  | 'REGISTRAR_COBRO'
  | 'IMPRIMIR_RECIBO'
  | 'FINALIZAR_VISITA'
  | 'IR_SIGUIENTE_TIENDA'
  | 'FINALIZAR_JORNADA'
  | 'IR_LIQUIDACION';

export type SellerOperationSnapshot = {
  journey?: JornadaVendedor | null;
  route?: RutaAsignada | null;
  load?: CargaVendedor | null;
  currentVisit?: VisitaTienda | null;
  currentSale?: Venta | null;
  pendingStores: number;
  hasConfirmedChange: boolean;
  hasGeneratedRemission: boolean;
  hasRegisteredPayment: boolean;
  hasPrintedReceipt: boolean;
};

export function getNextSellerAction(snapshot: SellerOperationSnapshot): SellerNextAction {
  if (!snapshot.route && !snapshot.journey) return 'ESPERAR_RUTA';
  if (snapshot.journey?.state === 'CARGA_PENDIENTE') return 'INICIAR_JORNADA';
  if (snapshot.journey?.state === 'JORNADA_INICIADA' && snapshot.load?.state === 'PENDIENTE') return 'RECIBIR_CARGA';
  if (snapshot.journey?.state === 'CARGA_RECIBIDA') return 'INICIAR_JORNADA';
  if (snapshot.journey?.state === 'JORNADA_INICIADA') return 'INICIAR_RUTA';

  if (snapshot.currentVisit && snapshot.currentVisit.state !== 'FINALIZADA') {
    if (!snapshot.currentSale || snapshot.currentSale.state === 'BORRADOR') return 'REGISTRAR_VENTA';
    if (!snapshot.hasConfirmedChange) return 'REGISTRAR_CAMBIOS';
    if (!snapshot.hasGeneratedRemission) return 'GENERAR_REMISION';
    if (!snapshot.hasRegisteredPayment) return 'REGISTRAR_COBRO';
    if (!snapshot.hasPrintedReceipt) return 'IMPRIMIR_RECIBO';
    return 'FINALIZAR_VISITA';
  }

  if (snapshot.currentVisit?.state === 'FINALIZADA' && snapshot.pendingStores > 0) return 'IR_SIGUIENTE_TIENDA';
  if (snapshot.pendingStores === 0 && snapshot.journey?.state === 'EN_OPERACION') return 'FINALIZAR_JORNADA';
  if (snapshot.journey?.state === 'PENDIENTE_LIQUIDACION' || snapshot.journey?.state === 'RUTA_FINALIZADA') return 'IR_LIQUIDACION';

  return 'INICIAR_VISITA';
}

export function receiveLoad(load: CargaVendedor): { load: CargaVendedor; validation: DomainValidationResult } {
  const validation = validateCargaPuedeRecibirse(load);
  if (!validation.allowed) return { load, validation };

  return {
    load: {
      ...load,
      state: 'RECIBIDA',
    },
    validation,
  };
}

export function startJourney(journey: JornadaVendedor): { journey: JornadaVendedor; validation: DomainValidationResult } {
  const validation = validateJornadaPuedeIniciarse(journey);
  if (!validation.allowed) return { journey, validation };

  return {
    journey: {
      ...journey,
      state: 'JORNADA_INICIADA',
    },
    validation,
  };
}

export function startRoute(
  journey: JornadaVendedor,
  route: RutaAsignada,
): { journey: JornadaVendedor; route: RutaAsignada; validation: DomainValidationResult } {
  const validation = validateRutaPuedeIniciarse(route, journey);
  if (!validation.allowed) return { journey, route, validation };

  return {
    journey: { ...journey, state: 'RUTA_INICIADA' },
    route: { ...route, state: 'INICIADA' },
    validation,
  };
}

export function startVisit(visit: VisitaTienda): { visit: VisitaTienda; validation: DomainValidationResult } {
  const validation = validateVisitaPuedeIniciarse(visit);
  if (!validation.allowed) return { visit, validation };

  return {
    visit: {
      ...visit,
      state: visit.state === 'REENVIADA_AL_FINAL' ? 'EN_SEGUNDO_INTENTO' : 'EN_PRIMER_INTENTO',
    },
    validation,
  };
}

export function finalizeVisit(visit: VisitaTienda): { visit: VisitaTienda; validation: DomainValidationResult } {
  const validation = validateVisitaPuedeFinalizarse(visit);
  if (!validation.allowed) return { visit, validation };

  return {
    visit: {
      ...visit,
      state: 'FINALIZADA',
    },
    validation,
  };
}

export function finishJourney(
  journey: JornadaVendedor,
  pendingStores: number,
): { journey: JornadaVendedor; validation: DomainValidationResult } {
  const validation = validateJornadaPuedeFinalizarse(journey, pendingStores);
  if (!validation.allowed) return { journey, validation };

  return {
    journey: {
      ...journey,
      state: 'RUTA_FINALIZADA',
    },
    validation,
  };
}

export function validateOfficialTransition(
  aggregate: 'JornadaVendedor' | 'CargaVendedor' | 'RutaAsignada' | 'VisitaTienda',
  currentState: string,
  nextState: string,
) {
  if (aggregate === 'JornadaVendedor') {
    return canTransition(sellerJourneyTransitions, currentState as never, nextState as never)
      ? allow()
      : reject('TRANSICION_JORNADA_INVALIDA', `Transicion invalida de jornada: ${currentState} -> ${nextState}.`);
  }

  if (aggregate === 'CargaVendedor') {
    return canTransition(sellerLoadTransitions, currentState as never, nextState as never)
      ? allow()
      : reject('TRANSICION_CARGA_INVALIDA', `Transicion invalida de carga: ${currentState} -> ${nextState}.`);
  }

  if (aggregate === 'RutaAsignada') {
    return canTransition(assignedRouteTransitions, currentState as never, nextState as never)
      ? allow()
      : reject('TRANSICION_RUTA_INVALIDA', `Transicion invalida de ruta: ${currentState} -> ${nextState}.`);
  }

  return canTransition(storeVisitTransitions, currentState as never, nextState as never)
    ? allow()
    : reject('TRANSICION_VISITA_INVALIDA', `Transicion invalida de visita: ${currentState} -> ${nextState}.`);
}

export const sellerOperationServices: Record<string, SellerOperationCommand[]> = {
  SellerJourneyService: ['CONSULTAR_OPERACION', 'INICIAR_JORNADA', 'FINALIZAR_JORNADA'],
  RouteOperationService: ['INICIAR_RUTA', 'INICIAR_VISITA', 'REENVIAR_TIENDA_AL_FINAL'],
  LoadReceptionService: ['RECIBIR_CARGA'],
  VisitWorkflowService: ['REGISTRAR_SIN_VENTA', 'REGISTRAR_TIENDA_CERRADA', 'REGISTRAR_TENDERO_AUSENTE', 'FINALIZAR_VISITA'],
  SalePolicyService: ['REGISTRAR_VENTA', 'EDITAR_VENTA', 'CANCELAR_VENTA'],
  ChangePolicyService: ['REGISTRAR_CAMBIO'],
  PaymentPolicyService: ['REGISTRAR_COBRO'],
  DocumentPolicyService: ['GENERAR_REMISION', 'IMPRIMIR_REMISION', 'IMPRIMIR_RECIBO'],
  SellerInventoryService: ['CONSULTAR_INVENTARIO'],
  AuditEventService: ['CORREGIR_HISTORICO'],
};
