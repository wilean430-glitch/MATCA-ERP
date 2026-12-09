begin;

do $$
begin
  if to_regclass('public.stores') is null then
    raise exception 'ABORTED: required table public.stores does not exist.';
  end if;

  if to_regclass('public.operators') is null then
    raise exception 'ABORTED: required table public.operators does not exist.';
  end if;

  if to_regclass('public.user_operator_memberships') is null then
    raise exception 'ABORTED: required table public.user_operator_memberships does not exist.';
  end if;
end $$;

create table if not exists public.store_transfer_requests (
  id uuid primary key default gen_random_uuid()
);

alter table public.store_transfer_requests
  add column if not exists store_id uuid,
  add column if not exists requesting_operator_id uuid,
  add column if not exists owner_operator_id uuid,
  add column if not exists requested_by uuid,
  add column if not exists status text not null default 'PENDING',
  add column if not exists reason text,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists reviewed_by uuid,
  add column if not exists reviewed_at timestamptz,
  add column if not exists review_notes text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.store_transfer_requests'::regclass
      and conname = 'store_transfer_requests_store_id_fkey'
  ) then
    alter table public.store_transfer_requests
      add constraint store_transfer_requests_store_id_fkey
      foreign key (store_id)
      references public.stores(id)
      on delete restrict;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.store_transfer_requests'::regclass
      and conname = 'store_transfer_requests_requesting_operator_id_fkey'
  ) then
    alter table public.store_transfer_requests
      add constraint store_transfer_requests_requesting_operator_id_fkey
      foreign key (requesting_operator_id)
      references public.operators(id)
      on delete restrict;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.store_transfer_requests'::regclass
      and conname = 'store_transfer_requests_owner_operator_id_fkey'
  ) then
    alter table public.store_transfer_requests
      add constraint store_transfer_requests_owner_operator_id_fkey
      foreign key (owner_operator_id)
      references public.operators(id)
      on delete restrict;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.store_transfer_requests'::regclass
      and conname = 'store_transfer_requests_requested_by_fkey'
  ) then
    alter table public.store_transfer_requests
      add constraint store_transfer_requests_requested_by_fkey
      foreign key (requested_by)
      references auth.users(id)
      on delete restrict;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.store_transfer_requests'::regclass
      and conname = 'store_transfer_requests_reviewed_by_fkey'
  ) then
    alter table public.store_transfer_requests
      add constraint store_transfer_requests_reviewed_by_fkey
      foreign key (reviewed_by)
      references auth.users(id)
      on delete set null;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.store_transfer_requests'::regclass
      and conname = 'store_transfer_requests_status_check'
  ) then
    alter table public.store_transfer_requests
      add constraint store_transfer_requests_status_check
      check (status in ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'));
  end if;
end $$;

create or replace function public.validate_store_transfer_request()
returns trigger
language plpgsql
as $$
declare
  actual_owner_operator_id uuid;
begin
  select owner_operator_id
  into actual_owner_operator_id
  from public.stores
  where id = new.store_id;

  if actual_owner_operator_id is null then
    raise exception 'Store transfer request validation failed: store_id % was not found or has no owner_operator_id.', new.store_id;
  end if;

  if new.owner_operator_id is distinct from actual_owner_operator_id then
    raise exception 'Store transfer request validation failed: owner_operator_id does not match the store owner.';
  end if;

  if new.requesting_operator_id is null or new.requesting_operator_id = new.owner_operator_id then
    raise exception 'Store transfer request validation failed: requesting operator must be different from owner operator.';
  end if;

  if not exists (
    select 1
    from public.user_operator_memberships membership
    where membership.user_id = new.requested_by
      and membership.operator_id = new.requesting_operator_id
      and membership.active = true
  ) then
    raise exception 'Store transfer request validation failed: requester does not belong to requesting operator.';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_validate_store_transfer_request on public.store_transfer_requests;
create trigger trg_validate_store_transfer_request
before insert or update of store_id, requesting_operator_id, owner_operator_id, requested_by
on public.store_transfer_requests
for each row
execute function public.validate_store_transfer_request();

create unique index if not exists idx_store_transfer_requests_pending_unique
on public.store_transfer_requests(store_id, requesting_operator_id)
where status = 'PENDING';

create index if not exists idx_store_transfer_requests_owner_status
on public.store_transfer_requests(owner_operator_id, status);

create index if not exists idx_store_transfer_requests_requesting_status
on public.store_transfer_requests(requesting_operator_id, status);

alter table public.store_transfer_requests enable row level security;

grant select, insert, update on public.store_transfer_requests to authenticated;

drop policy if exists members_read_related_store_transfer_requests on public.store_transfer_requests;
create policy members_read_related_store_transfer_requests
on public.store_transfer_requests
for select
to authenticated
using (
  exists (
    select 1
    from public.user_operator_memberships membership
    where membership.user_id = auth.uid()
      and membership.active = true
      and membership.operator_id in (
        store_transfer_requests.requesting_operator_id,
        store_transfer_requests.owner_operator_id
      )
  )
);

drop policy if exists members_insert_store_transfer_requests on public.store_transfer_requests;
create policy members_insert_store_transfer_requests
on public.store_transfer_requests
for insert
to authenticated
with check (
  requested_by = auth.uid()
  and status = 'PENDING'
  and requesting_operator_id is distinct from owner_operator_id
  and exists (
    select 1
    from public.user_operator_memberships membership
    where membership.user_id = auth.uid()
      and membership.active = true
      and membership.operator_id = store_transfer_requests.requesting_operator_id
  )
  and exists (
    select 1
    from public.stores store
    where store.id = store_transfer_requests.store_id
      and store.owner_operator_id = store_transfer_requests.owner_operator_id
  )
);

drop policy if exists owners_review_store_transfer_requests on public.store_transfer_requests;
create policy owners_review_store_transfer_requests
on public.store_transfer_requests
for update
to authenticated
using (
  exists (
    select 1
    from public.user_operator_memberships membership
    where membership.user_id = auth.uid()
      and membership.active = true
      and membership.operator_id = store_transfer_requests.owner_operator_id
  )
)
with check (
  exists (
    select 1
    from public.user_operator_memberships membership
    where membership.user_id = auth.uid()
      and membership.active = true
      and membership.operator_id = store_transfer_requests.owner_operator_id
  )
);

commit;
