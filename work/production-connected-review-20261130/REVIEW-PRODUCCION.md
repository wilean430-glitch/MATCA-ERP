# Planeación y Órdenes de producción — revisión local

Estado: implementado en una copia aislada. No publicado. Parche SQL preparado y probado en PGlite; NO aplicado a Supabase alojado. No se cambiaron datos reales.

## Qué revisar

Abrir http://127.0.0.1:4466/planeacion?qa_role=admin. Los botones «Mi panel» y «Vista de Geidy» cambian únicamente la identidad de la demostración local.

1. Administración: elegir responsable/fecha, revisar las bolsas por botana, los kilos de su material principal y los insumos por bolsa. Enviar un pedido crea una sola lista compartida; todavía no mueve inventario.
2. Producción: abrir el pedido, iniciar una botana, registrar bolsas/insumos realmente utilizados y sobrante pesado. Revisar y confirmar. El botón principal del resultado es «Volver al pedido».
3. Extra: elegir otra botana revisada y material nuevo o un sobrante compatible. El alimento ya retirado no vuelve a descontarse de bodega; empaque e insumos nuevos sí se descuentan. La tanda original permanece terminada.
4. Administración: «Ver resultados → Corregir captura». Motivo obligatorio, vista del cambio neto y registro original conservado. No permite reducir ni reclasificar un sobrante que otra tanda ya usa o tiene reservado.
5. «Mis insumos» e «Mi historial» incluyen los nuevos pedidos. Fritura/Etiquetado y órdenes anteriores siguen disponibles. Sueldos y pagos conservan su implementación.

Los datos de ejemplo del servidor de revisión viven en memoria y se reinician al reiniciar el proceso. No son los saldos reales de Geidy, Cicero ni MATCA.

## Insumos y presentación

Los gramos se toman de `products.size_grams`. Si faltan, Administración debe confirmarlos en el pedido. Las recetas locales pueden sugerir cantidades, pero no se asume que materia prima cruda sea alimento ya frito. Cada pedido guarda la configuración revisada por botana. Solo el material marcado explícitamente como ya frito, sin sazonar y listo para embolsar genera sobrante reutilizable. No se inventa sobrante a partir del rendimiento teórico.

Se pueden habilitar botanas opcionales para extras sin agregarlas a la producción inicial. La familia papa/platanito y el material principal deben coincidir para reutilizar sobrantes; lo ya sazonado solo sirve para la misma botana.

## Datos y permisos

El parche `supabase/patches/production_connected_review.sql` añade cuatro tablas privadas con RLS, recibos de reintentos y funciones comprobadas por usuario/operador. Los movimientos usan la transacción existente `apply_warehouse_batch`. Las correcciones aplican únicamente diferencias. El pedido, la tanda, el movimiento y la revisión quedan enlazados.

Bloqueos transaccionales protegen el sobrante y la regla de una tarea activa por persona, incluso entre pedidos nuevos y antiguos. Una corrección que dejaría existencias negativas se revierte por completo. Los clientes no tienen acceso directo a las tablas privadas. Solo Administración corrige capturas; las personas de Producción consultan sus pedidos y registran sus resultados. Supervisión conserva el alcance de su operador y no obtiene importes de nómina.

La información anterior de Planeación se consulta desde el servidor y se combina con los pedidos locales sin duplicar identidades. Sus pendientes y los de las órdenes anteriores se descuentan de la nueva sugerencia. No se migran ni se vuelven a aplicar sus movimientos.

## Verificación

- `npm run build` (incluye TypeScript).
- `node scripts/test-connected-production-db.cjs`: PostgreSQL local; permisos, reintentos, reservas, movimiento atómico, escasez de empaque, correcciones, historial, cancelación y aislamiento por operador.
- `node scripts/test-connected-production-client.cjs`: cambio de sesión, reintentos estables, desconexión, respuesta perdida, compatibilidad y cálculo del cambio neto.
- `node scripts/test-connected-production-scope.cjs`: comparación de todo src/api/server contra la versión publicada; solo cuatro archivos existentes modificados y un módulo nuevo.
- `node scripts/test-connected-production-browser.mjs`: pantallas reales en celular y escritorio, creación/envío, resultado, extra, reapertura, corrección e historial. Se ejecuta contra el servidor de revisión recién iniciado.

Servidor local: `node scripts/review-connected-production.mjs`. Solo escucha en 127.0.0.1. Sustituye el cliente remoto por RPC contra PostgreSQL en memoria. No contiene ni necesita credenciales de producción.

## Pendiente de autorización

Después de la revisión del usuario: preparar la migración con la CLI, revisar el esquema del servidor, aplicar el parche de Supabase y desplegar. Esos pasos NO se han ejecutado ni están autorizados en esta etapa.
