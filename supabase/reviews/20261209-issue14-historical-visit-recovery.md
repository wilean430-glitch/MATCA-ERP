# Issue #14 — salida auditada del bloqueo histórico (candidata)

## Diagnóstico
Consulta de solo lectura del 9 de diciembre de 2026: la visita de Los Angelitos del 14 de septiembre sigue en_curso y sin resultado; la venta del 7 de noviembre tiene seis partidas por $429 y cobro capturado de $429. Hay cero movements vinculados a la visita y cero movimientos/auditorías de bodega que referencien el UUID de la venta. La jornada activa es del 15 de octubre, sin ruta fija ni route_closure. No se modificó ningún registro real.

La venta posterior quedó asociada a una visita anterior. El catálogo remoto no demuestra si una salida todavía existe en el teléfono, fue omitida o nunca se creó: no se presume pérdida de Sync ni se inventa su recuperación. El bloqueo es global porque prepareSellerJourney exige terminar la jornada anterior antes de abrir visitas en cualquier tienda; la revisión de la visita, a su vez, exige salidas completas mediante validate_visit_completion.

## Candidata preparada
La migración nueva clasifica el caso de partidas/cobros válidos con salidas faltantes o parciales. Solo ese faltante permite una constancia explícita en visit_administrative_closures.evidence.stock_review, con motivo, origen confirmado y reconocimiento adicional. Los demás errores financieros, de identidad, salidas excesivas o ajenas conservan su rechazo. No se marca una venta operativamente completa ni se fabrica final_outcome o departure_at.

La evidencia de jornada incluye también visitas anteriores a su inicio que aún estén abiertas o tengan ventas/cobros posteriores vinculados: una fecha antigua no puede esconder los registros de noviembre.

El segundo paso termina administrativamente una jornada de otro día, después de revisar las visitas de su período. Conserva el inicio, los registros comerciales y los cierres existentes; cambia únicamente status/finished_at/updated_at y guarda antes/después/evidencia en journey_administrative_endings. finished_at representa la revisión administrativa actual; no una hora de trabajo inventada. No crea route_closure ni confirma dinero/productos, liquidaciones o recuperación histórica pagada. La conciliación sigue pendiente.

Permisos: Administración/Supervisión solo en su operador; ventas normales siguen su validación. Confirmaciones requieren revisión vigente e identidad correcta. Visitas y jornadas usan el orden de bloqueo 711/471 antes de filas; esperas acotadas. Se conservan sellos históricos existentes. La constancia de jornada no es un sello financiero nuevo.

La pantalla conserva MATCA y muestra dos pasos: reconocer y cerrar la visita; revisar y terminar la jornada sin liquidar. Desde otra tienda aparece el acceso a revisión o la indicación de solicitarla a Administración. La caché se actualiza solo con respuestas verificadas de la propia cuenta; los registros/colas pendientes no se sobreescriben. Leer historial permite recuperar una confirmación cuya respuesta se perdió.

## Pruebas y activación
El PR y el Issue incluirán las corridas y conteos ejecutados, incluidos fallos encontrados y corregidos. SQL probado en PGlite aislado con el contrato real de visitas, parche de venta directa, sello histórico y guard de jornadas; cantidades/UUID de prueba. Cliente en IndexedDB desechable y navegador sin red externa. No se certifica concurrencia real de dos sesiones ni prueba Android.

Migración preparada y no aplicada. No hay backfill ni paquete que cierre registros reales. Para activar se requiere revisión y autorización separada: migración primero, cliente después; posteriormente un responsable revisará cada caso y confirmará su cierre. Este PR no elimina de producción el bloqueo por sí solo.
