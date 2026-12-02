begin;

do $$
begin
  if to_regclass('public.store_transfer_requests') is null then
    raise exception 'ABORTED: required table public.store_transfer_requests does not exist.';
  end if;

  if to_regclass('public.user_operator_memberships') is null then
    raise exception 'ABORTED: required table public.user_operator_memberships does not exist.';
  end if;
end $$;

create or replace function public.approve_store_transfer_request(request_id uuid, review_notes text default null)
returns public.store_transfer_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  request_row public.store_transfer_requests;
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
    raise exception 'Only pending store transfer requests can be approved.';
  end if;

  if not exists (
    select 1
    from public.user_operator_memberships membership
    where membership.user_id = auth.uid()
      and membership.operator_id = request_row.owner_operator_id
      and membership.active = true
  ) then
    raise exception 'Only the store owner operator can approve this request.';
  end if;

  if exists (
    select 1
    from public.user_operator_memberships membership
    where membership.user_id = auth.uid()
      and membership.operator_id = request_row.requesting_operator_id
      and membership.active = true
  ) then
    raise exception 'The requesting operator cannot approve its own request.';
  end if;

  update public.store_transfer_requests
  set status = 'APPROVED',
      reviewed_by = auth.uid(),
      reviewed_at = now(),
      review_notes = approve_store_transfer_request.review_notes
  where id = request_id
  returning * into request_row;

  return request_row;
end;
$$;

create or replace function public.reject_store_transfer_request(request_id uuid, review_notes text default null)
returns public.store_transfer_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  request_row public.store_transfer_requests;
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
    raise exception 'Only pending store transfer requests can be rejected.';
  end if;

  if not exists (
    select 1
    from public.user_operator_memberships membership
    where membership.user_id = auth.uid()
      and membership.operator_id = request_row.owner_operator_id
      and membership.active = true
  ) then
    raise exception 'Only the store owner operator can reject this request.';
  end if;

  update public.store_transfer_requests
  set status = 'REJECTED',
      reviewed_by = auth.uid(),
      reviewed_at = now(),
      review_notes = reject_store_transfer_request.review_notes
  where id = request_id
  returning * into request_row;

  return request_row;
end;
$$;

create or replace function public.cancel_store_transfer_request(request_id uuid, review_notes text default null)
returns public.store_transfer_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  request_row public.store_transfer_requests;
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
    raise exception 'Only pending store transfer requests can be cancelled.';
  end if;

  if not exists (
    select 1
    from public.user_operator_memberships membership
    where membership.user_id = auth.uid()
      and membership.operator_id = request_row.requesting_operator_id
      and membership.active = true
  ) then
    raise exception 'Only the requesting operator can cancel this request.';
  end if;

  update public.store_transfer_requests
  set status = 'CANCELLED',
      reviewed_by = auth.uid(),
      reviewed_at = now(),
      review_notes = cancel_store_transfer_request.review_notes
  where id = request_id
  returning * into request_row;

  return request_row;
end;
$$;

revoke all on function public.approve_store_transfer_request(uuid, text) from public;
revoke all on function public.reject_store_transfer_request(uuid, text) from public;
revoke all on function public.cancel_store_transfer_request(uuid, text) from public;

grant execute on function public.approve_store_transfer_request(uuid, text) to authenticated;
grant execute on function public.reject_store_transfer_request(uuid, text) to authenticated;
grant execute on function public.cancel_store_transfer_request(uuid, text) to authenticated;

commit;
