begin;

do $$
declare
  required_table text;
  missing_columns text[];
begin
  foreach required_table in array array[
    'public.stores',
    'public.store_locations',
    'public.operators',
    'public.user_operator_memberships',
    'public.roles',
    'public.user_roles',
    'public.routes',
    'public.route_stores',
    'public.store_transfer_requests'
  ]
  loop
    if to_regclass(required_table) is null then
      raise exception 'ABORTED: required table % does not exist. Multi-operator integrity report cannot continue safely.', required_table;
    end if;
  end loop;

  select array_agg(format('%s.%s', table_name, column_name) order by table_name, column_name)
  into missing_columns
  from (
    values
      ('stores', 'id'),
      ('stores', 'name'),
      ('stores', 'commercial_name'),
      ('stores', 'owner_operator_id'),
      ('stores', 'route_id'),
      ('stores', 'deleted_at'),
      ('store_locations', 'store_id'),
      ('store_locations', 'latitude'),
      ('store_locations', 'longitude'),
      ('store_locations', 'is_primary'),
      ('operators', 'id'),
      ('operators', 'name'),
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
      ('routes', 'name'),
      ('routes', 'owner_operator_id'),
      ('routes', 'deleted_at'),
      ('route_stores', 'id'),
      ('route_stores', 'route_id'),
      ('route_stores', 'store_id'),
      ('route_stores', 'is_active'),
      ('store_transfer_requests', 'id'),
      ('store_transfer_requests', 'store_id'),
      ('store_transfer_requests', 'requesting_operator_id'),
      ('store_transfer_requests', 'owner_operator_id'),
      ('store_transfer_requests', 'status')
  ) as required(table_name, column_name)
  where not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = required.table_name
      and column_name = required.column_name
  );

  if missing_columns is not null then
    raise exception 'ABORTED: missing required columns for multi-operator integrity report: %', array_to_string(missing_columns, ', ');
  end if;
end $$;

