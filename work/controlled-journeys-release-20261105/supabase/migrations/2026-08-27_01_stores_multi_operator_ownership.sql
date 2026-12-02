begin;

alter table public.stores
  add column if not exists owner_operator_id uuid;

do $$
declare
  matca_operator_id uuid;
  matca_count integer;
  total_stores integer;
  null_owner_stores integer;
  distribution record;
begin
  select count(*), min(id::text)::uuid
  into matca_count, matca_operator_id
from public.operators
  where code = 'MATCA'
    and name = 'MATCA'
    and type = 'OWNER'
    and active = true;

  if matca_count <> 1 or matca_operator_id is null then
    raise exception 'Expected exactly one active MATCA OWNER operator, found %', matca_count;
  end if;

  select count(*) into total_stores from public.stores;

  update public.stores
  set owner_operator_id = matca_operator_id
  where owner_operator_id is null;

  select count(*) into null_owner_stores
  from public.stores
  where owner_operator_id is null;

  if null_owner_stores <> 0 then
    raise exception 'Stores ownership backfill incomplete: % stores remain without owner_operator_id', null_owner_stores;
  end if;

  raise notice 'Stores ownership backfill completed. total_stores=%, null_owner_stores=%', total_stores, null_owner_stores;

  for distribution in
    select operators.code, operators.name, count(stores.id) as store_count
    from public.stores stores
    join public.operators operators on operators.id = stores.owner_operator_id
    group by operators.code, operators.name
    order by operators.code
  loop
    raise notice 'Stores by operator: code=%, name=%, count=%', distribution.code, distribution.name, distribution.store_count;
  end loop;
end $$;

alter table public.stores
  alter column owner_operator_id set not null;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'stores_owner_operator_id_fkey'
      and conrelid = 'public.stores'::regclass
  ) then
    alter table public.stores
      add constraint stores_owner_operator_id_fkey
      foreign key (owner_operator_id)
      references public.operators(id)
      on delete restrict;
  end if;
end $$;

create index if not exists idx_stores_owner_operator_id
on public.stores(owner_operator_id);

alter table public.stores enable row level security;
alter table public.store_locations enable row level security;
alter table public.route_stores enable row level security;

grant select, insert, update on public.stores to authenticated;
grant select, insert, update on public.store_locations to authenticated;
grant select, insert, update, delete on public.route_stores to authenticated;

drop policy if exists admin_manage_stores on public.stores;
create policy admin_manage_stores
on public.stores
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

drop policy if exists members_read_own_operator_stores on public.stores;
create policy members_read_own_operator_stores
on public.stores
for select
to authenticated
using (
  exists (
    select 1
    from public.user_operator_memberships membership
    where membership.user_id = auth.uid()
      and membership.active = true
      and membership.operator_id = stores.owner_operator_id
  )
);

drop policy if exists members_insert_own_operator_stores on public.stores;
create policy members_insert_own_operator_stores
on public.stores
for insert
to authenticated
with check (
  exists (
    select 1
    from public.user_operator_memberships membership
    where membership.user_id = auth.uid()
      and membership.active = true
      and membership.operator_id = stores.owner_operator_id
  )
);

drop policy if exists members_update_own_operator_stores on public.stores;
create policy members_update_own_operator_stores
on public.stores
for update
to authenticated
using (
  exists (
    select 1
    from public.user_operator_memberships membership
    where membership.user_id = auth.uid()
      and membership.active = true
      and membership.operator_id = stores.owner_operator_id
  )
)
with check (
  exists (
    select 1
    from public.user_operator_memberships membership
    where membership.user_id = auth.uid()
      and membership.active = true
      and membership.operator_id = stores.owner_operator_id
  )
);

drop policy if exists admin_manage_store_locations on public.store_locations;
create policy admin_manage_store_locations
on public.store_locations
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

drop policy if exists members_manage_own_operator_store_locations on public.store_locations;
create policy members_manage_own_operator_store_locations
on public.store_locations
for all
to authenticated
using (
  exists (
    select 1
    from public.stores store
    join public.user_operator_memberships membership
      on membership.user_id = auth.uid()
     and membership.active = true
     and membership.operator_id = store.owner_operator_id
    where store.id = store_locations.store_id
  )
)
with check (
  exists (
    select 1
    from public.stores store
    join public.user_operator_memberships membership
      on membership.user_id = auth.uid()
     and membership.active = true
     and membership.operator_id = store.owner_operator_id
    where store.id = store_locations.store_id
  )
);

drop policy if exists admin_manage_route_stores on public.route_stores;
create policy admin_manage_route_stores
on public.route_stores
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

drop policy if exists members_manage_route_stores_by_store_owner on public.route_stores;
create policy members_manage_route_stores_by_store_owner
on public.route_stores
for all
to authenticated
using (
  exists (
    select 1
    from public.stores store
    join public.user_operator_memberships membership
      on membership.user_id = auth.uid()
     and membership.active = true
     and membership.operator_id = store.owner_operator_id
    where store.id = route_stores.store_id
  )
)
with check (
  exists (
    select 1
    from public.stores store
    join public.user_operator_memberships membership
      on membership.user_id = auth.uid()
     and membership.active = true
     and membership.operator_id = store.owner_operator_id
    where store.id = route_stores.store_id
  )
);

commit;
