create table if not exists public.route_executions (
  id uuid primary key default gen_random_uuid(),
  route_assignment_id uuid references public.route_assignments(id) on delete set null,
  route_id uuid not null references public.routes(id) on delete cascade,
  seller_id uuid not null references auth.users(id) on delete cascade,
  started_at timestamptz,
  completed_at timestamptz,
  current_store_id uuid references public.stores(id) on delete set null,
  status text not null default 'pending'
    check (status in ('pending','active','completed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index if not exists idx_route_executions_seller_status
on public.route_executions(seller_id, status)
where deleted_at is null;

create index if not exists idx_route_executions_route_seller
on public.route_executions(route_id, seller_id)
where deleted_at is null;

create unique index if not exists idx_route_executions_one_active_per_seller
on public.route_executions(seller_id)
where status = 'active'
  and deleted_at is null;

drop trigger if exists trg_route_executions_updated_at on public.route_executions;

create trigger trg_route_executions_updated_at
before update on public.route_executions
for each row
execute function public.set_updated_at();

alter table public.route_executions enable row level security;

grant usage on schema public to authenticated;
grant select, insert, update on public.route_executions to authenticated;

drop policy if exists "Sellers can read own route executions" on public.route_executions;
drop policy if exists "Sellers can create own route executions" on public.route_executions;
drop policy if exists "Sellers can update own route executions" on public.route_executions;
drop policy if exists "Admins can manage route executions" on public.route_executions;

create policy "Sellers can read own route executions"
on public.route_executions
for select
to authenticated
using (seller_id = auth.uid());

create policy "Sellers can create own route executions"
on public.route_executions
for insert
to authenticated
with check (seller_id = auth.uid());

create policy "Sellers can update own route executions"
on public.route_executions
for update
to authenticated
using (seller_id = auth.uid())
with check (seller_id = auth.uid());

create policy "Admins can manage route executions"
on public.route_executions
for all
to authenticated
using (
  exists (
    select 1
    from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid()
      and ur.deleted_at is null
      and r.name = 'Administrador'
  )
)
with check (
  exists (
    select 1
    from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid()
      and ur.deleted_at is null
      and r.name = 'Administrador'
  )
);
