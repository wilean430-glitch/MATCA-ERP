begin;

do $$
declare
  missing_columns text[];
begin
  if to_regclass('public.routes') is null then
    raise exception 'ABORTED: required table public.routes does not exist.';
  end if;

  if to_regclass('public.route_assignments') is null then
    raise exception 'ABORTED: required table public.route_assignments does not exist.';
  end if;

  if to_regclass('public.user_operator_memberships') is null then
    raise exception 'ABORTED: required table public.user_operator_memberships does not exist.';
  end if;

  select array_agg(format('%s.%s', table_name, column_name) order by table_name, column_name)
  into missing_columns
  from (
    values
      ('routes', 'id'),
      ('routes', 'owner_operator_id'),
      ('route_assignments', 'route_id'),
      ('route_assignments', 'user_id'),
      ('route_assignments', 'is_active'),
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
    raise exception 'ABORTED: missing required columns for route assignment operator guard: %', array_to_string(missing_columns, ', ');
  end if;
end $$;

create or replace function public.validate_route_assignment_operator_membership()
returns trigger
language plpgsql
as $$
declare
  route_owner_operator_id uuid;
begin
  if coalesce(new.is_active, true) is not true then
    return new;
  end if;

  select owner_operator_id
  into route_owner_operator_id
  from public.routes
  where id = new.route_id;

  if route_owner_operator_id is null then
    raise exception 'Route assignment validation failed: route_id % was not found or has no owner_operator_id.', new.route_id;
  end if;

  if not exists (
    select 1
    from public.user_operator_memberships membership
    where membership.user_id = new.user_id
      and membership.operator_id = route_owner_operator_id
      and membership.active = true
  ) then
    raise exception 'Route assignment validation failed: seller % does not belong to the route operator.', new.user_id;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_validate_route_assignment_operator_membership on public.route_assignments;
create trigger trg_validate_route_assignment_operator_membership
before insert or update of route_id, user_id, is_active on public.route_assignments
for each row
execute function public.validate_route_assignment_operator_membership();

create index if not exists idx_user_operator_memberships_user_operator_active
on public.user_operator_memberships(user_id, operator_id, active);

commit;
