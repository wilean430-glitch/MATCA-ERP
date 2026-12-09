# Issue #14 — revisión histórica de visita y jornada

**Objetivo:** preparar una salida auditada del bloqueo de nuevas visitas, conservando ventas, cobros e inventario. Rama fix/visita-antigua-p0-20261209 desde be7d915. No aplicar SQL, no unir, no desplegar.

## Diagnóstico y diseño
La revisión antigua llama al validador de una visita operativamente completa. Este exige que las salidas coincidan con las partidas; no existe una constancia diferenciada del faltante histórico. Por separado, prepareSellerJourney rechaza cualquier nueva visita mientras la jornada activa sea de otro día. Cerrar la visita no termina esa jornada.

Se conserva la validación financiera y se admite únicamente el faltante de salidas, con reconocimiento explícito y evidencia inmutable. No se aceptan movimientos excesivos, ajenos ni cobros que no coinciden. La jornada anterior puede terminarse administrativamente después de revisar sus visitas, con constancia del período y conciliación pendiente. No se fabrica una liquidación, entrega, hora física de salida ni movimiento.

## Archivos
- supabase/migrations/20261209150000_historical_visit_stock_review.sql: clasificación específica, cierre auditado y revisión del fin de jornada; archivo nuevo NO aplicado.
- src/features/visits/visitReviewApi.ts y VisitReviewPanel.tsx: dos pasos explícitos, confirmación del faltante, recuperación de constancias verificadas y protección de la caché pendiente.
- src/lib/offline/localJourneyRepository.ts y src/pages/VisitPage.tsx: error tipado y camino de revisión comprensible desde cualquier tienda.
- scripts/test-historical-stock-review.cjs, scripts/test-historical-review-client.cjs: SQL y Dexie aislados con datos ficticios.
- scripts/fixtures/visit-lifecycle-browser.mjs y scripts/test-visit-lifecycle-browser.mjs: recorrido de pantalla con servicios simulados, sin red externa.
- scripts/regression-suites.json y quality-manifest.json: pruebas críticas registradas.
- scripts/test-migration-history.cjs: la autoprueba conserva la lista real de migraciones futuras más la simulada; no las declara instaladas.
- vercel.json: desactiva el despliegue automático exclusivamente de esta rama.

## Ejecución
- [x] Revisar Issue/comentario de Frijol, base y permisos; crear rama separada.
- [x] Reproducir ausencia de clasificación antes del SQL y reconocimiento antes del cliente; conservar evidencia roja.
- [x] Preparar migración sin aplicar y recuperar cierres sin editar finanzas.
- [x] Probar cobros incongruentes, permisos, reenvíos, token vencido y constancia inmutable.
- [x] Revisión independiente del SQL; alinear bloqueo 711/471 antes de visita. No certificar concurrencia multisesión mediante PGlite.
- [x] Completar revisión de cliente y verificador completo; build, Sync y lint antes de commit/push.
- [ ] Abrir PR y reportar resultados reales, sin merge, Supabase ni despliegue.

## Límites
La consulta de producción es solo lectura. No demuestra lo que aún existe en la cola del teléfono. PGlite es secuencial; navegador simula RPC pero utiliza componentes/repositorios reales. La activación y la recuperación de registros reales requieren autorización posterior. La constancia administrativa no representa inventario conciliado ni liquidación pagada.
