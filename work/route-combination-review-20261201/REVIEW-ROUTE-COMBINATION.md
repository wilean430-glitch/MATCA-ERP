# Revisión local: combinar rutas por un día

Estado: implementado en esta copia; no publicado; no se aplicó el SQL a Supabase.

## Cómo revisarlo

Ejecutar `node scripts/review-route-combinations.mjs` desde esta carpeta y abrir
http://127.0.0.1:4470/rutas/combinar?qa_role=admin

La franja superior identifica los datos de ejemplo. El servidor escucha únicamente
en esta computadora y usa PostgreSQL en memoria; las operaciones de esta revisión
no consultan ni modifican Supabase. Los enlaces superiores cambian entre administración,
Cicero y otro prospectista. Las visitas terminadas se simulan expresamente.

1. Elegir prospectista, fecha, dos rutas y sus fechas originales; revisar pendientes.
2. Excluir una parada si hace falta y confirmar la combinación.
3. Cambiar a Cicero, iniciar, terminar una visita y elegir otra fuera del orden.
4. Simular cerrar y abrir: se conserva el avance. Volver al panel para compararlo.

En la aplicación el acceso está en Rutas → Combinar por un día. El prospectista
lo recibe en Ruta y Mi día. Monitoreo presenta la combinación y el avance. Se
conservan el mapa y la optimización existentes; el simulador local concentra la
revisión en la combinación y su avance, sin consumir un servicio de calles.

## Reglas

- Administración/supervisión prepara; solo el prospectista elegido inicia.
- Dos a ocho rutas del mismo operador; una combinación por persona y fecha.
- La fecha original respeta el día de la ruta y determina semanales/quincenales.
- Incluye los prospectos propios que correspondían a esas fechas, sin convertirlos
  en tiendas permanentes ni cambiar sus calendarios.
- Tiendas repetidas aparecen una vez. Se excluyen las atendidas en el ciclo semanal
  de origen correspondiente; cerradas/ausentes pueden reintentarse.
- La revisión se comprueba otra vez al confirmar; si cambió, se pide actualizar.
- Inicio con conexión, jornada y ejecución atómicas; reintentos con identificador
  estable. Continuación con copia confirmada sin señal. La fecha y cuenta limitan la copia.
- Cancelación antes del inicio; después de iniciar no se borra ni reinicia el progreso.
- Al terminar la fecha, no reemplaza las rutas del siguiente día. Conserva historial
  y pendientes para decidir otra reprogramación.
- No se cierra automáticamente una jornada anterior ni se autoriza una segunda
  jornada por el mero hecho de combinar rutas.

## Datos y parche preparado

`supabase/patches/route_combinations_review.sql` prepara tablas privadas de planes,
recibos de reintentos y auditoría, y funciones con validación de identidad/operador.
Compone los lectores de calendario y permisos existentes; no sustituye calendarios
permanentes. Al iniciar crea una jornada y una ejecución reales, vinculadas al plan.
No escribe rutas permanentes, asignaciones, tiendas, ventas, cobros o inventario.

No se ejecutó contra Supabase. Su aplicación y publicación necesitan aprobación
posterior. Esta copia también conserva el trabajo anterior de Planeación/Producción;
no debe publicarse indiscriminadamente como si solo contuviera esta funcionalidad.

## Verificación

- `npm run typecheck` y `npm run build`.
- `node scripts/test-combination-db.cjs`: calendario real local, quincenales/pruebas,
  duplicados, visitas ya realizadas, revisión caducada, permisos/operador,
  dos prospectistas, inicio/reintento/cancelación, expiración e historial, sin
  asignaciones permanentes ni movimientos de ventas/inventario.
- `node scripts/test-combination-client.cjs`: caché por fecha y cuenta, revocación
  de permisos, lectura tardía tras cancelación, reintento estable, proyección
  de Monitoreo con mapa/avance y numeración consecutiva.
- `node scripts/test-combination-browser.mjs`: componentes reales, base local,
  ancho móvil 390 px, inicio atómico/caché real, elección fuera del orden,
  reapertura y consulta sin conexión de datos confirmados, aislamiento entre personas.

La prueba del navegador usa un contenedor local de revisión. No equivale a una
prueba de jornada completa en Android ni a aplicar el parche en la base alojada.
El build conserva el aviso de tamaño de paquetes; no es un fallo de compilación.

`outputs-route-combination-review/scope-audit.json` enumera los archivos fuente
modificados frente a la copia anterior. No se cambiaron los módulos de GPS,
ventas, pagos, inventario, Liquidaciones ni Producción; VisitPage solo amplía el
destino de regreso permitido a `/ruta`.
