import type {
  CambioProductoItem,
  EntityId,
  GpsLocation,
  NoSaleReason,
  PaymentMethod,
  ProductChangeReason,
  TenderoAusenteReason,
} from '@/domain/seller-operation/entities';

export type SellerOperationCommand =
  | 'CONSULTAR_OPERACION'
  | 'RECIBIR_CARGA'
  | 'INICIAR_JORNADA'
  | 'INICIAR_RUTA'
  | 'INICIAR_VISITA'
  | 'REGISTRAR_LLEGADA'
  | 'REGISTRAR_VENTA'
  | 'EDITAR_VENTA'
  | 'CANCELAR_VENTA'
  | 'REGISTRAR_CAMBIO'
  | 'GENERAR_REMISION'
  | 'IMPRIMIR_REMISION'
  | 'REGISTRAR_COBRO'
  | 'IMPRIMIR_RECIBO'
  | 'REGISTRAR_SIN_VENTA'
  | 'REGISTRAR_TIENDA_CERRADA'
  | 'REGISTRAR_TENDERO_AUSENTE'
  | 'REGISTRAR_OBSERVACION'
  | 'CONSULTAR_INVENTARIO'
  | 'FINALIZAR_VISITA'
  | 'REENVIAR_TIENDA_AL_FINAL'
  | 'FINALIZAR_JORNADA'
  | 'AUTORIZAR_EXCEPCION'
  | 'CORREGIR_HISTORICO'
  | 'LIQUIDAR_JORNADA';

export type ReceiveLoadCommand = {
  type: 'RECIBIR_CARGA';
  loadId: EntityId;
};

export type StartJourneyCommand = {
  type: 'INICIAR_JORNADA';
  journeyId: EntityId;
};

export type StartRouteCommand = {
  type: 'INICIAR_RUTA';
  journeyId: EntityId;
  routeId: EntityId;
};

export type StartVisitCommand = {
  type: 'INICIAR_VISITA';
  visitId: EntityId;
  location?: GpsLocation | null;
};

export type RegisterSaleCommand = {
  type: 'REGISTRAR_VENTA' | 'EDITAR_VENTA';
  visitId: EntityId;
  items: Array<{ productId: EntityId; quantity: number; unitPrice: number; discountAmount?: number }>;
};

export type RegisterChangeCommand = {
  type: 'REGISTRAR_CAMBIO';
  visitId: EntityId;
  reason: ProductChangeReason;
  receivedItems: CambioProductoItem[];
  deliveredItems: CambioProductoItem[];
};

export type RegisterPaymentCommand = {
  type: 'REGISTRAR_COBRO';
  visitId: EntityId;
  method: PaymentMethod;
  amount: number;
  reference?: string | null;
};

export type FinalizeVisitCommand = {
  type: 'FINALIZAR_VISITA';
  visitId: EntityId;
};

export type RegisterNoSaleCommand = {
  type: 'REGISTRAR_SIN_VENTA';
  visitId: EntityId;
  reason: NoSaleReason | string;
};

export type RegisterClosedStoreCommand = {
  type: 'REGISTRAR_TIENDA_CERRADA';
  visitId: EntityId;
  photoId: EntityId;
};

export type RegisterTenderoAusenteCommand = {
  type: 'REGISTRAR_TENDERO_AUSENTE';
  visitId: EntityId;
  reason: TenderoAusenteReason | string;
};
