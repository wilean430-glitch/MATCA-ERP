begin;

do $$
declare
  missing_columns text[];
begin
  if to_regclass('public.stores') is null then
    raise exception 'ABORTED: required table public.stores does not exist.';
  end if;

  if to_regclass('public.store_locations') is null then
    raise exception 'ABORTED: required table public.store_locations does not exist.';
  end if;

  if to_regclass('public.operators') is null then
    raise exception 'ABORTED: required table public.operators does not exist.';
  end if;

  if to_regclass('public.user_operator_memberships') is null then
    raise exception 'ABORTED: required table public.user_operator_memberships does not exist.';
  end if;

  select array_agg(format('%s.%s', table_name, column_name) order by table_name, column_name)
  into missing_columns
  from (
    values
      ('stores', 'id'),
      ('stores', 'code'),
      ('stores', 'name'),
      ('stores', 'commercial_name'),
      ('stores', 'address'),
      ('stores', 'reference'),
      ('stores', 'owner_operator_id'),
      ('stores', 'deleted_at'),
      ('store_locations', 'store_id'),
      ('store_locations', 'latitude'),
      ('store_locations', 'longitude'),
      ('store_locations', 'is_primary'),
      ('operators', 'id'),
      ('operators', 'code'),
      ('operators', 'name'),
      ('operators', 'type'),
      ('operators', 'active'),
      ('user_operator_memberships', 'user_id'),
      ('user_operator_memberships', 'operator_id'),
      ('user_operator_memberships', 'active')
  ) as required(table_name, column_name)
  where not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = required.table_name
      and column_name = required.column_name
  );

  if missing_columns is not null then
    raise exception 'ABORTED: missing required columns for commercial store map RPC: %', array_to_string(missing_columns, ', ');
  end if;
end $$;

create or replace function public.get_commercial_store_map()
returns table (
  store_id uuid,
  store_code text,
  store_name text,
  address text,
  reference text,
  latitude numeric,
  longitude numeric,
  owner_operator_id uuid,
  owner_operator_code text,
  owner_operator_name text,
  owner_operator_type text,
  is_own_store boolean
)
language sql
security definer
set search_path = public
as $$
  with active_memberships as (
    select membership.operator_id
    from public.user_operator_memberships membership
    where membership.user_id = auth.uid()
      and membership.active = true
  ),
  primary_locations as (
    select distinct on (location.store_id)
      location.store_id,
      location.latitude,
      location.longitude
    from public.store_locations location
    order by location.store_id, coalesce(location.is_primary, false) desc
  )
  select
    store.id as store_id,
    store.code as store_code,
    coalesce(nullif(store.commercial_name, ''), store.name) as store_name,
    store.address,
    store.reference,
    location.latitude,
    location.longitude,
    operator.id as owner_operator_id,
    operator.code as owner_operator_code,
    operator.name as owner_operator_name,
    operator.type as owner_operator_type,
    exists (
      select 1
      from active_memberships membership
      where membership.operator_id = store.owner_operator_id
    ) as is_own_store
  from public.stores store
  join public.operators operator
    on operator.id = store.owner_operator_id
   and operator.active = true
  left join primary_locations location
    on location.store_id = store.id
  where auth.uid() is not null
    and store.deleted_at is null
  order by is_own_store desc, operator.code, store_name;
$$;

revoke all on function public.get_commercial_store_map() from public;
grant execute on function public.get_commercial_store_map() to authenticated;

commit;
