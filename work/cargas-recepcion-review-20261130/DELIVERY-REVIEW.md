# Cargas: entrega y recepción — revisión local

Base: `work/audit-stages-6-7-20261128`. Esta copia incluye la implementación autorizada del 30 de noviembre de 2026. No se ha publicado ni aplicado SQL al proyecto alojado.

## Para revisar

Abrir http://127.0.0.1:4335/revision/cargas y alternar «Tu panel», «Inventario de Cicero» y «Liquidación». Son componentes de la implementación con un transporte simulado, productos ficticios y cero operaciones reales. Al recargar se reinicia la simulación. La simulación incluye 19 piezas previas en el vehículo y no registra ventas ni cobros.

1. Preparar cantidades, revisar «Tiene / Agregar / Quedaría» y enviar. Bodega y vehículo siguen iguales.
2. En el panel de Cicero, revisar cantidades y confirmar o señalar una diferencia.
3. Una diferencia conserva los inventarios. Administración/Supervisión corrige y reenvía; se exige revisar la nueva versión.
4. La confirmación descuenta de bodega y acredita la carga recibida del destinatario en una única transacción. El saldo del vehículo se reconstruye con las cargas recibidas y los movimientos existentes, sin crear una segunda entrada equivalente.
5. La recepción excepcional exige motivo y confirmación física. Registra la identidad real de quien confirma.
6. La confirmación requiere conexión. Si una respuesta se pierde, se comprueba la misma entrega; no se recrea con otra identidad.
7. No hay ruta de referencia ni selección automática de una ruta. Las entregas pertenecen al vehículo/destinatario, con load_plan_id y route_plan_id nulos; no se crean rutas ni planes escondidos.
8. Liquidación muestra la carga inicial y las recargas confirmadas desde la devolución anterior hasta el cierre de la jornada. Los saldos anteriores conservan los movimientos ya efectuados; el total entregado no se confunde con las existencias restantes. No se incluyen entregas pendientes, posteriores al cierre o de otro operador.
9. La devolución física a bodega se realiza una vez y vincula todas las entregas incluidas con su recepción. Una entrega posterior queda para el siguiente periodo. Una liquidación con evidencia incompleta, modificada o de un periodo ya liquidado no devuelve inventario.

## Archivos principales

- `src/features/loads/DeliveryPlanningPage.tsx`: preparación/revisión/corrección administrativas.
- `src/features/loads/WorkerDeliveries.tsx` y `DeliveryCard.tsx`: revisión del destinatario y confirmación excepcional auditada.
- `deliveryApi.ts`: solicitudes identificadas, guardas de sesión y actualización tras confirmación.
- `deliveryCache.ts`: proyección local de respuestas confirmadas; conserva pendientes y oculta detalles reemplazados en una corrección.
- `deliveries.css`: presentación MATCA adaptable a teléfono.
- `src/pages/InventoryPage.tsx`: aviso de entrega y actualización de saldo.
- `src/app/router.tsx` y `src/config/navigation.ts`: Cargas para Administración/Supervisión.
- `src/pages/RouteExecutionPage.tsx`, `src/pages/OperationPage.tsx` y `src/lib/offline/localRouteLoadRepository.ts`: las entregas nuevas se revisan en Inventario; no pueden descontarse por la antigua recepción local.
- `supabase/patches/load_delivery_review.sql`: parche pendiente de publicación y aplicación. Añade evidencia de revisión en seller_loads, funciones controladas de preparación/corrección/recepción, protección de versiones y auditoría. Reutiliza la transacción y los dos registros de bodega existentes. Permite habilitar expresamente una carga antigua pendiente, sin mover stock al habilitarla. Conserva la recepción antigua para las cargas anteriores.
- `supabase/patches/vehicle_delivery_liquidation.sql`: segundo parche, después del anterior. Añade vehicle_settlement_id, valida la evidencia completa de entregas y vincula las cargas y recargas a una sola recepción. Reutiliza la devolución física existente; no vuelve a sumar el total cargado a bodega.
- `VehicleDeliverySummary.tsx`, `liquidationLedger.ts`, `localLiquidationLedger.ts`, `localLiquidationInventory.ts`, `routeClosure.ts`, `routeReceptionData.ts` y `RouteReceptionDetailPage.tsx`: conexión del periodo de entregas al cálculo, conteo y resumen inmutable de Liquidaciones. Se preservan ventas, pagos, cambios y liquidaciones ya cerradas.

## Verificación aislada

- `node scripts/test-delivery-review.cjs`: PostgreSQL/PGlite, funciones reales, permisos, recepción simultánea y reintentos, diferencias, correcciones, existencias insuficientes y reversión completa, recepción excepcional, supervisión por operador, adopción de cargas pendientes y continuidad de inicio/cierre de jornada.
- `node scripts/test-delivery-local-guard.cjs`: bloqueo del descuento local antiguo, detalles corregidos y preservación de pendientes.
- `node scripts/test-delivery-browser.mjs`: componentes reales a 360, 768 y 1280 píxeles; respuesta perdida al preparar, cantidades no editables para el destinatario, diferencia/corrección, doble pulsación, excepción y desconexión.
- `node scripts/test-vehicle-liquidation.cjs`: servidor PostgreSQL aislado: carga inicial y recarga sin ninguna ruta, evidencia completa, devolución una sola vez, enlace de ambas entregas y conservación de una carga posterior al cierre.
- `node scripts/test-vehicle-delivery-ledger.cjs`: periodos, sobrantes previos, exclusión de pendientes/futuras/ajenas/ya liquidadas y movimientos históricos equivalentes sin duplicar producto.
- `node scripts/test-vehicle-liquidation-client.cjs`: cierre real en IndexedDB, 150 + 15 - 125 = 40, conservación de $1625, inventario posterior y resumen histórico de las dos entregas.
- Compilación TypeScript, paquete Vite y ESLint.
- Regresiones existentes: inventario, transacciones de bodega, flujo operativo y recepción.

## Antes de publicar (requiere nueva aprobación)

1. Revisar y aprobar esta copia y sus pantallas.
2. Convertir ambos parches revisados en migraciones mediante la CLI oficial; conservar y comprobar las definiciones anteriores de receive_seller_load y return_liquidated_inventory, los permisos y las restricciones del proyecto de destino. No hay cambio de ventas, cobros ni conteos históricos.
3. Aplicar primero el parche aprobado, comprobar acceso con destinatario y supervisor y publicar la versión candidata aprobada. La interfaz muestra un aviso y no modifica mercancía si el servidor aún no tiene el parche.
4. Comprobar una entrega real únicamente con autorización y cantidades contadas; verificar ambos saldos y la auditoría. No utilizar los ejemplos de esta revisión como datos reales.
