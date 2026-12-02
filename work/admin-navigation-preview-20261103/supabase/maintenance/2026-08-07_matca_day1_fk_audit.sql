/*
  MATCA ERP - Day 1 FK audit

  Purpose:
  - Diagnose the real production schema before running the Day 1 reset.
  - List product_prices structure and all relevant foreign keys.
  - Discover direct and indirect dependencies of reset target tables.

  Safety:
  - READ ONLY.
  - No DELETE, UPDATE, TRUNCATE, DROP or schema changes.
*/

begin read only;

-- 1) product_prices existence and row count.
select
  'product_prices_summary' as section,
  to_regclass('public.product_prices') is not null as table_exists,
  case
    when to_regclass('public.product_prices') is not null then (
      select count(*)::bigint from public.product_prices
    )
    else null
  end as current_count;

-- 2) product_prices columns.
select
  'product_prices_columns' as section,
  c.table_schema,
  c.table_name,
  c.ordinal_position,
  c.column_name,
  c.data_type,
  c.udt_name,
  c.is_nullable,
  c.column_default
from information_schema.columns c
where c.table_schema = 'public'
  and c.table_name = 'product_prices'
order by c.ordinal_position;

-- 3) product_prices primary key.
select
  'product_prices_primary_key' as section,
  tc.constraint_name,
  kcu.column_name,
  kcu.ordinal_position
from information_schema.table_constraints tc
join information_schema.key_column_usage kcu
  on kcu.constraint_schema = tc.constraint_schema
 and kcu.constraint_name = tc.constraint_name
where tc.table_schema = 'public'
  and tc.table_name = 'product_prices'
  and tc.constraint_type = 'PRIMARY KEY'
order by kcu.ordinal_position;

-- 4) product_prices indexes.
select
  'product_prices_indexes' as section,
  schemaname as schema_name,
  tablename as table_name,
  indexname as index_name,
  indexdef
from pg_indexes
where schemaname = 'public'
  and tablename = 'product_prices'
order by indexname;

-- 5) product_prices RLS and policies.
select
  'product_prices_rls' as section,
  n.nspname as schema_name,
  c.relname as table_name,
  c.relrowsecurity as rls_enabled,
  c.relforcerowsecurity as rls_forced
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname = 'product_prices';

select
  'product_prices_policies' as section,
  schemaname as schema_name,
  tablename as table_name,
  policyname,
  permissive,
  roles,
  cmd,
  qual,
  with_check
from pg_policies
where schemaname = 'public'
  and tablename = 'product_prices'
order by policyname;

