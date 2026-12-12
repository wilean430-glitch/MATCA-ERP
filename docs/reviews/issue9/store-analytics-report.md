# Issue9 — cuentas e historial de Tiendas

Base main:57a5edfda5483e4b46966b759018560278bda62d. Rama:fix/corregir-storeanalytics-20261209. Un solo arreglo funcional: corregir y alimentar las métricas de Tiendas. Sin cambios a Reportes, ventas, inventario, Supabase, secretos o procesos; no merge ni despliegue.

## Diagnóstico
StoresPage.loadStores sustituía todo el historial por arrays vacíos (antes208 y212) y la tarjeta volvía a fabricar un cálculo vacío (antes706). El filtro usaba store.experience mientras la insignia usaba otro cálculo; productos favoritos eran los tres primeros del catálogo. El score era ticket dividido entre1500, sin medir fechas. Promedios dividían entre visitas o entradas de cualquier tipo y las devoluciones podían reducir el valor sin reducir el conteo. Fechas de actualización administrativa podían parecer visitas nuevas; nunca visitada equivalía a0 días.

## Cálculos corregidos (líneas en storeAnalytics.ts)
| Tema | Antes | Después |
|---|---:|---:|
| Clasificación y población | 62 | 78 |
| Monto normalizado | 100 | 62 |
| Total vendido | 100 | 91 |
| Promedio por compra | 102 | 93 |
| Alias del promedio | 114 | 116 |
| Última venta | 103 | 103 |
| Visitas y fechas | 83 | 94 |
| Sin visita | 107 | 104 |
| Favoritos | 109 | 105 |

- Clasificación por última compra positiva y vigente con fecha válida. Umbrales explícitos: Excelente≤14 días, Buena≤30, Regular≤60, Baja si anterior o sin fecha de compra válida. Días calendario de México; primera ventana cubre frecuencia quincenal. Se elimina1500; no es clasificación por monto. Regla visible a Frijol para revisión.
- Total/promedio/clasificación usan la misma población: compras positivas, no devoluciones ni ceros; se excluyen borradores/canceladas/eliminadas/sustituidas. No se modifica ninguna fila. Monto total→amount→total_amount→total_price→subtotal, acepta números finitos o cadenas numéricas,0 detiene el fallback. Suma en centavos.
- averageTicket divide entre compras. averagePurchase es alias compatible del mismo valor; UI muestra únicamente Promedio por compra (StoresPage:800).
- lastSaleDate solo compras; prioridad sold_at real antes de alias/created_at, fechas inválidas/futuras no generan recencia falsa.
- Favoritos por suma de piezas positivas de detalles de compras vigentes; catálogo solo da el nombre. Sin cantidades no se inventan favoritos.
- daysWithoutVisit=null cuando no hay visita registrada, con advertencia;0 significa hoy. Última visita usa llegada/fecha de visita y no updated_at administrativo.
- Revisión encontró cancelación/cierre administrativo sin llegada que podía contar como visita. Caso rojo1≠0, corregido exigiendo evidencia de llegada en esos caminos. Cierres normales antiguos conservan created_at como compatibilidad si no hay otra fecha.

## Contrato de visitas encontrado (sin consultar datos reales)
VisitPage.mergeProjectedVisit escribe cerrada para FINALIZADA; los otros estados son en_curso y reenviada_al_final. mapLegacyVisitStatus acepta cerrada/completada/FINALIZADA. visitLifecycle.visitIsFinished reconoce cerrada,completada,finalizada,closed,completed,cancelada, domain_state FINALIZADA y administrative_closed_at. Analytics ahora sigue esos terminales, con la precaución de llegada indicada para canceladas/cierres administrativos. No se cambió el ciclo de visitas.

## Datos reales conectados, sin refactorización grande
StoresPage:210 lee por lotes de100 IDs y readRemotePages de500 filas, con orden estable e identidad/solicitud vigentes. Tablas: sales(total,sold_at,status), visits(status,domain_state,arrival_at), sale_items(quantity,product_id) solo de compras válidas, products(id,name) solo para esos detalles. IDs de tiendas proceden de la consulta ya limitada por ownerScope; sales se limita además por seller_operator_id y visits por operator_id. RLS sigue siendo la autoridad, sin ampliar permisos. Agrupación por tienda con mapas, sin consulta por tarjeta.

El filtro y la única insignia usan analytics.classification. Nunca se sustituye una lectura fallida por ventas0: se conserva el error visible y no se presenta una ficha nueva con estadísticas vacías. Las guardas impiden publicar resultados de una identidad/alcance anterior. No se usa el archivo de Reportes ni su API. Sin migración o cambio de modelo. Ventas locales aún no sincronizadas no forman parte de este historial del servidor.

## Verificación ficticia temporal
No había harness existente para storeAnalytics (búsqueda en scripts). Conforme al Issue, comprobaciones temporales en outputs/issue9, ignoradas y no incluidas en el commit; se conservan en disco, sin borrar archivos del usuario.
- check-analytics.cjs:18 casos. Primero17 fallaron en la versión anterior; tras corregir pasaron17; la revisión añadió un caso rojo, luego18/18 verdes. Cubre cada cálculo, límites14/30/60, alias de montos/0/no finitos, estado de ventas, centavos, ranking, nunca visitada/advertencia, estados reales, fechas de llegada vs actualización, cambio de día de México, última compra y cierre sin llegada.
- check-store-loading.cjs:ejecuta el cuerpo real de loadStores con Supabase en memoria, sin red, y la función real de métricas:5/5. Cubre101 tiendas por lotes, venta de otro operador excluida, detalle solo de compra vigente, total por tienda, errores de historial/visitas/detalle/catálogo, cambio de identidad y más de500 ventas paginadas. La versión anterior reprodujo0≠280.
- browser-check.mjs:StoresPage real compilado con consultas ficticias y bloqueo total de red externa:390px y1440px, filtro calculado, compra280 con2 visitas sigue promediando280, favorito correcto, una clasificación/un promedio, días0 y error visible sin ceros falsos.3/3 aprobados. Capturas locales:outputs/issue9/tiendas-390.png y tiendas-1440.png; no certifican teléfono físico.
- Dos fallos del propio arnés de navegador quedaron registrados: timeout al no aplicar mocks por alias Vite; luego timeout buscando el promedio dentro del encabezado en vez de la tarjeta completa. Se corrigió el arnés (no se amplió el tiempo ni ocultó el fallo) y pasó. Son pruebas de fixture, no una prueba de Supabase real.
- Revisión independiente acotada: una observación sobre cierre sin llegada, reproducida y corregida; el revisor confirmó después que quedó atendida en las líneas94–101, sin ejecutar pruebas por su cuenta.

## Portero requerido
Ejecución final completada, en este orden: npm run build (exit0, incluye TypeScript), npm run test:sync (119 suites aprobadas,0 fallidas,sourceUnchanged=true) y npm run lint (exit0). Build conserva advertencia de chunks>500kB, sin cambiar el umbral ni ocultarla. Evidencias locales:outputs/issue9/build-final.log,sync-final.log,lint-final.log. No se cambiaron scripts, manifiestos de pruebas ni hooks; no se añadieron dependencias. El hook repetirá build/Sync antes del push.

vercel.json añade solo la exclusión de esta rama para impedir despliegue al subirla. No publicación autorizada. La prueba real en el teléfono, después de merge autorizado, la hace Wilean: una tienda con compras recientes debe mostrar sus números, filtro e insignia correctos; nunca se probaron clientes reales desde la laptop.
