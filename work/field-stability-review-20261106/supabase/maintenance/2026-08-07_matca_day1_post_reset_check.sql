/*
  MATCA ERP - Day 1 post-reset check

  Purpose:
  - Validate the expected state after the manual Day 1 reset.
  - Confirm protected tables still contain real data.
  - Confirm reset target tables are empty.

  Safety:
  - Diagnostic only.
  - No DELETE, UPDATE, TRUNCATE, DROP or permanent schema changes.
*/

begin;

create temp table matca_day1_post_reset_check (
  sort_order integer not null,
  schema_name text not null,
  table_name text not null,
  expected_state text not null,
  current_count bigint,
  status text not null,
  notes text
) on commit drop;

do $$
declare
  item record;
  row_count bigint;
  table_exists boolean;
begin
  for item in
    select *
    from (
      values
        (10, 'auth', 'users', 'CONSERVAR', 'Usuarios de autenticacion deben permanecer.'),
        (20, 'public', 'roles', 'CONSERVAR', 'Roles deben permanecer.'),
        (30, 'public', 'permissions', 'CONSERVAR', 'Permisos deben permanecer si la tabla existe.'),
        (40, 'public', 'user_profiles', 'CONSERVAR', 'Perfiles deben permanecer.'),
        (50, 'public', 'user_roles', 'CONSERVAR', 'Asignaciones de roles deben permanecer.'),
        (60, 'public', 'stores', 'CONSERVAR', 'Tiendas reales deben permanecer.'),
        (70, 'public', 'store_locations', 'CONSERVAR', 'Ubicaciones reales deben permanecer.'),
        (71, 'public', 'store_contacts', 'CONSERVAR', 'Contactos permanentes de tiendas deben permanecer si existen.'),
        (72, 'public', 'store_preferred_windows', 'CONSERVAR', 'Ventanas preferidas de tiendas deben permanecer si existen.'),
        (73, 'public', 'store_restrictions', 'CONSERVAR', 'Restricciones permanentes de tiendas deben permanecer si existen.'),
        (74, 'public', 'store_schedules', 'CONSERVAR', 'Horarios permanentes de tiendas deben permanecer si existen.'),
        (75, 'public', 'store_tasks', 'CONSERVAR', 'Tareas/configuracion permanente de tiendas deben permanecer si existen.'),

        (100, 'public', 'route_reception_items', 'LIMPIAR', 'Debe quedar en cero.'),
        (110, 'public', 'route_receptions', 'LIMPIAR', 'Debe quedar en cero.'),
        (120, 'public', 'route_closure_items', 'LIMPIAR', 'Debe quedar en cero.'),
        (130, 'public', 'route_closures', 'LIMPIAR', 'Debe quedar en cero.'),
        (132, 'public', 'printed_receipts', 'LIMPIAR', 'Debe quedar en cero.'),
        (140, 'public', 'payments', 'LIMPIAR', 'Debe quedar en cero.'),
        (142, 'public', 'receivable_movements', 'LIMPIAR', 'Debe quedar en cero.'),
        (144, 'public', 'accounts_receivable', 'LIMPIAR', 'Debe quedar en cero.'),
        (150, 'public', 'sale_items', 'LIMPIAR', 'Debe quedar en cero.'),
        (160, 'public', 'sales', 'LIMPIAR', 'Debe quedar en cero.'),
        (165, 'public', 'exchange_delivered_items', 'LIMPIAR', 'Debe quedar en cero.'),
        (166, 'public', 'exchange_received_items', 'LIMPIAR', 'Debe quedar en cero.'),
        (167, 'public', 'exchanges', 'LIMPIAR', 'Debe quedar en cero.'),
        (170, 'public', 'change_items', 'LIMPIAR', 'Debe quedar en cero.'),
        (180, 'public', 'change_headers', 'LIMPIAR', 'Debe quedar en cero.'),
        (185, 'public', 'commercial_document_items', 'LIMPIAR', 'Debe quedar en cero si existe.'),
        (186, 'public', 'commercial_documents', 'LIMPIAR', 'Debe quedar en cero si existe.'),
        (187, 'public', 'remission_items', 'LIMPIAR', 'Debe quedar en cero si existe.'),
        (188, 'public', 'remissions', 'LIMPIAR', 'Debe quedar en cero si existe.'),
        (189, 'public', 'receipt_items', 'LIMPIAR', 'Debe quedar en cero si existe.'),
        (190, 'public', 'receipts', 'LIMPIAR', 'Debe quedar en cero si existe.'),
        (195, 'public', 'inventory_adjustments', 'LIMPIAR', 'Debe quedar en cero.'),
        (196, 'public', 'inventory_movements', 'LIMPIAR', 'Debe quedar en cero.'),
        (197, 'public', 'raw_material_movements', 'LIMPIAR', 'Debe quedar en cero.'),
        (198, 'public', 'inventory_stock', 'LIMPIAR', 'Debe quedar en cero.'),
        (200, 'public', 'movements', 'LIMPIAR', 'Debe quedar en cero.'),
        (201, 'public', 'visit_photos', 'LIMPIAR', 'Debe quedar en cero.'),
        (202, 'public', 'visit_observations', 'LIMPIAR', 'Debe quedar en cero.'),
        (203, 'public', 'visit_gps_events', 'LIMPIAR', 'Debe quedar en cero.'),
        (204, 'public', 'seller_tracking_events', 'LIMPIAR', 'Debe quedar en cero.'),
        (205, 'public', 'store_task_completions', 'LIMPIAR', 'Debe quedar en cero.'),
        (210, 'public', 'visits', 'LIMPIAR', 'Debe quedar en cero.'),
        (212, 'public', 'seller_load_confirmations', 'LIMPIAR', 'Debe quedar en cero.'),
        (214, 'public', 'seller_load_differences', 'LIMPIAR', 'Debe quedar en cero.'),
        (220, 'public', 'seller_load_items', 'LIMPIAR', 'Debe quedar en cero.'),
        (230, 'public', 'seller_loads', 'LIMPIAR', 'Debe quedar en cero.'),
        (232, 'public', 'suggested_order_items', 'LIMPIAR', 'Debe quedar en cero.'),
        (234, 'public', 'suggested_orders', 'LIMPIAR', 'Debe quedar en cero.'),
        (236, 'public', 'demand_forecasts', 'LIMPIAR', 'Debe quedar en cero.'),
        (240, 'public', 'route_load_proposal_items', 'LIMPIAR', 'Debe quedar en cero.'),
        (250, 'public', 'route_load_proposals', 'LIMPIAR', 'Debe quedar en cero.'),
        (252, 'public', 'production_order_inputs', 'LIMPIAR', 'Debe quedar en cero.'),
        (254, 'public', 'production_order_outputs', 'LIMPIAR', 'Debe quedar en cero.'),
        (260, 'public', 'smart_production_order_items', 'LIMPIAR', 'Debe quedar en cero.'),
        (270, 'public', 'smart_production_orders', 'LIMPIAR', 'Debe quedar en cero.'),
        (280, 'public', 'production_order_items', 'LIMPIAR', 'Debe quedar en cero si existe.'),
        (290, 'public', 'production_orders', 'LIMPIAR', 'Debe quedar en cero si existe.'),
        (300, 'public', 'purchase_order_items', 'LIMPIAR', 'Debe quedar en cero si existe.'),
        (310, 'public', 'purchase_orders', 'LIMPIAR', 'Debe quedar en cero si existe.'),
        (320, 'public', 'recipe_items', 'LIMPIAR', 'Debe quedar en cero si existe.'),
        (330, 'public', 'recipe_ingredients', 'LIMPIAR', 'Debe quedar en cero si existe.'),
        (340, 'public', 'recipes', 'LIMPIAR', 'Debe quedar en cero si existe.'),
        (342, 'public', 'load_plan_items', 'LIMPIAR', 'Debe quedar en cero.'),
        (350, 'public', 'load_plans', 'LIMPIAR', 'Debe quedar en cero.'),
        (352, 'public', 'route_plan_stops', 'LIMPIAR', 'Debe quedar en cero.'),
        (360, 'public', 'route_plans', 'LIMPIAR', 'Debe quedar en cero.'),
        (370, 'public', 'route_executions', 'LIMPIAR', 'Debe quedar en cero.'),
        (372, 'public', 'supervisor_sessions', 'LIMPIAR', 'Debe quedar en cero.'),
        (380, 'public', 'route_assignments', 'LIMPIAR', 'Debe quedar en cero.'),
        (390, 'public', 'route_stores', 'LIMPIAR', 'Debe quedar en cero.'),
        (400, 'public', 'routes', 'LIMPIAR', 'Debe quedar en cero.'),
        (410, 'public', 'product_prices', 'LIMPIAR', 'Debe quedar en cero.'),
        (412, 'public', 'product_barcodes', 'LIMPIAR', 'Debe quedar en cero.'),
        (414, 'public', 'prospect_photos', 'LIMPIAR', 'Debe quedar en cero.'),
        (416, 'public', 'prospect_visits', 'LIMPIAR', 'Debe quedar en cero.'),
        (418, 'public', 'prospect_conversion', 'LIMPIAR', 'Debe quedar en cero.'),
        (420, 'public', 'prospects', 'LIMPIAR', 'Debe quedar en cero.'),
        (430, 'public', 'products', 'LIMPIAR', 'Debe quedar en cero.')
    ) as source(sort_order, schema_name, table_name, expected_state, notes)
  loop
    table_exists := to_regclass(format('%I.%I', item.schema_name, item.table_name)) is not null;

    if not table_exists then
      insert into matca_day1_post_reset_check (
        sort_order,
        schema_name,
        table_name,
        expected_state,
        current_count,
        status,
        notes
      )
      values (
        item.sort_order,
        item.schema_name,
        item.table_name,
        item.expected_state,
        null,
        case when item.expected_state = 'CONSERVAR' then 'REVISAR' else 'NO_EXISTE' end,
        item.notes
      );
      continue;
    end if;

    execute format('select count(*) from %I.%I', item.schema_name, item.table_name)
      into row_count;

    insert into matca_day1_post_reset_check (
      sort_order,
      schema_name,
      table_name,
      expected_state,
      current_count,
      status,
      notes
    )
    values (
      item.sort_order,
      item.schema_name,
      item.table_name,
      item.expected_state,
      row_count,
      case
        when item.expected_state = 'CONSERVAR' and row_count > 0 then 'OK'
        when item.expected_state = 'LIMPIAR' and row_count = 0 then 'OK'
        else 'REVISAR'
      end,
      item.notes
    );
  end loop;
end $$;

select
  schema_name,
  table_name,
  expected_state,
  current_count,
  status,
  notes
from matca_day1_post_reset_check
order by sort_order;

rollback;
