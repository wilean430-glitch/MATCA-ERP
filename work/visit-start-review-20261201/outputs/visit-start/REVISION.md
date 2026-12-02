# Revisión local: inicio de visitas — 1 de diciembre de 2026

Estado: preparado y probado localmente. No publicado. Sin migraciones ni modificaciones de datos hospedados.

## Diagnóstico comprobado

Se reprodujo en los repositorios de la versión publicada `2026.12.01-itinerary.process.1` el error de transacción al iniciar visitas. `saveLocalVisit` abría una transacción IndexedDB y llamaba `beginSellerJourney`, que importaba código y consultaba/iniciaba una combinación remotamente dentro de esa transacción. IndexedDB podía terminar antes de los siguientes guardados. La reproducción está en `../visit-start-audit-20261201` respecto del directorio del candidato.

La revisión anterior de optimización no cubría este camino de inicio de visita. Durante la prueba del parche también se detectó que el actor se fechaba antes de preparar la jornada remota: la primera visita combinada podía quedar fuera del intervalo de su jornada al recargar.

## Cambios de aplicación

- `src/lib/offline/localJourneyRepository.ts`: separar preparación externa y confirmación local; revalidar cuenta, operador, fecha y jornada dentro del guardado; rechazar preparación remota dentro de una transacción; mantener cierre de jornada local.
- `src/lib/offline/localVisitRepository.ts`: guardar visita, jornada local nueva y cola conjuntamente; revalidar concurrencia e identidad; proteger reintentos idénticos y evitar dos visitas abiertas en la misma tienda; conservar visitas finalizadas.
- `src/pages/VisitPage.tsx`: bloqueo inmediato de doble toque; registrar hora del intento después de preparar la jornada; mostrar visita activa después del guardado durable; actualizar posición de ruta con información local, sin consulta remota bloqueante. Si falla ese paso secundario, mostrar un aviso separado sin impedir registrar el resultado de la visita.

No se cambian el cálculo de optimización, las asignaciones ni el esquema de Supabase. No se modificaron ventas, cobros ni inventario reales.

## Validación ejecutada

`npm run test:visit-start` terminó con código 0: 20 casos de persistencia con los repositorios reales, Dexie e IndexedDB de prueba; 5 escenarios de la pantalla real en navegador con IndexedDB real; 3 resoluciones de solo cambios y 6 cancelaciones con/sin cambios en anchos 320, 390 y 1440.

Incluye demora de preparación, pérdida de respuesta, reintento, doble toque, concurrencia, almacenamiento fallido, cambio de sesión, cierre concurrente de jornada, recuperación al recargar y fallo secundario al actualizar la posición de ruta. Los escenarios de cambios/cancelación comprobaron el avance y que el inventario de ejemplo se descuente una sola vez o se conserve según corresponda.

`npm run build` terminó con código 0, incluyendo comprobación TypeScript del cliente y servidor. La compilación conserva advertencias de tamaño de paquetes y anotaciones de dependencias; no impidieron compilar. Se comprobó que los datos y sustituciones de pruebas no están en los archivos de producción.

## Revisión

Prueba aislada: http://127.0.0.1:4474/. Usa datos ficticios y no conecta con Supabase. Se puede iniciar, recargar y continuar; botones para reiniciar casos normales/combinados/sin señal.

Evidencia: `transaction-results.json`, `browser-results.json`, `regressions.log`, capturas PNG. La prueba de navegador simula conectividad y fallos; no sustituye una comprobación en el Android de Cicero ni verifica un proveedor remoto real. Los escenarios simulados aprobados no garantizan ausencia absoluta de defectos.

Pendiente: revisión del usuario y autorización separada para publicar; después comprobar en teléfono sin borrar sus datos locales.
