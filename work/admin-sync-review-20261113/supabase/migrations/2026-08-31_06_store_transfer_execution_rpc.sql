begin;

do $$
declare
  required_table text;
  missing_columns text[];
begin
  foreach required_table in array array[
    'public.stores',
    'public.operators',
    'public.user_operator_memberships',
    'public.routes',
    'public.route_stores',
    'public.store_transfer_requests'
  ]
  loop
    if to_regclass(required_table) is null then
      raise exception 'ABORTED: required table % does not exist. Store transfer execution cannot continue safely.', required_table;
    end if;
  end loop;

  select array_agg(format('%s.%s', table_name, column_name) order by table_name, column_name)
  into missing_columns
  from (
    values
      ('stores', 'id'),
      ('stores', 'owner_operator_id'),
      ('stores', 'route_id'),
      ('stores', 'updated_at'),
      ('operators', 'id'),
      ('operators', 'active'),
      ('user_operator_memberships', 'user_id'),
      ('user_operator_memberships', 'operator_id'),
      ('user_operator_memberships', 'active'),
      ('routes', 'id'),
      ('routes', 'owner_operator_id'),
      ('route_stores', 'route_id'),
      ('route_stores', 'store_id'),
      ('route_stores', 'is_active'),
      ('store_transfer_requests', 'id'),
      ('store_transfer_requests', 'store_id'),
      ('store_transfer_requests', 'requesting_operator_id'),
      ('store_transfer_requests', 'owner_operator_id'),
      ('store_transfer_requests', 'status'),
      ('store_transfer_requests', 'reviewed_by'),
      ('store_transfer_requests', 'reviewed_at'),
      ('store_transfer_requests', 'review_notes')
  ) as required(table_name, column_name)
  where not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = required.table_name
      and column_name = required.column_name
  );

  if missing_columns is not null then
    raise exception 'ABORTED: missing required columns for store transfer execution: %', array_to_string(missing_columns, ', ');
  end if;
end $$;

alter table public.store_transfer_requests
  drop constraint if exists store_transfer_requests_status_check;

alter table public.store_transfer_requests
  add constraint store_transfer_requests_status_check
  check (status in ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'TRANSFERRED'));

create table if not exists public.store_transfer_audit_logs (
  id uuid primary key default gen_random_uuid(),
  request_id uuid,
  store_id uuid,
  previous_owner_operator_id uuid,
  new_owner_operator_id uuid,
  actor_user_id uuid,
  action text not null,
  result text not null,
  message text,
  route_stores_deactivated integer not null default 0,
  previous_route_id uuid,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.store_transfer_audit_logs'::regclass
      and conname = 'store_transfer_audit_logs_request_id_fkey'
  ) then
    alter table public.store_transfer_audit_logs
      add constraint store_transfer_audit_logs_request_id_fkey
      foreign key (request_id)
      references public.store_transfer_requests(id)
      on delete restrict;
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.store_transfer_audit_logs'::regclass
      and conname = 'store_transfer_audit_logs_store_id_fkey'
  ) then
    alter table public.store_transfer_audit_logs
      add constraint store_transfer_audit_logs_store_id_fkey
      foreign key (store_id)
      references public.stores(id)
      on delete restrict;
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.store_transfer_audit_logs'::regclass
      and conname = 'store_transfer_audit_logs_previous_owner_operator_id_fkey'
  ) then
    alter table public.store_transfer_audit_logs
      add constraint store_transfer_audit_logs_previous_owner_operator_id_fkey
      foreign key (previous_owner_operator_id)
      references public.operators(id)
      on delete restrict;
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.store_transfer_audit_logs'::regclass
      and conname = 'store_transfer_audit_logs_new_owner_operator_id_fkey'
  ) then
    alter table public.store_transfer_audit_logs
      add constraint store_transfer_audit_logs_new_owner_operator_id_fkey
      foreign key (new_owner_operator_id)
      references public.operators(id)
      on delete restrict;
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.store_transfer_audit_logs'::regclass
      and conname = 'store_transfer_audit_logs_actor_user_id_fkey'
  ) then
    alter table public.store_transfer_audit_logs
      add constraint store_transfer_audit_logs_actor_user_id_fkey
      foreign key (actor_user_id)
      references auth.users(id)
      on delete set null;
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.store_transfer_audit_logs'::regclass
      and conname = 'store_transfer_audit_logs_result_check'
  ) then
    alter table public.store_transfer_audit_logs
      add constraint store_transfer_audit_logs_result_check
      check (result in ('SUCCESS', 'REJECTED', 'ERROR'));
  end if;
end $$;

create index if not exists idx_store_transfer_audit_logs_request_id
on public.store_transfer_audit_logs(request_id);

create index if not exists idx_store_transfer_audit_logs_store_id
on public.store_transfer_audit_logs(store_id);

