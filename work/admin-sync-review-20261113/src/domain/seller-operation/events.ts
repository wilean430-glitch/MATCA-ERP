import type { AuditContext, EntityId, IsoDateTime } from '@/domain/seller-operation/entities';

export const sellerOperationEventTypes = [
  'CargaAsignada',
  'CargaRecibida',
  'JornadaIniciada',
  'RutaIniciada',
  'LlegadaRegistrada',
  'VisitaIniciada',
  'VentaCreada',
  'VentaActualizada',
  'VentaCancelada',
  'CambioRegistrado',
  'RemisionGenerada',
  'RemisionImpresa',
  'CobroRegistrado',
  'VentaBloqueada',
  'VentaBloqueadaPorCobro',
  'ReciboImpreso',
  'VisitaFinalizada',
  'VisitaSinVenta',
  'VisitaReintentada',
  'TiendaReenviadaAlFinal',
  'RutaFinalizada',
  'JornadaFinalizada',
  'PendienteLiquidacionGenerado',
  'LiquidacionConfirmada',
  'InventarioActualizado',
  'ObservacionTiendaRegistrada',
  'OperacionRechazada',
] as const;

export type SellerOperationEventType = (typeof sellerOperationEventTypes)[number];

export type SellerOperationAggregateType =
  | 'JornadaVendedor'
  | 'RutaAsignada'
  | 'CargaVendedor'
  | 'IntentoVisita'
  | 'VisitaTienda'
  | 'Venta'
  | 'CambioProducto'
  | 'Remision'
  | 'Cobro'
  | 'Recibo'
  | 'InventarioVendedor'
  | 'ObservacionTienda'
  | 'Operacion';

export type EventoDominio<TPayload extends Record<string, unknown> = Record<string, unknown>> = {
  eventId: EntityId;
  eventType: SellerOperationEventType;
  aggregateType: SellerOperationAggregateType;
  aggregateId: EntityId;
  sellerId: EntityId;
  routeId?: EntityId | null;
  visitId?: EntityId | null;
  occurredAt: IsoDateTime;
  payload: TPayload;
  audit: AuditContext;
};

export type DomainEventInput<TPayload extends Record<string, unknown>> = Omit<
  EventoDominio<TPayload>,
  'eventId'
> & {
  eventId?: EntityId;
};

export function createDomainEvent<TPayload extends Record<string, unknown>>(
  input: DomainEventInput<TPayload>,
  createId: () => EntityId,
): EventoDominio<TPayload> {
  return {
    ...input,
    eventId: input.eventId ?? createId(),
  };
}
