# Issue 7: implementación candidata de inventario por camioneta

Estado: implementación candidata para revisión; migración nueva NO aplicada, cliente NO desplegado y PR13 sin unir. Sustituye la condición de parada del diagnóstico inicial tras autorización explícita de Wilean para preparar y probar el arreglo.

## Qué conserva

El vendedor vende sus piezas asignadas aunque products.current_stock sea cero. Las ventas directas del administrador siguen usando bodega. Los borradores no consumen ni reservan stock. El teléfono continúa funcionando offline con su validación local y conserva datos ante conflictos de sincronización.

## Contrato preparado

- Migración: 20261209060000_seller_stock_atomic_confirmation.sql. Archivo nuevo, sin reescribir migraciones instaladas y sin backfill de datos.
- commit_seller_sale_with_items recibe venta, productos, salidas de camioneta y versiones esperadas. Confirma todo o rechaza todo; devuelve cabecera, IDs de partidas e IDs/fechas de movimientos.
- El saldo del servidor se reconstruye a partir de cargas recibidas y movimientos del vendedor, respetando cortes de devolución y entradas legacy representadas dos veces. No usa current_quantity de una carga aislada como saldo general ni descuenta nuevamente bodega.
- Reutiliza el bloqueo por vendedor hashtextextended(seller,471) usado por los controles de cargas/liquidaciones/ajustes. El guard de movimientos impide nuevos descuentos sin saldo, también para clientes antiguos. Los metadatos y auditorías que no consumen camioneta conservan sus controles originales.
- Una venta antigua puede tener varias salidas por producto: se comprueba la suma exacta de las piezas de todo el paquete y el consumo acumulado, sin exigir artificialmente un solo renglón. Una salida ya enviada no se descuenta otra vez.
- La unicidad de IDs se comprueba como UUID en PostgreSQL, no como texto: cambiar mayúsculas/minúsculas no permite contar dos salidas y descontar una.
- Reintento exacto de IDs y contenido devuelve confirmación existente. Salida parcial histórica reconocida no se duplica. Contenido modificado/identidades cruzadas se conserva como conflicto, sin inventar mercancía.

## Cambio en Sync

Al cerrar offline una venta de camioneta se guarda una señal local seller_stock_confirmation_required. No se envía como columna remota. Cuando hay que confirmar ese stock, Sync junta todos los inventory_movement_ids de la venta y usa el contrato nuevo, sin confundirla con un reenvío de comprobantes.

Solo se marca seller_stock_confirmed_at y se reconocen las salidas cuando el servidor devuelve todos los IDs esperados y las intenciones locales siguen siendo las mismas. Una edición mientras llega la respuesta conserva el cambio local; un fallo de IndexedDB revierte el reconocimiento local completo y permite reintentar. Si falta el RPC, no hay fallback a escritura desprotegida y se conserva el paquete con un mensaje comprensible.

## Verificación y límites

La evidencia final de pruebas y CI se adjunta al PR y al Issue con cada ejecución real. La revisión completa inicial detectó tres fallos (dos fixtures de Sync que todavía simulaban el contrato anterior, y un fixture de jornada que mezclaba fechas a medianoche). Se conserva esa ejecución fallida; no se cuenta como aprobada. Las correcciones mantienen los controles de cierre/identidad y simulan que venta+stock se confirman juntos incluso cuando se pierde la respuesta. Hay pruebas PostgreSQL aisladas y de Sync con datos ficticios; las de Sync incluyen fallo real de transacción Dexie con fake-indexeddb. No se usarán datos de clientes ni se declarará aprobada una prueba que no se ejecutó.

PGlite ejecuta las peticiones de forma secuencial: no se presentará como una prueba real de dos sesiones simultáneas ni como una jornada Android. La exclusión del servidor requiere revisión de SQL/orden de bloqueos y comprobación posterior con PostgreSQL multisesión antes de certificar esa prueba específica.

## Orden de activación, solo con otra autorización

