begin;

-- Production requires a signed-in session; keep authenticated grants intact.
revoke all on all tables in schema public from anon, public;
revoke all on all sequences in schema public from anon, public;
revoke execute on function public.process_matured_prospect_trials(uuid) from anon, public;
revoke execute on function public.get_commercial_store_map() from anon, public;
revoke execute on function public.review_store_edit_permission_request(uuid, boolean, text) from anon, public;
revoke execute on function public.update_store_with_permission(uuid, jsonb, numeric, numeric) from anon, public;
grant execute on function public.process_matured_prospect_trials(uuid),
  public.get_commercial_store_map(),
  public.review_store_edit_permission_request(uuid, boolean, text),
  public.update_store_with_permission(uuid, jsonb, numeric, numeric)
to authenticated, service_role;

create schema if not exists sync_private;
revoke all on schema sync_private from public, anon;
grant usage on schema sync_private to authenticated;

-- A fixed, session-owned role lookup avoids recursive user_roles policies.
create or replace function sync_private.has_role(allowed_names text[])
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and exists (
    select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid() and ur.deleted_at is null and r.deleted_at is null
      and r.name = any(allowed_names)
  );
$$;
revoke all on function sync_private.has_role(text[]) from public, anon;
grant execute on function sync_private.has_role(text[]) to authenticated;

alter table public.user_roles enable row level security;
create policy sync_roles_read on public.user_roles for select to authenticated
using (user_id = (select auth.uid()) or (select sync_private.has_role(array['Administrador'])));
create policy sync_roles_admin on public.user_roles for all to authenticated
using ((select sync_private.has_role(array['Administrador'])))
with check ((select sync_private.has_role(array['Administrador'])));
alter table public.roles enable row level security;
create policy sync_role_catalog_read on public.roles for select to authenticated using (true);
create policy sync_role_catalog_admin on public.roles for all to authenticated
using ((select sync_private.has_role(array['Administrador'])))
with check ((select sync_private.has_role(array['Administrador'])));

create or replace function sync_private.can_supervise(operator_uuid uuid)
returns boolean language sql stable security invoker set search_path = '' as $$
  select sync_private.has_role(array['Administrador']) or (
    sync_private.has_role(array['Supervisor']) and exists (
      select 1 from public.user_operator_memberships m
      where m.user_id = auth.uid() and m.active and m.operator_id = operator_uuid
    )
  );
$$;
revoke all on function sync_private.can_supervise(uuid) from public, anon;
grant execute on function sync_private.can_supervise(uuid) to authenticated;

alter table public.route_receptions
  add column if not exists received_by uuid references auth.users(id),
  add column if not exists cash_expected numeric(12,2),
  add column if not exists cash_received numeric(12,2),
  add column if not exists cash_difference numeric(12,2);
alter table public.route_closures
  add column if not exists operational_closure_status text,
  add column if not exists daily_closure_status text,
  add column if not exists daily_closure_closed_at timestamptz,
  add column if not exists daily_closure_closed_by uuid references auth.users(id),
  add column if not exists daily_closure_closed_by_name text,
  add column if not exists daily_closure_received_cash numeric(12,2),
  add column if not exists daily_closure_cash_difference numeric(12,2),
  add column if not exists daily_closure_justification jsonb,
  add column if not exists daily_closure_snapshot jsonb;

-- No physical count exists until a supervisor actually counts the merchandise.
alter table public.route_closure_items alter column counted_quantity drop not null;
create unique index sync_one_reception_per_closure on public.route_receptions(route_closure_id);
create unique index sync_one_reception_item_per_product on public.route_reception_items(route_reception_id, product_id);
alter table public.route_receptions add constraint sync_reception_money_check
check (cash_expected >= 0 and cash_received >= 0 and cash_difference = cash_received - cash_expected);
alter table public.route_reception_items add constraint sync_reception_count_check
check (expected_quantity >= 0 and received_quantity >= 0 and discrepancy_quantity = received_quantity - expected_quantity);

alter table public.route_closures enable row level security;
create policy sync_closures_read on public.route_closures for select to authenticated
using (seller_id = (select auth.uid()) or sync_private.can_supervise(operator_id));
create policy sync_closures_insert on public.route_closures for insert to authenticated
with check (seller_id = (select auth.uid()) or sync_private.can_supervise(operator_id));
create policy sync_closures_update on public.route_closures for update to authenticated
using (seller_id = (select auth.uid()) or sync_private.can_supervise(operator_id))
with check (seller_id = (select auth.uid()) or sync_private.can_supervise(operator_id));
alter table public.route_closure_items enable row level security;
create policy sync_closure_items_read on public.route_closure_items for select to authenticated
using (exists(select 1 from public.route_closures c where c.id = route_closure_id));
create policy sync_closure_items_insert on public.route_closure_items for insert to authenticated
with check (exists(select 1 from public.route_closures c where c.id = route_closure_id
  and (c.seller_id = (select auth.uid()) or sync_private.can_supervise(c.operator_id))));
