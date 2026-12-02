-- Read-only: inspect existing protections before designing/applying a migration.
begin transaction read only;

select c.relname as table_name, c.relrowsecurity as rls_enabled,
       coalesce(jsonb_agg(distinct jsonb_build_object('name', p.policyname, 'command', p.cmd,
         'roles', p.roles, 'using', p.qual, 'check', p.with_check)) filter (where p.policyname is not null), '[]') as policies
from pg_class c join pg_namespace n on n.oid = c.relnamespace
left join pg_policies p on p.schemaname = n.nspname and p.tablename = c.relname
where n.nspname = 'public' and c.relkind = 'r'
  and c.relname in ('sales','sale_items','payments','prospectist_commission_payments','movements',
    'products','seller_loads','seller_load_items','seller_journeys','route_closures','route_receptions',
    'operator_inventory_movements','operator_inventory_stock','user_operator_memberships')
group by c.relname, c.relrowsecurity order by c.relname;

select c.relname as table_name, t.tgname, pg_get_triggerdef(t.oid) as trigger_definition,
       pg_get_functiondef(t.tgfoid) as function_definition
from pg_trigger t join pg_class c on c.oid = t.tgrelid
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and not t.tgisinternal
  and c.relname in ('sales','sale_items','payments','products','seller_journeys','route_executions',
    'seller_loads','operator_inventory_movements','operator_inventory_stock')
order by c.relname, t.tgname;

select tablename, indexname, indexdef from pg_indexes
where schemaname = 'public' and tablename in ('sales','sale_items','payments','movements',
  'seller_journeys','route_executions','route_closures','operator_inventory_movements')
order by tablename, indexname;

rollback;
