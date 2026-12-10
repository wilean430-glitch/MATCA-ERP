# Issue #8 — recuperación de pantallas y diagnóstico local

Base: dc71d1d6833a70ceaeb270d094f9445b84e79076. Rama fix/errorboundary-20261209. Solo fase A, sin Sentry, cuentas, claves ni servicios externos.

## Comportamiento
ErrorBoundary de clase fuera de AppProviders/RouterProvider: respaldo en español, reintento manual que remonta el contenido, sin limpiar datos. El router ya intercepta los errores de las rutas, por eso se incorpora errorElement a sus entradas superiores: el mismo respaldo ofrece reintentar conservando pathname/query/hash/state o ir al inicio con navegación interna. No se cambia ninguna ruta, rol, guard de acceso ni operación comercial. El límite existente de descarga de pantallas deferredPage permanece intacto.

Si el error persiste, se mantiene el respaldo y espera otra acción; no hay reintento automático infinito. Errores de eventos/promesas se observan de manera pasiva, sin impedir el comportamiento del navegador ni convertir una operación fallida en aprobada.

## Nota privada y acotada
Nueva clave exclusiva matca-error-log-v1, máximo 20 notas (las más antiguas salen primero). reportError no importa repositorios, no usa red ni IndexedDB y no lee ventas/cobros/inventario. Cualquier fallo del almacenamiento o diagnóstico se contiene; no bloquea recuperación. No borra ninguna otra clave. En desarrollo imprime solo la nota ya sanitizada.

Por privacidad, NO se guarda el mensaje arbitrario aunque tenga menos de 500 caracteres: puede contener importes, clientes o credenciales. Se normaliza a una de las explicaciones técnicas conocidas (todas inferiores a ese límite). Nombre de error permitido o Error; rutas sin query/hash y con segmentos dinámicos sustituidos por :id; componentStack conserva solo nombres técnicos permitidos, hasta 12 marcos, sin archivos/URLs/argumentos. Las notas anteriores de esta clave se vuelven a sanear antes de conservarlas. JSON inválido/sobredimensionado se reemplaza solo dentro de la clave de diagnóstico.

Ejemplo ficticio exacto de estructura:
```json
{"occurredAt":"2026-12-09T00:00:00.000Z","name":"TypeError","message":"Un dato no tuvo el formato esperado.","path":"/visit/:id","componentStack":"\n at VisitPage\n at Componente"}
```

## Archivos y pruebas
- src/lib/errors/reportError.ts: nota sanitizada, cola acotada y observadores pasivos/idempotentes.
- src/app/ErrorBoundary.tsx: clase y respaldo autosuficiente compartido con botones MATCA.
- src/app/RouteErrorBoundary.tsx: adaptación del router y registro sin duplicación por efecto StrictMode.
- src/main.tsx y router.tsx: conexión, sin tocar procesos empresariales.
- scripts/test-error-reporting.cjs: privacidad con secretos ficticios, límite, JSON corrupto/grande, cuotas/lectura/almacenamiento bloqueados, entradas hostiles, SSR/producción y conexión principal.
- fixture/browser test: React/Router reales y una IndexedDB de prueba separada con venta/cobro/stock/cola ficticios; no usa Supabase y bloquea cualquier red externa.
- Manifiestos: prueba unitaria obligatoria en Sync y verificador; navegador en verificador completo.
- vercel.json: excepción expresa autorizada por Wilean en el chat; se agrega SOLO deploymentEnabled=false para fix/errorboundary-20261209.

## Evidencia dirigida y límites
Rojo: módulo de nota inexistente; navegador sin límites de recuperación no encuentra el respaldo. Verde dirigido: nota y siete casos de navegador (320/390/1440, proveedor, ruta, offline, almacenamiento bloqueado, observadores pasivos y objeto no-Error). Registros financieros y cola ficticios idénticos antes/después. No quedaron botones ni errores provocados en el producto: viven exclusivamente en el fixture de pruebas.

TypeScript detectó referencia posiblemente nula y se corrigió. Una aserción estática de la prueba confundió import.meta con importaciones; se corrigió para analizar declaraciones TypeScript, manteniendo la prohibición de dependencias/red en el logger. La inspección visual inicial usaba clases inexistentes card/btn; se corrigió con superficie autosuficiente y clases de botones reales, sin tocar estilos globales.

Revisión independiente estática: sin hallazgos Important/Critical en los archivos revisados; no ejecutó tests ni consultó datos. No se presenta como prueba de dispositivo. Pendiente anotar resultados finales reales de verify/build/Sync/lint y CI. La nota local no arregla errores de negocio, errores de importación antes de montar React ni recupera formularios nunca guardados. Los observadores no son un mecanismo de reintento comercial. Android real y monitoreo externo quedan fuera de esta entrega.

No se tocaron syncProcessor, módulos de ventas/inventario/reportes, migraciones, .env, dependencias, vite.config ni hook. Sin Supabase, ajustes reales, unión a main o despliegue. Cada actualización de evidencia se reportará en PR/Issue sin afirmar éxitos no ejecutados.

## Verificación final local ejecutada
- npm run verify: 132 aprobadas, 0 fallidas, 0 pendientes y 0 omitidas; 565582 ms; sourceUnchanged=true.
- npm run build: aprobado (TypeScript incluido), conserva aviso no bloqueante de chunks grandes.
- npm run test:sync: 118 suites aprobadas, 0 fallidas, sourceUnchanged=true.
- npm run lint: aprobado.
- Siete escenarios de navegador sobre los componentes reales con IndexedDB ficticia intacta, sin errores de ejecución no controlados ni red externa. Navegador de escritorio con vistas 320/390/1440; no se afirma Android físico.
- Bundle de producción comprobado sin texto/error/base de prueba nuevos ni cadena de consola DEV del logger. Captura real del fixture revisada: error-boundary-mobile.png.
- Revisión independiente estática sin hallazgos Important/Critical; no se presenta como ejecución de pruebas.
- Sin cambios de archivos de negocio/Sync/Supabase/env/dependencias. Vercel comparado: única nueva entrada autorizada de despliegue desactivado.

Se entrega en un commit del flujo indivisible respaldo+nota+conexión+regresiones: publicarlos parcialmente dejaría llamadas sin su protección o impediría validar la integración. El hook pre-push repite build+Sync, y sus resultados y CI se reportarán con el hash exacto en el Issue/PR. Esto no autoriza merge ni despliegue.
