begin;

do $$
begin
  if to_regclass('public.operators') is null then
    raise exception 'ABORTADO: public.operators no existe.';
  end if;
  if to_regclass('public.user_operator_memberships') is null then
    raise exception 'ABORTADO: public.user_operator_memberships no existe.';
  end if;
  if to_regclass('public.stores') is null then
    raise exception 'ABORTADO: public.stores no existe.';
  end if;
  if to_regclass('public.routes') is null then
    raise exception 'ABORTADO: public.routes no existe.';
  end if;
  if to_regclass('public.route_executions') is null then
    raise exception 'ABORTADO: public.route_executions no existe.';
  end if;
  if to_regclass('public.route_closures') is null then
    raise exception 'ABORTADO: public.route_closures no existe.';
  end if;
  if to_regclass('public.visits') is null then
    raise exception 'ABORTADO: public.visits no existe.';
  end if;
  if to_regclass('public.sales') is null then
    raise exception 'ABORTADO: public.sales no existe.';
  end if;
  if to_regclass('public.sale_items') is null then
    raise exception 'ABORTADO: public.sale_items no existe.';
  end if;
  if to_regclass('public.seller_loads') is null then
    raise exception 'ABORTADO: public.seller_loads no existe.';
  end if;
  if to_regclass('public.seller_load_items') is null then
    raise exception 'ABORTADO: public.seller_load_items no existe.';
  end if;
  if to_regclass('public.products') is null then
    raise exception 'ABORTADO: public.products no existe.';
  end if;
  if to_regclass('public.operator_products') is null then
    raise exception 'ABORTADO: public.operator_products no existe.';
  end if;
end $$;

alter table public.route_executions
  add column if not exists operator_id uuid references public.operators(id) on delete set null;

alter table public.route_closures
  add column if not exists operator_id uuid references public.operators(id) on delete set null;

create index if not exists idx_route_executions_operator
on public.route_executions(operator_id, status);

create index if not exists idx_route_closures_operator
on public.route_closures(operator_id, status);

create or replace function public.is_user_member_of_operator(input_user_id uuid, input_operator_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.user_operator_memberships membership
    where membership.user_id = input_user_id
      and membership.operator_id = input_operator_id
      and membership.active = true
  );
$$;

