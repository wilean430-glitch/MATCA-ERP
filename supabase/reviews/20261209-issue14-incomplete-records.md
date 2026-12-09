# Issue #14 — segunda revisión: diagnóstico y candidata sin aplicar

La consulta de solo lectura de snapshots de producción confirmó una fila con operator_id NULL entre 21 visitas del usuario. validEvidence y el token eran válidos: readVisitReviews rechazaba toda la colección solo por esa identidad histórica incompleta. Se conserva visible y de solo lectura; no se la oculta, asigna operador ni autoriza cerrarla desde el teléfono.

El segundo rechazo corresponde a ventas antiguas con cobros registrados ausentes. El PR #15 solo admitía falta de salidas con cobro completo. La candidata añade una excepción administrativa estrecha con motivo, origen sincronizado, token vigente y reconocimiento explícito historical_gap_confirmed. Guarda las cifras originales y el faltante en evidence.historical_review; conserva venta/cobro/movimientos, final_outcome y departure_at originales. El cierre no acredita pago, entrega ni inventario conciliado.

El helper reutiliza el validador normal para comprobar que identidades, venta única, partidas e importes sean válidos antes de clasificar un déficit de cobro. Luego rechaza sobrecobros, salidas excesivas/ajenas, mezcla de bodega/camioneta y auditorías directas inválidas. No cambia validate_visit_completion ni concede permisos nuevos. Se mantienen los sellos y la prohibición de cerrar el día actual por esta vía.

La revisión independiente detectó casilla de aceptación arrastrada entre selecciones; una prueba roja lo reprodujo. Ahora cambiar visita, refrescar o cambiar contexto exige reconocimiento nuevo. El fixture PostgreSQL compartido ejecuta los SQL canónicos normalizados a LF; no modifica migraciones instaladas.

Evidencia dirigida en outputs/issue14-followup (ignorada por Git): client-red.log, server-red.log, ack-red.log y sus ejecuciones verdes; pruebas reales de Dexie y PGlite con UUID/negocios ficticios. La respuesta real solo se usó para diagnóstico READ ONLY; nunca como fixture ni para escrituras. La verificación completa se reportará con resultados reales al terminar.

Archivo nuevo: 20261209210000_historical_review_incomplete_records.sql. NO aplicado. Rama local fix/revision-historica-p0-20261209 desde d23c7ca. Sin publicación, merge, cambios de datos reales ni nuevos cierres. No afirma que el problema de campo esté resuelto en producción.


Ampliación autorizada en el chat: otra visita tiene total 26 y detalle registrado 13. Una prueba roja reprodujo el rechazo y la candidata permite únicamente documentar esa diferencia, si la venta es capturada/contado, sin descuentos, cobros, movimientos ni cambios y el detalle existente es individualmente válido e inferior a la cabecera. No añade el producto ausente ni calcula piezas nuevas; mantiene la validación operativa original.

La primera ejecución completa quedó invalidada porque el alcance aprobado se amplió durante su ejecución (sourceUnchanged=false); no se presenta como aprobación. Se repetirá sobre fuentes estables.

Verificación final: npm run verify = 126 aprobadas, 0 fallidas, 0 pendientes, 0 omitidas; sourceUnchanged=true, 365075 ms. npm run build = exit 0 (aviso de tamaño de chunks). npm run test:sync = 113 suites aprobadas, 0 fallidas, sourceUnchanged=true. Pipeline completo exit 0. Navegador: 13 casos aprobados con red externa bloqueada. git diff --check sin errores. No se probó esta candidata en Android real ni concurrencia PostgreSQL con varias sesiones. Vista local aislada: http://127.0.0.1:53455/admin?case=detail-gap. No se aplicó SQL ni se publicó nada.
