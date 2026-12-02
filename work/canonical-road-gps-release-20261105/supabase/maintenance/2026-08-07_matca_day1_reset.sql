/*
  MATCA ERP - Day 1 operational reset

  DO NOT RUN WITHOUT:
  1. A verified production Supabase backup.
  2. Manual review of 2026-08-07_matca_day1_reset_preview.sql.
  3. Explicit authorization from MATCA.

  Purpose:
  - Remove operational/test data so MATCA can start real Day 1 history.
  - Preserve real stores, store_locations, auth users, profiles, roles, permissions,
    RLS, policies, infrastructure, code and migrations.

  Safety:
  - Uses BEGIN/COMMIT.
  - Uses controlled DELETE statements.
  - Does not use TRUNCATE, DROP or constraint disabling.
  - Aborts on defensive checks instead of guessing.
*/

begin;

create temp table matca_day1_reset_log (
  sort_order integer not null,
  schema_name text not null,
  table_name text not null,
  deleted_rows bigint,
  notes text
) on commit drop;

create temp table matca_day1_reset_targets (
  sort_order integer not null,
  schema_name text not null,
  table_name text not null,
  notes text
) on commit drop;

create temp table matca_day1_reset_preserved (
  schema_name text not null,
  table_name text not null,
  notes text
) on commit drop;

insert into matca_day1_reset_preserved(schema_name, table_name, notes)
values
  ('auth', 'users', 'Usuarios de autenticacion protegidos.'),
  ('public', 'roles', 'Roles protegidos.'),
  ('public', 'permissions', 'Permisos protegidos si existen.'),
  ('public', 'user_profiles', 'Perfiles protegidos.'),
  ('public', 'user_roles', 'Asignacion de roles protegida.'),
  ('public', 'stores', 'Tiendas reales protegidas.'),
  ('public', 'store_locations', 'Ubicaciones reales protegidas.'),
  ('public', 'store_contacts', 'Contactos permanentes de tiendas reales.'),
  ('public', 'store_preferred_windows', 'Ventanas preferidas permanentes de tiendas reales.'),
  ('public', 'store_restrictions', 'Restricciones permanentes de tiendas reales.'),
  ('public', 'store_schedules', 'Horarios permanentes de tiendas reales.'),
  ('public', 'store_tasks', 'Tareas/configuracion permanente de tiendas reales.');