alter table public.store_transfer_audit_logs enable row level security;

grant select on public.store_transfer_audit_logs to authenticated;
grant insert on public.store_transfer_audit_logs to authenticated;

drop policy if exists members_read_related_store_transfer_audit_logs on public.store_transfer_audit_logs;
create policy members_read_related_store_transfer_audit_logs
on public.store_transfer_audit_logs
for select
to authenticated
using (
  exists (
    select 1
    from public.user_operator_memberships membership
    where membership.user_id = auth.uid()
      and membership.active = true
      and membership.operator_id in (
        store_transfer_audit_logs.previous_owner_operator_id,
        store_transfer_audit_logs.new_owner_operator_id
      )
  )
);

create or replace function public.approve_and_transfer_store_request(request_id uuid, review_notes text default null)
returns public.store_transfer_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  request_row public.store_transfer_requests;
  store_row public.stores;
  transferred_request public.store_transfer_requests;
  route_links_deactivated integer := 0;
  previous_route_id uuid := null;
  should_clear_route_id boolean := false;
begin
  select *
  into request_row
  from public.store_transfer_requests
  where id = request_id
  for update;

  if request_row.id is null then
    raise exception 'Store transfer request % was not found.', request_id;
  end if;

  if request_row.status <> 'PENDING' then
    raise exception 'Only pending store transfer requests can be transferred.';
  end if;

  if request_row.reviewed_by is not null or request_row.reviewed_at is not null then
    raise exception 'This store transfer request was already reviewed.';
  end if;

  if request_row.requesting_operator_id is null
     or request_row.owner_operator_id is null
     or request_row.requesting_operator_id = request_row.owner_operator_id then
    raise exception 'Store transfer request has invalid operator ownership data.';
  end if;

  select *
  into store_row
  from public.stores
  where id = request_row.store_id
  for update;

  if store_row.id is null then
    raise exception 'Store % was not found.', request_row.store_id;
  end if;

  if store_row.owner_operator_id is distinct from request_row.owner_operator_id then
    raise exception 'The store owner changed after this request was created. Create a new transfer request.';
  end if;

  if not exists (
    select 1
    from public.operators operator
    where operator.id = request_row.requesting_operator_id
      and operator.active = true
  ) then
    raise exception 'The requesting operator is not active.';
  end if;

  if not exists (
    select 1
    from public.user_operator_memberships membership
    where membership.user_id = auth.uid()
      and membership.operator_id = request_row.owner_operator_id
      and membership.active = true
  ) then
    raise exception 'Only the current store owner operator can approve and transfer this request.';
  end if;

  if exists (
    select 1
    from public.user_operator_memberships membership
    where membership.user_id = auth.uid()
      and membership.operator_id = request_row.requesting_operator_id
      and membership.active = true
  ) then
    raise exception 'The requesting operator cannot approve and transfer its own request.';
  end if;

  previous_route_id := store_row.route_id;

  if previous_route_id is not null then
    should_clear_route_id := exists (
      select 1
      from public.routes route
      where route.id = previous_route_id
        and route.owner_operator_id = request_row.owner_operator_id
    );
  end if;

  update public.route_stores route_store
  set is_active = false
  from public.routes route
  where route_store.route_id = route.id
    and route_store.store_id = request_row.store_id
    and route.owner_operator_id = request_row.owner_operator_id
    and route_store.is_active = true;

  get diagnostics route_links_deactivated = row_count;

  update public.stores
  set owner_operator_id = request_row.requesting_operator_id,
      route_id = case when should_clear_route_id then null else route_id end,
      updated_at = now()
  where id = request_row.store_id;

  update public.store_transfer_requests
  set status = 'TRANSFERRED',
      reviewed_by = auth.uid(),
      reviewed_at = now(),
      review_notes = approve_and_transfer_store_request.review_notes
  where id = request_id
  returning * into transferred_request;

  insert into public.store_transfer_audit_logs (
    request_id,
    store_id,
    previous_owner_operator_id,
    new_owner_operator_id,
    actor_user_id,
    action,
    result,
    message,
    route_stores_deactivated,
    previous_route_id,
    metadata
  )
  values (
    request_row.id,
    request_row.store_id,
    request_row.owner_operator_id,
    request_row.requesting_operator_id,
    auth.uid(),
    'APPROVE_AND_TRANSFER_STORE',
    'SUCCESS',
    'Store ownership transferred through approved request.',
    route_links_deactivated,
    previous_route_id,
    jsonb_build_object(
      'cleared_store_route_id', should_clear_route_id,
      'review_notes_present', review_notes is not null and btrim(review_notes) <> ''
    )
  );

  return transferred_request;
end;
$$;

revoke all on function public.approve_and_transfer_store_request(uuid, text) from public;
grant execute on function public.approve_and_transfer_store_request(uuid, text) to authenticated;

commit;
