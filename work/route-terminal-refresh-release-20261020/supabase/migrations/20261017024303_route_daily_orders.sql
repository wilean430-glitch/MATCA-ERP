begin;
set local lock_timeout='3s';
set local statement_timeout='30s';

create table public.route_daily_orders (
  route_id uuid not null references public.routes(id),
  work_date date not null,
  operator_id uuid not null references public.operators(id),
  seller_id uuid not null references auth.users(id),
  stop_ids uuid[] not null,
  enabled boolean not null default true,
  revision integer not null default 1 check(revision>0),
  expected_revision integer not null default 0 check(expected_revision>=0),
  created_by uuid not null default auth.uid() references auth.users(id),
  updated_by uuid not null default auth.uid() references auth.users(id),
  updated_at timestamptz not null default clock_timestamp(),
  primary key(route_id,work_date),
  check(cardinality(stop_ids) between 1 and 1000)
);
create index route_daily_orders_seller_date on public.route_daily_orders(seller_id,work_date);
create index route_daily_orders_operator_date on public.route_daily_orders(operator_id,work_date);
create index route_daily_orders_created_by on public.route_daily_orders(created_by);
create index route_daily_orders_updated_by on public.route_daily_orders(updated_by);
alter table public.route_daily_orders enable row level security;
revoke all on public.route_daily_orders from public,anon,authenticated;
grant select,insert,update on public.route_daily_orders to authenticated;
create policy daily_order_read on public.route_daily_orders for select to authenticated using (
  sync_private.can_supervise(operator_id) or (
    seller_id=(select auth.uid()) and sync_private.has_role(array['Vendedor','Prospector'])
    and sync_private.is_member(operator_id)
    and cardinality(stop_ids)=(select count(*) from public.route_stores s where s.route_id=route_daily_orders.route_id and s.is_active=true)
    and not exists(select 1 from unnest(stop_ids) stop_id where not exists(select 1 from public.route_stores s
      where s.id=stop_id and s.route_id=route_daily_orders.route_id and s.is_active=true))
    and exists(select 1 from public.routes r where r.id=route_id and r.deleted_at is null
      and r.owner_operator_id=operator_id and (r.default_seller_id=seller_id
        or exists(select 1 from public.route_executions e where e.route_id=r.id
          and e.seller_id=(select auth.uid()) and e.status='active' and e.deleted_at is null)))
  )
);
create policy daily_order_insert on public.route_daily_orders for insert to authenticated
  with check(sync_private.can_supervise(operator_id));
create policy daily_order_update on public.route_daily_orders for update to authenticated
  using(sync_private.can_supervise(operator_id)) with check(sync_private.can_supervise(operator_id));

