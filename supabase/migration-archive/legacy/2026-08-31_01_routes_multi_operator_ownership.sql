begin;

do $$
declare
  required_table text;
  missing_columns text[];
begin
  foreach required_table in array array[
    'public.operators',
    'public.user_operator_memberships',
    'public.roles',
    'public.user_roles',
    'public.routes',
    'public.stores',
    'public.route_stores'
  ]
  loop
    if to_regclass(required_table) is null then
      raise exception 'ABORTED: required table % does not exist. Routes multi-operator ownership cannot continue safely.', required_table;
    end if;
  end loop;

  select array_agg(format('%s.%s', table_name, column_name) order by table_name, column_name)
  into missing_columns
  from (
    values
      ('operators', 'id'),
      ('operators', 'code'),
      ('operators', 'name'),
      ('operators', 'type'),
      ('operators', 'active'),
      ('user_operator_memberships', 'user_id'),
      ('user_operator_memberships', 'operator_id'),
      ('user_operator_memberships', 'active'),
      ('roles', 'id'),
      ('roles', 'name'),
      ('user_roles', 'user_id'),
      ('user_roles', 'role_id'),
      ('user_roles', 'deleted_at'),
      ('routes', 'id'),
      ('routes', 'code'),
      ('routes', 'name'),
      ('stores', 'id'),
      ('stores', 'owner_operator_id'),
      ('route_stores', 'route_id'),
      ('route_stores', 'store_id')
  ) as required(table_name, column_name)
  where not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = required.table_name
      and column_name = required.column_name
  );

  if missing_columns is not null then
    raise exception 'ABORTED: missing required columns for routes multi-operator ownership: %', array_to_string(missing_columns, ', ');
  end if;
end $$;

alter table public.routes
  add column if not exists owner_operator_id uuid;

do $$
declare
  matca_operator_id uuid;
  matca_count integer;
  total_routes integer;
  null_owner_routes integer;
  ownership_mismatches integer;
begin
  select count(*), min(id::text)::uuid
  into matca_count, matca_operator_id
  from public.operators
  where code = 'MATCA'
    and name = 'MATCA'
    and type = 'OWNER'
    and active = true;

  if matca_count <> 1 or matca_operator_id is null then
    raise exception 'ABORTED: expected exactly one active MATCA OWNER operator, found %.', matca_count;
  end if;

  select count(*) into total_routes from public.routes;

  update public.routes
  set owner_operator_id = matca_operator_id
  where owner_operator_id is null;

  select count(*) into null_owner_routes
  from public.routes
  where owner_operator_id is null;

  if null_owner_routes <> 0 then
    raise exception 'ABORTED: routes ownership backfill incomplete. % routes remain without owner_operator_id.', null_owner_routes;
  end if;

  select count(*)
  into ownership_mismatches
  from public.route_stores route_store
  left join public.routes route on route.id = route_store.route_id
  left join public.stores store on store.id = route_store.store_id
  where route.id is null
     or store.id is null
     or route.owner_operator_id is distinct from store.owner_operator_id;

  if ownership_mismatches <> 0 then
    raise exception 'ABORTED: found % route_stores rows where route and store belong to different operators or cannot be resolved.', ownership_mismatches;
  end if;

  raise notice 'Routes ownership backfill completed. total_routes=%, null_owner_routes=%, route_store_mismatches=%',
    total_routes,
    null_owner_routes,
    ownership_mismatches;
end $$;

alter table public.routes
  alter column owner_operator_id set not null;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.routes'::regclass
      and conname = 'routes_owner_operator_id_fkey'
  ) then
    alter table public.routes
      add constraint routes_owner_operator_id_fkey
      foreign key (owner_operator_id)
      references public.operators(id)
      on delete restrict;
  end if;
end $$;

create index if not exists idx_routes_owner_operator_id
on public.routes(owner_operator_id);

create or replace function public.validate_route_store_operator_ownership()
returns trigger
language plpgsql
as $$
declare
  route_owner_operator_id uuid;
  store_owner_operator_id uuid;
begin
  select owner_operator_id
  into route_owner_operator_id
  from public.routes
  where id = new.route_id;

  if route_owner_operator_id is null then
    raise exception 'Route and store ownership validation failed: route_id % was not found or has no owner_operator_id.', new.route_id;
  end if;

  select owner_operator_id
  into store_owner_operator_id
  from public.stores
  where id = new.store_id;

  if store_owner_operator_id is null then
    raise exception 'Route and store ownership validation failed: store_id % was not found or has no owner_operator_id.', new.store_id;
  end if;

  if route_owner_operator_id is distinct from store_owner_operator_id then
    raise exception 'Route and store belong to different operators';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_validate_route_store_operator_ownership on public.route_stores;
create trigger trg_validate_route_store_operator_ownership
before insert or update on public.route_stores
for each row
execute function public.validate_route_store_operator_ownership();

alter table public.routes enable row level security;
alter table public.route_stores enable row level security;

grant select, insert, update, delete on public.routes to authenticated;
grant select, insert, update, delete on public.route_stores to authenticated;

drop policy if exists admin_manage_routes on public.routes;
create policy admin_manage_routes
on public.routes
for all
to authenticated
using (
  exists (
    select 1
    from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid()
      and ur.deleted_at is null
      and r.name in ('Administrador', 'Supervisor')
  )
)
with check (
  exists (
    select 1
    from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid()
      and ur.deleted_at is null
      and r.name in ('Administrador', 'Supervisor')
  )
);

drop policy if exists members_select_own_operator_routes on public.routes;
create policy members_select_own_operator_routes
on public.routes
for select
to authenticated
using (
  exists (
    select 1
    from public.user_operator_memberships membership
    where membership.user_id = auth.uid()
      and membership.active = true
      and membership.operator_id = routes.owner_operator_id
  )
);

drop policy if exists members_insert_own_operator_routes on public.routes;
create policy members_insert_own_operator_routes
on public.routes
for insert
to authenticated
with check (
  exists (
    select 1
    from public.user_operator_memberships membership
    where membership.user_id = auth.uid()
      and membership.active = true
      and membership.operator_id = routes.owner_operator_id
  )
);

drop policy if exists members_update_own_operator_routes on public.routes;
create policy members_update_own_operator_routes
on public.routes
for update
to authenticated
using (
  exists (
    select 1
    from public.user_operator_memberships membership
    where membership.user_id = auth.uid()
      and membership.active = true
      and membership.operator_id = routes.owner_operator_id
  )
)
with check (
  exists (
    select 1
    from public.user_operator_memberships membership
    where membership.user_id = auth.uid()
      and membership.active = true
      and membership.operator_id = routes.owner_operator_id
  )
);

drop policy if exists members_manage_route_stores_by_store_owner on public.route_stores;
create policy members_manage_route_stores_by_store_owner
on public.route_stores
for all
to authenticated
using (
  exists (
    select 1
    from public.routes route
    join public.stores store
      on store.id = route_stores.store_id
     and store.owner_operator_id = route.owner_operator_id
    join public.user_operator_memberships membership
      on membership.user_id = auth.uid()
     and membership.active = true
     and membership.operator_id = route.owner_operator_id
    where route.id = route_stores.route_id
  )
)
with check (
  exists (
    select 1
    from public.routes route
    join public.stores store
      on store.id = route_stores.store_id
     and store.owner_operator_id = route.owner_operator_id
    join public.user_operator_memberships membership
      on membership.user_id = auth.uid()
     and membership.active = true
     and membership.operator_id = route.owner_operator_id
    where route.id = route_stores.route_id
  )
);

commit;
