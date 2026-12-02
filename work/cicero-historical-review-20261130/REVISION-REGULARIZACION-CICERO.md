# Regularización histórica de Cicero · revisión del 30/11/2026

Estado: PREPARADO LOCALMENTE. No aplicado a Supabase, sin push ni publicación.

## Qué significa

El administrador confirmó en este chat que recibió y revisó todas las entregas históricas, incluidas las diferencias. Los pendientes son documentales. No se interpreta la suma de ventas como deuda ni se suman los inventarios finales de jornadas distintas.

Se prepararían 13 constancias inmutables, una por cada cierre identificado en `scripts/cicero-historical-review.json`. No se modifica el cierre original ni se inventa un recibo financiero o una fecha de recepción física. La fecha de registro de la constancia es diferente de la fecha real de entrega, que no está documentada.

## Vista previa

`http://127.0.0.1:4442/revision/liquidaciones-historicas`

- Como está ahora: 13 liquidaciones pendientes en la app.
- Ver cómo quedaría: esos 13 cierres en Historial, con etiqueta «Conciliada · histórica».
- Seleccionar un cierre muestra sus importes registrados y la constancia propuesta.
- La vista usa los identificadores, rutas, fechas e importes consultados en Supabase mediante SELECT. El cambio de estado es una simulación local; no hay solicitudes a servicios reales.
- La pantalla normal de detalle muestra el comprobante histórico como solo consulta. No ofrece otro cierre ni devolución.

## Alcance exacto

Se incluyen únicamente los 13 cierres del 14 de octubre al 25 de noviembre enumerados en el paquete JSON. Se conservan expresamente:

- Las tres liquidaciones ya confirmadas.
- Todas las ventas, productos vendidos, cobros y cambios originales, incluso filas archivadas y diferencias documentales.
- Bodega, movimientos, cargas y recargas, saldo del vehículo y sus devoluciones previas.
- El manifiesto original y la diferencia de horas del primer cierre; la conciliación no los reescribe.
- La diferencia de renglón de Papa Jalapeño del cierre 27/10–02/11.
- Las diferencias documentales de 34 piezas del cierre 17–18/11, aclaradas por el administrador.

Se dejan fuera para una revisión separada:

1. Jornada `b782e3d9-3617-43b7-bfeb-96b1942dafd0`, Roble 18–23/11, terminada sin liquidación, $1,316 registrados.
2. Jornada `6c7f99c8-6f75-44aa-af84-58514dfd25b7`, abierta desde 25/11, con venta y cobro registrados por $112.

La regularización no cierra esas jornadas ni pone el inventario actual en cero.

## Implementación candidata

`supabase/patches/historical_liquidation_reconciliation.sql` prepara una tabla adicional con RLS, permisos de lectura por operador, constancias inmutables y una función interna restringida a Administración. No hay RPC pública de escritura ni botón de regularización masiva.

Cada constancia conserva una copia del cierre original, sus productos y jornada, más las visitas, ventas, renglones, cobros, cambios y movimientos del periodo. La huella MD5 es un detector de cambios desde la revisión, NO una firma ni un mecanismo de autorización. Los permisos de Administración se verifican por separado en el servidor.

`supabase/patches/historical_liquidation_read_integration.sql` adapta la comprobación existente:

- Solo los cierres con una constancia explícita dejan de bloquear cierres posteriores.
- El propio cierre conciliado queda bloqueado para una nueva recepción física.
- No cambia la frontera del inventario, los movimientos ni las validaciones de nuevos cierres.
- Las diferencias y los importes originales se conservan como evidencia; no se falsean como ceros.

`scripts/apply-cicero-historical-AFTER-APPROVAL.sql` es el paquete fijo NO EJECUTADO. Contiene exactamente 13 IDs y sus huellas. Debe ejecutarse solo después de una nueva autorización explícita, con identidad administrativa verificada y los parches instalados. No incluye suplantación de actor ni secretos. Usa una transacción serializable y bloqueo breve de evidencia; un cambio, recepción sobrevenida, falta de permiso o espera excesiva aborta todo el lote.

El reenvío del mismo comprobante devuelve la misma constancia; uno distinto se rechaza. Las constancias no pueden editarse ni eliminarse mediante el flujo normal. Una eventual corrección requeriría otro procedimiento de auditoría aprobado, no sobrescribir el historial.

## Validación local

- `node scripts/test-historical-liquidation-reconciliation.cjs`: 21 comprobaciones PostgreSQL/PGlite con datos sintéticos. Comparación completa de registros antes/después; replay, permisos, inmutabilidad, fallo por evidencia comercial modificada, rollback del lote, rechazo de jornadas activas/recepciones existentes, bloqueo de devolución duplicada y conservación de una carga posterior.
- `node scripts/test-journey-liquidation-connection-postgres.cjs`: 20 escenarios previos de liquidación siguen pasando.
- `node scripts/test-liquidation-comparison-browser.mjs`: comparación anterior, borradores, evidencia archivada e importes desconocidos conservados.
- `node scripts/test-historical-liquidation-screen.mjs`: componente real de detalle en modo histórico, sin formulario de cierre ni escritura, vendedor correcto.
- `node scripts/test-historical-liquidations-browser.mjs`: vista previa a 320, 390 y 1280 px, los 13 cierres, selección y estados antes/después; sin errores de ejecución, solicitudes externas ni desbordamiento horizontal.
- `npm run build`: compilación candidata correcta. Avisos existentes de tamaño de paquete y anotaciones de dependencias; no son errores de compilación.

Consulta final de Supabase: 16 cierres de Cicero, 3 confirmados, 13 pendientes; tabla de regularización todavía inexistente. No se ejecutó DDL, INSERT, UPDATE, DELETE ni ninguna función de cierre en Supabase durante esta preparación.

## Antes de aplicar, después de aprobación

1. Volver a consultar las 13 huellas y las dos exclusiones; si cambiaron, presentar las diferencias.
2. Preparar respaldo de evidencia y firmas completas de tablas protegidas, además de sus cantidades. No basta comparar solo conteos.
3. Instalar los dos parches revisados y desplegar únicamente esta candidata si el usuario autoriza ambas acciones. Instalar el esquema antes de la interfaz: la lectura histórica necesita la RPC nueva.
4. Ejecutar el paquete fijo con identidad administrativa verificada. Un fallo implica rollback completo; no continuar parcialmente.
5. Verificar 13 constancias, tres recepciones previas intactas, mismas ventas/cobros/inventarios, historial visible y exclusiones sin modificar.

Nada de lo anterior está autorizado a ejecutarse por el solo hecho de existir este archivo.