create or replace function public.get_multi_operator_integrity_report()
returns table (
  finding_type text,
  severity text,
  entity_type text,
  entity_id uuid,
  operator_id uuid,
  related_operator_id uuid,
  title text,
  detail text,
  action_path text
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
  current_access as (
    select exists (
      select 1
      from public.user_roles user_role
      join public.roles role on role.id = user_role.role_id
      where user_role.user_id = auth.uid()
        and user_role.deleted_at is null
        and role.name = 'Administrador'
    ) as is_admin
  ),
  primary_locations as (
    select distinct on (location.store_id)
      location.store_id,
      location.latitude,
      location.longitude
    from public.store_locations location
    order by location.store_id, coalesce(location.is_primary, false) desc
  ),
  findings as (
    select
      'STORE_OWNER_MISSING'::text as finding_type,
      'CRITICAL'::text as severity,
      'STORE'::text as entity_type,
      store.id as entity_id,
      store.owner_operator_id as operator_id,
      null::uuid as related_operator_id,
      'Tienda sin operador valido'::text as title,
      format('La tienda %s no tiene owner_operator_id valido.', coalesce(nullif(store.commercial_name, ''), store.name, store.id::text)) as detail,
      ('/tiendas?storeId=' || store.id::text)::text as action_path
    from public.stores store
    left join public.operators operator on operator.id = store.owner_operator_id
    cross join current_access access
    where access.is_admin
      and store.deleted_at is null
      and (store.owner_operator_id is null or operator.id is null)

    union all

    select
      'STORE_MISSING_GPS'::text,
      'WARNING'::text,
      'STORE'::text,
      store.id,
      store.owner_operator_id,
      null::uuid,
      'Tienda sin GPS'::text,
      format('La tienda %s no tiene coordenadas primarias completas.', coalesce(nullif(store.commercial_name, ''), store.name, store.id::text)),
      ('/tiendas?storeId=' || store.id::text)::text
    from public.stores store
    left join primary_locations location on location.store_id = store.id
    cross join current_access access
    where store.deleted_at is null
      and (location.latitude is null or location.longitude is null)
      and (
        access.is_admin
        or exists (select 1 from active_memberships membership where membership.operator_id = store.owner_operator_id)
      )

    union all

    select
      'STORE_ROUTE_OWNER_MISMATCH'::text,
      'CRITICAL'::text,
      'STORE'::text,
      store.id,
      store.owner_operator_id,
      route.owner_operator_id,
      'Tienda apunta a ruta de otro operador'::text,
      format('La tienda %s apunta a la ruta %s, pero pertenecen a operadores diferentes.', coalesce(nullif(store.commercial_name, ''), store.name, store.id::text), coalesce(route.name, route.id::text)),
      ('/tiendas?storeId=' || store.id::text)::text
    from public.stores store
    join public.routes route on route.id = store.route_id
    cross join current_access access
    where store.deleted_at is null
      and store.owner_operator_id is distinct from route.owner_operator_id
      and (
        access.is_admin
        or exists (
          select 1
          from active_memberships membership
          where membership.operator_id in (store.owner_operator_id, route.owner_operator_id)
        )
      )

    union all

    select
      'ACTIVE_ROUTE_STORE_OWNER_MISMATCH'::text,
      'CRITICAL'::text,
      'ROUTE_STORE'::text,
      route_store.id,
      route.owner_operator_id,
      store.owner_operator_id,
      'Ruta activa contiene tienda de otro operador'::text,
      format('La ruta %s contiene activamente la tienda %s, pero pertenecen a operadores diferentes.', coalesce(route.name, route.id::text), coalesce(nullif(store.commercial_name, ''), store.name, store.id::text)),
      ('/rutas')::text
    from public.route_stores route_store
    join public.routes route on route.id = route_store.route_id
    join public.stores store on store.id = route_store.store_id
    cross join current_access access
    where route_store.is_active = true
      and route.owner_operator_id is distinct from store.owner_operator_id
      and (
        access.is_admin
        or exists (
          select 1
          from active_memberships membership
          where membership.operator_id in (route.owner_operator_id, store.owner_operator_id)
        )
      )

    union all

    select
      'STALE_PENDING_TRANSFER_REQUEST'::text,
      'WARNING'::text,
      'STORE_TRANSFER_REQUEST'::text,
      request.id,
      request.owner_operator_id,
      request.requesting_operator_id,
      'Solicitud pendiente con propietario desactualizado'::text,
      format('La solicitud %s sigue pendiente, pero la tienda ya no pertenece al operador dueño registrado en la solicitud.', request.id::text),
      ('/solicitudes-cesion')::text
    from public.store_transfer_requests request
    join public.stores store on store.id = request.store_id
    cross join current_access access
    where request.status = 'PENDING'
      and store.owner_operator_id is distinct from request.owner_operator_id
      and (
        access.is_admin
        or exists (
          select 1
          from active_memberships membership
          where membership.operator_id in (request.owner_operator_id, request.requesting_operator_id, store.owner_operator_id)
        )
      )

    union all

    select
      'ROUTE_OWNER_MISSING'::text,
      'CRITICAL'::text,
      'ROUTE'::text,
      route.id,
      route.owner_operator_id,
      null::uuid,
      'Ruta sin operador valido'::text,
      format('La ruta %s no tiene owner_operator_id valido.', coalesce(route.name, route.id::text)),
      ('/rutas')::text
    from public.routes route
    left join public.operators operator on operator.id = route.owner_operator_id
    cross join current_access access
    where access.is_admin
      and route.deleted_at is null
      and (route.owner_operator_id is null or operator.id is null)

    union all

    select
      'ACTIVE_ROUTE_WITHOUT_STORES'::text,
      'INFO'::text,
      'ROUTE'::text,
      route.id,
      route.owner_operator_id,
      null::uuid,
      'Ruta activa sin tiendas'::text,
      format('La ruta %s no tiene tiendas activas asignadas.', coalesce(route.name, route.id::text)),
      ('/rutas')::text
    from public.routes route
    cross join current_access access
    where route.deleted_at is null
      and not exists (
        select 1
        from public.route_stores route_store
        where route_store.route_id = route.id
          and route_store.is_active = true
      )
      and (
        access.is_admin
        or exists (select 1 from active_memberships membership where membership.operator_id = route.owner_operator_id)
      )
  )
  select *
  from findings
  order by
    case findings.severity
      when 'CRITICAL' then 1
      when 'WARNING' then 2
      else 3
    end,
    findings.finding_type,
    findings.title;
$$;

revoke all on function public.get_multi_operator_integrity_report() from public;
grant execute on function public.get_multi_operator_integrity_report() to authenticated;

commit;
