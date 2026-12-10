# Issue 7: diagnóstico y diseño de stock por camioneta

**Diagnóstico inicial (histórico).** La implementación candidata autorizada después se describe en [el informe de implementación](20261209-issue7-seller-stock-implementation.md); todavía no se aplica ni despliega. Estado al emitir este diagnóstico: propuesta para revisión, NO parche funcional. Se alcanzó la condición de parada del punto 5 del Issue: la garantía requiere una migración nueva. No se creó ni aplicó ninguna. La aprobación de este PR documental no autoriza esa migración ni declara solucionada la falta de validación.

Base: be7d9150320195db934c2dd9e2e071092ff025e5. Rama: fix/validar-stock-venta-20261209.

## Regla confirmada por Wilean y Frijol

[Comentario leído antes de investigar](https://github.com/wilean430-glitch/MATCA-ERP/issues/7#issuecomment-7541269294): cada vendedor lleva inventario propio asignado por el supervisor. Una pieza de su camioneta se puede vender aunque la bodega esté vacía. No se puede usar el saldo de otro vendedor. La competencia relevante es entre dos operaciones del mismo saldo (por ejemplo, dos dispositivos de la misma cuenta), no entre camionetas independientes.

## Ruta actual, antes de cambiar código

Referencias contra la base indicada:

| Paso | Archivo y función |
|---|---|
| Fuente de inventario | src/pages/VisitPage.tsx:729-733: usesSellerRouteInventory elige inventory del vendedor para ruta/Vendedor/Prospector/Socio; la venta directa autorizada de admin conserva otra fuente. |
| Edición de borrador | VisitPage.tsx:1160 updateSaleDraft y :1193 persistSaleDraft; :1254 llama saveLocalSaleWithItems. |
| Persistencia offline | src/lib/offline/localSalesRepository.ts:163 saveLocalSaleWithItems guarda cabecera, detalle y cola en una transacción de IndexedDB. |
| Cierre pagado | VisitPage.tsx:1999 closePaidVisit y :2023 completeLocalPaidVisit; :2027 decide inventorySource seller/warehouse. localSalesRepository.ts:294 completeLocalPaidVisit y :362 applySaleToInventoryIfNeeded. |
| Salida de camioneta | src/lib/offline/localInventoryRepository.ts:192 applySaleConfirmationToInventory, :122 validateSellerStock, :775 applySellerStockDeltaAndRegisterMovement. La validación es contra product_id/seller_id; se genera SALIDA_VENTA_VENDEDOR y no se vuelve a descontar bodega. |
| Envío | src/lib/offline/syncProcessor.ts:1495 sendCommercialRecord, :1584 sendAtomicSale, :1638-1641 create_sale_with_items/update_sale_with_items. src/config/syncContracts.ts mantiene habilitados ambos contratos atómicos. |
| Cargas actuales | src/features/loads/deliveryApi.ts:25 deliveryAction llama load_delivery_workspace. Al confirmar receive/exception se llama el contrato de recepción de carga. |
| Asignación persistente | public.seller_loads identifica seller_id, operator_id y received_at; public.seller_load_items registra product_id y received_quantity/current_quantity. receive_seller_load descuenta products.current_stock al recibir, una sola vez. |
| Reconstrucción | src/lib/offline/initialDataSync.ts:452 rebuildSellerInventoryFromMovements y src/domain/seller-operation/rebuildInventory.ts:6: cargas recibidas + movimientos del vendedor, con cortes por devoluciones físicas de liquidación y sin sumar dos veces una carga ya representada en movimientos. syncSnapshotProjection.ts:294-319 integra el mismo modelo al descargar Sync. |

No basta con leer current_quantity de una carga: hay varias cargas/recargas, salidas, cambios, ajustes y cortes de devolución. Es necesario reconstruir el saldo vigente por vendedor/producto/operador de forma consistente con ese modelo.

## Verificación del servidor (solo lectura)

Catálogos consultados el 2026-12-09T05:25:14.928707Z (8 de diciembre, 23:25, Mérida). Sin consultar ventas, existencias ni datos de clientes.

- public.create_sale_with_items(jsonb,jsonb) SÍ existe; delega al cuerpo sync_private.create_sale_with_items. No se inventó un RPC inexistente.
- public/update y sync_private/update_sale_with_items también existen.
- La creación comprueba permisos, identidad, visita, productos, cantidades, importes y reintentos idénticos. Su bloqueo FOR UPDATE se hace sobre la visita. No comprueba las piezas asignadas a seller_id ni bloquea ese saldo entre visitas distintas.
- Los triggers de sales/sale_items/movements inspeccionados protegen permisos, inmutabilidad, visitas finalizadas y cierres/liquidaciones. No agregan una comparación de la creación de venta contra el saldo de camioneta.
- apply_warehouse_batch y save_product_with_inventory existen y protegen inventario general. **No sirven como sustituto del saldo de camioneta:** usar products.current_stock para cada venta en ruta validaría otra pila y podría descontar bodega por segunda vez.
- No se invocaron funciones mutadoras en producción. Las definiciones se obtuvieron con SELECT de los catálogos; los SQL obtenidos permanecen solo en outputs/issue-7.

## Reproducción aislada y sus límites

Se usó el fixture PostgreSQL de scripts/test-sale-postgres.cjs con PGlite en memoria, UUID ficticios, cargas ficticias y las definiciones de create_sale_with_items consultadas. No hubo conexiones de ese experimento a Supabase. **No es una copia de todos los triggers/RLS de producción ni una prueba de entrega física.**

| Escenario | Comportamiento observado del RPC de captura |
|---|---|
| Camioneta propia: 1; bodega: 0; capturar 1 | Acepta. Es compatible con la regla correcta. |
| Camioneta propia: 1; capturar 2 | Acepta la captura. No garantiza la política de stock propuesta. |
| Dos capturas sucesivas de 1, mismo vendedor y carga de 1 | Acepta ambas. No se probó concurrencia real entre sesiones. |
| Carga de otro vendedor, sin carga propia | Acepta la captura. No comprueba saldo propio en ese punto. |

Esto demuestra la ausencia de la comprobación **en ese RPC**, no que el teléfono permita siempre completar esas ventas: el cierre local sí valida el inventario. La captura es un borrador; hoy no equivale al consumo físico. El experimento encontró tres diferencias con una política que exigiera stock en cada captura, **no tres pruebas de corrección aprobadas**. Los resultados están en outputs/issue-7/probe-results.json y no se registró una prueba roja como aprobada en el portero.

## Por qué no añadir solamente un if en el cliente o en la captura

Un if de cliente no garantiza exclusión entre dispositivos y no satisface la validación del servidor. Un SELECT de saldo sin bloqueo tampoco impide dos descuentos. Reservar cada borrador cambiaría cuándo queda comprometida la mercancía y exigiría manejar modificaciones y cancelaciones. Validar contra bodega contradice la operación de camionetas. Reescribir una migración instalada tampoco actualiza el servidor y rompe su historial.

## Diseño recomendado, pendiente de autorización específica

Preservar borradores y la operación offline. Añadir mediante una migración nueva un contrato de confirmación atómica de venta efectiva e inventario **de ese vendedor**, reutilizando create_sale_with_items/update_sale_with_items, cargas, movements, permisos y cortes de liquidación existentes. No aplicar una reserva implícita al mero borrador.

Contrato propuesto (NO existe ni se implementa en este PR): commit_seller_sale_with_items con p_sale jsonb, p_items jsonb, p_movements jsonb y, para edición, p_expected_version timestamptz/p_expected_items jsonb. El nombre y firma definitivos deberán revisarse antes de crear la migración, evitando sobrecargas ambiguas de PostgREST. El cliente no enviaría un saldo para que el servidor lo crea: enviaría las identidades y las piezas, y el servidor calcularía el saldo.

1. Autenticar y validar vendedor, visita, productos y operador; la fuente de stock se determina/autorizada en servidor. Mantener el camino de venta directa de administrador separado y sin convertirlo a camioneta.
2. Serializar por operador/vendedor/producto con un orden de bloqueo consistente. Debe coordinarse también con cambios, ajustes y devolución/liquidación que afecten ese mismo saldo; bloquear solo la visita no basta. Una migración que toque únicamente create_sale_with_items sin esto sería incompleta.
3. Calcular saldo del periodo vigente con cargas realmente recibidas, movimientos autorizados y devoluciones confirmadas. No sumar stock de otra camioneta, no contar dos veces la entrada de una carga y no descontar de un periodo nuevo movimientos antiguos.
4. Comprobar detalle completo contra salidas negativas del mismo vendedor/visita/producto. Si falta saldo o hay datos contradictorios, rechazar **toda** la transacción, sin nueva venta parcial, nuevo movimiento, cobro inventado ni cambios de bodega.
5. En la misma transacción guardar/actualizar cabecera y detalle mediante el contrato existente e insertar las salidas inmutables de camioneta. No descontar products.current_stock para ventas de camioneta.
6. Reintento de la misma operación y contenido: devolver los IDs/versiones ya aceptados, sin descontar otra vez. Mismos IDs con cantidades distintas: conflicto para revisar. Los movimientos ya enviados por clientes anteriores deben reconocerse sin sumarlos/descontarlos otra vez; las ventas históricas no se reclasifican ni recalculan por esta propuesta.
7. Si la venta/stock ya fueron aceptados en parte por el flujo anterior, definir explícitamente el camino de compatibilidad antes de activar el cliente nuevo. Nada de recrear ventas, revertir cobros ni hacer backfill sobre el historial sin otra autorización.
8. Activar el cliente solo cuando exista el contrato revisado y desplegado. En offline conserva la validación local y la operación pendiente; el servidor solo puede garantizar exclusión cuando recibe la operación, no mientras dos dispositivos están desconectados. Un conflicto de Sync conserva la venta local y pide conciliación; no borra mercancía ni dinero.

Esto requiere ajustar después Sync y un contrato SQL por migración. No se crean tablas nuevas ni se reescriben relaciones en esta entrega documental. La necesidad de una reserva persistente aparte deberá justificarse si se elige reservar desde captura en lugar de la confirmación efectiva; esa alternativa cambia el flujo y no está autorizada aquí.

## Pruebas exigidas a la futura implementación

- Vendedor con una pieza puede venderla aunque bodega esté en cero; otra camioneta no presta su saldo.
- Intentar descontar dos piezas de una rechaza todo sin escrituras parciales.
- Dos sesiones del mismo vendedor, visitas diferentes, última pieza: solo una confirmación. PGlite secuencial no se contará como prueba de concurrencia multi-sesión.
- Reenvío idéntico y respuesta perdida: un solo descuento; cantidades distintas con el mismo identificador: conflicto.
- Borrador editable, cancelación previa al consumo, venta directa admin, cambios, recargas, cargas representadas dos veces, ajuste autorizado y corte de liquidación mantienen su semántica.
- Compatibilidad con cola antigua (venta y movimientos por separado), ventas ya cobradas, alias de IDs y periodos cerrados. No inventar piezas para resolver conflictos.
- Primero reproducir el fallo con prueba roja; después parche y prueba verde. No hay fase verde de este arreglo todavía porque no se autorizó la migración.

## Entrega y control

PR solo documental y bloqueo de autodespliegue de esta rama en vercel.json. No se modifican src, funciones desplegadas, migraciones, tablas, datos, precios, ventas o cobros. El Issue queda abierto para decidir el diseño/migración. Los resultados reales de build, test:sync y lint se reportan en el Issue y en el PR; que el portero pase no significa que esta brecha esté resuelta.