create or replace function public.resolve_route_owner_operator_id(input_route_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select owner_operator_id
  from public.routes
  where id = input_route_id;
$$;

create or replace function public.resolve_route_or_plan_owner_operator_id(input_route_or_plan_id uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  resolved_operator_id uuid;
begin
  if input_route_or_plan_id is null then
    return null;
  end if;

  resolved_operator_id := public.resolve_route_owner_operator_id(input_route_or_plan_id);
  if resolved_operator_id is not null then
    return resolved_operator_id;
  end if;

  if to_regclass('public.route_plans') is not null then
    execute
      'select routes.owner_operator_id
       from public.route_plans
       join public.routes on routes.id = route_plans.route_id
       where route_plans.id = $1'
      into resolved_operator_id
      using input_route_or_plan_id;
  end if;

  return resolved_operator_id;
end;
$$;

create or replace function public.resolve_store_owner_operator_id(input_store_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select owner_operator_id
  from public.stores
  where id = input_store_id;
$$;

create or replace function public.validate_visit_operator_scope()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  store_operator_id uuid;
  route_operator_id uuid;
begin
  if new.store_id is not null then
    store_operator_id := public.resolve_store_owner_operator_id(new.store_id);
    if store_operator_id is null then
      raise exception 'La tienda no tiene operador propietario asignado.';
    end if;
  end if;

  if new.route_id is not null then
    route_operator_id := public.resolve_route_owner_operator_id(new.route_id);
    if route_operator_id is null then
      raise exception 'La ruta no tiene operador propietario asignado.';
    end if;
  end if;

  if new.operator_id is null then
    new.operator_id := coalesce(route_operator_id, store_operator_id, public.resolve_user_primary_operator_id(new.seller_id));
  end if;

  if new.operator_id is null then
    raise exception 'No se pudo determinar operador de la visita.';
  end if;
  if store_operator_id is not null and store_operator_id <> new.operator_id then
    raise exception 'La visita no puede operar una tienda de otro operador.';
  end if;
  if route_operator_id is not null and route_operator_id <> new.operator_id then
    raise exception 'La visita no puede pertenecer a una ruta de otro operador.';
  end if;
  if new.seller_id is not null and not public.is_user_member_of_operator(new.seller_id, new.operator_id) then
    raise exception 'El vendedor no pertenece al operador de la visita.';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_validate_visit_operator_scope on public.visits;
create trigger trg_validate_visit_operator_scope
before insert or update of store_id, route_id, seller_id, operator_id on public.visits
for each row execute function public.validate_visit_operator_scope();

create or replace function public.validate_sale_operator_scope()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  store_operator_id uuid;
  visit_operator_id uuid;
begin
  if new.store_id is not null then
    store_operator_id := public.resolve_store_owner_operator_id(new.store_id);
    if store_operator_id is null then
      raise exception 'La tienda de la venta no tiene operador propietario asignado.';
    end if;
  end if;

  if new.visit_id is not null then
    select operator_id into visit_operator_id
    from public.visits
    where id = new.visit_id;
  end if;

  if new.seller_operator_id is null then
    new.seller_operator_id := coalesce(visit_operator_id, store_operator_id, public.resolve_user_primary_operator_id(new.seller_id));
  end if;

  if new.seller_operator_id is null then
    raise exception 'No se pudo determinar operador de la venta.';
  end if;
  if store_operator_id is not null and store_operator_id <> new.seller_operator_id then
    raise exception 'La venta no puede operar una tienda de otro operador.';
  end if;
  if visit_operator_id is not null and visit_operator_id <> new.seller_operator_id then
    raise exception 'La venta no coincide con el operador de la visita.';
  end if;
  if new.seller_id is not null and not public.is_user_member_of_operator(new.seller_id, new.seller_operator_id) then
    raise exception 'El vendedor no pertenece al operador de la venta.';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_validate_sale_operator_scope on public.sales;
create trigger trg_validate_sale_operator_scope
before insert or update of visit_id, store_id, seller_id, seller_operator_id on public.sales
for each row execute function public.validate_sale_operator_scope();

create or replace function public.validate_sale_item_operator_scope()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  sale_operator_id uuid;
  product_owner_id uuid;
begin
  select seller_operator_id into sale_operator_id
  from public.sales
  where id = new.sale_id;

  select owner_operator_id into product_owner_id
  from public.products
  where id = new.product_id;

  if sale_operator_id is null then
    raise exception 'La partida no tiene venta con operador asignado.';
  end if;
  if product_owner_id is null then
    raise exception 'El producto no tiene operador propietario asignado.';
  end if;

  new.owner_operator_id := coalesce(new.owner_operator_id, product_owner_id);
  new.custodian_operator_id := coalesce(new.custodian_operator_id, sale_operator_id);
  new.settlement_status := coalesce(new.settlement_status, 'PENDING');

  if new.owner_operator_id <> product_owner_id then
    raise exception 'La partida no coincide con el operador propietario del producto.';
  end if;
  if new.custodian_operator_id <> sale_operator_id then
    raise exception 'La partida no coincide con el operador vendedor.';
  end if;
  if new.owner_operator_id <> new.custodian_operator_id and not exists (
    select 1
    from public.operator_products permission
    where permission.operator_id = new.custodian_operator_id
      and permission.product_id = new.product_id
      and permission.active = true
      and permission.can_sell = true
  ) then
    raise exception 'El operador no esta autorizado para vender este producto.';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_validate_sale_item_operator_scope on public.sale_items;
create trigger trg_validate_sale_item_operator_scope
before insert or update of sale_id, product_id, owner_operator_id, custodian_operator_id, commercial_agreement_id on public.sale_items
for each row execute function public.validate_sale_item_operator_scope();

create or replace function public.validate_seller_load_operator_scope()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  route_operator_id uuid;
begin
  if new.route_plan_id is not null then
    route_operator_id := public.resolve_route_or_plan_owner_operator_id(new.route_plan_id);
  end if;

  if new.operator_id is null then
    new.operator_id := coalesce(route_operator_id, public.resolve_user_primary_operator_id(new.seller_id));
  end if;

  if new.operator_id is null then
    raise exception 'No se pudo determinar operador de la carga.';
  end if;
  if route_operator_id is not null and route_operator_id <> new.operator_id then
    raise exception 'La carga no puede pertenecer a una ruta de otro operador.';
  end if;
  if new.seller_id is not null and not public.is_user_member_of_operator(new.seller_id, new.operator_id) then
    raise exception 'El vendedor no pertenece al operador de la carga.';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_validate_seller_load_operator_scope on public.seller_loads;
create trigger trg_validate_seller_load_operator_scope
before insert or update of route_plan_id, seller_id, operator_id on public.seller_loads
for each row execute function public.validate_seller_load_operator_scope();

create or replace function public.validate_seller_load_item_operator_scope()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  load_operator_id uuid;
  product_owner_id uuid;
begin
  select operator_id into load_operator_id
  from public.seller_loads
  where id = new.seller_load_id;

  select owner_operator_id into product_owner_id
  from public.products
  where id = new.product_id;

  if load_operator_id is null then
    raise exception 'La partida de carga no tiene carga con operador asignado.';
  end if;
  if product_owner_id is null then
    raise exception 'El producto de carga no tiene operador propietario asignado.';
  end if;

  new.owner_operator_id := coalesce(new.owner_operator_id, product_owner_id);
  new.custodian_operator_id := coalesce(new.custodian_operator_id, load_operator_id);

  if new.owner_operator_id <> product_owner_id then
    raise exception 'La partida de carga no coincide con el operador propietario del producto.';
  end if;
  if new.custodian_operator_id <> load_operator_id then
    raise exception 'La partida de carga no coincide con el operador de la carga.';
  end if;
  if new.owner_operator_id <> new.custodian_operator_id and not exists (
    select 1
    from public.operator_products permission
    where permission.operator_id = new.custodian_operator_id
      and permission.product_id = new.product_id
      and permission.active = true
      and permission.can_load = true
  ) then
    raise exception 'El operador no esta autorizado para cargar este producto.';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_validate_seller_load_item_operator_scope on public.seller_load_items;
create trigger trg_validate_seller_load_item_operator_scope
before insert or update of seller_load_id, product_id, owner_operator_id, custodian_operator_id on public.seller_load_items
for each row execute function public.validate_seller_load_item_operator_scope();

create or replace function public.validate_route_closure_operator_scope()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  route_operator_id uuid;
  execution_operator_id uuid;
  load_operator_id uuid;
begin
  if new.route_id is not null then
    route_operator_id := public.resolve_route_or_plan_owner_operator_id(new.route_id);
  end if;
  if new.route_execution_id is not null then
    select operator_id into execution_operator_id
    from public.route_executions
    where id = new.route_execution_id;
  end if;
  if new.seller_load_id is not null then
    select operator_id into load_operator_id
    from public.seller_loads
    where id = new.seller_load_id;
  end if;

  if new.operator_id is null then
    new.operator_id := coalesce(route_operator_id, execution_operator_id, load_operator_id, public.resolve_user_primary_operator_id(new.seller_id));
  end if;

  if new.operator_id is null then
    raise exception 'No se pudo determinar operador del cierre.';
  end if;
  if route_operator_id is not null and route_operator_id <> new.operator_id then
    raise exception 'El cierre no coincide con el operador de la ruta.';
  end if;
  if execution_operator_id is not null and execution_operator_id <> new.operator_id then
    raise exception 'El cierre no coincide con el operador de la ejecucion.';
  end if;
  if load_operator_id is not null and load_operator_id <> new.operator_id then
    raise exception 'El cierre no coincide con el operador de la carga.';
  end if;
  if new.seller_id is not null and not public.is_user_member_of_operator(new.seller_id, new.operator_id) then
    raise exception 'El vendedor no pertenece al operador del cierre.';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_validate_route_closure_operator_scope on public.route_closures;
create trigger trg_validate_route_closure_operator_scope
before insert or update of route_id, route_execution_id, seller_load_id, seller_id, operator_id on public.route_closures
for each row execute function public.validate_route_closure_operator_scope();

commit;