create function sync_private.guard_daily_route_order()
returns trigger language plpgsql security invoker set search_path='' set lock_timeout='3s' as $$
declare r public.routes%rowtype; expected_ids uuid[]; day_start timestamptz;
begin
  if auth.uid() is null or not sync_private.can_supervise(new.operator_id) then
    raise exception 'Solo administracion o supervision del operador puede ordenar la ruta.' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(new.route_id::text,527));
  select * into r from public.routes where id=new.route_id and deleted_at is null;
  if not found or r.owner_operator_id is distinct from new.operator_id or r.default_seller_id is distinct from new.seller_id then
    raise exception 'Cambio la ruta o su responsable. Actualiza antes de ordenar.' using errcode='PT409';
  end if;
  if not exists(select 1 from public.user_profiles p join public.user_roles u on u.user_id=p.user_id
      join public.roles role on role.id=u.role_id
      join public.user_operator_memberships m on m.user_id=p.user_id and m.operator_id=new.operator_id
      where p.user_id=new.seller_id and p.is_active and p.deleted_at is null and u.deleted_at is null
        and role.deleted_at is null and role.name in ('Vendedor','Prospector') and m.active) then
    raise exception 'El responsable ya no esta activo en este operador.' using errcode='PT409';
  end if;
  if new.work_date is distinct from (clock_timestamp() at time zone 'America/Mexico_City')::date then
    raise exception 'El orden temporal solo puede guardarse para hoy.' using errcode='PT409';
  end if;
  if tg_op='UPDATE' then
    if new.route_id is distinct from old.route_id or new.work_date is distinct from old.work_date
      or new.operator_id is distinct from old.operator_id or new.created_by is distinct from old.created_by then
      raise exception 'No se puede cambiar la identidad del orden diario.' using errcode='23514';
    end if;
    -- An identical replay acknowledges a lost HTTP response, even after departure.
    if new.seller_id=old.seller_id and new.stop_ids=old.stop_ids and new.enabled=old.enabled then return old; end if;
    if new.expected_revision is distinct from old.revision then
      raise exception 'Otro equipo cambio el orden de hoy. Actualiza y revisa la propuesta.' using errcode='PT409';
    end if;
  elsif new.expected_revision<>0 then
    raise exception 'La version inicial del orden no coincide.' using errcode='PT409';
  end if;
  select coalesce(array_agg(id order by id),'{}'::uuid[]) into expected_ids from public.route_stores
    where route_id=new.route_id and is_active=true;
  if cardinality(expected_ids)=0 or cardinality(new.stop_ids)<>cardinality(expected_ids)
    or exists(select 1 from unnest(new.stop_ids) x where x is null)
    or (select count(distinct x) from unnest(new.stop_ids) x)<>cardinality(new.stop_ids)
    or (select array_agg(x order by x) from unnest(new.stop_ids) x) is distinct from expected_ids then
    raise exception 'Las paradas cambiaron. Actualiza la ruta; no se omiten ni agregan tiendas al ordenar.' using errcode='PT409';
  end if;
  day_start:=new.work_date::timestamp at time zone 'America/Mexico_City';
  if exists(select 1 from public.route_executions e where e.route_id=new.route_id and e.seller_id=new.seller_id
      and e.deleted_at is null and (e.status='active' or e.started_at>=day_start and e.started_at<day_start+interval '1 day'))
    or exists(select 1 from public.visits v where v.route_id=new.route_id and v.seller_id=new.seller_id and v.deleted_at is null
      and (v.status='en_curso' or coalesce(v.arrival_at,v.created_at)>=day_start and coalesce(v.arrival_at,v.created_at)<day_start+interval '1 day')) then
    raise exception 'La ruta ya inicio. Se conserva el orden para no alterar visitas en curso.' using errcode='PT409';
  end if;
  if tg_op='INSERT' then new.created_by:=auth.uid(); new.revision:=1;
  else new.created_by:=old.created_by; new.revision:=old.revision+1; end if;
  new.updated_by:=auth.uid(); new.updated_at:=clock_timestamp();
  return new;
end $$;
revoke all on function sync_private.guard_daily_route_order() from public,anon,authenticated;
create trigger guard_daily_route_order before insert or update on public.route_daily_orders
  for each row execute function sync_private.guard_daily_route_order();

-- Departure and order confirmation serialize on the same route, so a late GPS
-- proposal cannot change the next stop after the first visit has started.
create function sync_private.lock_daily_route_departure()
returns trigger language plpgsql security invoker set search_path='' set lock_timeout='3s' as $$
declare route_uuid uuid;
begin
  for route_uuid in select distinct x from unnest(case when tg_op='INSERT' then array[new.route_id]
    else array[old.route_id,new.route_id] end) x where x is not null order by x loop
    perform pg_advisory_xact_lock(hashtextextended(route_uuid::text,527));
  end loop;
  return new;
end $$;
revoke all on function sync_private.lock_daily_route_departure() from public,anon,authenticated;
create trigger lock_daily_route_departure before insert or update of route_id,status,started_at on public.route_executions
  for each row execute function sync_private.lock_daily_route_departure();
create trigger lock_daily_route_departure before insert or update of route_id,status,arrival_at,created_at on public.visits
  for each row execute function sync_private.lock_daily_route_departure();
notify pgrst,'reload schema';
commit;
