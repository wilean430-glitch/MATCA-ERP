import type {
  CambioProducto,
  CargaVendedor,
  Cobro,
  EntityId,
  InventarioVendedorItem,
  JornadaVendedor,
  ObservacionTienda,
  Recibo,
  Remision,
  RutaAsignada,
  Venta,
  VisitaTienda,
} from '@/domain/seller-operation/entities';
import type { EventoDominio } from '@/domain/seller-operation/events';

export type SellerOperationRepository = {
  getCurrentJourney(sellerId: EntityId): Promise<JornadaVendedor | null>;
  saveJourney(journey: JornadaVendedor): Promise<JornadaVendedor>;
  getAssignedRoute(sellerId: EntityId, routeId: EntityId): Promise<RutaAsignada | null>;
  saveAssignedRoute(route: RutaAsignada): Promise<RutaAsignada>;
};

export type SellerLoadRepository = {
  getPendingLoad(sellerId: EntityId, routeId?: EntityId | null): Promise<CargaVendedor | null>;
  saveLoad(load: CargaVendedor): Promise<CargaVendedor>;
};

export type SellerVisitRepository = {
  getVisit(visitId: EntityId): Promise<VisitaTienda | null>;
  getRouteVisits(routeId: EntityId, sellerId: EntityId): Promise<VisitaTienda[]>;
  saveVisit(visit: VisitaTienda): Promise<VisitaTienda>;
};

export type SellerCommercialRepository = {
  getVisitSale(visitId: EntityId): Promise<Venta | null>;
  saveSale(sale: Venta): Promise<Venta>;
  getVisitChanges(visitId: EntityId): Promise<CambioProducto[]>;
  saveChange(change: CambioProducto): Promise<CambioProducto>;
  getVisitPayments(visitId: EntityId): Promise<Cobro[]>;
  savePayment(payment: Cobro): Promise<Cobro>;
  getRemission(visitId: EntityId): Promise<Remision | null>;
  saveRemission(remission: Remision): Promise<Remision>;
  getReceipt(visitId: EntityId): Promise<Recibo | null>;
  saveReceipt(receipt: Recibo): Promise<Recibo>;
};

export type SellerInventoryRepository = {
  getSellerInventory(sellerId: EntityId): Promise<InventarioVendedorItem[]>;
  rebuildSellerInventoryFromMovements(sellerId: EntityId): Promise<InventarioVendedorItem[]>;
};

export type SellerObservationRepository = {
  getStoreObservations(storeId: EntityId): Promise<ObservacionTienda[]>;
  saveStoreObservation(observation: ObservacionTienda): Promise<ObservacionTienda>;
};

export type SellerAuditEventRepository = {
  appendEvent(event: EventoDominio): Promise<EventoDominio>;
  appendEvents(events: EventoDominio[]): Promise<EventoDominio[]>;
};