-- 6) All relevant direct foreign keys.
with reset_targets(schema_name, table_name) as (
  values
    ('public', 'route_reception_items'),
    ('public', 'route_receptions'),
    ('public', 'route_closure_items'),
    ('public', 'route_closures'),
    ('public', 'printed_receipts'),
    ('public', 'payments'),
    ('public', 'receivable_movements'),
    ('public', 'accounts_receivable'),
    ('public', 'sale_items'),
    ('public', 'sales'),
    ('public', 'exchange_delivered_items'),
    ('public', 'exchange_received_items'),
    ('public', 'exchanges'),
    ('public', 'change_items'),
    ('public', 'change_headers'),
    ('public', 'commercial_document_items'),
    ('public', 'commercial_documents'),
    ('public', 'remission_items'),
    ('public', 'remissions'),
    ('public', 'receipt_items'),
    ('public', 'receipts'),
    ('public', 'inventory_adjustments'),
    ('public', 'inventory_movements'),
    ('public', 'raw_material_movements'),
    ('public', 'inventory_stock'),
    ('public', 'movements'),
    ('public', 'visit_photos'),
    ('public', 'visit_observations'),
    ('public', 'visit_gps_events'),
    ('public', 'seller_tracking_events'),
    ('public', 'store_task_completions'),
    ('public', 'visits'),
    ('public', 'seller_load_confirmations'),
    ('public', 'seller_load_differences'),
    ('public', 'seller_load_items'),
    ('public', 'seller_loads'),
    ('public', 'suggested_order_items'),
    ('public', 'suggested_orders'),
    ('public', 'demand_forecasts'),
    ('public', 'route_load_proposal_items'),
    ('public', 'route_load_proposals'),
    ('public', 'production_order_inputs'),
    ('public', 'production_order_outputs'),
    ('public', 'smart_production_order_items'),
    ('public', 'smart_production_orders'),
    ('public', 'production_order_items'),
    ('public', 'production_orders'),
    ('public', 'purchase_order_items'),
    ('public', 'purchase_orders'),
    ('public', 'recipe_items'),
    ('public', 'recipe_ingredients'),
    ('public', 'recipes'),
    ('public', 'load_plan_items'),
    ('public', 'load_plans'),
    ('public', 'route_plan_stops'),
    ('public', 'route_plans'),
    ('public', 'route_executions'),
    ('public', 'supervisor_sessions'),
    ('public', 'route_assignments'),
    ('public', 'route_stores'),
    ('public', 'routes'),
    ('public', 'product_prices'),
    ('public', 'product_barcodes'),
    ('public', 'prospect_photos'),
    ('public', 'prospect_visits'),
    ('public', 'prospect_conversion'),
    ('public', 'prospects'),
    ('public', 'products')
),
preserved_tables(schema_name, table_name) as (
  values
    ('auth', 'users'),
    ('public', 'roles'),
    ('public', 'permissions'),
    ('public', 'user_profiles'),
    ('public', 'user_roles'),
    ('public', 'stores'),
    ('public', 'store_locations'),
    ('public', 'store_contacts'),
    ('public', 'store_preferred_windows'),
    ('public', 'store_restrictions'),
    ('public', 'store_schedules'),
    ('public', 'store_tasks')
),
fk_columns as (
  select
    con.oid as constraint_oid,
    con.conname as constraint_name,
    child_ns.nspname as child_schema,
    child.relname as child_table,
    child_att.attname as child_column,
    parent_ns.nspname as parent_schema,
    parent.relname as parent_table,
    parent_att.attname as parent_column,
    con.confdeltype,
    con.confupdtype,
    child_key.ordinality
  from pg_constraint con
  join pg_class child on child.oid = con.conrelid
  join pg_namespace child_ns on child_ns.oid = child.relnamespace
  join pg_class parent on parent.oid = con.confrelid
  join pg_namespace parent_ns on parent_ns.oid = parent.relnamespace
  join unnest(con.conkey) with ordinality as child_key(attnum, ordinality) on true
  join unnest(con.confkey) with ordinality as parent_key(attnum, ordinality)
    on parent_key.ordinality = child_key.ordinality
  join pg_attribute child_att
    on child_att.attrelid = child.oid
   and child_att.attnum = child_key.attnum
  join pg_attribute parent_att
    on parent_att.attrelid = parent.oid
   and parent_att.attnum = parent_key.attnum
  where con.contype = 'f'
)
select
  'relevant_foreign_keys' as section,
  fk.child_schema,
  fk.child_table,
  fk.child_column,
  fk.parent_schema,
  fk.parent_table,
  fk.parent_column,
  fk.constraint_name,
  case fk.confdeltype
    when 'a' then 'NO ACTION'
    when 'r' then 'RESTRICT'
    when 'c' then 'CASCADE'
    when 'n' then 'SET NULL'
    when 'd' then 'SET DEFAULT'
    else fk.confdeltype::text
  end as delete_rule,
  case fk.confupdtype
    when 'a' then 'NO ACTION'
    when 'r' then 'RESTRICT'
    when 'c' then 'CASCADE'
    when 'n' then 'SET NULL'
    when 'd' then 'SET DEFAULT'
    else fk.confupdtype::text
  end as update_rule,
  case
    when child_target.table_name is not null then 'CHILD_IN_RESET'
    when child_preserved.table_name is not null then 'CHILD_PRESERVED_VALIDATE_REFERENCES'
    else 'CHILD_NOT_IN_RESET_BLOCKS_RESET'
  end as child_reset_status,
  case
    when parent_target.table_name is not null then 'PARENT_IN_RESET'
    when parent_preserved.table_name is not null then 'PARENT_PRESERVED'
    else 'PARENT_NOT_IN_RESET'
  end as parent_reset_status
from fk_columns fk
left join reset_targets child_target
  on child_target.schema_name = fk.child_schema
 and child_target.table_name = fk.child_table
left join reset_targets parent_target
  on parent_target.schema_name = fk.parent_schema
 and parent_target.table_name = fk.parent_table
left join preserved_tables child_preserved
  on child_preserved.schema_name = fk.child_schema
 and child_preserved.table_name = fk.child_table
left join preserved_tables parent_preserved
  on parent_preserved.schema_name = fk.parent_schema
 and parent_preserved.table_name = fk.parent_table
where child_target.table_name is not null
   or parent_target.table_name is not null
   or child_preserved.table_name is not null
   or parent_preserved.table_name is not null
   or fk.child_table = 'product_prices'
   or fk.parent_table = 'product_prices'
order by fk.parent_schema, fk.parent_table, fk.child_schema, fk.child_table, fk.ordinality;

