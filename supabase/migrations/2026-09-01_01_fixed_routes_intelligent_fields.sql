begin;

do $$
begin
  if to_regclass('public.routes') is null then
    raise exception 'ABORTED: required table public.routes does not exist.';
  end if;

  if not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'routes'
      and column_name = 'owner_operator_id'
  ) then
    raise exception 'ABORTED: routes.owner_operator_id is required before enabling fixed intelligent routes.';
  end if;

  if not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'routes'
      and column_name = 'deleted_at'
  ) then
    raise exception 'ABORTED: routes.deleted_at is required before enabling fixed intelligent routes.';
  end if;
end $$;

alter table public.routes
  add column if not exists visit_day text,
  add column if not exists max_stores integer,
  add column if not exists default_seller_id uuid;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.routes'::regclass
      and conname = 'routes_visit_day_check'
  ) then
    alter table public.routes
      add constraint routes_visit_day_check
      check (
        visit_day is null
        or visit_day in ('Lunes', 'Martes', 'Miercoles', 'Jueves', 'Viernes', 'Sabado', 'Domingo')
      );
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.routes'::regclass
      and conname = 'routes_max_stores_positive_check'
  ) then
    alter table public.routes
      add constraint routes_max_stores_positive_check
      check (max_stores is null or max_stores > 0);
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.routes'::regclass
      and conname = 'routes_default_seller_id_auth_users_fkey'
  ) then
    alter table public.routes
      add constraint routes_default_seller_id_auth_users_fkey
      foreign key (default_seller_id)
      references auth.users(id)
      on delete set null;
  end if;
end $$;

create index if not exists idx_routes_owner_visit_day
on public.routes(owner_operator_id, visit_day)
where deleted_at is null;

create index if not exists idx_routes_default_seller_id
on public.routes(default_seller_id)
where default_seller_id is not null;

commit;
