create table if not exists public.route_receptions (
  id uuid primary key,
  reception_number text not null unique,
  route_closure_id uuid not null references public.route_closures(id) on delete cascade,
  supervisor_id uuid not null references auth.users(id) on delete restrict,
  received_at timestamptz not null,
  total_expected_units numeric(12, 2) not null default 0,
  total_received_units numeric(12, 2) not null default 0,
  has_discrepancies boolean not null default false,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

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
add column if not exists reception_status text
check (
  reception_status is null
  or reception_status in ('pending', 'received', 'received_with_discrepancies', 'cancelled')
);

alter table public.route_closures
add column if not exists reception_id uuid;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'route_closures_reception_id_fkey'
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

drop trigger if exists trg_route_receptions_updated_at on public.route_receptions;

create trigger trg_route_receptions_updated_at
before update on public.route_receptions
for each row
execute function public.set_updated_at();
