create table if not exists public.route_assignments (
  id uuid primary key default gen_random_uuid(),
  route_id uuid not null references public.routes(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  assigned_date date not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_route_assignments_user_date
on public.route_assignments(user_id, assigned_date, is_active);

create index if not exists idx_route_assignments_route_date
on public.route_assignments(route_id, assigned_date, is_active);

create unique index if not exists idx_route_assignments_one_active_route_per_day
on public.route_assignments(route_id, assigned_date)
where is_active = true;

create unique index if not exists idx_route_assignments_one_active_user_per_day
on public.route_assignments(user_id, assigned_date)
where is_active = true;

drop trigger if exists trg_route_assignments_updated_at on public.route_assignments;

create trigger trg_route_assignments_updated_at
before update on public.route_assignments
for each row
execute function public.set_updated_at();
