export type SellerRuleCoverageStatus = 'COVERED' | 'PLANNED_INTEGRATION';

export type SellerRuleCoverage = {
  rule: string;
  status: SellerRuleCoverageStatus;
  coveredBy: readonly string[];
};

export const sellerOperationRulesCoverage: readonly SellerRuleCoverage[] = [
  {
    rule: 'El vendedor no decide el siguiente paso; el dominio calcula la siguiente accion.',
    status: 'COVERED',
    coveredBy: ['SellerJourneyService.getNextSellerAction'],
  },
  {
    rule: 'No iniciar ruta sin carga recibida.',
    status: 'COVERED',
    coveredBy: ['validateJornadaPuedeIniciarse', 'validateRutaPuedeIniciarse', 'evaluateStartJourney', 'evaluateStartRoute'],
  },
  {
    rule: 'No recibir dos veces la misma carga.',
    status: 'COVERED',
    coveredBy: ['validateCargaPuedeRecibirse', 'LoadReceptionService.receiveLoad'],
  },
  {
    rule: 'No modificar carga desde vendedor.',
    status: 'COVERED',
    coveredBy: ['permissions.sellerOperationPermissions', 'validateOperacionPermitidaPorRol'],
  },
  {
    rule: 'No vender inventario inexistente ni fracciones.',
    status: 'COVERED',
    coveredBy: ['validateInventarioSuficiente', 'validateCantidadEntera', 'evaluateSaleEdit'],
  },
  {
    rule: 'No modificar venta, cambios ni remision despues del cobro.',
    status: 'COVERED',
    coveredBy: ['validateVentaEditable', 'validateOperacionNoBloqueadaPorCobro', 'lockCommercialDocumentsAfterPayment'],
  },
  {
    rule: 'Cancelar una venta confirmada convierte la visita a SIN_VENTA con motivo obligatorio.',
    status: 'COVERED',
    coveredBy: ['validateVentaCancelable', 'evaluateSaleCancellation', 'cancelSaleAndConvertVisitToNoSale'],
  },
  {
    rule: 'No finalizar visita sin estado final oficial.',
    status: 'COVERED',
    coveredBy: ['validateVisitaPuedeFinalizarse', 'evaluateVisitFinalization'],
  },
  {
    rule: 'SIN_VENTA y NO_ESTABA_TENDERO requieren motivo.',
    status: 'COVERED',
    coveredBy: ['validateVisitaPuedeFinalizarse', 'registerTenderoAusenteAttempt'],
  },
  {
    rule: 'TIENDA_CERRADA requiere fotografia.',
    status: 'COVERED',
    coveredBy: ['validateVisitaPuedeFinalizarse', 'registerClosedStoreAttempt'],
  },
  {
    rule: 'Primer intento fallido se reenvia al final y segundo intento cierra definitivamente.',
    status: 'COVERED',
    coveredBy: ['startOfficialVisitAttempt', 'registerClosedStoreAttempt', 'registerTenderoAusenteAttempt'],
  },
  {
    rule: 'No imprimir recibo mas de una vez y solo despues del cobro.',
    status: 'COVERED',
    coveredBy: ['validateReciboPuedeImprimirse', 'evaluateReceiptPrint'],
  },
  {
    rule: 'No finalizar jornada con tiendas pendientes.',
    status: 'COVERED',
    coveredBy: ['validateJornadaPuedeFinalizarse', 'evaluateJourneyFinalization'],
  },
  {
    rule: 'No consultar rutas de otros vendedores.',
    status: 'PLANNED_INTEGRATION',
    coveredBy: ['Repository interfaces must filter by sellerId during adapter integration.'],
  },
  {
    rule: 'Inventario del vendedor es solo lectura y se reconstruye desde movimientos.',
    status: 'COVERED',
    coveredBy: ['SellerInventoryService.rebuildInventoryFromMovements'],
  },
  {
    rule: 'Toda accion operativa exitosa o rechazada debe auditarse.',
    status: 'COVERED',
    coveredBy: ['createAuditRecord', 'createSuccessAudit', 'createRejectedAudit', 'OperacionRechazada events'],
  },
];