1. Revisar esta rama y el SQL candidato. El futuro paso de aplicar la migración requiere autorización expresa; no se hace en esta tarea.
2. Aplicar la migración revisada y comprobar el contrato/permisos antes de desplegar el cliente.
3. Publicar el cliente únicamente con autorización aparte. Si se invierte el orden, conserva las ventas locales pero avisa que falta habilitar el servidor; nunca usa una alternativa sin validación.
4. Comprobar en prueba controlada: saldo camioneta 1/bodega 0, intento de 2, reenvío y cliente antiguo. Después, revisión de campo sin afirmar estabilidad total por compilar.

Ningún resultado de esta rama afirma que el inventario histórico fue conciliado o modificado. Los conflictos previos continúan requiriendo revisión; no se borran para aparentar que no hay errores.

## Actualización con main — 9 diciembre, pendiente de nueva verificación
Autorización: comentario de Frijol/Wilean en PR #13, issuecomment-7568552061. Se incorpora main f7aff82 solo a la rama del PR. Los cuatro conflictos conservan ambos trabajos: quality-manifest y regression-suites unen todas las pruebas, test-migration-history mantiene la aserción equivalente sin borrar pendientes y vercel.json conserva todas las ramas sin despliegue. Sin rebase ni reescritura de historia.

Pruebas añadidas: test-seller-stock-concurrency.cjs usa PostgreSQL 17.6 real, dos conexiones, servidor efímero enlazado solo a 127.0.0.1 y datos ficticios. Conserva el directorio de prueba al parar, no borra archivos. No admite una URL de base externa. Comprueba última pieza, reintento simultáneo idéntico y vendedores separados con bodega cero. test-seller-stock-historical-compatibility.cjs instala juntos los contratos recientes de revisión y el guard candidato, y cierra visitas ficticias completas/con cobro ausente con huellas financieras intactas. El fixture de stock acepta un adaptador de BD de prueba sin cambiar su comportamiento por defecto.

Ambas pruebas se registran como críticas en el verificador y Sync. Para ejecutar en una copia nueva, preparar primero el runtime aislado: npm install --prefix outputs/pg-runtime --no-audit --no-fund embedded-postgres@17.6.0-beta.15 . CI hace ese paso antes de Sync. No se añaden dependencias de aplicación ni se leen .env. El paquete envoltorio tiene versión beta; el servidor comprobado es PostgreSQL 17.6, no PGlite. La prueba no valida todas las carreras posibles ni sustituye Android en campo.

Primera prueba real: tres casos aprobados en Windows/PostgreSQL 17.6. Compatibilidad histórica dirigida aprobada. Falta anotar verificador/build/Sync finales y CI sobre el nuevo head antes de quitar borrador. Revisión independiente intentada, pero el agente terminó por falta de créditos del espacio; NO se presenta como aprobada. Sin aplicar Supabase ni modificar SQL candidato, datos reales, main o despliegue.

Resultado final local de integración: npm run verify 130 aprobadas / 0 fallidas / 0 pendientes / 0 omitidas, 472519 ms, sourceUnchanged=true. Build aprobado. test:sync 117 suites aprobadas / 0 fallidas, sourceUnchanged=true. La primera ejecución de preparación se interrumpió al corregir el script que combinaba el JSON (array de suites); no se cuenta como verde. Se comprobó por aserción que todas las suites y su criticidad de ambas ramas permanecen presentes, así como todas las exclusiones Vercel. Los 6 archivos clave de recuperación coinciden exactamente con main y los 3 de lógica de stock coinciden exactamente con el head anterior del PR. git diff --check sin errores.

Activación futura: la versión 20261209060000 es anterior a las dos últimas instaladas por PR15/16. No renombrar ni reparar historial a ciegas. Después de autorización separada, usar directorio controlado con historial instalado y solo esta candidata, comparar dependencias actuales y revisar dry-run; si CLI requiere incluir una versión intermedia, confirmar que únicamente propone el archivo autorizado antes de usar --include-all. Nada de esto se ejecutó en esta integración. Android real sigue pendiente. GitHub CI y revisión de Frijol se reportan por separado; no se declaran aprobados antes de observar el resultado.
