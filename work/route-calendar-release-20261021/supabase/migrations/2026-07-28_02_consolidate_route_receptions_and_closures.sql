begin;

create table if not exists public.route_receptions (
  id uuid primary key,
  reception_number text not null unique,
  route_closure_id uuid not null references public.route_closures(id) on delete cascade,
  supervisor_id uuid not null references auth.users(id) on delete restrict,
  received_by uuid references auth.users(id) on delete restrict,
  received_at timestamptz not null,
  total_expected_units numeric(12, 2) not null default 0,
  total_received_units numeric(12, 2) not null default 0,
  cash_expected numeric(12, 2) not null default 0,
  cash_received numeric(12, 2) not null default 0,
  cash_difference numeric(12, 2) not null default 0,
  has_discrepancies boolean not null default false,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.route_receptions
  add column if not exists received_by uuid references auth.users(id) on delete restrict,
  add column if not exists cash_expected numeric(12, 2) not null default 0,
  add column if not exists cash_received numeric(12, 2) not null default 0,
  add column if not exists cash_difference numeric(12, 2) not null default 0,
  add column if not exists notes text,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

create table if not exists public.route_reception_items (
  id uuid primary key,
  route_reception_id uuid not null references public.route_receptions(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete restrict,
  expected_quantity numeric(12, 2) not null default 0,
  received_quantity numeric(12, 2) not null default 0,
  discrepancy_quantity numeric(12, 2) not null default 0,
  discrepancy_reason text
);

alter table public.route_closures
  add column if not exists reception_status text,
  add column if not exists reception_id uuid,
  add column if not exists operational_closure_status text,
  add column if not exists daily_closure_status text,
  add column if not exists daily_closure_closed_at timestamptz,
  add column if not exists daily_closure_closed_by uuid references auth.users(id) on delete restrict,
  add column if not exists daily_closure_closed_by_name text,
  add column if not exists daily_closure_received_cash numeric(12, 2),
  add column if not exists daily_closure_cash_difference numeric(12, 2),
  add column if not exists daily_closure_justification jsonb,
  add column if not exists daily_closure_snapshot jsonb;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'route_closures_reception_status_check'
  ) then
    alter table public.route_closures
      add constraint route_closures_reception_status_check
      check (
        reception_status is null
        or reception_status in ('pending', 'received', 'received_with_discrepancies', 'cancelled')
      );
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'route_closures_operational_closure_status_check'
  ) then
    alter table public.route_closures
      add constraint route_closures_operational_closure_status_check
      check (
        operational_closure_status is null
        or operational_closure_status in ('pending_closure', 'with_differences', 'ready_to_close', 'closed')
      );
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'route_closures_daily_closure_status_check'
  ) then
    alter table public.route_closures
      add constraint route_closures_daily_closure_status_check
      check (
        daily_closure_status is null
        or daily_closure_status in ('pending_closure', 'with_differences', 'ready_to_close', 'closed')
      );
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'route_closures_reception_id_fkey'
  ) then
    alter table public.route_closures
      add constraint route_closures_reception_id_fkey
      foreign key (reception_id)
      references public.route_receptions(id)
      on delete set null;
  end if;
end $$;

create index if not exists idx_route_receptions_route_closure
on public.route_receptions(route_closure_id);

create index if not exists idx_route_receptions_supervisor
on public.route_receptions(supervisor_id);

create index if not exists idx_route_receptions_received_at
on public.route_receptions(received_at);

create index if not exists idx_route_reception_items_reception
on public.route_reception_items(route_reception_id);

create index if not exists idx_route_closures_daily_status
on public.route_closures(daily_closure_status, daily_closure_closed_at);

drop trigger if exists trg_route_receptions_updated_at on public.route_receptions;
create trigger trg_route_receptions_updated_at
before update on public.route_receptions
for each row
execute function public.set_updated_at();

alter table public.route_receptions enable row level security;
alter table public.route_reception_items enable row level security;
grant select, insert, update on public.route_receptions to authenticated;
grant select, insert, update on public.route_reception_items to authenticated;

drop policy if exists "Admins and supervisors manage route receptions" on public.route_receptions;
drop policy if exists "Admins and supervisors manage route reception items" on public.route_reception_items;

create policy "Admins and supervisors manage route receptions"
on public.route_receptions
for all
to authenticated
using (
  exists (
    select 1 from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid()
      and ur.deleted_at is null
      and r.name in ('Administrador', 'Supervisor')
  )
)
with check (
  exists (
    select 1 from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid()
      and ur.deleted_at is null
      and r.name in ('Administrador', 'Supervisor')
  )
);

create policy "Admins and supervisors manage route reception items"
on public.route_reception_items
for all
to authenticated
using (
  exists (
    select 1 from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid()
      and ur.deleted_at is null
      and r.name in ('Administrador', 'Supervisor')
  )
)
with check (
  exists (
    select 1 from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid()
      and ur.deleted_at is null
      and r.name in ('Administrador', 'Supervisor')
  )
);

commit;
