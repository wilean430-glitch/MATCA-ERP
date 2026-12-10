# Issue #18 — Conexión del chismoso a Sentry

## a) Base y alcance
Main comprobado antes de modificar: a07eb523108764717ac71a3c7761b8fdcab4ac43. Rama: feat/sentry-monitoring-20261210. Confirmación previa de Frijol: https://github.com/wilean430-glitch/MATCA-ERP/issues/18#issuecomment-7598509754. No merge, despliegue ni Supabase. Solo entrega del diagnóstico del Paso 5.

## b) Archivos
- package.json / package-lock.json: única dependencia directa nueva @sentry/react 11.26.0 y sus transitivas.
- src/lib/errors/reportError.ts: misma entrada, misma nota saneada y guardado local primero; programación sin esperar red y recuperación al arrancar/volver internet.
- src/lib/errors/sentryDelivery.ts: adaptador privado, importación diferida, entrega/reintento acotado y confirmación HTTP.
- scripts/test-error-reporting.cjs: conserva las pruebas anteriores y permite únicamente el adaptador local.
- scripts/test-sentry-delivery.cjs: pruebas con SDK real, destino ficticio en memoria y fetch interceptado, sin tráfico real.
- scripts/quality-manifest.json / scripts/regression-suites.json: suite nueva crítica dentro de los porteros existentes.
- vercel.json: desactiva únicamente el despliegue de esta rama.
- docs/superpowers/plans/2026-12-10-sentry-monitoring.md y este informe: plan/evidencias/límites.

La DSN real no fue leída, solicitada ni escrita. Se lee exclusivamente import.meta.env.VITE_SENTRY_DSN; solo ese nombre figura en fuentes. No se modificaron archivos .env ni secretos. Un destino ficticio de prueba se construye en memoria, sin literal DSN versionada.

## c) Validación
Resultados ejecutados en esta rama (fuentes sin cambios durante las comprobaciones):
- npm run lint: exit0.
- npm run verify: 133 comprobaciones aprobadas, 0 fallidas, 0 pendientes, 0 omitidas; 469225ms; sourceUnchanged=true. Incluye TypeScript cliente/servidor, build, pruebas críticas y navegador.
- npm run build: exit0, incluye npm run typecheck. Advertencia de chunks mayores a500kB, no error; no se cambió el límite para ocultarla.
- npm run test:sync: 119 suites aprobadas, 0 fallidas, sourceUnchanged=true. Incluye la suite Sentry nueva.
- quality-core.assertReady: portero automático aprobado; publicación no autorizada, dispositivo/jornada real pendientes.
Evidencias locales ignoradas: outputs/sentry-verify-full.log, outputs/quality/report.json y REPORT.md, outputs/sentry-build-final.log, outputs/sentry-sync-final.log, outputs/sentry-lint.log. La subida ejecuta además el hook existente (build→test:sync), sin saltarlo.

Se reprodujo primero el adaptador ausente (rojo). Luego una prueba descubrió una nota nueva que podía quedar esperando durante otro envío; se corrigió el relevo y pasó. TypeScript detectó diferencias de la API SDK11 (tipo de evento y configuración del cliente manual), corregidas antes de la verificación completa. Un fallo del propio arnés de prueba por Scope.clear inexistente también fue corregido. Ninguno se contó como éxito.

Revisión estática independiente de los tres archivos acotados: sin hallazgos importantes; no sustituye pruebas ni recepción real.

## d) Comportamiento y pruebas
Sin DSN, vacía o inválida: solo notas locales, sin importar SDK, red ni observador online adicional. La pantalla de recuperación anterior sigue probada en navegador de escritorio a 320, 390 y 1440 px, incluido offline y conservación de IndexedDB.

Con configuración ficticia: el SDK real serializa un evento y fetch se intercepta antes de salir. Se comprueban filtrado final contra datos de Scope global contaminado, offline→online, reinicio, HTTP500/429, rechazo, fetch que no responde, almacenamiento bloqueado, 20 notas, segunda nota durante envío y ausencia de promesas rechazadas sin manejar. ID o flush=true por sí solos no marcan entrega.

**Recepción real en matca-erp: PENDIENTE.** No había DSN local de prueba proporcionada por Wilean. Según la alternativa del Issue, se deja para el primer despliegue autorizado en Vercel. Sin botones/errores temporales de prueba en la app final. No se certificó Android real ni cuota del proyecto Sentry.

## e) Nota permitida de ejemplo
~~~json
{"occurredAt":"2026-12-10T20:00:00.000Z","name":"TypeError","message":"Un dato no tuvo el formato esperado.","path":"/visit/:id","componentStack":"\n at VisitPage"}
~~~
Se envía esa misma nota saneada y metadatos técnicos mínimos del protocolo (ID, hora, nivel, SDK genérico). Nunca el mensaje original, JS stack, query, hash, nombres, montos, contactos o IDs comerciales.

## f) Privacidad, entrega y límites
Cliente BrowserClient/Scope privado, sin Sentry.init ni integraciones automáticas. SDK11 dataCollection exhaustivo desactivado, dos filtros que reconstruyen evento y envelope permitidos. Sin User, inferencia IP (infer_ip=never), breadcrumbs, request, contextos, sesiones, replay, logs, métricas o tracing. Petición sin cookies/referrer/keepalive. La conexión de red inevitablemente revela metadatos de transporte al destino; no se promete ocultar la IP a nivel de red.

sampleRate=1.0 para errores explícitamente; no rendimiento. No garantía de cuota ilimitada. Máximo20 notas como Paso5, metadatos de acuse también20 en matca-error-delivery-v1. Plazo2s por importación/hash/flush/petición, reintento espaciado30s al fallar. Guardado local primero, sin await comercial. HTTP2xx confirma aceptación del transporte, no prueba de aparición en el panel.

ID SHA256 truncado de la nota saneada evita cambiar identidad al reintentar. No prometer exactamente-una-vez ante pérdida de almacenamiento, dos pestañas o fallos ambiguos de red. No se borran notas al enviar. Las más antiguas se descartan al superar20, igual que antes; cierre de app/bloqueadores/cuotas o almacenamiento bloqueado pueden impedir entrega. El modo offline comercial permanece independiente.

Sin cambios a Sync, ventas, inventario, reportes, flujos empresariales, interfaz, migraciones, hooks o datos reales. No unión a main ni despliegue. Al finalizar: subir solo rama y detenerse para Frijol.

Referencias SDK11: https://docs.sentry.io/platforms/javascript/guides/react/configuration/options/ y https://docs.sentry.io/platforms/javascript/best-practices/shared-environments/
