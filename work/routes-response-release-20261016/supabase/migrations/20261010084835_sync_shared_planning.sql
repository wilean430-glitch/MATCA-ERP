begin;
create function sync_private.current_warehouse_operator()
returns uuid language sql stable security definer set search_path='' as $$
  select o.id from public.operators o where o.active and sync_private.can_warehouse(o.id)
  order by exists(select 1 from public.user_operator_memberships m where m.user_id=auth.uid()
    and m.operator_id=o.id and m.active and m.is_primary) desc,o.code='MATCA' desc,o.id limit 1
$$;
revoke all on function sync_private.current_warehouse_operator() from public,anon;
grant execute on function sync_private.current_warehouse_operator() to authenticated;

create table public.smart_production_orders(
  id uuid primary key,operator_id uuid not null references public.operators default sync_private.current_warehouse_operator(),
  order_number text not null,date date not null,status text not null check(status in('pending','in_progress','completed','cancelled')),
  responsible text not null,created_by text not null,created_by_user uuid not null references auth.users default auth.uid(),
  started_by text,finished_by text,cancelled_by text,started_at timestamptz,finished_at timestamptz,cancelled_at timestamptz,
  observations text not null default '',created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
create index smart_production_operator_date on public.smart_production_orders(operator_id,date,id);
create table public.smart_production_order_items(
  id uuid primary key,production_order_id uuid not null references public.smart_production_orders,
  product_id uuid not null references public.products,product_name text not null,product_sku text not null default '',
  suggested_quantity integer not null check(suggested_quantity>=0),demand_suggested_quantity integer not null check(demand_suggested_quantity>=0),
  stock_at_planning numeric not null check(stock_at_planning>=0),produced_quantity integer not null check(produced_quantity>=0),
  inventory_applied_at timestamptz,inventory_movement_ids jsonb not null default '[]' check(jsonb_typeof(inventory_movement_ids)='array'),
  created_at timestamptz not null default now(),updated_at timestamptz not null default now(),unique(production_order_id,product_id)
);
create table public.route_load_proposals(
  id uuid primary key,production_order_id uuid not null references public.smart_production_orders,
  route_id uuid not null references public.routes,route_name text not null,priority text not null check(priority in('HIGH','MEDIUM','LOW')),
  status text not null check(status in('draft','ready','blocked')),official_load_id uuid references public.seller_loads,
  generated_by text,generated_at timestamptz,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
  unique(production_order_id,route_id)
);
create table public.route_load_proposal_items(
  id uuid primary key,proposal_id uuid not null references public.route_load_proposals,product_id uuid not null references public.products,
  product_name text not null,suggested_quantity integer not null check(suggested_quantity>=0),
  assigned_quantity integer not null check(assigned_quantity>=0),pending_quantity integer not null check(pending_quantity>=0),
  product_priority_score numeric not null default 0,
  created_at timestamptz not null default now(),updated_at timestamptz not null default now(),unique(proposal_id,product_id)
);
alter table public.smart_production_orders enable row level security;
alter table public.smart_production_order_items enable row level security;
alter table public.route_load_proposals enable row level security;
alter table public.route_load_proposal_items enable row level security;
create policy planning_operator_access on public.smart_production_orders for all to authenticated
  using(sync_private.can_warehouse(operator_id)) with check(sync_private.can_warehouse(operator_id));
create policy planning_item_access on public.smart_production_order_items for all to authenticated
  using(exists(select 1 from public.smart_production_orders o where o.id=production_order_id))
  with check(exists(select 1 from public.smart_production_orders o join public.products p on p.id=smart_production_order_items.product_id
    where o.id=production_order_id and p.owner_operator_id=o.operator_id));
create policy planning_proposal_access on public.route_load_proposals for all to authenticated
  using(exists(select 1 from public.smart_production_orders o where o.id=production_order_id))
  with check(exists(select 1 from public.smart_production_orders o join public.routes r on r.id=route_load_proposals.route_id
    where o.id=production_order_id and r.owner_operator_id=o.operator_id));
create policy planning_proposal_item_access on public.route_load_proposal_items for all to authenticated
  using(exists(select 1 from public.route_load_proposals p where p.id=proposal_id))
  with check(exists(select 1 from public.route_load_proposals p join public.smart_production_orders o on o.id=p.production_order_id
    join public.products pr on pr.id=route_load_proposal_items.product_id where p.id=proposal_id and pr.owner_operator_id=o.operator_id));
grant select,insert,update on public.smart_production_orders,public.smart_production_order_items,public.route_load_proposals,public.route_load_proposal_items to authenticated;
revoke all on public.smart_production_orders,public.smart_production_order_items,public.route_load_proposals,public.route_load_proposal_items from public,anon;
notify pgrst,'reload schema';
commit;
