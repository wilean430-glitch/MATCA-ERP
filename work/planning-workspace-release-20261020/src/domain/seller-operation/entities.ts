import type {
  AssignedRouteState,
  PaymentState,
  ProductChangeState,
  ReceiptState,
  RemissionState,
  SaleState,
  SellerJourneyState,
  SellerLoadState,
  StoreVisitFinalOutcome,
  StoreVisitState,
} from '@/domain/seller-operation/states';

export type EntityId = string;
export type IsoDateTime = string;

export type SellerOperationRole = 'Vendedor' | 'Supervisor' | 'Administrador';

export type PaymentMethod = 'EFECTIVO' | 'TRANSFERENCIA' | 'CREDITO' | 'PAGO_PARCIAL';

export type ProductChangeReason = 'PRODUCTO_DANADO' | 'PRODUCTO_VENCIDO' | 'CAMBIO_SABOR';

export type NoSaleReason = 'NO_QUISO_COMPRAR' | 'EXCESO_INVENTARIO' | 'PREFIERE_ESPERAR' | 'OTRO';

export type TenderoAusenteReason = 'NO_SE_ENCONTRO' | 'NEGOCIO_ATENDIDO_POR_TERCERO' | 'OTRO';

export type VisitAttemptNumber = 1 | 2;

export type GpsLocation = {
  latitude: number;
  longitude: number;
  accuracy?: number | null;
};

export type DeviceContext = {
  deviceId?: string | null;
  platform?: string | null;
  appVersion?: string | null;
};

export type ActorContext = {
  userId: EntityId;
  role: SellerOperationRole;
  occurredAt: IsoDateTime;
  location?: GpsLocation | null;
  device?: DeviceContext | null;
};

export type AuditContext = ActorContext & {
  action: string;
  result: 'SUCCESS' | 'REJECTED' | 'ERROR';
  entityType: string;
  entityId: EntityId;
  previousState?: string | null;
  nextState?: string | null;
  reason?: string | null;
  error?: string | null;
};

export type JornadaVendedor = {
  id: EntityId;
  sellerId: EntityId;
  routeId?: EntityId | null;
  loadId?: EntityId | null;
  state: SellerJourneyState;
  startedAt?: IsoDateTime | null;
  routeStartedAt?: IsoDateTime | null;
  finishedAt?: IsoDateTime | null;
  liquidatedAt?: IsoDateTime | null;
};

export type RutaAsignada = {
  id: EntityId;
  sellerId: EntityId;
  routeId: EntityId;
  state: AssignedRouteState;
  assignedAt?: IsoDateTime | null;
  startedAt?: IsoDateTime | null;
  finishedAt?: IsoDateTime | null;
  totalStores: number;
  completedStores: number;
};

export type CargaVendedor = {
  id: EntityId;
  sellerId: EntityId;
  routeId: EntityId;
  state: SellerLoadState;
  items: CargaVendedorItem[];
  assignedBy?: EntityId | null;
  receivedAt?: IsoDateTime | null;
  inventoryAppliedAt?: IsoDateTime | null;
};

export type CargaVendedorItem = {
  productId: EntityId;
  quantity: number;
};

export type InventarioVendedorItem = {
  productId: EntityId;
  sellerId: EntityId;
  quantity: number;
};

export type IntentoVisita = {
  id: EntityId;
  visitId: EntityId;
  attemptNumber: VisitAttemptNumber;
  startedAt: IsoDateTime;
  finishedAt?: IsoDateTime | null;
  arrivalLocation?: GpsLocation | null;
  departureLocation?: GpsLocation | null;
  closedStorePhotoId?: EntityId | null;
  reason?: string | null;
};

export type VisitaTienda = {
  id: EntityId;
  sellerId: EntityId;
  routeId: EntityId;
  storeId: EntityId;
  state: StoreVisitState;
  finalOutcome?: StoreVisitFinalOutcome | null;
  attempts: IntentoVisita[];
  startedAt?: IsoDateTime | null;
  finishedAt?: IsoDateTime | null;
  noSaleReason?: NoSaleReason | string | null;
  tenderoAusenteReason?: TenderoAusenteReason | string | null;
  closedStorePhotoId?: EntityId | null;
};

export type Venta = {
  id: EntityId;
  visitId: EntityId;
  sellerId: EntityId;
  storeId: EntityId;
  state: SaleState;
  items: VentaItem[];
  subtotal: number;
  discountTotal: number;
  total: number;
  createdAt: IsoDateTime;
  updatedAt?: IsoDateTime | null;
};

export type VentaItem = {
  productId: EntityId;
  quantity: number;
  unitPrice: number;
  discountAmount: number;
  subtotal: number;
};

export type CambioProducto = {
  id: EntityId;
  visitId: EntityId;
  sellerId: EntityId;
  storeId: EntityId;
  state: ProductChangeState;
  reason: ProductChangeReason | null;
  receivedItems: CambioProductoItem[];
  deliveredItems: CambioProductoItem[];
  createdAt: IsoDateTime;
};

export type CambioProductoItem = {
  productId: EntityId;
  quantity: number;
};

export type Remision = {
  id: EntityId;
  visitId: EntityId;
  state: RemissionState;
  printCount: number;
  generatedAt?: IsoDateTime | null;
  lastPrintedAt?: IsoDateTime | null;
  contentHash?: string | null;
};

export type Cobro = {
  id: EntityId;
  visitId: EntityId;
  sellerId: EntityId;
  storeId: EntityId;
  state: PaymentState;
  method: PaymentMethod;
  amount: number;
  reference?: string | null;
  paidAt?: IsoDateTime | null;
};

export type Recibo = {
  id: EntityId;
  visitId: EntityId;
  state: ReceiptState;
  printedAt?: IsoDateTime | null;
  contentHash?: string | null;
};

export type ObservacionTienda = {
  id: EntityId;
  storeId: EntityId;
  sellerId: EntityId;
  content: string;
  createdAt: IsoDateTime;
  updatedAt?: IsoDateTime | null;
};

export type RegistroAuditoria = AuditContext & {
  auditId: EntityId;
};
