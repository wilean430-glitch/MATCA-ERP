-- Solo lectura. No cambia permisos, registros, inventario ni pagos.
begin transaction read only;

with target_tables as (
  select c.oid, c.relname, c.relrowsecurity, c.relforcerowsecurity
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r'
    and c.relname in ('sales', 'sale_items', 'payments', 'movements', 'products',
      'seller_journeys', 'seller_loads', 'seller_load_items', 'visits', 'stores',
      'route_executions', 'route_closures', 'route_closure_items', 'route_receptions', 'route_reception_items', 'prospects',
      'prospectist_commission_payments', 'operator_inventory_stock', 'operator_inventory_movements',
      'production_orders', 'purchase_orders', 'recipes', 'user_operator_memberships',
      'smart_production_orders', 'smart_production_order_items', 'route_load_proposals', 'route_load_proposal_items')
)
select jsonb_pretty(jsonb_build_object(
  'tables', (select jsonb_agg(jsonb_build_object(
    'name', t.relname, 'rls', t.relrowsecurity, 'force_rls', t.relforcerowsecurity,
    'anon_select_grant', has_table_privilege('anon', t.oid, 'SELECT'),
    'anon_insert_grant', has_table_privilege('anon', t.oid, 'INSERT'),
    'anon_update_grant', has_table_privilege('anon', t.oid, 'UPDATE'),
    'anon_delete_grant', has_table_privilege('anon', t.oid, 'DELETE'),
    'authenticated_select_grant', has_table_privilege('authenticated', t.oid, 'SELECT'),
    'authenticated_insert_grant', has_table_privilege('authenticated', t.oid, 'INSERT'),
    'authenticated_update_grant', has_table_privilege('authenticated', t.oid, 'UPDATE'),
    'columns', (select coalesce(jsonb_agg(jsonb_build_object('name', a.attname,
      'type', format_type(a.atttypid, a.atttypmod), 'required', a.attnotnull) order by a.attnum), '[]')
      from pg_attribute a where a.attrelid = t.oid and a.attnum > 0 and not a.attisdropped),
    'policies', (select coalesce(jsonb_agg(jsonb_build_object('name', p.policyname, 'command', p.cmd,
      'roles', p.roles, 'using', p.qual, 'check', p.with_check)), '[]')
      from pg_policies p where p.schemaname = 'public' and p.tablename = t.relname),
    'grants', (select coalesce(jsonb_agg(jsonb_build_object('grantee', g.grantee, 'privilege', g.privilege_type)), '[]')
      from information_schema.role_table_grants g where g.table_schema = 'public' and g.table_name = t.relname),
    'constraints', (select coalesce(jsonb_agg(jsonb_build_object('name', x.conname, 'definition', pg_get_constraintdef(x.oid))), '[]')
      from pg_constraint x where x.conrelid = t.oid),
    'triggers', (select coalesce(jsonb_agg(jsonb_build_object('name', g.tgname,
      'definition', pg_get_triggerdef(g.oid), 'function', pg_get_functiondef(g.tgfoid))), '[]')
      from pg_trigger g where g.tgrelid = t.oid and not g.tgisinternal)
    ) order by t.relname) from target_tables t),
  'public_security_definer_functions', (select coalesce(jsonb_agg(jsonb_build_object(
    'name', p.oid::regprocedure::text, 'anon_execute', has_function_privilege('anon', p.oid, 'EXECUTE'),
    'definition', pg_get_functiondef(p.oid))), '[]')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef and p.prokind = 'f')
)) as diagnostico_solo_lectura;

rollback;
