/*
  MATCA ERP - Day 1 reset preview

  Purpose:
  - Audit the current row counts for tables involved in the operational reset.
  - Show the proposed action and expected count after the future reset.
  - Preserve real stores, store_locations, users, roles and security configuration.

  Safety:
  - This script does not execute DELETE, TRUNCATE, DROP or UPDATE.
  - It uses a transaction and rolls back at the end.
  - It only reports tables that exist in the connected database.
*/

begin;

create temp table matca_day1_reset_preview (
  sort_order integer not null,
  schema_name text not null,
  table_name text not null,
  category text not null,
  proposed_action text not null,
  current_count bigint,
  expected_after_reset text not null,
  notes text
) on commit drop;

do $$
declare
  item record;
  row_count bigint;
begin
  for item in
    select *
    from (
      values
        (10, 'auth', 'users', 'usuarios/configuracion', 'CONSERVAR', 'sin cambios', 'Usuarios de autenticacion protegidos.'),
        (20, 'public', 'roles', 'usuarios/configuracion', 'CONSERVAR', 'sin cambios', 'Roles protegidos.'),
        (30, 'public', 'permissions', 'usuarios/configuracion', 'CONSERVAR', 'sin cambios', 'Permisos protegidos si existen.'),
        (40, 'public', 'user_profiles', 'usuarios/configuracion', 'CONSERVAR', 'sin cambios', 'Perfiles protegidos.'),
        (50, 'public', 'user_roles', 'usuarios/configuracion', 'CONSERVAR', 'sin cambios', 'Asignacion de roles protegida.'),
        (60, 'public', 'stores', 'tiendas', 'CONSERVAR', 'sin cambios', 'Tiendas reales protegidas.'),
        (70, 'public', 'store_locations', 'tiendas', 'CONSERVAR', 'sin cambios', 'Ubicaciones reales de tiendas protegidas.'),
        (71, 'public', 'store_contacts', 'tiendas', 'CONSERVAR', 'sin cambios', 'Contactos permanentes de tiendas reales.'),
        (72, 'public', 'store_preferred_windows', 'tiendas', 'CONSERVAR', 'sin cambios', 'Ventanas preferidas permanentes de tiendas reales.'),
        (73, 'public', 'store_restrictions', 'tiendas', 'CONSERVAR', 'sin cambios', 'Restricciones permanentes de tiendas reales.'),
        (74, 'public', 'store_schedules', 'tiendas', 'CONSERVAR', 'sin cambios', 'Horarios permanentes de tiendas reales.'),
        (75, 'public', 'store_tasks', 'tiendas', 'CONSERVAR', 'sin cambios', 'Tareas/configuracion permanente de tiendas reales.'),

        (100, 'public', 'route_reception_items', 'recepciones', 'LIMPIAR', '0', 'Detalle de recepciones de cierre.'),
        (110, 'public', 'route_receptions', 'recepciones', 'LIMPIAR', '0', 'Recepciones de cierre.'),
        (120, 'public', 'route_closure_items', 'cierres', 'LIMPIAR', '0', 'Detalle de cierres.'),
        (130, 'public', 'route_closures', 'cierres', 'LIMPIAR', '0', 'Cierres operativos y diarios.'),
        (132, 'public', 'printed_receipts', 'documentos', 'LIMPIAR', '0', 'Recibos impresos operativos de prueba.'),
        (140, 'public', 'payments', 'cobros', 'LIMPIAR', '0', 'Cobros de prueba.'),
        (142, 'public', 'receivable_movements', 'cobros', 'LIMPIAR', '0', 'Movimientos de cuentas por cobrar de prueba.'),
        (144, 'public', 'accounts_receivable', 'cobros', 'LIMPIAR', '0', 'Cuentas por cobrar de prueba.'),
        (150, 'public', 'sale_items', 'ventas', 'LIMPIAR', '0', 'Partidas de venta.'),
        (160, 'public', 'sales', 'ventas', 'LIMPIAR', '0', 'Ventas de prueba.'),
        (165, 'public', 'exchange_delivered_items', 'cambios', 'LIMPIAR', '0', 'Productos entregados en cambios de prueba.'),
        (166, 'public', 'exchange_received_items', 'cambios', 'LIMPIAR', '0', 'Productos recibidos en cambios de prueba.'),
        (167, 'public', 'exchanges', 'cambios', 'LIMPIAR', '0', 'Cambios operativos de prueba.'),
        (170, 'public', 'change_items', 'cambios', 'LIMPIAR', '0', 'Partidas de cambios.'),
        (180, 'public', 'change_headers', 'cambios', 'LIMPIAR', '0', 'Cabeceras de cambios.'),
        (185, 'public', 'commercial_document_items', 'documentos', 'LIMPIAR', '0', 'Detalle de documentos comerciales si existe.'),
        (186, 'public', 'commercial_documents', 'documentos', 'LIMPIAR', '0', 'Documentos comerciales si existen.'),
        (187, 'public', 'remission_items', 'documentos', 'LIMPIAR', '0', 'Detalle de remisiones si existe.'),
        (188, 'public', 'remissions', 'documentos', 'LIMPIAR', '0', 'Remisiones si existen.'),
        (189, 'public', 'receipt_items', 'documentos', 'LIMPIAR', '0', 'Detalle de recibos si existe.'),
        (190, 'public', 'receipts', 'documentos', 'LIMPIAR', '0', 'Recibos si existen.'),
        (195, 'public', 'inventory_adjustments', 'inventario', 'LIMPIAR', '0', 'Ajustes de inventario de prueba.'),
        (196, 'public', 'inventory_movements', 'inventario', 'LIMPIAR', '0', 'Movimientos de inventario de prueba.'),
        (197, 'public', 'raw_material_movements', 'inventario', 'LIMPIAR', '0', 'Movimientos de materias primas de prueba.'),
        (198, 'public', 'inventory_stock', 'inventario', 'LIMPIAR', '0', 'Existencias de inventario de prueba.'),
        (200, 'public', 'movements', 'inventario', 'LIMPIAR', '0', 'Movimientos/kardex operativo.'),
        (201, 'public', 'visit_photos', 'operacion vendedor', 'LIMPIAR', '0', 'Fotografias de visitas de prueba.'),
        (202, 'public', 'visit_observations', 'operacion vendedor', 'LIMPIAR', '0', 'Observaciones de visitas de prueba.'),
        (203, 'public', 'visit_gps_events', 'operacion vendedor', 'LIMPIAR', '0', 'Eventos GPS de visitas de prueba.'),
        (204, 'public', 'seller_tracking_events', 'operacion vendedor', 'LIMPIAR', '0', 'Tracking operativo de vendedores de prueba.'),
        (205, 'public', 'store_task_completions', 'operacion vendedor', 'LIMPIAR', '0', 'Ejecucion/historial de tareas de tienda de prueba.'),
        (210, 'public', 'visits', 'operacion vendedor', 'LIMPIAR', '0', 'Visitas de prueba.'),
        (212, 'public', 'seller_load_confirmations', 'cargas', 'LIMPIAR', '0', 'Confirmaciones de cargas de prueba.'),
        (214, 'public', 'seller_load_differences', 'cargas', 'LIMPIAR', '0', 'Diferencias de cargas de prueba.'),
        (220, 'public', 'seller_load_items', 'cargas', 'LIMPIAR', '0', 'Detalle de cargas.'),
        (230, 'public', 'seller_loads', 'cargas', 'LIMPIAR', '0', 'Cargas de vendedor.'),
        (232, 'public', 'suggested_order_items', 'planeacion', 'LIMPIAR', '0', 'Detalle de ordenes sugeridas de prueba.'),
        (234, 'public', 'suggested_orders', 'planeacion', 'LIMPIAR', '0', 'Ordenes sugeridas de prueba.'),
        (236, 'public', 'demand_forecasts', 'planeacion', 'LIMPIAR', '0', 'Pronosticos de demanda de prueba.'),
        (240, 'public', 'route_load_proposal_items', 'planeacion', 'LIMPIAR', '0', 'Detalle de propuestas de carga.'),
        (250, 'public', 'route_load_proposals', 'planeacion', 'LIMPIAR', '0', 'Propuestas de carga.'),
        (252, 'public', 'production_order_inputs', 'produccion', 'LIMPIAR', '0', 'Insumos de ordenes de produccion de prueba.'),
        (254, 'public', 'production_order_outputs', 'produccion', 'LIMPIAR', '0', 'Salidas de ordenes de produccion de prueba.'),
        (260, 'public', 'smart_production_order_items', 'produccion', 'LIMPIAR', '0', 'Detalle de ordenes inteligentes.'),
        (270, 'public', 'smart_production_orders', 'produccion', 'LIMPIAR', '0', 'Ordenes inteligentes de produccion.'),
        (280, 'public', 'production_order_items', 'produccion', 'LIMPIAR', '0', 'Detalle de ordenes de produccion si existe.'),
        (290, 'public', 'production_orders', 'produccion', 'LIMPIAR', '0', 'Ordenes de produccion si existen.'),
        (300, 'public', 'purchase_order_items', 'compras', 'LIMPIAR', '0', 'Detalle de compras si existe.'),
        (310, 'public', 'purchase_orders', 'compras', 'LIMPIAR', '0', 'Compras si existen.'),
        (320, 'public', 'recipe_items', 'recetas', 'LIMPIAR', '0', 'Detalle de recetas si existe.'),
        (330, 'public', 'recipe_ingredients', 'recetas', 'LIMPIAR', '0', 'Ingredientes de recetas si existen.'),
        (340, 'public', 'recipes', 'recetas', 'LIMPIAR', '0', 'Recetas de prueba si existen.'),
        (342, 'public', 'load_plan_items', 'cargas', 'LIMPIAR', '0', 'Detalle de planes de carga de prueba.'),
        (350, 'public', 'load_plans', 'cargas', 'LIMPIAR', '0', 'Planes de carga si existen.'),
        (352, 'public', 'route_plan_stops', 'rutas', 'LIMPIAR', '0', 'Paradas de planes de ruta de prueba.'),
        (360, 'public', 'route_plans', 'rutas', 'LIMPIAR', '0', 'Planes de ruta si existen.'),
        (370, 'public', 'route_executions', 'rutas', 'LIMPIAR', '0', 'Ejecuciones de ruta.'),
        (372, 'public', 'supervisor_sessions', 'rutas', 'LIMPIAR', '0', 'Sesiones operativas de supervisor de prueba.'),
        (380, 'public', 'route_assignments', 'rutas', 'LIMPIAR', '0', 'Asignaciones de ruta.'),
        (390, 'public', 'route_stores', 'rutas', 'LIMPIAR', '0', 'Relacion ruta-tienda, sin borrar tiendas.'),
        (400, 'public', 'routes', 'rutas', 'LIMPIAR', '0', 'Rutas actuales de prueba.'),
        (410, 'public', 'product_prices', 'catalogos/productos', 'LIMPIAR', '0', 'Precios asociados a productos de prueba.'),
        (412, 'public', 'product_barcodes', 'catalogos/productos', 'LIMPIAR', '0', 'Codigos de barras asociados a productos de prueba.'),
        (414, 'public', 'prospect_photos', 'prospectos', 'LIMPIAR', '0', 'Fotos de prospectos de prueba.'),
        (416, 'public', 'prospect_visits', 'prospectos', 'LIMPIAR', '0', 'Visitas de prospectos de prueba.'),
        (418, 'public', 'prospect_conversion', 'prospectos', 'LIMPIAR', '0', 'Conversiones de prospectos de prueba.'),
        (420, 'public', 'prospects', 'prospectos', 'LIMPIAR', '0', 'Prospectos de prueba.'),
        (430, 'public', 'products', 'catalogos maestros', 'LIMPIAR', '0', 'Productos actuales de prueba.')
    ) as source(sort_order, schema_name, table_name, category, proposed_action, expected_after_reset, notes)
  loop
    if to_regclass(format('%I.%I', item.schema_name, item.table_name)) is not null then
      execute format('select count(*) from %I.%I', item.schema_name, item.table_name)
        into row_count;

      insert into matca_day1_reset_preview (
        sort_order,
        schema_name,
        table_name,
        category,
        proposed_action,
        current_count,
        expected_after_reset,
        notes
      )
      values (
        item.sort_order,
        item.schema_name,
        item.table_name,
        item.category,
        item.proposed_action,
        row_count,
        item.expected_after_reset,
        item.notes
      );
    end if;
  end loop;
end $$;

select
  schema_name,
  table_name,
  category,
  current_count,
  proposed_action,
  expected_after_reset,
  notes
from matca_day1_reset_preview
order by sort_order;

rollback;
