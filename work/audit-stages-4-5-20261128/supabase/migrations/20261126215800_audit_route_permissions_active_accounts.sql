-- REVIEW CANDIDATE ONLY: tested locally; NOT applied to hosted Supabase.
-- No business data updates; retain existing grants and restrictive operator policies.
begin;
drop policy if exists route_editor_update_boundary on public.routes;
create policy route_editor_update_boundary on public.routes
  as restrictive for update to authenticated
  using (sync_private.can_supervise(owner_operator_id))
  with check (sync_private.can_supervise(owner_operator_id));

alter function public.apply_operator_inventory_movement() set search_path = '';
alter function public.default_operation_operator_fields() set search_path = '';
alter function public.default_product_owner_operator() set search_path = '';
alter function public.default_sale_item_operator_fields() set search_path = '';
alter function public.resolve_user_primary_operator_id(input_user_id uuid) set search_path = '';
alter function public.set_updated_at() set search_path = '';
alter function public.set_user_profile_display_name() set search_path = '';
alter function public.validate_route_assignment_operator_membership() set search_path = '';
alter function public.validate_route_store_operator_ownership() set search_path = '';

CREATE OR REPLACE FUNCTION public.get_commercial_store_map()
 RETURNS TABLE(store_id uuid, store_code text, store_name text, address text, reference text, latitude numeric, longitude numeric, owner_operator_id uuid, owner_operator_code text, owner_operator_name text, owner_operator_type text, is_own_store boolean)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with active_memberships as (
    select membership.operator_id
    from public.user_operator_memberships membership
    where membership.user_id = auth.uid()
      and membership.active = true
      and exists(select 1 from public.operators active_operator where active_operator.id=membership.operator_id and active_operator.active)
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
    and sync_private.has_role(array['Administrador','Supervisor','Vendedor','Prospector','Produccion','Socio'])
    and exists(select 1 from active_memberships)
    and store.deleted_at is null
  order by is_own_store desc, operator.code, store_name;
$function$;

CREATE OR REPLACE FUNCTION public.review_store_edit_permission_request(target_request_id uuid, allow_edit boolean, review_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  request_row public.store_edit_permission_requests%rowtype;
  reviewer_is_authorized boolean;
begin
  if not sync_private.has_role(array['Administrador','Supervisor','Vendedor','Prospector','Produccion','Socio']) then
    raise insufficient_privilege using message='La cuenta no está activa o no tiene acceso a esta operación.';
  end if;
  select * into request_row
  from public.store_edit_permission_requests
  where id = target_request_id
  for update;

  if not found or request_row.status <> 'PENDING' then
    raise exception 'La solicitud ya no esta pendiente o no existe.';
  end if;

  select exists (
    select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
    join public.user_operator_memberships m on m.user_id = ur.user_id
    where ur.user_id = auth.uid() and ur.deleted_at is null
      and r.name in ('Administrador', 'Supervisor') and r.deleted_at is null
      and m.operator_id = request_row.operator_id and m.active = true
      and sync_private.is_member(request_row.operator_id)
  ) into reviewer_is_authorized;

  if not reviewer_is_authorized then
    raise exception 'Solo administracion o supervision del operador puede resolver esta solicitud.';
  end if;

  update public.store_edit_permission_requests
  set status = case when allow_edit then 'APPROVED' else 'REJECTED' end,
      reviewed_by = auth.uid(),
      reviewed_at = now(),
      expires_at = case when allow_edit then now() + interval '24 hours' else null end,
      review_notes = nullif(trim(review_note), '')
  where id = target_request_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.update_store_with_permission(target_store_id uuid, store_changes jsonb, target_latitude numeric DEFAULT NULL::numeric, target_longitude numeric DEFAULT NULL::numeric)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  permission_row public.store_edit_permission_requests%rowtype;
  current_store public.stores%rowtype;
  primary_location_id uuid;
begin
  if not sync_private.has_role(array['Administrador','Supervisor','Vendedor','Prospector','Produccion','Socio']) then
    raise insufficient_privilege using message='La cuenta no está activa o no tiene acceso a esta operación.';
  end if;
  select * into permission_row
  from public.store_edit_permission_requests
  where store_id = target_store_id
    and requested_by = auth.uid()
    and status = 'APPROVED'
    and consumed_at is null
    and expires_at > now()
  order by reviewed_at desc
  limit 1
  for update;

  if not found then
    raise exception 'No tienes una autorizacion vigente para editar esta tienda.';
  end if;

  if exists (
    select 1 from jsonb_object_keys(coalesce(store_changes, '{}'::jsonb)) as key
    where key not in ('name', 'commercial_name', 'responsible', 'phone', 'address', 'reference')
  ) then
    raise exception 'La solicitud de edicion contiene campos no permitidos.';
  end if;

  select * into current_store from public.stores where id = target_store_id for update;
  if not found or current_store.owner_operator_id <> permission_row.operator_id then
    raise exception 'La tienda ya no pertenece al operador que autorizo la edicion.';
  end if;

  if not exists (
    select 1 from public.user_operator_memberships m
    where m.user_id = auth.uid() and m.operator_id = permission_row.operator_id and m.active = true
      and sync_private.is_member(permission_row.operator_id)
  ) then
    raise exception 'Ya no perteneces al operador que autorizo la edicion.';
  end if;

  update public.stores
  set name = coalesce(store_changes->>'name', name),
      commercial_name = coalesce(store_changes->>'commercial_name', commercial_name),
      responsible = case when store_changes ? 'responsible' then nullif(trim(store_changes->>'responsible'), '') else responsible end,
      phone = case when store_changes ? 'phone' then nullif(trim(store_changes->>'phone'), '') else phone end,
      address = case when store_changes ? 'address' then nullif(trim(store_changes->>'address'), '') else address end,
      reference = case when store_changes ? 'reference' then nullif(trim(store_changes->>'reference'), '') else reference end,
      updated_at = now()
  where id = target_store_id;

  if target_latitude is not null and target_longitude is not null then
    select id into primary_location_id
    from public.store_locations
    where store_id = target_store_id and is_primary = true
    limit 1;

    if primary_location_id is null then
      insert into public.store_locations(store_id, latitude, longitude, address, reference, is_primary)
      values (target_store_id, target_latitude, target_longitude, store_changes->>'address', store_changes->>'reference', true);
    else
      update public.store_locations
      set latitude = target_latitude,
          longitude = target_longitude,
          address = store_changes->>'address',
          reference = store_changes->>'reference'
      where id = primary_location_id;
    end if;
  end if;

  update public.store_edit_permission_requests set consumed_at = now() where id = permission_row.id;
end;
$function$;

commit;

