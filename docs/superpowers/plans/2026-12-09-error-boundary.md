# Issue #8 — respaldo global y notas locales, fase A

Base confirmada: main dc71d1d6833a70ceaeb270d094f9445b84e79076. Rama fix/errorboundary-20261209. Autorización directa de Wilean para implementar/probar/abrir PR, sin main ni despliegue. Excepción expresa aprobada en chat: agregar exclusivamente esta rama a git.deploymentEnabled=false en vercel.json.

## Diseño aprobado por el alcance del Issue
Una clase ErrorBoundary fuera de proveedores/router atrapa errores de renderizado de proveedores y componentes. El router ya captura errores de rutas: necesita errorElement propio en sus entradas superiores para sustituir la pantalla técnica predeterminada. Ambos usan el mismo respaldo MATCA. Reintentar solo remonta/reintenta; no borra almacenamiento. Ir al inicio aparece solo dentro del router, donde puede navegar sin recargar. El límite de descargas existente deferredPage se conserva intacto.

reportError es único, tolerante a fallos y local. Solo fecha, nombre técnico permitido, mensaje normalizado, ruta sin parámetros/datos dinámicos y componentStack reducido a nombres técnicos permitidos. No se copian mensajes arbitrarios aunque midan menos de 500 caracteres: podrían contener clientes/importes/credenciales. Máximo 20 notas; almacenamiento inválido se descarta solo en la nueva clave de diagnóstico. DEV imprime exclusivamente nota sanitizada. Handlers error/unhandledrejection solo observan, no preventDefault ni cambios de flujo. Sin red, Dexie, acceso a ventas ni dependencias externas.

## Archivos
- src/lib/errors/reportError.ts: sanitización, cola local acotada y observadores globales opcionales.
- src/app/ErrorBoundary.tsx: clase y pantalla compartida en español, autosuficiente.
- src/app/RouteErrorBoundary.tsx: adaptador de error de ruta, reintento conservando URL/estado y navegación al inicio.
- src/main.tsx y src/app/router.tsx: conexión en el nivel correcto sin cambiar rutas/permisos.
- scripts/test-error-reporting.cjs y scripts/test-error-boundary-browser.mjs (+ fixture aislado): privacidad, límites, fallos de almacenamiento, recuperación real React/Router, offline y conservación de IndexedDB ficticia.
- scripts/regression-suites.json y scripts/quality-manifest.json: registrar controles obligatorios, sin bajar ninguno.
- vercel.json: única exclusión autorizada de la nueva rama, sin otro cambio.

## Pasos y evidencia
1. Escribir prueba de nota primero y comprobar rojo con módulo ausente.
2. Implementar nota sanitizada y observar verde; ampliar casos de privacidad/almacenamiento.
3. Fixture local compilado con componentes reales, sin Supabase/red externa ni botones de prueba en producto. Error de proveedor y de ruta, reintento, inicio, bucle de error persistente acotado a acciones manuales, almacenamiento inaccesible, offline y operaciones ficticias intactas.
4. Verificador completo, npm run build, npm run test:sync, npm run lint. Guardar resultados reales; antes de cada commit build y test:sync verdes.
5. Commit indivisible del respaldo+nota+conexión+regresiones; push con hook activo, PR para Frijol sin merge/despliegue. Verificar CI y ausencia de despliegues. Reportar en Issue #8; no cerrarlo.

## Límites
ErrorBoundary no evita errores de negocio ni recupera campos que nunca se guardaron; observadores globales no vuelven seguras operaciones fallidas. No afirma estabilidad completa ni Sentry instalado. La pantalla no hace llamadas de red ni borra datos; reintentar permite que el flujo normal de la app vuelva a montarse. Si un fallo persiste se mantiene el respaldo. No modificar datos de producción.