create policy sync_closure_items_update on public.route_closure_items for update to authenticated
using (exists(select 1 from public.route_closures c where c.id = route_closure_id
  and (c.seller_id = (select auth.uid()) or sync_private.can_supervise(c.operator_id))))
with check (exists(select 1 from public.route_closures c where c.id = route_closure_id
  and (c.seller_id = (select auth.uid()) or sync_private.can_supervise(c.operator_id))));

grant select, insert, update on public.route_closures, public.route_closure_items to authenticated;
alter table public.route_receptions enable row level security;
alter table public.route_reception_items enable row level security;
grant select, insert on public.route_receptions, public.route_reception_items to authenticated;
revoke update, delete on public.route_receptions, public.route_reception_items from authenticated;
create policy sync_receptions_read on public.route_receptions for select to authenticated
using (exists(select 1 from public.route_closures c where c.id = route_closure_id));
create policy sync_receptions_insert on public.route_receptions for insert to authenticated
with check (supervisor_id = (select auth.uid()) and received_by = (select auth.uid())
  and exists(select 1 from public.route_closures c where c.id = route_closure_id
    and sync_private.can_supervise(c.operator_id)));
create policy sync_reception_items_read on public.route_reception_items for select to authenticated
using (exists(select 1 from public.route_receptions r where r.id = route_reception_id));
create policy sync_reception_items_insert on public.route_reception_items for insert to authenticated
with check (exists(select 1 from public.route_receptions r join public.route_closures c on c.id = r.route_closure_id
  where r.id = route_reception_id and r.supervisor_id = (select auth.uid())
    and sync_private.can_supervise(c.operator_id)));

create or replace function sync_private.guard_confirmed_closure()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.daily_closure_status = 'closed' and not sync_private.can_supervise(new.operator_id)
    and current_user <> 'postgres' and current_user <> 'service_role' then
    raise exception 'Only supervision can confirm liquidation' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and old.daily_closure_status = 'closed'
    and (to_jsonb(new) - 'updated_at' - 'sync_status') is distinct from (to_jsonb(old) - 'updated_at' - 'sync_status') then
    raise exception 'Confirmed liquidation cannot be overwritten' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function sync_private.guard_confirmed_closure() from public, anon;
grant execute on function sync_private.guard_confirmed_closure() to authenticated, service_role;
create trigger sync_guard_confirmed_closure before insert or update on public.route_closures
for each row execute function sync_private.guard_confirmed_closure();

