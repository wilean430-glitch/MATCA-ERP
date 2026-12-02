begin;

create table if not exists public.store_edit_permission_requests (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  operator_id uuid not null references public.operators(id) on delete cascade,
  requested_by uuid not null references auth.users(id) on delete cascade,
  status text not null default 'PENDING' check (status in ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
  reason text,
  review_notes text,
  created_at timestamptz not null default now(),
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  expires_at timestamptz,
  consumed_at timestamptz
);

create unique index if not exists idx_store_edit_requests_one_pending
  on public.store_edit_permission_requests(store_id, requested_by)
  where status = 'PENDING';

create index if not exists idx_store_edit_requests_review_queue
  on public.store_edit_permission_requests(operator_id, status, created_at);

alter table public.store_edit_permission_requests enable row level security;
grant select, insert on public.store_edit_permission_requests to authenticated;

drop policy if exists read_related_store_edit_requests on public.store_edit_permission_requests;
create policy read_related_store_edit_requests
on public.store_edit_permission_requests for select to authenticated
using (
  requested_by = auth.uid()
  or exists (
    select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
    join public.user_operator_memberships m on m.user_id = ur.user_id
    where ur.user_id = auth.uid() and ur.deleted_at is null and r.name in ('Administrador', 'Supervisor')
      and m.operator_id = store_edit_permission_requests.operator_id and m.active = true
  )
);

drop policy if exists prospectists_request_store_edit on public.store_edit_permission_requests;
create policy prospectists_request_store_edit
on public.store_edit_permission_requests for insert to authenticated
with check (
  requested_by = auth.uid()
  and status = 'PENDING'
  and exists (
    select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid() and ur.deleted_at is null and r.name = 'Prospector'
  )
  and exists (
    select 1 from public.user_operator_memberships m
    where m.user_id = auth.uid() and m.operator_id = store_edit_permission_requests.operator_id and m.active = true
  )
  and exists (
    select 1 from public.stores s
    where s.id = store_edit_permission_requests.store_id and s.owner_operator_id = store_edit_permission_requests.operator_id
  )
);

create or replace function public.review_store_edit_permission_request(
  target_request_id uuid,
  allow_edit boolean,
  review_note text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  request_row public.store_edit_permission_requests%rowtype;
  reviewer_is_authorized boolean;
begin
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
      and r.name in ('Administrador', 'Supervisor')
      and m.operator_id = request_row.operator_id and m.active = true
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
$$;

create or replace function public.update_store_with_permission(
  target_store_id uuid,
  store_changes jsonb,
  target_latitude numeric default null,
  target_longitude numeric default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  permission_row public.store_edit_permission_requests%rowtype;
  current_store public.stores%rowtype;
  primary_location_id uuid;
begin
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
$$;

revoke all on function public.review_store_edit_permission_request(uuid, boolean, text) from public;
revoke all on function public.update_store_with_permission(uuid, jsonb, numeric, numeric) from public;
grant execute on function public.review_store_edit_permission_request(uuid, boolean, text) to authenticated;
grant execute on function public.update_store_with_permission(uuid, jsonb, numeric, numeric) to authenticated;

drop policy if exists members_update_own_operator_stores on public.stores;
create policy members_update_own_operator_stores
on public.stores for update to authenticated
using (
  exists (
    select 1 from public.user_operator_memberships m
    where m.user_id = auth.uid() and m.active = true and m.operator_id = stores.owner_operator_id
  )
  and (
    not exists (
      select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
      where ur.user_id = auth.uid() and ur.deleted_at is null and r.name = 'Prospector'
    )
    or exists (
      select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
      where ur.user_id = auth.uid() and ur.deleted_at is null and r.name in ('Administrador', 'Supervisor')
    )
  )
)
with check (
  exists (
    select 1 from public.user_operator_memberships m
    where m.user_id = auth.uid() and m.active = true and m.operator_id = stores.owner_operator_id
  )
  and (
    not exists (
      select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
      where ur.user_id = auth.uid() and ur.deleted_at is null and r.name = 'Prospector'
    )
    or exists (
      select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
      where ur.user_id = auth.uid() and ur.deleted_at is null and r.name in ('Administrador', 'Supervisor')
    )
  )
);

drop policy if exists members_manage_own_operator_store_locations on public.store_locations;
drop policy if exists members_read_own_operator_store_locations on public.store_locations;
create policy members_read_own_operator_store_locations
on public.store_locations for select to authenticated
using (
  exists (
    select 1 from public.stores s join public.user_operator_memberships m
      on m.user_id = auth.uid() and m.active = true and m.operator_id = s.owner_operator_id
    where s.id = store_locations.store_id
  )
);

create policy members_insert_own_operator_store_locations
on public.store_locations for insert to authenticated
with check (
  exists (
    select 1 from public.stores s join public.user_operator_memberships m
      on m.user_id = auth.uid() and m.active = true and m.operator_id = s.owner_operator_id
    where s.id = store_locations.store_id
  )
  and not exists (
    select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid() and ur.deleted_at is null and r.name = 'Prospector'
  )
);

create policy members_update_own_operator_store_locations
on public.store_locations for update to authenticated
using (
  exists (
    select 1 from public.stores s join public.user_operator_memberships m
      on m.user_id = auth.uid() and m.active = true and m.operator_id = s.owner_operator_id
    where s.id = store_locations.store_id
  )
  and not exists (
    select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid() and ur.deleted_at is null and r.name = 'Prospector'
  )
)
with check (
  exists (
    select 1 from public.stores s join public.user_operator_memberships m
      on m.user_id = auth.uid() and m.active = true and m.operator_id = s.owner_operator_id
    where s.id = store_locations.store_id
  )
  and not exists (
    select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid() and ur.deleted_at is null and r.name = 'Prospector'
  )
);

create policy members_delete_own_operator_store_locations
on public.store_locations for delete to authenticated
using (
  exists (
    select 1 from public.stores s join public.user_operator_memberships m
      on m.user_id = auth.uid() and m.active = true and m.operator_id = s.owner_operator_id
    where s.id = store_locations.store_id
  )
  and not exists (
    select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid() and ur.deleted_at is null and r.name = 'Prospector'
  )
);

commit;
