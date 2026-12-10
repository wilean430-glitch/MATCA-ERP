# Issue #18 — chismoso local conectado a Sentry, Fase B

Base confirmada: main a07eb523108764717ac71a3c7761b8fdcab4ac43, idéntica a la exigida por el Issue. Rama feat/sentry-monitoring-20261210. Condición previa cumplida por la última confirmación de Frijol: issuecomment-7598509754 (corrige expresamente la anterior). DSN real nunca leída, escrita ni solicitada; solo se referencia VITE_SENTRY_DSN.

## Diseño y archivos antes de implementar
- package.json/package-lock.json: solo @sentry/react directo, fijado a 11.26.0. Sin otras dependencias directas.
- src/lib/errors/reportError.ts: conservar la única entrada y el saneamiento local; exponer al adaptador lectura/saneamiento de las mismas notas. Tras guardar, programar envío sin esperar; recuperar pendientes al arrancar/volver la conexión desde su instalación ya existente.
- src/lib/errors/sentryDelivery.ts: cliente BrowserClient/Scope privado, sin Sentry.init ni integraciones automáticas. Importación diferida si hay DSN y notas pendientes. Plazo de 2 s por paso/red; reintento espaciado, cola acotada a 20. Metadatos locales de confirmación separados y acotados, sin cambiar ni borrar las notas.
- Enviar únicamente una copia saneada de la nota. beforeSend y un filtro final del envelope reconstruyen campos permitidos, eliminando usuario/IP/request/breadcrumbs/contextos/adjuntos/trazas. Configuración dataCollection exhaustiva a false (SDK 11), infer_ip=never; no sesiones, replay, profiling o rendimiento. Petición sin cookies/referrer, con AbortController y plazo independiente por si abortar no resuelve.
- Identificador de evento determinista del hash de la nota, para reintentar con el mismo ID. Marcar entregado solo tras respuesta HTTP 2xx; el ID de captureEvent o flush=true no prueban recepción. No prometer exactamente una entrega ante fallos de almacenamiento/red.
- sampleRate=1.0 para errores, explícito: no perder los pocos fallos de esta app privada. Sin tracing/logs/métricas; buffer y notas limitados; backoff al fallar/429. No es una promesa de cuota ilimitada.
- scripts/test-sentry-delivery.cjs: SDK real con destino ficticio construido solo en memoria y fetch interceptado; no usa DSN real ni llega a Sentry. Probar sin DSN, privacidad, red caída/timeout/HTTP no 2xx, retorno de conexión, reinicio, confirmación y límites. Actualizar la prueba local anterior para permitir únicamente el adaptador, sin rebajar privacidad ni aislamiento de negocio.
- Manifiestos de pruebas: añadir suite crítica. vercel.json: desactivar únicamente despliegue de la nueva rama para cumplir no-despliegue. Sin interfaz nueva ni cambios a main, rutas, ventas, inventario, reportes, Sync, Supabase, hook o .env.

## Secuencia
1. Prueba roja antes de implementar el adaptador.
2. Implementación mínima y pruebas dirigidas verdes, manteniendo las pruebas previas del registro/respaldo sin DSN.
3. Revisión de privacidad/carreras y pruebas completas. Build + test:sync antes de cada commit/push; lint y verify. Conservar fallos y distinguirlos de resultados aprobados.
4. Subir solo esta rama y reportar en Issue #18 en el orden solicitado. No abrir/unir main ni desplegar. Recepción real en Sentry queda para publicación autorizada porque no hay DSN local de prueba disponible; nunca buscar .env ni pedir claves.

## Límites
Solo diagnóstico, sin alterar resultados comerciales ni colas de Sync. La red del navegador revela metadatos de transporte inevitables al destino; no enviar User/IP explícitos ni inferirlos en el evento. Bloqueadores, cierre de app, cuotas o almacenamiento bloqueado pueden impedir entrega; la nota local se conserva mientras esté disponible. Máximo 20 notas implica descarte de las más antiguas conforme a Fase A. No afirmar recepción en el proyecto real usando una prueba interceptada.
