-- Read-only checks. A clear snapshot is not a substitute for a complete field pilot.
select now() as checked_at,
  count(*) filter (where cardinality(pg_blocking_pids(pid)) > 0) as blocked_sessions,
  count(*) filter (where usename = 'authenticator' and state = 'active'
    and query like '%update_sale_with_items%') as active_sale_updates
from pg_stat_activity
where datname = current_database();

select n.nspname as schema_name, p.proname as function_name, p.proconfig,
  p.prosrc ~ 'errcode[[:space:]]*=[[:space:]]*''40001''' as custom_serialization_conflict,
  p.prosrc like '%PT409%' as explicit_business_conflict
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where (n.nspname, p.proname) in (
  ('sync_private', 'update_sale_with_items'),
  ('public', 'confirm_route_liquidation'),
  ('public', 'commit_warehouse_order'),
  ('public', 'commit_smart_production'),
  ('public', 'receive_seller_load')
);