create or replace function public.confirm_route_liquidation(
  p_closure_id uuid, p_receipt jsonb, p_items jsonb, p_close jsonb,
  p_expected_version timestamptz default null
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  closure public.route_closures%rowtype;
  receipt public.route_receptions%rowtype;
  existing public.route_receptions%rowtype;
  item jsonb;
  item_signature jsonb;
  existing_signature jsonb;
  expected_units numeric;
  received_units numeric;
begin
  if auth.uid() is null then raise exception 'A session is required' using errcode = '42501'; end if;
  select * into closure from public.route_closures where id = p_closure_id for update;
  if not found or not sync_private.can_supervise(closure.operator_id) then
    raise exception 'No permission to receive this journey' using errcode = '42501';
  end if;
  if jsonb_typeof(p_items) <> 'array' or p_items is null then
    raise exception 'Receipt detail is required' using errcode = '23514';
  end if;
  if p_close->>'daily_closure_status' is distinct from 'closed'
    or (p_close->>'daily_closure_closed_by')::uuid is distinct from auth.uid()
    or p_close->>'daily_closure_closed_at' is null
    or jsonb_typeof(p_close->'daily_closure_snapshot') is distinct from 'object' then
    raise exception 'Financial confirmation is incomplete' using errcode = '23514';
  end if;
  receipt := jsonb_populate_record(null::public.route_receptions, p_receipt);
  if receipt.route_closure_id is distinct from p_closure_id
    or receipt.supervisor_id is distinct from auth.uid() or receipt.received_by is distinct from auth.uid()
    or receipt.cash_received is null or receipt.cash_expected is null
    or receipt.cash_received not between 0 and 9999999999.99
    or receipt.cash_expected not between 0 and 9999999999.99
    or (p_close->>'daily_closure_received_cash')::numeric is distinct from receipt.cash_received
    or (p_close->>'daily_closure_cash_difference')::numeric is distinct from receipt.cash_received - receipt.cash_expected then
    raise exception 'Receipt identity or money is invalid' using errcode = '23514';
  end if;
  if exists(select 1 from jsonb_array_elements(p_items) x
    where (x->>'product_id') is null or (x->>'id') is null
      or (x->>'route_reception_id')::uuid is distinct from receipt.id
      or (x->>'expected_quantity') is null or (x->>'received_quantity') is null
      or (x->>'expected_quantity')::numeric not between 0 and 9999999999.99
      or (x->>'received_quantity')::numeric not between 0 and 9999999999.99)
    or exists(select 1 from jsonb_array_elements(p_items) x group by x->>'product_id' having count(*) > 1) then
    raise exception 'Product counts are invalid or repeated' using errcode = '23514';
  end if;
  select coalesce(sum((x->>'expected_quantity')::numeric),0), coalesce(sum((x->>'received_quantity')::numeric),0),
    coalesce(jsonb_agg(jsonb_build_array((x->>'product_id')::uuid,(x->>'expected_quantity')::numeric,
      (x->>'received_quantity')::numeric,coalesce(x->>'discrepancy_reason','')) order by (x->>'product_id')::uuid),'[]')
    into expected_units, received_units, item_signature from jsonb_array_elements(p_items) x;
  if receipt.total_expected_units is distinct from expected_units or receipt.total_received_units is distinct from received_units then
    raise exception 'Receipt totals do not match its products' using errcode = '23514';
  end if;
  select * into existing from public.route_receptions where route_closure_id = p_closure_id;
  if found then
    select coalesce(jsonb_agg(jsonb_build_array(product_id,expected_quantity,received_quantity,coalesce(discrepancy_reason,''))
      order by product_id),'[]') into existing_signature from public.route_reception_items where route_reception_id = existing.id;
    if existing.cash_expected is distinct from receipt.cash_expected or existing.cash_received is distinct from receipt.cash_received
      or coalesce(existing.notes,'') is distinct from coalesce(receipt.notes,'') or existing_signature is distinct from item_signature then
      raise exception 'Another receipt exists with different money or products' using errcode = '23514';
    end if;
    if closure.daily_closure_status = 'closed' then
      return jsonb_build_object('id',closure.id,'updated_at',closure.updated_at,'reception_id',existing.id);
    end if;
  end if;
  if closure.daily_closure_status = 'closed' or p_expected_version is null
    or closure.updated_at is distinct from p_expected_version then
    raise exception 'Journey changed; refresh before confirmation' using errcode = '40001';
  end if;
  if existing.id is null then
    insert into public.route_receptions(id,reception_number,route_closure_id,supervisor_id,received_by,received_at,
      total_expected_units,total_received_units,cash_expected,cash_received,cash_difference,has_discrepancies,notes)
    values(receipt.id,'REC-' || receipt.id::text,p_closure_id,auth.uid(),auth.uid(),receipt.received_at,
      expected_units,received_units,receipt.cash_expected,receipt.cash_received,receipt.cash_received-receipt.cash_expected,
      receipt.cash_received <> receipt.cash_expected or exists(select 1 from jsonb_array_elements(p_items) x
        where (x->>'expected_quantity')::numeric <> (x->>'received_quantity')::numeric),receipt.notes)
    returning * into existing;
    for item in select value from jsonb_array_elements(p_items) loop
      insert into public.route_reception_items(id,route_reception_id,product_id,expected_quantity,received_quantity,discrepancy_quantity,discrepancy_reason)
      values((item->>'id')::uuid,existing.id,(item->>'product_id')::uuid,(item->>'expected_quantity')::numeric,
        (item->>'received_quantity')::numeric,(item->>'received_quantity')::numeric-(item->>'expected_quantity')::numeric,
        item->>'discrepancy_reason');
    end loop;
  end if;
  update public.route_closures set reception_id=existing.id,
    reception_status=case when existing.has_discrepancies then 'received_with_discrepancies' else 'received' end,
    operational_closure_status='closed', daily_closure_status='closed',
    daily_closure_closed_at=(p_close->>'daily_closure_closed_at')::timestamptz,
    daily_closure_closed_by=auth.uid(), daily_closure_closed_by_name=p_close->>'daily_closure_closed_by_name',
    daily_closure_received_cash=receipt.cash_received,
    daily_closure_cash_difference=(p_close->>'daily_closure_cash_difference')::numeric,
    daily_closure_justification=p_close->'daily_closure_justification', daily_closure_snapshot=p_close->'daily_closure_snapshot'
  where id=p_closure_id returning * into closure;
  return jsonb_build_object('id',closure.id,'updated_at',closure.updated_at,'reception_id',existing.id);
end;
$$;
revoke all on function public.confirm_route_liquidation(uuid,jsonb,jsonb,jsonb,timestamptz) from anon, public;
grant execute on function public.confirm_route_liquidation(uuid,jsonb,jsonb,jsonb,timestamptz) to authenticated;

notify pgrst, 'reload schema';
commit;
