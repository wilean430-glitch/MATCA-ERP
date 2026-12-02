begin;
set local lock_timeout = '3s';

-- Evaluate only existing, row-independent role predicates once per statement.
-- ALTER POLICY retains role lists, permissive/restrictive mode, command,
-- all row-dependent boundaries, and existing NULL WITH CHECK semantics.
-- There is no persistent authorization cache and no grant or business-row change.
do $permission_initplans$
declare
  policy record;
  expected text;
  active_predicate constant text := 'sync_private.has_role(ARRAY[''Administrador''::text, ''Supervisor''::text, ''Vendedor''::text, ''Prospector''::text, ''Produccion''::text, ''Socio''::text])';
  admin_predicate constant text := 'sync_private.has_role(ARRAY[''Administrador''::text])';
begin
  for policy in
    select * from pg_policies
    where schemaname = 'public'
      and policyname in ('sync_active_profile_boundary', 'sync_admin_access', 'sync_catalog_read')
      and tablename = any(array[
        'products','stores','operators','user_operator_memberships','user_profiles','user_roles','roles',
        'operator_products','operator_inventory_stock','commercial_agreements','settlements','settlement_items',
        'prospects','prospect_followups','routes','route_assignments','route_stores','store_locations','load_plans',
        'sales','sale_items','payments','visits','seller_journeys','route_executions','change_headers','change_items',
        'movements','seller_loads','seller_load_items','route_closures','route_closure_items','route_receptions',
        'route_reception_items','prospectist_commission_payments','smart_production_orders','smart_production_order_items',
        'route_load_proposals','route_load_proposal_items','warehouse_orders','warehouse_movements'
      ])
    order by tablename, policyname
  loop
    expected := case when policy.policyname = 'sync_admin_access' then admin_predicate else active_predicate end;
    -- Fail closed on schema drift: leave any non-exact predicate untouched.
    -- Already transformed policies also remain unchanged on a second execution.
    if policy.qual is distinct from expected
       or (policy.with_check is not null and policy.with_check is distinct from expected) then
      continue;
    end if;
    execute format('alter policy %I on public.%I using ((select %s))%s',
      policy.policyname, policy.tablename, expected,
      case when policy.with_check is null then '' else format(' with check ((select %s))', expected) end);
  end loop;
end
$permission_initplans$;
commit;