-- 7) Recursive dependency graph from reset targets.
with recursive reset_targets(schema_name, table_name) as (
  values
    ('public', 'route_reception_items'),
    ('public', 'route_receptions'),
    ('public', 'route_closure_items'),
    ('public', 'route_closures'),
    ('public', 'printed_receipts'),
    ('public', 'payments'),
    ('public', 'receivable_movements'),
    ('public', 'accounts_receivable'),
    ('public', 'sale_items'),
    ('public', 'sales'),
    ('public', 'exchange_delivered_items'),
    ('public', 'exchange_received_items'),
    ('public', 'exchanges'),
    ('public', 'change_items'),
    ('public', 'change_headers'),
    ('public', 'commercial_document_items'),
    ('public', 'commercial_documents'),
    ('public', 'remission_items'),
    ('public', 'remissions'),
    ('public', 'receipt_items'),
    ('public', 'receipts'),
    ('public', 'inventory_adjustments'),
    ('public', 'inventory_movements'),
    ('public', 'raw_material_movements'),
    ('public', 'inventory_stock'),
    ('public', 'movements'),
    ('public', 'visit_photos'),
    ('public', 'visit_observations'),
    ('public', 'visit_gps_events'),
    ('public', 'seller_tracking_events'),
    ('public', 'store_task_completions'),
    ('public', 'visits'),
    ('public', 'seller_load_confirmations'),
    ('public', 'seller_load_differences'),
    ('public', 'seller_load_items'),
    ('public', 'seller_loads'),
    ('public', 'suggested_order_items'),
    ('public', 'suggested_orders'),
    ('public', 'demand_forecasts'),
    ('public', 'route_load_proposal_items'),
    ('public', 'route_load_proposals'),
    ('public', 'production_order_inputs'),
    ('public', 'production_order_outputs'),
    ('public', 'smart_production_order_items'),
    ('public', 'smart_production_orders'),
    ('public', 'production_order_items'),
    ('public', 'production_orders'),
    ('public', 'purchase_order_items'),
    ('public', 'purchase_orders'),
    ('public', 'recipe_items'),
    ('public', 'recipe_ingredients'),
    ('public', 'recipes'),
    ('public', 'load_plan_items'),
    ('public', 'load_plans'),
    ('public', 'route_plan_stops'),
    ('public', 'route_plans'),
    ('public', 'route_executions'),
    ('public', 'supervisor_sessions'),
    ('public', 'route_assignments'),
    ('public', 'route_stores'),
    ('public', 'routes'),
    ('public', 'product_prices'),
    ('public', 'product_barcodes'),
    ('public', 'prospect_photos'),
    ('public', 'prospect_visits'),
    ('public', 'prospect_conversion'),
    ('public', 'prospects'),
    ('public', 'products')
),
preserved_tables(schema_name, table_name) as (
  values
    ('auth', 'users'),
    ('public', 'roles'),
    ('public', 'permissions'),
    ('public', 'user_profiles'),
    ('public', 'user_roles'),
    ('public', 'stores'),
    ('public', 'store_locations'),
    ('public', 'store_contacts'),
    ('public', 'store_preferred_windows'),
    ('public', 'store_restrictions'),
    ('public', 'store_schedules'),
    ('public', 'store_tasks')
),
fk_edges as (
  select distinct
    child_ns.nspname as child_schema,
    child.relname as child_table,
    parent_ns.nspname as parent_schema,
    parent.relname as parent_table,
    con.conname as constraint_name
  from pg_constraint con
  join pg_class child on child.oid = con.conrelid
  join pg_namespace child_ns on child_ns.oid = child.relnamespace
  join pg_class parent on parent.oid = con.confrelid
  join pg_namespace parent_ns on parent_ns.oid = parent.relnamespace
  where con.contype = 'f'
),
dependency_graph as (
  select
    1 as depth,
    e.child_schema,
    e.child_table,
    e.parent_schema,
    e.parent_table,
    e.constraint_name,
    array[e.parent_schema || '.' || e.parent_table, e.child_schema || '.' || e.child_table] as path
  from fk_edges e
  join reset_targets target
    on target.schema_name = e.parent_schema
   and target.table_name = e.parent_table

  union all

  select
    graph.depth + 1,
    e.child_schema,
    e.child_table,
    e.parent_schema,
    e.parent_table,
    e.constraint_name,
    graph.path || (e.child_schema || '.' || e.child_table)
  from dependency_graph graph
  join fk_edges e
    on e.parent_schema = graph.child_schema
   and e.parent_table = graph.child_table
  where graph.depth < 8
    and not (e.child_schema || '.' || e.child_table = any(graph.path))
)
select distinct
  'recursive_dependency_graph' as section,
  depth,
  child_schema,
  child_table,
  parent_schema,
  parent_table,
  constraint_name,
  array_to_string(path, ' -> ') as dependency_path,
  case
    when exists (
      select 1
      from reset_targets target
      where target.schema_name = dependency_graph.child_schema
        and target.table_name = dependency_graph.child_table
    ) then 'CHILD_IN_RESET'
    when exists (
      select 1
      from preserved_tables preserved
      where preserved.schema_name = dependency_graph.child_schema
        and preserved.table_name = dependency_graph.child_table
    ) then 'CHILD_PRESERVED_VALIDATE_REFERENCES'
    else 'CHILD_NOT_IN_RESET_BLOCKS_RESET'
  end as classification
from dependency_graph
order by depth, parent_schema, parent_table, child_schema, child_table;

rollback;
