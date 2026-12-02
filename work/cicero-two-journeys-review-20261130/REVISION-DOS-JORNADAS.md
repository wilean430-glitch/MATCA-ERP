# Recuperación de las dos jornadas de Cicero

Preparación local del 30 de noviembre de 2026. SIN APLICAR, SIN PUBLICAR.

## Explicación sencilla

Los recibos de las ventas ya existen. Se prepara una hoja de recuperación que los referencia, para completar el historial sin cobrar ni mover mercancía de nuevo.

Vista: http://127.0.0.1:4450/revision/recuperar-jornadas

Selecciona Roble o La Conchita y alterna «Como está ahora» / «Ver cómo quedaría». Incluye el comprobante en Administración y el aviso en Mi día de Cicero. La vista es local, sin conexión a servicios reales ni acciones para aplicar.

## Los dos casos exactos

### Roble · 18–23 de noviembre

- Jornada `b782e3d9-3617-43b7-bfeb-96b1942dafd0`, ya completada. Se conserva su cierre original del 23 de noviembre a las 15:07, hora de Mérida.
- 7 ventas, $1,316 vendidos y cobrados, 94 piezas vendidas y con salidas coincidentes por visita y producto. Hay 8 visitas finalizadas: 7 con venta y una con cambios. Los 18 productos de cambios entregados y recibidos existentes se conservan.
- Existe otro inicio vacío de Las palmeras: `73c3ca7a-f146-4041-9647-853634ea1e9f`. No tiene ventas, cobros, movimientos ni cambios, incluidos registros archivados. Se solapa con la visita original `1561d5b3-663b-44b2-a543-f9589005e992`, cuya venta real de $168 se conserva.
- Se propone archivar SOLO ese inicio vacío como posible duplicado. Se conservaría toda su evidencia original en la constancia; la fila seguiría existiendo, con `status=cancelada`, `domain_state=NULL` y fecha de archivo. No se inventa `SIN_VENTA`, no se asigna un resultado final ni se modifica la visita real.
- Se añadiría un resumen histórico recuperado y conciliado, separado de una recepción física. No se reabre ni cambia la jornada de Roble terminada.

### La Conchita · actividad del 25 de noviembre

- Jornada `6c7f99c8-6f75-44aa-af84-58514dfd25b7`, todavía activa en Supabase.
- Una visita finalizada, venta y cobro por $112, 8 piezas vendidas y descontadas por producto. Última actividad registrada alrededor de las 15:36 del 25 de noviembre. No hay jornadas posteriores ni movimientos posteriores en el servidor al momento de la revisión.
- El usuario confirmó que ya terminó y no quedan operaciones pendientes de sincronizar en el celular.
- Se propone cambiar únicamente su estado administrativo a completada, fechando el cierre AL MOMENTO DE APLICAR. Esa hora se etiqueta como administrativa: NO se inventa una hora real de término del día 25.
- El comprobante conservaría el periodo/estado originales, la última actividad del 25 y la fecha administrativa por separado. No se usa la fecha administrativa para cambiar las fechas de las ventas ni se considera que trabajó todos los días intermedios.

## Qué no cambia

Ventas, productos vendidos, cobros, cambios, bodega, producto del vehículo, movimientos, cargas, recargas y devoluciones anteriores. También se conservan las 13 constancias históricas publicadas y las tres liquidaciones originalmente confirmadas.

El conteo físico final de estas dos jornadas no está documentado. Se guarda/despliega como desconocido (`NULL`), nunca como cero. Tampoco se inventa una fecha de entrega física.

No se crearían `route_closures`, `route_receptions` ni sus productos. Esas tablas representan cierres normales/devoluciones y aquí podrían duplicar operaciones. Se crea una constancia administrativa independiente.

## Candidata técnica

### Supabase, solo archivo preparado

`supabase/patches/recover_journeys_without_closure.sql`:

- Tabla nueva `journey_historical_recoveries`: una constancia inmutable por jornada, evidencia original y resumen, autor, fecha y motivo.
- Función interna de escritura restringida a Administración, sin endpoint público de escritura. Comprueba huella de evidencia revisada, ausencia de liquidación previa, periodo, visitas finalizadas y concordancia entre ventas/cobros/salidas de producto vendido. El inicio que se archive debe estar completamente vacío y corresponder a la misma tienda/operador/vendedor que la visita conservada.
- No desactiva ni debilita los controles actuales de visitas o jornadas. La prueba usa las definiciones reales consultadas de esos controles.
- Solo se permiten las dos modificaciones administrativas descritas: inicio vacío archivado y jornada activa completada. El resto queda conservado.
- Lectura con RLS: Administración y supervisores autorizados por operador; el vendedor/prospectista activo solo puede consultar sus propias constancias dentro de su operador.
- Un reenvío idéntico devuelve la misma constancia. Un comprobante diferente se rechaza. Un cierre normal posterior para una jornada recuperada queda bloqueado para evitar una segunda devolución.

