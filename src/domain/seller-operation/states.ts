export const sellerJourneyStates = [
  'SIN_RUTA',
  'CARGA_PENDIENTE',
  'CARGA_RECIBIDA',
  'JORNADA_INICIADA',
  'RUTA_INICIADA',
  'EN_OPERACION',
  'RUTA_FINALIZADA',
  'PENDIENTE_LIQUIDACION',
  'LIQUIDADA',
] as const;

export type SellerJourneyState = (typeof sellerJourneyStates)[number];

export const sellerLoadStates = ['PENDIENTE', 'RECIBIDA', 'CANCELADA'] as const;
export type SellerLoadState = (typeof sellerLoadStates)[number];

export const assignedRouteStates = [
  'ASIGNADA',
  'INICIADA',
  'EN_PROGRESO',
  'FINALIZADA',
  'CERRADA_ANTICIPADAMENTE',
  'LIQUIDADA',
] as const;
export type AssignedRouteState = (typeof assignedRouteStates)[number];

export const storeVisitStates = [
  'PENDIENTE',
  'EN_PRIMER_INTENTO',
  'REENVIADA_AL_FINAL',
  'EN_SEGUNDO_INTENTO',
  'FINALIZADA',
] as const;
export type StoreVisitState = (typeof storeVisitStates)[number];

export const storeVisitFinalOutcomes = [
  'VENTA_REALIZADA',
  'SIN_VENTA',
  'TIENDA_CERRADA',
  'NO_ESTABA_TENDERO',
] as const;
export type StoreVisitFinalOutcome = (typeof storeVisitFinalOutcomes)[number];

export const saleStates = ['BORRADOR', 'CONFIRMADA', 'COBRADA', 'CANCELADA'] as const;
export type SaleState = (typeof saleStates)[number];

export const productChangeStates = ['BORRADOR', 'CONFIRMADO', 'BLOQUEADO'] as const;
export type ProductChangeState = (typeof productChangeStates)[number];

export const remissionStates = ['NO_GENERADA', 'GENERADA', 'IMPRESA', 'BLOQUEADA'] as const;
export type RemissionState = (typeof remissionStates)[number];

export const paymentStates = ['PENDIENTE', 'REGISTRADO', 'ANULADO_POR_ADMIN'] as const;
export type PaymentState = (typeof paymentStates)[number];

export const receiptStates = ['NO_GENERADO', 'IMPRESO'] as const;
export type ReceiptState = (typeof receiptStates)[number];

export type StateTransitionMap<TState extends string> = Record<TState, readonly TState[]>;

export const sellerJourneyTransitions: StateTransitionMap<SellerJourneyState> = {
  SIN_RUTA: ['CARGA_PENDIENTE'],
  CARGA_PENDIENTE: ['CARGA_RECIBIDA', 'JORNADA_INICIADA'],
  CARGA_RECIBIDA: ['JORNADA_INICIADA'],
  JORNADA_INICIADA: ['RUTA_INICIADA'],
  RUTA_INICIADA: ['EN_OPERACION'],
  EN_OPERACION: ['RUTA_FINALIZADA'],
  RUTA_FINALIZADA: ['PENDIENTE_LIQUIDACION'],
  PENDIENTE_LIQUIDACION: ['LIQUIDADA'],
  LIQUIDADA: [],
};

export const sellerLoadTransitions: StateTransitionMap<SellerLoadState> = {
  PENDIENTE: ['RECIBIDA', 'CANCELADA'],
  RECIBIDA: [],
  CANCELADA: [],
};

export const assignedRouteTransitions: StateTransitionMap<AssignedRouteState> = {
  ASIGNADA: ['INICIADA'],
  INICIADA: ['EN_PROGRESO'],
  EN_PROGRESO: ['FINALIZADA', 'CERRADA_ANTICIPADAMENTE'],
  FINALIZADA: ['LIQUIDADA'],
  CERRADA_ANTICIPADAMENTE: ['LIQUIDADA'],
  LIQUIDADA: [],
};

export const storeVisitTransitions: StateTransitionMap<StoreVisitState> = {
  PENDIENTE: ['EN_PRIMER_INTENTO'],
  EN_PRIMER_INTENTO: ['FINALIZADA', 'REENVIADA_AL_FINAL'],
  REENVIADA_AL_FINAL: ['EN_SEGUNDO_INTENTO'],
  EN_SEGUNDO_INTENTO: ['FINALIZADA'],
  FINALIZADA: [],
};

export const saleTransitions: StateTransitionMap<SaleState> = {
  BORRADOR: ['CONFIRMADA', 'CANCELADA'],
  CONFIRMADA: ['COBRADA', 'CANCELADA'],
  COBRADA: [],
  CANCELADA: [],
};

export const productChangeTransitions: StateTransitionMap<ProductChangeState> = {
  BORRADOR: ['CONFIRMADO'],
  CONFIRMADO: ['BLOQUEADO'],
  BLOQUEADO: [],
};

export const remissionTransitions: StateTransitionMap<RemissionState> = {
  NO_GENERADA: ['GENERADA'],
  GENERADA: ['IMPRESA'],
  IMPRESA: ['GENERADA', 'BLOQUEADA'],
  BLOQUEADA: [],
};

export const paymentTransitions: StateTransitionMap<PaymentState> = {
  PENDIENTE: ['REGISTRADO'],
  REGISTRADO: ['ANULADO_POR_ADMIN'],
  ANULADO_POR_ADMIN: [],
};

export const receiptTransitions: StateTransitionMap<ReceiptState> = {
  NO_GENERADO: ['IMPRESO'],
  IMPRESO: [],
};

export function canTransition<TState extends string>(
  transitions: StateTransitionMap<TState>,
  currentState: TState,
  nextState: TState,
) {
  return transitions[currentState].includes(nextState);
}
