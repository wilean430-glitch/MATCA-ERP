import type {
  AssignedRouteState,
  PaymentState,
  ProductChangeState,
  ReceiptState,
  RemissionState,
  SaleState,
  SellerLoadState,
  StoreVisitFinalOutcome,
  StoreVisitState,
} from '@/domain/seller-operation/states';

export function mapLegacyLoadStatus(status: unknown): SellerLoadState {
  if (['received', 'RECIBIDA', 'recibida', 'recibida_conforme', 'recibida_con_diferencias', 'iniciada', 'cerrada'].includes(String(status))) return 'RECIBIDA';
  if (['cancelled', 'canceled', 'CANCELADA', 'cancelada'].includes(String(status))) return 'CANCELADA';
  return 'PENDIENTE';
}

export function mapLegacyRouteExecutionStatus(status: unknown): AssignedRouteState {
  if (status === 'active') return 'EN_PROGRESO';
  if (status === 'completed') return 'FINALIZADA';
  return 'ASIGNADA';
}

export function mapLegacyVisitStatus(status: unknown): StoreVisitState {
  if (status === 'cerrada' || status === 'completada' || status === 'FINALIZADA') return 'FINALIZADA';
  if (status === 'en_curso' || status === 'EN_PRIMER_INTENTO') return 'EN_PRIMER_INTENTO';
  return 'PENDIENTE';
}

export function mapLegacyVisitOutcome(status: unknown): StoreVisitFinalOutcome | null {
  if (status === 'venta_realizada' || status === 'VENTA_REALIZADA') return 'VENTA_REALIZADA';
  if (status === 'sin_venta' || status === 'SIN_VENTA') return 'SIN_VENTA';
  if (status === 'tienda_cerrada' || status === 'TIENDA_CERRADA') return 'TIENDA_CERRADA';
  if (status === 'no_estaba_tendero' || status === 'NO_ESTABA_TENDERO') return 'NO_ESTABA_TENDERO';
  if (status === 'cerrada' || status === 'completada') return 'VENTA_REALIZADA';
  return null;
}

export function mapLegacySaleStatus(status: unknown): SaleState {
  if (status === 'cobrada' || status === 'COBRADA') return 'COBRADA';
  if (status === 'cancelada' || status === 'CANCELADA') return 'CANCELADA';
  if (status === 'capturada' || status === 'confirmada' || status === 'CONFIRMADA') return 'CONFIRMADA';
  return 'BORRADOR';
}

export function mapLegacyChangeStatus(status: unknown): ProductChangeState {
  if (status === 'bloqueado' || status === 'BLOQUEADO') return 'BLOQUEADO';
  if (status === 'confirmado' || status === 'CONFIRMADO' || status === 'capturado') return 'CONFIRMADO';
  return 'BORRADOR';
}

export function mapLegacyRemissionStatus(status: unknown): RemissionState {
  if (status === 'bloqueada' || status === 'BLOQUEADA') return 'BLOQUEADA';
  if (status === 'impresa' || status === 'IMPRESA') return 'IMPRESA';
  if (status === 'generada' || status === 'GENERADA') return 'GENERADA';
  return 'NO_GENERADA';
}

export function mapLegacyPaymentStatus(status: unknown): PaymentState {
  if (status === 'anulado' || status === 'ANULADO_POR_ADMIN') return 'ANULADO_POR_ADMIN';
  if (status === 'capturado' || status === 'registrado' || status === 'REGISTRADO') return 'REGISTRADO';
  return 'PENDIENTE';
}

export function mapLegacyReceiptStatus(status: unknown): ReceiptState {
  if (status === 'impreso' || status === 'IMPRESO') return 'IMPRESO';
  return 'NO_GENERADO';
}
