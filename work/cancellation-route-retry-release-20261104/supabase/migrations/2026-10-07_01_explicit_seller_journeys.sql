begin;

create table if not exists public.seller_journeys (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references auth.users(id),
  operator_id uuid references public.operators(id),
  route_id uuid references public.routes(id),
  started_at timestamptz not null,
  finished_at timestamptz,
  status text not null default 'active' check (status in ('active', 'completed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (finished_at is null or finished_at >= started_at),
  check ((status = 'active' and finished_at is null) or (status = 'completed' and finished_at is not null))
);
create unique index if not exists idx_seller_journeys_one_active
  on public.seller_journeys(seller_id) where status = 'active' and deleted_at is null;
create index if not exists idx_seller_journeys_history on public.seller_journeys(seller_id, started_at desc);
alter table public.seller_journeys enable row level security;
grant select, insert, update on public.seller_journeys to authenticated;
drop policy if exists seller_journeys_owner on public.seller_journeys;
create policy seller_journeys_owner on public.seller_journeys for all to authenticated
  using (seller_id = auth.uid()) with check (seller_id = auth.uid());
drop policy if exists seller_journeys_supervision on public.seller_journeys;
create policy seller_journeys_supervision on public.seller_journeys for all to authenticated
  using (exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid() and ur.deleted_at is null and r.name in ('Administrador', 'Supervisor')))
  with check (exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid() and ur.deleted_at is null and r.name in ('Administrador', 'Supervisor')));

alter table public.sales add column if not exists superseded_by uuid references public.sales(id);
alter table public.sale_items add column if not exists superseded_by uuid references public.sale_items(id);
alter table public.route_executions add column if not exists operator_id uuid references public.operators(id);
alter table public.route_executions add column if not exists seller_load_id uuid references public.seller_loads(id);
alter table public.route_closures alter column route_plan_id drop not null;
alter table public.route_closures
  add column if not exists route_id uuid references public.routes(id),
  add column if not exists route_execution_id uuid references public.route_executions(id),
  add column if not exists operator_id uuid references public.operators(id),
  add column if not exists journey_id uuid references public.seller_journeys(id),
  add column if not exists closed_at timestamptz,
  add column if not exists observations text,
  add column if not exists assigned_stores integer,
  add column if not exists visited_stores integer,
  add column if not exists pending_stores integer,
  add column if not exists sales_count integer,
  add column if not exists total_sold numeric,
  add column if not exists total_collected numeric,
  add column if not exists pieces_sold numeric;

-- Preserve any legacy status choices while supporting the app's explicit close.
do $$ declare c record; begin
  for c in select conname, pg_get_expr(conbin, conrelid) as expression from pg_constraint
    where conrelid = 'public.route_closures'::regclass and contype = 'c'
      and pg_get_expr(conbin, conrelid) ~ '\mstatus\M'
  loop
    execute format('alter table public.route_closures drop constraint %I', c.conname);
    execute format('alter table public.route_closures add constraint %I check ((%s) or status = %L)', c.conname, c.expression, 'closed');
  end loop;
end $$;

create or replace function public.keep_commercial_repair_tombstone() returns trigger
language plpgsql set search_path = public as $$ begin
  if old.superseded_by is not null and (new.deleted_at is null or new.superseded_by is distinct from old.superseded_by) then
    raise exception 'Este registro fue conciliado; sincroniza usando su identificador sustituto.' using errcode = '23514';
  end if;
  return new;
end $$;
drop trigger if exists keep_repaired_sale on public.sales;
create trigger keep_repaired_sale before update on public.sales for each row execute function public.keep_commercial_repair_tombstone();
drop trigger if exists keep_repaired_sale_item on public.sale_items;
create trigger keep_repaired_sale_item before update on public.sale_items for each row execute function public.keep_commercial_repair_tombstone();

create or replace function public.keep_finished_seller_journey() returns trigger
language plpgsql set search_path = public as $$ begin
  if old.status = 'completed' and (new.status <> 'completed' or new.finished_at is distinct from old.finished_at or new.started_at is distinct from old.started_at) then
    raise exception 'La jornada ya fue terminada; inicia una nueva jornada.' using errcode = '23514';
  end if;
  return new;
end $$;
drop trigger if exists keep_finished_journey on public.seller_journeys;
create trigger keep_finished_journey before update on public.seller_journeys for each row execute function public.keep_finished_seller_journey();
notify pgrst, 'reload schema';
commit;
