# Revisión local: jornada y liquidación

Base: versión publicada `2026.11.30-reports.period.history.1`.
Autorización: implementar localmente; conservar el formato; no publicar ni aplicar cambios en Supabase.

## Comportamiento

- Terminar jornada guarda su manifiesto, totales e inventario en una misma transacción. Una interrupción revierte el conjunto.
- Jornada terminada significa pendiente de liquidar. El estado Liquidada exige confirmación del servidor y comprobante de devolución con el mismo corte.
- Cargas y recargas de cualquier ruta forman parte del historial del vehículo. El cálculo histórico excluye cargas posteriores.
- La existencia enviada al terminar la jornada permanece como referencia y se contrasta con el historial; no se sustituye por una carga antigua ni por el saldo actual.
- Antes de guardar la recepción se consulta una comprobación de solo lectura, se valida identidad, periodo, manifiesto completo, efectivo y productos, y se conserva la versión exacta para la confirmación final.
- La base vuelve a comprobar las evidencias y confirma recepción, dinero, devolución y cierre juntos. Los reintentos idénticos conservan un único comprobante.
- Una jornada antigua ya cubierta, un cierre anterior pendiente o un registro incompleto requieren revisión explícita; no se vuelven a devolver productos automáticamente.
- El cero es el saldo pendiente de entregar. Ventas, cobros, cantidades históricas y faltantes documentados permanecen visibles. Las cargas posteriores se conservan.
- Se mantienen Recepción, Dinero, Inventario y Cierre, con los estilos existentes.

## Supabase pendiente

`supabase/patches/journey_liquidation_connection.sql` está preparado SIN APLICAR.
Incluye preflight de lectura, conciliación por periodo, confirmación/devolución atómica y protecciones de integridad y permisos.
No contiene una conciliación automática de registros existentes ni altas de usuarios o cambios de roles.
No ejecutar este archivo contra producción sin revisión y autorización de aplicación.

La propuesta conserva las tablas y sus relaciones. Interviene en las funciones y protecciones de `seller_journeys`, `route_closures`, `route_closure_items`, `route_receptions`, `route_reception_items`, `seller_loads`, `seller_load_items`, `movements` y el registro de devoluciones a bodega. Los comprobantes existentes no se reemplazan.

## Pruebas y alcance

- Pruebas reales de IndexedDB simulada: cierre atómico con borrador viejo, visita abierta, recarga, devolución guardada una sola vez, errores de preflight, copia de otra identidad y protección de cargas posteriores.
- Pruebas de sincronización: ACK sin devolución, corte equivocado y confirmación válida.
- Pruebas existentes de manifiesto, dinero, borradores e inventario ajustado.
- PostgreSQL en memoria mediante PGlite: permisos, devolución atómica, historial completo, recargas, duplicados, versiones, faltantes y protección de periodos anteriores. Es una base de prueba, no Supabase.
- Navegador con los componentes reales y datos de ejemplo: 320, 390 y 1280 px; cuatro pasos, captura conservada, pendiente de confirmar, confirmada, faltantes y errores comprensibles.
- TypeScript, ESLint y compilación local de producción.

Límites: todavía no se ha validado contra Supabase con el parche aplicado; no se acredita concurrencia de varias sesiones reales con PGlite; los pendientes históricos siguen sin alterarse. La prueba en campo requiere aprobación posterior.

Vista de revisión: http://127.0.0.1:4437/liquidaciones/demo?scenario=normal
La vista usa datos de ejemplo y prohíbe llamadas a servicios reales. Los controles superiores son exclusivos de la demostración.

No se hizo push, despliegue en Vercel, migración ni modificación de registros remotos.

## Ampliación autorizada: referencia de la liquidación que bloquea

Vista: http://127.0.0.1:4437/liquidaciones/demo?scenario=older

- El preflight preparado incluye todas las liquidaciones que causan exactamente el bloqueo, del mismo vendedor y operador; no infiere una relación por compartir productos o importes.
- Muestra ruta, periodo y recepción. «Abrir y comparar» presenta dinero y productos en solo lectura; «Abrir esa liquidación» abre el registro completo en otra pestaña sin abandonar la captura actual.
- Los registros archivados con devolución siguen disponibles como evidencia dentro de la comparación, sin enlazar a un registro operativo retirado.
- Cantidades o importes desconocidos dicen «Sin dato»; nunca se convierten en cero. La comparación no suma, resta, cierra ni elimina el bloqueo.
- Las referencias de la última verificación no desaparecen al llegar una notificación de caché local. Una nueva comprobación del servidor sí las actualiza.
- Validación de identidad, referencias y navegación interna, comparación en 320/390/1280 px, enlace al registro correcto, conservación de captura, Escape y datos incompletos/archivados comprobados localmente.
- SQL: 20 escenarios locales, conservando los 18 anteriores; los dos casos relacionados se repitieron tras ajustar la marca de devolución histórica.

El parche SQL continúa SIN APLICAR y la app continúa SIN PUBLICAR. Los ejemplos no corresponden a operaciones reales.