insert into matca_day1_reset_targets(sort_order, schema_name, table_name, notes)
values
  (100, 'public', 'route_reception_items', 'Detalle de recepciones de cierre.'),
  (110, 'public', 'route_receptions', 'Recepciones de cierre.'),
  (120, 'public', 'route_closure_items', 'Detalle de cierres.'),
  (130, 'public', 'route_closures', 'Cierres operativos y diarios.'),
  (132, 'public', 'printed_receipts', 'Recibos impresos operativos de prueba.'),
  (140, 'public', 'payments', 'Cobros de prueba.'),
  (142, 'public', 'receivable_movements', 'Movimientos de cuentas por cobrar de prueba.'),
  (144, 'public', 'accounts_receivable', 'Cuentas por cobrar de prueba.'),
  (150, 'public', 'sale_items', 'Partidas de venta.'),
  (160, 'public', 'sales', 'Ventas de prueba.'),
  (165, 'public', 'exchange_delivered_items', 'Productos entregados en cambios de prueba.'),
  (166, 'public', 'exchange_received_items', 'Productos recibidos en cambios de prueba.'),
  (167, 'public', 'exchanges', 'Cambios operativos de prueba.'),
  (170, 'public', 'change_items', 'Partidas de cambios.'),
  (180, 'public', 'change_headers', 'Cabeceras de cambios.'),
  (185, 'public', 'commercial_document_items', 'Detalle de documentos comerciales si existe.'),
  (186, 'public', 'commercial_documents', 'Documentos comerciales si existen.'),
  (187, 'public', 'remission_items', 'Detalle de remisiones si existe.'),
  (188, 'public', 'remissions', 'Remisiones si existen.'),
  (189, 'public', 'receipt_items', 'Detalle de recibos si existe.'),
  (190, 'public', 'receipts', 'Recibos si existen.'),
  (195, 'public', 'inventory_adjustments', 'Ajustes de inventario de prueba.'),
  (196, 'public', 'inventory_movements', 'Movimientos de inventario de prueba.'),
  (197, 'public', 'raw_material_movements', 'Movimientos de materias primas de prueba.'),
  (198, 'public', 'inventory_stock', 'Existencias de inventario de prueba.'),
  (200, 'public', 'movements', 'Movimientos/kardex operativo.'),
  (201, 'public', 'visit_photos', 'Fotografias de visitas de prueba.'),
  (202, 'public', 'visit_observations', 'Observaciones de visitas de prueba.'),
  (203, 'public', 'visit_gps_events', 'Eventos GPS de visitas de prueba.'),
  (204, 'public', 'seller_tracking_events', 'Tracking operativo de vendedores de prueba.'),
  (205, 'public', 'store_task_completions', 'Ejecucion/historial de tareas de tienda de prueba.'),
  (210, 'public', 'visits', 'Visitas de prueba.'),
  (212, 'public', 'seller_load_confirmations', 'Confirmaciones de cargas de prueba.'),
  (214, 'public', 'seller_load_differences', 'Diferencias de cargas de prueba.'),
  (220, 'public', 'seller_load_items', 'Detalle de cargas.'),
  (230, 'public', 'seller_loads', 'Cargas de vendedor.'),
  (232, 'public', 'suggested_order_items', 'Detalle de ordenes sugeridas de prueba.'),
  (234, 'public', 'suggested_orders', 'Ordenes sugeridas de prueba.'),
  (236, 'public', 'demand_forecasts', 'Pronosticos de demanda de prueba.'),
  (240, 'public', 'route_load_proposal_items', 'Detalle de propuestas de carga.'),
  (250, 'public', 'route_load_proposals', 'Propuestas de carga.'),
  (252, 'public', 'production_order_inputs', 'Insumos de ordenes de produccion de prueba.'),
  (254, 'public', 'production_order_outputs', 'Salidas de ordenes de produccion de prueba.'),
  (260, 'public', 'smart_production_order_items', 'Detalle de ordenes inteligentes.'),
  (270, 'public', 'smart_production_orders', 'Ordenes inteligentes de produccion.'),
  (280, 'public', 'production_order_items', 'Detalle de ordenes de produccion si existe.'),
  (290, 'public', 'production_orders', 'Ordenes de produccion si existen.'),
  (300, 'public', 'purchase_order_items', 'Detalle de compras si existe.'),
  (310, 'public', 'purchase_orders', 'Compras si existen.'),
  (320, 'public', 'recipe_items', 'Detalle de recetas si existe.'),
  (330, 'public', 'recipe_ingredients', 'Ingredientes de recetas si existen.'),
  (340, 'public', 'recipes', 'Recetas de prueba si existen.'),
  (342, 'public', 'load_plan_items', 'Detalle de planes de carga de prueba.'),
  (350, 'public', 'load_plans', 'Planes de carga si existen.'),
  (352, 'public', 'route_plan_stops', 'Paradas de planes de ruta de prueba.'),
  (360, 'public', 'route_plans', 'Planes de ruta si existen.'),
  (370, 'public', 'route_executions', 'Ejecuciones de ruta.'),
  (372, 'public', 'supervisor_sessions', 'Sesiones operativas de supervisor de prueba.'),
  (380, 'public', 'route_assignments', 'Asignaciones de ruta.'),
  (390, 'public', 'route_stores', 'Relacion ruta-tienda; no elimina tiendas.'),
  (400, 'public', 'routes', 'Rutas actuales de prueba.'),
  (410, 'public', 'product_prices', 'Precios asociados a productos de prueba.'),
  (412, 'public', 'product_barcodes', 'Codigos de barras asociados a productos de prueba.'),
  (414, 'public', 'prospect_photos', 'Fotos de prospectos de prueba.'),
  (416, 'public', 'prospect_visits', 'Visitas de prospectos de prueba.'),
  (418, 'public', 'prospect_conversion', 'Conversiones de prospectos de prueba.'),
  (420, 'public', 'prospects', 'Prospectos de prueba.'),
  (430, 'public', 'products', 'Productos actuales de prueba.');

