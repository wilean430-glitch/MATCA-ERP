begin;
create or replace function sync_private.has_role(allowed_names text[])
returns boolean language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and exists(select 1 from public.user_profiles up where up.user_id=auth.uid() and up.is_active and up.deleted_at is null)
    and exists(select 1 from public.user_roles ur join public.roles r on r.id=ur.role_id
      where ur.user_id=auth.uid() and ur.deleted_at is null and r.deleted_at is null and r.name=any(allowed_names))
$$;
create or replace function sync_private.is_member(p_operator uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and exists(select 1 from public.user_operator_memberships m
    join public.operators o on o.id=m.operator_id where m.user_id=auth.uid() and m.active and o.active and m.operator_id=p_operator)
$$;
create or replace function sync_private.can_supervise(operator_uuid uuid)
returns boolean language sql stable security invoker set search_path='' as $$
  select sync_private.has_role(array['Administrador']) or (sync_private.has_role(array['Supervisor']) and sync_private.is_member(operator_uuid))
$$;
create or replace function sync_private.can_read_user(p_user uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select sync_private.has_role(array['Administrador','Supervisor','Vendedor','Prospector','Produccion','Socio']) and (p_user=auth.uid() or sync_private.has_role(array['Administrador']) or
    (sync_private.has_role(array['Supervisor','Socio']) and exists(select 1 from public.user_operator_memberships mine
      join public.user_operator_memberships theirs on mine.operator_id=theirs.operator_id
      join public.operators o on o.id=mine.operator_id
      where mine.user_id=auth.uid() and theirs.user_id=p_user and mine.active and theirs.active and o.active)))
$$;
create or replace function sync_private.can_sell(p_operator uuid,p_seller uuid)
returns boolean language sql stable security invoker set search_path='' as $$
  select sync_private.can_supervise(p_operator) or (p_seller=auth.uid() and sync_private.is_member(p_operator)
    and sync_private.has_role(array['Vendedor','Prospector']))
$$;
revoke all on function sync_private.can_read_user(uuid),sync_private.can_sell(uuid,uuid) from public,anon;
grant execute on function sync_private.can_read_user(uuid),sync_private.can_sell(uuid,uuid) to authenticated;

-- Tables without an explicit operational policy start closed to non-admin users.
do $$ declare t record; begin
  for t in select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind='r' and not c.relrowsecurity loop
    execute format('alter table public.%I enable row level security',t.relname);
    execute format('create policy sync_admin_access on public.%I for all to authenticated using(sync_private.has_role(array[''Administrador''])) with check(sync_private.has_role(array[''Administrador'']))',t.relname);
  end loop;
end $$;

do $$ declare t text; begin
  foreach t in array array['roles','products','product_categories','product_prices','product_barcodes','payment_methods','exchange_reasons','print_templates','company_profile'] loop
    execute format('create policy sync_catalog_read on public.%I for select to authenticated using(sync_private.has_role(array[''Administrador'',''Supervisor'',''Vendedor'',''Prospector'',''Produccion'',''Socio'']))',t);
  end loop;
  foreach t in array array['raw_material_categories','raw_materials','raw_material_stock','raw_material_movements','recipes','recipe_items','suppliers','purchase_orders','purchase_order_items','production_orders','production_order_inputs','production_order_outputs'] loop
    execute format('create policy sync_warehouse_legacy_access on public.%I for all to authenticated using(sync_private.can_warehouse((select id from public.operators where code=''MATCA'' limit 1))) with check(sync_private.can_warehouse((select id from public.operators where code=''MATCA'' limit 1)))',t);
  end loop;
end $$;
create policy sync_products_manage on public.products for all to authenticated
  using(sync_private.can_warehouse(owner_operator_id)) with check(sync_private.can_warehouse(owner_operator_id));
create policy sync_profile_read on public.user_profiles for select to authenticated using(sync_private.can_read_user(user_id));
create policy sync_team_roles_read on public.user_roles for select to authenticated using(sync_private.can_read_user(user_id));
create policy sync_team_memberships_read on public.user_operator_memberships for select to authenticated
  using(sync_private.has_role(array['Administrador']) or (sync_private.is_member(operator_id) and sync_private.can_read_user(user_id)));

create policy sync_visits_read on public.visits for select to authenticated
  using(sync_private.can_sell(operator_id,seller_id) or (sync_private.has_role(array['Socio']) and sync_private.is_member(operator_id)));
create policy sync_visits_insert on public.visits for insert to authenticated with check(sync_private.can_sell(operator_id,seller_id));
create policy sync_visits_update on public.visits for update to authenticated
  using(sync_private.can_sell(operator_id,seller_id)) with check(sync_private.can_sell(operator_id,seller_id));
create policy sync_sales_read on public.sales for select to authenticated
  using(exists(select 1 from public.visits v where v.id=visit_id));
create policy sync_sales_insert on public.sales for insert to authenticated
  with check(exists(select 1 from public.visits v where v.id=sales.visit_id and v.seller_id=sales.seller_id and v.store_id=sales.store_id and sync_private.can_sell(v.operator_id,v.seller_id)));
create policy sync_sales_update on public.sales for update to authenticated
  using(exists(select 1 from public.visits v where v.id=visit_id and sync_private.can_sell(v.operator_id,v.seller_id)))
  with check(exists(select 1 from public.visits v where v.id=sales.visit_id and v.seller_id=sales.seller_id and v.store_id=sales.store_id and sync_private.can_sell(v.operator_id,v.seller_id)));
create policy sync_sale_items_read on public.sale_items for select to authenticated using(exists(select 1 from public.sales s where s.id=sale_id));
create policy sync_sale_items_write on public.sale_items for all to authenticated
  using(exists(select 1 from public.sales s join public.visits v on v.id=s.visit_id where s.id=sale_id and sync_private.can_sell(v.operator_id,v.seller_id)))
  with check(exists(select 1 from public.sales s join public.visits v on v.id=s.visit_id where s.id=sale_id and sync_private.can_sell(v.operator_id,v.seller_id)));
create policy sync_payments_read on public.payments for select to authenticated using(sync_private.can_read_user(seller_id));
create policy sync_payments_insert on public.payments for insert to authenticated
  with check(exists(select 1 from public.visits v where v.id=payments.visit_id and v.seller_id=payments.seller_id
    and v.store_id=payments.store_id and sync_private.can_sell(v.operator_id,v.seller_id)));
create policy sync_movements_read on public.movements for select to authenticated using(sync_private.can_read_user(seller_id));
create policy sync_movements_insert on public.movements for insert to authenticated
  with check(exists(select 1 from public.visits v where v.id=movements.visit_id and v.seller_id=movements.seller_id and v.store_id=movements.store_id and sync_private.can_sell(v.operator_id,v.seller_id)));
create policy sync_assignments_read on public.route_assignments for select to authenticated using(sync_private.can_read_user(user_id));
create policy sync_assignments_manage on public.route_assignments for all to authenticated
  using(exists(select 1 from public.routes r where r.id=route_id and sync_private.can_supervise(r.owner_operator_id)))
  with check(exists(select 1 from public.routes r join public.user_operator_memberships m on m.operator_id=r.owner_operator_id
    where r.id=route_id and m.user_id=route_assignments.user_id and m.active and sync_private.can_supervise(r.owner_operator_id)));
create policy sync_assignment_operator_boundary on public.route_assignments as restrictive for all to authenticated
  using(exists(select 1 from public.routes r where r.id=route_id and (sync_private.has_role(array['Administrador']) or sync_private.is_member(r.owner_operator_id))))
  with check(exists(select 1 from public.routes r where r.id=route_id and (sync_private.has_role(array['Administrador']) or sync_private.is_member(r.owner_operator_id))));
create policy sync_loads_read on public.seller_loads for select to authenticated using(sync_private.can_read_user(seller_id));
create policy sync_loads_write on public.seller_loads for update to authenticated
  using(sync_private.can_sell(operator_id,seller_id)) with check(sync_private.can_sell(operator_id,seller_id));
create policy sync_loads_create on public.seller_loads for insert to authenticated with check(sync_private.can_warehouse(operator_id));
create policy sync_load_items_read on public.seller_load_items for select to authenticated using(exists(select 1 from public.seller_loads l where l.id=seller_load_id));
create policy sync_load_items_write on public.seller_load_items for all to authenticated
  using(exists(select 1 from public.seller_loads l where l.id=seller_load_id and sync_private.can_warehouse(l.operator_id)))
  with check(exists(select 1 from public.seller_loads l where l.id=seller_load_id and sync_private.can_warehouse(l.operator_id)));
create policy sync_load_plans_read on public.load_plans for select to authenticated using(sync_private.can_read_user(seller_id));
create policy sync_load_plan_items_read on public.load_plan_items for select to authenticated using(exists(select 1 from public.load_plans p where p.id=load_plan_id));

create policy sync_plan_read on public.route_plans for select to authenticated using(sync_private.can_read_user(seller_id));
create policy sync_plan_write on public.route_plans for all to authenticated
  using(exists(select 1 from public.routes r where r.id=route_id and sync_private.can_sell(r.owner_operator_id,seller_id)))
  with check(exists(select 1 from public.routes r where r.id=route_id and sync_private.can_sell(r.owner_operator_id,seller_id)));
create policy sync_plan_stops_read on public.route_plan_stops for select to authenticated
  using(exists(select 1 from public.route_plans p where p.id=route_plan_id));
create policy sync_plan_stops_write on public.route_plan_stops for all to authenticated
  using(exists(select 1 from public.route_plans p join public.routes r on r.id=p.route_id
    where p.id=route_plan_id and sync_private.can_sell(r.owner_operator_id,p.seller_id)))
  with check(exists(select 1 from public.route_plans p join public.routes r on r.id=p.route_id
    join public.stores s on s.id=route_plan_stops.store_id where p.id=route_plan_id and s.owner_operator_id=r.owner_operator_id
    and sync_private.can_sell(r.owner_operator_id,p.seller_id)));
create policy sync_load_plan_write on public.load_plans for all to authenticated
  using(exists(select 1 from public.routes r where r.id=route_id and sync_private.can_warehouse(r.owner_operator_id)))
  with check(exists(select 1 from public.routes r where r.id=route_id and sync_private.can_warehouse(r.owner_operator_id)));
create policy sync_load_plan_item_write on public.load_plan_items for all to authenticated
  using(exists(select 1 from public.load_plans p join public.routes r on r.id=p.route_id
    where p.id=load_plan_id and sync_private.can_warehouse(r.owner_operator_id)))
  with check(exists(select 1 from public.load_plans p join public.routes r on r.id=p.route_id
    where p.id=load_plan_id and sync_private.can_warehouse(r.owner_operator_id)));
do $$ declare t text; begin
  foreach t in array array['store_locations','store_contacts','accounts_receivable'] loop
    execute format('create policy sync_store_detail_read on public.%I for select to authenticated using(exists(select 1 from public.stores s where s.id=store_id))',t);
  end loop;
  foreach t in array array['store_locations','store_contacts'] loop
    execute format('create policy sync_store_detail_manage on public.%I for all to authenticated using(exists(select 1 from public.stores s where s.id=store_id and sync_private.can_supervise(s.owner_operator_id))) with check(exists(select 1 from public.stores s where s.id=store_id and sync_private.can_supervise(s.owner_operator_id)))',t);
  end loop;
end $$;
create policy sync_new_store_location on public.store_locations for insert to authenticated
  with check(exists(select 1 from public.stores s join public.prospects p on p.id=s.converted_from_prospect_id
    where s.id=store_id and p.prospectist_user_id=auth.uid() and sync_private.can_sell(s.owner_operator_id,auth.uid())));
create policy sync_print_read on public.printed_receipts for select to authenticated
  using(exists(select 1 from public.visits v where v.id=visit_id));
create policy sync_print_insert on public.printed_receipts for insert to authenticated
  with check(printed_by=auth.uid() and exists(select 1 from public.visits v where v.id=visit_id and sync_private.can_sell(v.operator_id,v.seller_id)));

-- Replace the legacy unscoped change policies instead of adding another permissive policy.
do $$ declare p record; begin
  for p in select tablename,policyname from pg_policies where schemaname='public' and tablename in ('change_headers','change_items') loop
    execute format('drop policy %I on public.%I',p.policyname,p.tablename);
  end loop;
end $$;
create policy sync_changes_access on public.change_headers for all to authenticated
  using(sync_private.can_read_user(seller_id)) with check(exists(select 1 from public.visits v where v.id=change_headers.visit_id
    and v.seller_id=change_headers.seller_id and v.store_id=change_headers.store_id and sync_private.can_sell(v.operator_id,v.seller_id)));
create policy sync_change_items_access on public.change_items for all to authenticated
  using(exists(select 1 from public.change_headers h where h.id=change_id))
  with check(exists(select 1 from public.change_headers h join public.visits v on v.id=h.visit_id
    where h.id=change_id and sync_private.can_sell(v.operator_id,v.seller_id)));

-- A restrictive operator boundary also constrains old permissive supervisor policies.
do $$ declare t text; begin
  foreach t in array array['stores','routes'] loop
    execute format('create policy sync_operator_boundary on public.%I as restrictive for all to authenticated using(sync_private.has_role(array[''Administrador'']) or sync_private.is_member(owner_operator_id)) with check(sync_private.has_role(array[''Administrador'']) or sync_private.is_member(owner_operator_id))',t);
  end loop;
  foreach t in array array['route_executions','seller_journeys','route_closures'] loop
    execute format('create policy sync_operator_boundary on public.%I as restrictive for all to authenticated using(sync_private.has_role(array[''Administrador'']) or sync_private.is_member(operator_id)) with check(sync_private.has_role(array[''Administrador'']) or sync_private.is_member(operator_id))',t);
  end loop;
  foreach t in array array['prospects','prospectist_commission_payments'] loop
    execute format('create policy sync_user_boundary on public.%I as restrictive for all to authenticated using(sync_private.can_read_user(%I)) with check(sync_private.can_read_user(%I))',t,
      case when t='prospects' then 'prospectist_user_id' else 'user_id' end,case when t='prospects' then 'prospectist_user_id' else 'user_id' end);
  end loop;
end $$;
create policy sync_followup_boundary on public.prospect_followups as restrictive for all to authenticated
  using(exists(select 1 from public.prospects p where p.id=prospect_id))
  with check(exists(select 1 from public.prospects p where p.id=prospect_id));
create policy sync_rules_boundary on public.prospectist_rules as restrictive for all to authenticated
  using(sync_private.can_read_user(user_id)) with check(sync_private.can_read_user(user_id));
-- Old permissive policies must not grant access to disabled accounts or retired roles.
do $$ declare t record; begin
  for t in select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind='r' loop
    execute format('create policy sync_active_profile_boundary on public.%I as restrictive for all to authenticated using(sync_private.has_role(array[''Administrador'',''Supervisor'',''Vendedor'',''Prospector'',''Produccion'',''Socio''])) with check(sync_private.has_role(array[''Administrador'',''Supervisor'',''Vendedor'',''Prospector'',''Produccion'',''Socio'']))',t.relname);
  end loop;
end $$;
revoke all on all tables in schema public from anon,public;
revoke all on all sequences in schema public from anon,public;
notify pgrst,'reload schema';
commit;
