begin;

create or replace function public.assign_fixed_route_to_user(
  p_route_id uuid,
  p_user_id uuid,
  p_assigned_date date default current_date
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  route_owner_id uuid;
  assignment_id uuid;
  operational_role text;
  make_primary boolean;
begin
  if not exists (
    select 1
    from public.user_roles ur
    join public.roles role on role.id = ur.role_id
    where ur.user_id = auth.uid()
      and ur.deleted_at is null
      and role.name in ('Administrador', 'Supervisor')
  ) then
    raise exception 'Solo administracion puede asignar una ruta fija.';
  end if;

  select route.owner_operator_id
  into route_owner_id
  from public.routes route
  where route.id = p_route_id
    and route.deleted_at is null
  for update;

  if route_owner_id is null then
    raise exception 'La ruta no existe o no tiene operador propietario.';
  end if;

  select role.name
  into operational_role
  from public.user_roles ur
  join public.roles role on role.id = ur.role_id
  where ur.user_id = p_user_id
    and ur.deleted_at is null
    and role.name in ('Prospector', 'Vendedor')
  order by case when role.name = 'Prospector' then 0 else 1 end
  limit 1;

  if operational_role is null then
    raise exception 'El responsable debe tener rol Prospector o Vendedor activo.';
  end if;

  select not exists (
    select 1
    from public.user_operator_memberships membership
    where membership.user_id = p_user_id
      and membership.active = true
      and membership.is_primary = true
  ) into make_primary;

  insert into public.user_operator_memberships (
    user_id,
    operator_id,
    role_label,
    is_primary,
    active
  ) values (
    p_user_id,
    route_owner_id,
    operational_role,
    make_primary,
    true
  )
  on conflict (user_id, operator_id)
  do update set
    role_label = excluded.role_label,
    active = true,
    updated_at = now();

  update public.routes
  set default_seller_id = null,
      updated_at = now()
  where owner_operator_id = route_owner_id
    and default_seller_id = p_user_id
    and id <> p_route_id;

  update public.routes
  set default_seller_id = p_user_id,
      updated_at = now()
  where id = p_route_id;

  update public.route_assignments assignment
  set is_active = false,
      updated_at = now()
  where assignment.is_active = true
    and (
      assignment.route_id = p_route_id
      or (
        assignment.user_id = p_user_id
        and assignment.route_id in (
          select route.id
          from public.routes route
          where route.owner_operator_id = route_owner_id
        )
      )
    );

  insert into public.route_assignments (
    route_id,
    user_id,
    assigned_date,
    is_active
  ) values (
    p_route_id,
    p_user_id,
    p_assigned_date,
    true
  )
  returning id into assignment_id;

  return assignment_id;
end;
$$;

revoke all on function public.assign_fixed_route_to_user(uuid, uuid, date) from public;
grant execute on function public.assign_fixed_route_to_user(uuid, uuid, date) to authenticated;

create or replace function public.clear_fixed_route_user(p_route_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not exists (
    select 1
    from public.user_roles ur
    join public.roles role on role.id = ur.role_id
    where ur.user_id = auth.uid()
      and ur.deleted_at is null
      and role.name in ('Administrador', 'Supervisor')
  ) then
    raise exception 'Solo administracion puede retirar una ruta fija.';
  end if;

  update public.routes
  set default_seller_id = null,
      updated_at = now()
  where id = p_route_id;

  update public.route_assignments
  set is_active = false,
      updated_at = now()
  where route_id = p_route_id
    and is_active = true;
end;
$$;

revoke all on function public.clear_fixed_route_user(uuid) from public;
grant execute on function public.clear_fixed_route_user(uuid) to authenticated;

commit;