`scripts/apply-two-journeys-ONLY-AFTER-APPROVAL.sql`:

- Paquete fijo de exactamente dos IDs y huellas, NO EJECUTADO.
- Transacción serializable, bloqueos breves y abortado completo si cambia la evidencia.
- Compara todas las ventas/cobros/inventarios y el historial previo antes/después. También compara todas las jornadas y visitas, excluyendo de la comparación únicamente los campos administrativos expresamente autorizados de esas dos filas. Las otras visitas, la visita real y Roble permanecen intactas.
- Requiere contexto administrativo verificado al ejecutar; no contiene tokens ni suplantación de actor.

La huella MD5 es un detector de cambios, no una firma ni una autorización. La autorización administrativa se verifica por separado.

`supabase/patches/guard_recovered_journey_history.sql` conserva el control de historial existente y añade los periodos recuperados: un paquete antiguo no puede reabrir el inicio ni cambiar ventas/cobros/movimientos ya conciliados. Incluye la identificación de vendedor y fecha de los movimientos sin visita vinculada, que antes quedaban fuera de ese control. Los reintentos idénticos, salvo fecha/estado técnico de sincronización, mantienen el comportamiento existente. La actividad nueva posterior al cierre administrativo sigue permitida. Este parche también está SIN APLICAR.

### App, solo copia local

- `src/domain/routes/recoveredJourney.ts`: contrato y validación de identidad, operador, alias de ejecución, fechas e importes; lo desconocido no se convierte en cero.
- `src/features/liquidations/recoveredJourneys.ts`: consulta de solo lectura, con control de cuenta y límite de espera.
- `src/features/liquidations/RecoveredJourneyReceipt.tsx`: comprobante claro y sin formulario de recepción o botón de cierre.
- `src/pages/routeReceptionData.ts`: integra los resúmenes en Historial y sustituye la tarjeta virtual de Roble sin duplicarla. Los enlaces antiguos de su ejecución también pueden abrir el resumen recuperado.
- `src/pages/RouteReceptionPage.tsx`: etiqueta «Recuperada · histórica» y exclusión de la revisión de pendientes para los casos explícitamente recuperados.
- `src/pages/RouteReceptionDetailPage.tsx`: carga directa del resumen, sin guardar capturas ni ejecutar confirmaciones físicas. Los borradores anteriores se conservan.
- `src/features/journeys/JourneyControlPanel.tsx`: el propio Cicero vería «Jornada recuperada · entrega conciliada» después de consultar su constancia. No marca una liquidación física normal ni muestra un inventario inventado.

Si se abre sin conexión y todavía no se ha consultado esa constancia, no se infiere que una entrega está conciliada. Se verifica al recuperar conexión. La lectura no autoriza ninguna escritura financiera.

## Evidencia y pruebas

- `scripts/two-journeys-original-evidence.json`: copia obtenida solo con SELECT, para revisión y comparación.
- `scripts/cicero-two-journeys-review.json`: datos compactos y las dos huellas revisadas.
- `scripts/two-journeys-readonly-verification.json`: prueba de que ambas jornadas y sus registros siguen iguales y la tabla nueva no está instalada en Supabase; las 13 constancias anteriores siguen presentes.
- PostgreSQL/PGlite: 25 comprobaciones de recuperación con datos sintéticos y controles reales de visitas/jornadas. Conservación completa de registros financieros, visita real y jornada terminada; permisos, archivo sin resultado inventado, repetición segura, rollback de lote, rechazo de inicio no vacío y bloqueo de una liquidación duplicada. También se comprueban el bloqueo de cambios históricos posteriores, el reintento técnico idéntico y la actividad nueva posterior al corte.
- Las 21 comprobaciones anteriores de regularización histórica siguen pasando.
- Validación del contrato: rechazo de otro operador, duplicados, fechas inválidas, alias incorrectos y conversión de conteo desconocido a cero.
- Navegador a 320, 390 y 1280 px: ambas jornadas, estados antes/después y Mi día de Cicero, referencias y fecha administrativa; sin errores, solicitudes externas ni desbordamiento.
- Pantalla real de detalle: recibo recuperado de solo consulta, sin llamadas de cierre y con borradores conservados.
- Comprobación de tipos y compilación local correctas. Los avisos de tamaño de paquetes y anotaciones de dependencias existentes no son errores de compilación.

## Antes de una aplicación futura

Se requiere autorización explícita nueva para aplicar y publicar. Volver a comparar las dos huellas; si cambiaron, revisar de nuevo. Respaldar la evidencia y validar las 13 constancias y tres liquidaciones previas. Aplicar primero el esquema aprobado, después el paquete transaccional y verificar cambios permitidos. Publicar únicamente los archivos aprobados sobre la versión de producción `2026.11.30-liquidation.historical.reconciliation.1`, no toda esta copia de pruebas.

Sin autorización: no ejecutar el paquete, no instalar el parche, no publicar ni hacer push.
