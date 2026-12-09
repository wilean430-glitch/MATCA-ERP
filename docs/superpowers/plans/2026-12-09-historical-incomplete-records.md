# Issue #14 — registros antiguos incompletos: candidata local

**Objetivo:** evitar que una fila antigua sin operador rechace toda la revisión y preparar un cierre administrativo explícito de visitas con cobros registrados faltantes, sin alterar ventas, cobros, inventario, resultados físicos ni validación normal.

**Base y alcance:** d23c7ca, rama fix/revision-historica-p0-20261209. Solo local; sin push, PR nuevo, despliegue ni migración aplicada. No ejecutar cierres de producción.

## Diagnóstico
Consulta READ ONLY de la respuesta real con permisos authenticated de Administración: 21 visitas propias, una con operator_id NULL; el cliente la rechazaba por exigir operador en todas las filas. El servidor la devuelve autorizadamente, sin asignarle operador. Esa fila no debe desaparecer ni habilitar un cierre: queda visible de solo consulta y no impide revisar las otras.

La excepción anterior admitía solo salidas faltantes si el cobro estaba completo. Otras ventas antiguas tienen cabecera/partidas y cero cobros registrados. El validador normal las rechaza correctamente como venta terminada. El nuevo camino administrativo conserva los pendientes; no crea cobros ni movimientos y no convierte la venta en cobrada.

## Archivos y decisiones
- visitReviewApi.ts / VisitReviewPanel.tsx: aceptar precisamente NULL para lectura legacy, impedir cierre antes del RPC, informar cobros faltantes y pedir reconocimiento por visita.
- Nueva 20261209210000_historical_review_incomplete_records.sql: helper privado de clasificación, campos aditivos y excepción auditada en la revisión de visitas antiguas. Conserva roles, token, límites, bloqueos y sellos. Sin backfill ni cambios al validador operativo.
- historical-review-postgres.cjs: fixture común reutilizable con migraciones reales normalizadas a LF para ejecutar el SQL canónico también en Windows. No se editan los SQL instalados.
- test-historical-incomplete-records.cjs: venta antigua sin cobro, pagos parciales, identidades, excesos, detalle inválido y prohibición de usarlo en visitas actuales.
- test-historical-review-client.cjs y fixture/test de navegador: filas mixtas, no invocar cierre sin operador, confirmación independiente y conservación de finanzas.
- Registros del verificador: agregar la nueva suite crítica, sin omitir las existentes.

## Evidencia y pasos
- [x] Reproducción roja del rechazo de lista por operador NULL.
- [x] Reproducción roja de ausencia de excepción administrativa de cobros registrados faltantes.
- [x] Implementar candidato; pruebas dirigidas pasan sin usar datos reales.
- [x] Revisión independiente: halló reconocimiento arrastrado entre visitas; reproducido en navegador y corregido con reset por selección/actualización/contexto.
- [x] Verificador completo 126/0, build exit 0 y Sync 113/0; sin cambios de fuente durante las pruebas.
- [x] Vista previa local aislada preparada y captura revisada; pendiente aprobación de Wilean para cualquier publicación o aplicación.

## Ampliación expresamente autorizada
Wilean aprobó preparar también una visita con total $26 y detalle $13. Solo se admite constancia de la diferencia, nunca corregirla: venta capturada de contado, sin descuentos, sin cobros, sin movimientos ni cambios y renglones individualmente válidos cuyo total sea menor a la cabecera. Se guardan importe original, detalle registrado y diferencia pendiente. Casos con identidades erróneas, renglones inválidos, sobrecobro o exceso siguen rechazados.

## Límites
El faltante queda pendiente, nunca pagado/conciliado. Operator_id NULL no se adivina ni se cambia. Contradicciones de identidad, sobrecobro, productos inválidos y salidas excesivas/ajenas se rechazan. PGlite es secuencial; navegador simula RPC, no una jornada Android. Requiere autorización separada para aplicar SQL, publicar o regularizar registros reales.

