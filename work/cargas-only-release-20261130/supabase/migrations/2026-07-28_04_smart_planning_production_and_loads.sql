begin;

create table if not exists public.smart_production_orders (
  id uuid primary key,
  order_number text not null unique,
  date date not null,
  status text not null default 'pending'
    check (status in ('pending', 'in_progress', 'completed', 'cancelled')),
  responsible text,
  created_by text,
  started_by text,
  finished_by text,
  cancelled_by text,
  started_at timestamptz,
  finished_at timestamptz,
  cancelled_at timestamptz,
  observations text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.smart_production_order_items (
  id uuid primary key,
  production_order_id uuid not null references public.smart_production_orders(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete restrict,
  product_name text not null,
  product_sku text,
  suggested_quantity numeric(12, 2) not null default 0,
  demand_suggested_quantity numeric(12, 2) not null default 0,
  stock_at_planning numeric(12, 2) not null default 0,
  produced_quantity numeric(12, 2) not null default 0,
  inventory_applied_at timestamptz,
  inventory_movement_ids jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.route_load_proposals (
  id uuid primary key,
  production_order_id uuid not null references public.smart_production_orders(id) on delete cascade,
  route_id uuid not null references public.routes(id) on delete restrict,
  route_name text not null,
  priority text not null default 'MEDIUM'
    check (priority in ('HIGH', 'MEDIUM', 'LOW')),
  status text not null default 'draft'
    check (status in ('draft', 'ready', 'blocked')),
  official_load_id uuid references public.seller_loads(id) on delete set null,
  generated_by text,
  generated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.route_load_proposal_items (
  id uuid primary key,
  proposal_id uuid not null references public.route_load_proposals(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete restrict,
  product_name text not null,
  suggested_quantity numeric(12, 2) not null default 0,
  assigned_quantity numeric(12, 2) not null default 0,
  pending_quantity numeric(12, 2) not null default 0,
  product_priority_score numeric(12, 2) not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.seller_loads
  add column if not exists inventory_reserved_at timestamptz,
  add column if not exists inventory_reserved_by text,
  add column if not exists source_proposal_id uuid references public.route_load_proposals(id) on delete set null,
  add column if not exists source_production_order_id uuid references public.smart_production_orders(id) on delete set null;

alter table public.seller_load_items
  add column if not exists reserved_quantity numeric(12, 2);

create index if not exists idx_smart_production_orders_date_status
on public.smart_production_orders(date, status);

create index if not exists idx_smart_production_order_items_order
on public.smart_production_order_items(production_order_id);

create index if not exists idx_route_load_proposals_order
on public.route_load_proposals(production_order_id);

create index if not exists idx_route_load_proposals_route
on public.route_load_proposals(route_id);

create index if not exists idx_route_load_proposal_items_proposal
on public.route_load_proposal_items(proposal_id);

create index if not exists idx_seller_loads_reserved
on public.seller_loads(inventory_reserved_at)
where inventory_reserved_at is not null;

drop trigger if exists trg_smart_production_orders_updated_at on public.smart_production_orders;
create trigger trg_smart_production_orders_updated_at
before update on public.smart_production_orders
for each row
execute function public.set_updated_at();

drop trigger if exists trg_smart_production_order_items_updated_at on public.smart_production_order_items;
create trigger trg_smart_production_order_items_updated_at
before update on public.smart_production_order_items
for each row
execute function public.set_updated_at();

drop trigger if exists trg_route_load_proposals_updated_at on public.route_load_proposals;
create trigger trg_route_load_proposals_updated_at
before update on public.route_load_proposals
for each row
execute function public.set_updated_at();

drop trigger if exists trg_route_load_proposal_items_updated_at on public.route_load_proposal_items;
create trigger trg_route_load_proposal_items_updated_at
before update on public.route_load_proposal_items
for each row
execute function public.set_updated_at();

alter table public.smart_production_orders enable row level security;
alter table public.smart_production_order_items enable row level security;
alter table public.route_load_proposals enable row level security;
alter table public.route_load_proposal_items enable row level security;

grant select, insert, update on public.smart_production_orders to authenticated;
grant select, insert, update on public.smart_production_order_items to authenticated;
grant select, insert, update on public.route_load_proposals to authenticated;
grant select, insert, update on public.route_load_proposal_items to authenticated;

drop policy if exists "Production roles manage smart production orders" on public.smart_production_orders;
drop policy if exists "Production roles manage smart production order items" on public.smart_production_order_items;
drop policy if exists "Production roles manage route load proposals" on public.route_load_proposals;
drop policy if exists "Production roles manage route load proposal items" on public.route_load_proposal_items;

create policy "Production roles manage smart production orders"
on public.smart_production_orders
for all
to authenticated
using (
  exists (
    select 1 from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid()
      and ur.deleted_at is null
      and r.name in ('Administrador', 'Produccion')
  )
)
with check (
  exists (
    select 1 from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid()
      and ur.deleted_at is null
      and r.name in ('Administrador', 'Produccion')
  )
);

create policy "Production roles manage smart production order items"
on public.smart_production_order_items
for all
to authenticated
using (
  exists (
    select 1 from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid()
      and ur.deleted_at is null
      and r.name in ('Administrador', 'Produccion')
  )
)
with check (
  exists (
    select 1 from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid()
      and ur.deleted_at is null
      and r.name in ('Administrador', 'Produccion')
  )
);

create policy "Production roles manage route load proposals"
on public.route_load_proposals
for all
to authenticated
using (
  exists (
    select 1 from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid()
      and ur.deleted_at is null
      and r.name in ('Administrador', 'Produccion')
  )
)
with check (
  exists (
    select 1 from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid()
      and ur.deleted_at is null
      and r.name in ('Administrador', 'Produccion')
  )
);

create policy "Production roles manage route load proposal items"
on public.route_load_proposal_items
for all
to authenticated
using (
  exists (
    select 1 from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid()
      and ur.deleted_at is null
      and r.name in ('Administrador', 'Produccion')
  )
)
with check (
  exists (
    select 1 from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid()
      and ur.deleted_at is null
      and r.name in ('Administrador', 'Produccion')
  )
);

commit;