create or replace function pg_temp.matca_delete_if_exists(
  input_sort_order integer,
  input_schema_name text,
  input_table_name text,
  input_notes text
) returns bigint
language plpgsql
as $$
declare
  deleted_count bigint;
begin
  if to_regclass(format('%I.%I', input_schema_name, input_table_name)) is null then
    insert into matca_day1_reset_log(sort_order, schema_name, table_name, deleted_rows, notes)
    values (input_sort_order, input_schema_name, input_table_name, null, 'Tabla no existe; se omite. ' || input_notes);
    return null;
  end if;

  execute format('delete from %I.%I', input_schema_name, input_table_name);
  get diagnostics deleted_count = row_count;

  insert into matca_day1_reset_log(sort_order, schema_name, table_name, deleted_rows, notes)
  values (input_sort_order, input_schema_name, input_table_name, deleted_count, input_notes);

  return deleted_count;
end;
$$;

do $$
declare
  protected_count bigint;
  stores_route_id_count bigint;
  unexpected_dependency text;
  preserved_fk record;
  active_reference_count bigint;
begin
  if to_regclass('public.stores') is null then
    raise exception 'ABORTADO: public.stores no existe. No es seguro ejecutar el reset.';
  end if;

  execute 'select count(*) from public.stores' into protected_count;
  if protected_count = 0 then
    raise exception 'ABORTADO: public.stores esta vacia inesperadamente. Confirmar respaldo/esquema antes del reset.';
  end if;

  if to_regclass('public.products') is null then
    raise exception 'ABORTADO: public.products no existe. El reset esperaba limpiar productos de prueba.';
  end if;

  if to_regclass('auth.users') is null then
    raise exception 'ABORTADO: auth.users no existe. No es seguro continuar.';
  end if;

  if to_regclass('public.user_profiles') is null then
    raise exception 'ABORTADO: public.user_profiles no existe. No es seguro continuar.';
  end if;

  if to_regclass('public.roles') is null then
    raise exception 'ABORTADO: public.roles no existe. No es seguro continuar.';
  end if;

  if to_regclass('public.store_locations') is null then
    raise notice 'public.store_locations no existe; no hay ubicaciones separadas que preservar.';
  end if;

  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'stores'
      and column_name = 'route_id'
  ) then
    execute 'select count(*) from public.stores where route_id is not null' into stores_route_id_count;
    if stores_route_id_count > 0 then
      raise exception 'ABORTADO: public.stores.route_id contiene % valores. Borrar routes podria modificar tiendas reales.', stores_route_id_count;
    end if;
  end if;

  select format('%I.%I -> %I.%I', child_ns.nspname, child.relname, parent_ns.nspname, parent.relname)
  into unexpected_dependency
  from pg_constraint constraint_info
  join pg_class child on child.oid = constraint_info.conrelid
  join pg_namespace child_ns on child_ns.oid = child.relnamespace
  join pg_class parent on parent.oid = constraint_info.confrelid
  join pg_namespace parent_ns on parent_ns.oid = parent.relnamespace
  join matca_day1_reset_targets reset_parent
    on reset_parent.schema_name = parent_ns.nspname
   and reset_parent.table_name = parent.relname
  left join matca_day1_reset_targets reset_child
    on reset_child.schema_name = child_ns.nspname
   and reset_child.table_name = child.relname
  left join matca_day1_reset_preserved preserved_child
    on preserved_child.schema_name = child_ns.nspname
   and preserved_child.table_name = child.relname
  where constraint_info.contype = 'f'
    and reset_child.table_name is null
    and preserved_child.table_name is null
  limit 1;

  if unexpected_dependency is not null then
    raise exception 'ABORTADO: dependencia critica no contemplada: %', unexpected_dependency;
  end if;

  for preserved_fk in
    select
      child_ns.nspname as child_schema,
      child.relname as child_table,
      parent_ns.nspname as parent_schema,
      parent.relname as parent_table,
      constraint_info.conname as constraint_name,
      string_agg(format('%I is not null', child_att.attname), ' and ' order by child_key.ordinality) as active_predicate
    from pg_constraint constraint_info
    join pg_class child on child.oid = constraint_info.conrelid
    join pg_namespace child_ns on child_ns.oid = child.relnamespace
    join pg_class parent on parent.oid = constraint_info.confrelid
    join pg_namespace parent_ns on parent_ns.oid = parent.relnamespace
    join matca_day1_reset_targets reset_parent
      on reset_parent.schema_name = parent_ns.nspname
     and reset_parent.table_name = parent.relname
    join matca_day1_reset_preserved preserved_child
      on preserved_child.schema_name = child_ns.nspname
     and preserved_child.table_name = child.relname
    join unnest(constraint_info.conkey) with ordinality as child_key(attnum, ordinality) on true
    join pg_attribute child_att
      on child_att.attrelid = child.oid
     and child_att.attnum = child_key.attnum
    where constraint_info.contype = 'f'
    group by child_ns.nspname, child.relname, parent_ns.nspname, parent.relname, constraint_info.conname
  loop
    execute format(
      'select count(*) from %I.%I where %s',
      preserved_fk.child_schema,
      preserved_fk.child_table,
      preserved_fk.active_predicate
    )
    into active_reference_count;

    if active_reference_count > 0 then
      raise exception
        'ABORTADO: tabla conservada %.% tiene % referencias activas hacia tabla de reset %.% mediante constraint %.',
        preserved_fk.child_schema,
        preserved_fk.child_table,
        active_reference_count,
        preserved_fk.parent_schema,
        preserved_fk.parent_table,
        preserved_fk.constraint_name;
    end if;
  end loop;

  select format('%I.%I -> %I.%I', child_ns.nspname, child.relname, parent_ns.nspname, parent.relname)
  into unexpected_dependency
  from pg_constraint constraint_info
  join pg_class child on child.oid = constraint_info.conrelid
  join pg_namespace child_ns on child_ns.oid = child.relnamespace
  join pg_class parent on parent.oid = constraint_info.confrelid
  join pg_namespace parent_ns on parent_ns.oid = parent.relnamespace
  left join matca_day1_reset_targets reset_child
    on reset_child.schema_name = child_ns.nspname
   and reset_child.table_name = child.relname
  left join matca_day1_reset_preserved preserved_child
    on preserved_child.schema_name = child_ns.nspname
   and preserved_child.table_name = child.relname
  where constraint_info.contype = 'f'
    and parent_ns.nspname = 'public'
    and parent.relname in ('stores', 'store_locations')
    and reset_child.table_name is null
    and preserved_child.table_name is null
  limit 1;

  if unexpected_dependency is not null then
    raise exception 'ABORTADO: dependencia hacia tiendas/ubicaciones no contemplada: %', unexpected_dependency;
  end if;
end $$;

-- Limpieza controlada en orden FK seguro.
do $$
declare
  target record;
begin
  for target in
    select *
    from matca_day1_reset_targets
    order by sort_order
  loop
    perform pg_temp.matca_delete_if_exists(target.sort_order, target.schema_name, target.table_name, target.notes);
  end loop;
end $$;

-- Final defensive checks.
do $$
declare
  remaining_table text;
  remaining_count bigint;
begin
  for remaining_table in
    select target.table_name
    from matca_day1_reset_targets target
    where to_regclass(format('%I.%I', 'public', target.table_name)) is not null
  loop
    execute format('select count(*) from public.%I', remaining_table) into remaining_count;
    if remaining_count <> 0 then
      raise exception 'ABORTADO: public.% conserva % filas despues del reset.', remaining_table, remaining_count;
    end if;
  end loop;
end $$;

select
  schema_name,
  table_name,
  deleted_rows,
  notes
from matca_day1_reset_log
order by sort_order;

commit;
