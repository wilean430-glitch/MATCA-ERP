-- MATCA ERP - Multioperador / Socio Comercial V1
-- Evolucion no destructiva: conserva datos MATCA actuales y agrega propiedad/custodia operativa.

begin;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

do $$
declare
  required_column record;
begin
  if to_regclass('auth.users') is null then
    raise exception 'ABORTADO: auth.users no existe. No es seguro continuar.';
  end if;

  if to_regclass('public.roles') is null then
    raise exception 'ABORTADO: public.roles no existe. No es seguro continuar.';
  end if;

  if to_regclass('public.user_roles') is null then
    raise exception 'ABORTADO: public.user_roles no existe. No es seguro continuar.';
  end if;

  if to_regclass('public.user_profiles') is null then
    raise exception 'ABORTADO: public.user_profiles no existe. No es seguro continuar.';
  end if;

  if to_regclass('public.products') is null then
    raise exception 'ABORTADO: public.products no existe. No es seguro continuar.';
  end if;

  if to_regclass('public.sales') is null then
    raise exception 'ABORTADO: public.sales no existe. No es seguro continuar.';
  end if;

  if to_regclass('public.sale_items') is null then
    raise exception 'ABORTADO: public.sale_items no existe. No es seguro continuar.';
  end if;

  if to_regclass('public.seller_loads') is null then
    raise exception 'ABORTADO: public.seller_loads no existe. No es seguro continuar.';
  end if;

  if to_regclass('public.seller_load_items') is null then
    raise exception 'ABORTADO: public.seller_load_items no existe. No es seguro continuar.';
  end if;

  if to_regclass('public.visits') is null then
    raise exception 'ABORTADO: public.visits no existe. No es seguro continuar.';
  end if;

  for required_column in
    select *
    from (
      values
        ('auth', 'users', 'id', 'uuid'),
        ('public', 'user_profiles', 'user_id', 'uuid'),
        ('public', 'roles', 'id', 'uuid'),
        ('public', 'roles', 'name', 'text'),
        ('public', 'roles', 'description', 'text'),
        ('public', 'user_roles', 'user_id', 'uuid'),
        ('public', 'user_roles', 'role_id', 'uuid'),
        ('public', 'user_roles', 'deleted_at', 'timestamp with time zone'),
        ('public', 'products', 'id', 'uuid'),
        ('public', 'sales', 'id', 'uuid'),
        ('public', 'sales', 'seller_id', 'uuid'),
        ('public', 'sale_items', 'id', 'uuid'),
        ('public', 'sale_items', 'sale_id', 'uuid'),
        ('public', 'sale_items', 'product_id', 'uuid'),
        ('public', 'seller_loads', 'id', 'uuid'),
        ('public', 'seller_loads', 'seller_id', 'uuid'),
        ('public', 'seller_load_items', 'id', 'uuid'),
        ('public', 'seller_load_items', 'seller_load_id', 'uuid'),
        ('public', 'seller_load_items', 'product_id', 'uuid'),
        ('public', 'visits', 'id', 'uuid'),
        ('public', 'visits', 'seller_id', 'uuid')
    ) as expected(table_schema, table_name, column_name, data_type)
  loop
    if not exists (
      select 1
      from information_schema.columns column_info
      where column_info.table_schema = required_column.table_schema
        and column_info.table_name = required_column.table_name
        and column_info.column_name = required_column.column_name
    ) then
      raise exception 'ABORTADO: falta columna requerida %.%.%',
        required_column.table_schema,
        required_column.table_name,
        required_column.column_name;
    end if;

    if not exists (
      select 1
      from information_schema.columns column_info
      where column_info.table_schema = required_column.table_schema
        and column_info.table_name = required_column.table_name
        and column_info.column_name = required_column.column_name
        and column_info.data_type = required_column.data_type
    ) then
      raise exception 'ABORTADO: tipo incompatible en %.%.%. Se esperaba %.',
        required_column.table_schema,
        required_column.table_name,
        required_column.column_name,
        required_column.data_type;
    end if;
  end loop;
end $$;

create table if not exists public.operators (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  type text not null default 'OWNER',
  responsible text,
  phone text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint operators_type_check check (type in ('OWNER', 'PARTNER', 'DISTRIBUTOR'))
);

insert into public.operators (code, name, type, active)
select 'MATCA', 'MATCA', 'OWNER', true
where not exists (
  select 1 from public.operators where code = 'MATCA'
);

do $$
declare
  constraint_definition text;
  constraint_expression text;
begin
  select pg_get_constraintdef(constraint_record.oid)
  into constraint_definition
  from pg_constraint constraint_record
  where constraint_record.conrelid = 'public.roles'::regclass
    and constraint_record.conname = 'roles_name_check'
    and constraint_record.contype = 'c'
  limit 1;

  if constraint_definition is not null and constraint_definition not ilike '%Socio%' then
    constraint_expression := regexp_replace(constraint_definition, '^CHECK \((.*)\)$', '\1');

    if constraint_expression = constraint_definition then
      raise exception 'ABORTADO: no se pudo interpretar roles_name_check existente: %', constraint_definition;
    end if;

    alter table public.roles
      drop constraint roles_name_check;

    execute format(
      'alter table public.roles add constraint roles_name_check check ((%s) or name = %L)',
      constraint_expression,
      'Socio'
    );
  end if;
end $$;

insert into public.roles (name, description)
select 'Socio', 'Socio comercial externo'
where not exists (
  select 1 from public.roles where name = 'Socio'
);

create table if not exists public.user_operator_memberships (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  operator_id uuid not null references public.operators(id) on delete cascade,
  role_label text,
  is_primary boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, operator_id)
);

insert into public.user_operator_memberships (user_id, operator_id, role_label, is_primary, active)
select
  p.user_id,
  o.id,
  'MATCA',
  not exists (
    select 1
    from public.user_operator_memberships existing_primary
    where existing_primary.user_id = p.user_id
      and existing_primary.is_primary = true
      and existing_primary.active = true
  ),
  true
from public.user_profiles p
cross join public.operators o
where o.code = 'MATCA'
  and p.user_id is not null
  and exists (
    select 1
    from auth.users auth_user
    where auth_user.id = p.user_id
  )
  and not exists (
    select 1
    from public.user_operator_memberships membership
    where membership.user_id = p.user_id
      and membership.operator_id = o.id
  );

create or replace function public.resolve_user_primary_operator_id(input_user_id uuid)
returns uuid
language sql
stable
as $$
  select membership.operator_id
  from public.user_operator_memberships membership
  where membership.user_id = input_user_id
    and membership.active = true
  order by membership.is_primary desc, membership.created_at asc
  limit 1
$$;

alter table public.products
  add column if not exists owner_operator_id uuid references public.operators(id) on delete restrict;

update public.products
set owner_operator_id = (select id from public.operators where code = 'MATCA')
where owner_operator_id is null;

create or replace function public.default_product_owner_operator()
returns trigger
language plpgsql
as $$
begin
  if new.owner_operator_id is null then
    select id into new.owner_operator_id
    from public.operators
    where code = 'MATCA'
    limit 1;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_default_product_owner_operator on public.products;
create trigger trg_default_product_owner_operator
before insert on public.products
for each row execute function public.default_product_owner_operator();

create table if not exists public.operator_products (
  id uuid primary key default gen_random_uuid(),
  operator_id uuid not null references public.operators(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  can_sell boolean not null default true,
  can_load boolean not null default true,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (operator_id, product_id)
);

insert into public.operator_products (operator_id, product_id, can_sell, can_load, active)
select o.id, p.id, true, true, true
from public.products p
cross join public.operators o
where o.code = 'MATCA'
  and not exists (
    select 1
    from public.operator_products permission
    where permission.operator_id = o.id
      and permission.product_id = p.id
  );

create table if not exists public.operator_inventory_stock (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete restrict,
  owner_operator_id uuid not null references public.operators(id) on delete restrict,
  custodian_operator_id uuid not null references public.operators(id) on delete restrict,
  quantity numeric(12, 2) not null default 0,
  updated_at timestamptz not null default now(),
  unique (product_id, owner_operator_id, custodian_operator_id),
  constraint operator_inventory_stock_non_negative check (quantity >= 0)
);

create table if not exists public.operator_inventory_movements (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete restrict,
  owner_operator_id uuid not null references public.operators(id) on delete restrict,
  custodian_operator_id uuid not null references public.operators(id) on delete restrict,
  quantity numeric(12, 2) not null,
  direction text not null,
  movement_type text not null,
  reference_type text,
  reference_id uuid,
  source_operator_id uuid references public.operators(id) on delete set null,
  target_operator_id uuid references public.operators(id) on delete set null,
  actor_user_id uuid references auth.users(id) on delete set null,
  occurred_at timestamptz not null default now(),
  notes text,
  created_at timestamptz not null default now(),
  constraint operator_inventory_movement_direction_check check (direction in ('IN', 'OUT')),
  constraint operator_inventory_movement_type_check check (
    movement_type in (
      'FINISHED_GOODS_ENTRY',
      'TRANSFER_OUT',
      'TRANSFER_IN',
      'LOAD',
      'LOAD_RETURN',
      'SALE',
      'CHANGE',
      'AUTHORIZED_ADJUSTMENT'
    )
  )
);

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'operator_inventory_movements_positive_quantity'
      and conrelid = 'public.operator_inventory_movements'::regclass
  ) then
    alter table public.operator_inventory_movements
      add constraint operator_inventory_movements_positive_quantity check (quantity > 0);
  end if;
end $$;

create table if not exists public.operator_inventory_transfers (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete restrict,
  owner_operator_id uuid not null references public.operators(id) on delete restrict,
  source_operator_id uuid not null references public.operators(id) on delete restrict,
  target_operator_id uuid not null references public.operators(id) on delete restrict,
  quantity numeric(12, 2) not null check (quantity > 0),
  status text not null default 'CONFIRMED',
  requested_by uuid references auth.users(id) on delete set null,
  confirmed_by uuid references auth.users(id) on delete set null,
  confirmed_at timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint operator_inventory_transfers_status_check check (status in ('DRAFT', 'CONFIRMED', 'CANCELLED')),
  constraint operator_inventory_transfers_distinct_operators check (source_operator_id <> target_operator_id)
);

create table if not exists public.commercial_agreements (
  id uuid primary key default gen_random_uuid(),
  owner_operator_id uuid not null references public.operators(id) on delete cascade,
  seller_operator_id uuid not null references public.operators(id) on delete cascade,
  product_id uuid references public.products(id) on delete cascade,
  rule_type text not null,
  rule_value numeric(12, 2) not null default 0,
  active boolean not null default true,
  effective_from date not null default current_date,
  effective_to date,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint commercial_agreements_rule_type_check check (rule_type in ('FIXED_PER_UNIT', 'PERCENTAGE', 'FIXED_MARGIN'))
);

create table if not exists public.settlements (
  id uuid primary key default gen_random_uuid(),
  owner_operator_id uuid not null references public.operators(id) on delete restrict,
  seller_operator_id uuid not null references public.operators(id) on delete restrict,
  status text not null default 'PENDING',
  period_start date,
  period_end date,
  total_sales_amount numeric(12, 2) not null default 0,
  seller_commission_amount numeric(12, 2) not null default 0,
  owner_amount numeric(12, 2) not null default 0,
  created_by uuid references auth.users(id) on delete set null,
  settled_by uuid references auth.users(id) on delete set null,
  settled_at timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint settlements_status_check check (status in ('PENDING', 'PARTIAL', 'SETTLED', 'CANCELLED'))
);

create table if not exists public.settlement_items (
  id uuid primary key default gen_random_uuid(),
  settlement_id uuid not null references public.settlements(id) on delete cascade,
  sale_id uuid references public.sales(id) on delete set null,
  sale_item_id uuid references public.sale_items(id) on delete set null,
  product_id uuid references public.products(id) on delete restrict,
  quantity numeric(12, 2) not null default 0,
  sale_amount numeric(12, 2) not null default 0,
  seller_commission_amount numeric(12, 2) not null default 0,
  owner_amount numeric(12, 2) not null default 0,
  agreement_id uuid references public.commercial_agreements(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.sales
  add column if not exists seller_operator_id uuid references public.operators(id) on delete set null;

alter table public.sale_items
  add column if not exists owner_operator_id uuid references public.operators(id) on delete set null,
  add column if not exists custodian_operator_id uuid references public.operators(id) on delete set null,
  add column if not exists commercial_agreement_id uuid references public.commercial_agreements(id) on delete set null,
  add column if not exists settlement_status text not null default 'PENDING';

alter table public.seller_loads
  add column if not exists operator_id uuid references public.operators(id) on delete set null;

alter table public.seller_load_items
  add column if not exists owner_operator_id uuid references public.operators(id) on delete set null,
  add column if not exists custodian_operator_id uuid references public.operators(id) on delete set null;

alter table public.visits
  add column if not exists operator_id uuid references public.operators(id) on delete set null;

create or replace function public.default_operation_operator_fields()
returns trigger
language plpgsql
as $$
declare
  resolved_operator_id uuid;
begin
  if tg_table_name = 'sales' then
    if new.seller_operator_id is null then
      resolved_operator_id := public.resolve_user_primary_operator_id(new.seller_id);

      new.seller_operator_id := coalesce(
        resolved_operator_id,
        (select id from public.operators where code = 'MATCA' limit 1)
      );
    end if;
  elsif tg_table_name = 'visits' then
    if new.operator_id is null then
      resolved_operator_id := public.resolve_user_primary_operator_id(new.seller_id);

      new.operator_id := coalesce(
        resolved_operator_id,
        (select id from public.operators where code = 'MATCA' limit 1)
      );
    end if;
  elsif tg_table_name = 'seller_loads' then
    if new.operator_id is null then
      resolved_operator_id := public.resolve_user_primary_operator_id(new.seller_id);

      new.operator_id := coalesce(
        resolved_operator_id,
        (select id from public.operators where code = 'MATCA' limit 1)
      );
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_default_sales_operator on public.sales;
create trigger trg_default_sales_operator
before insert on public.sales
for each row execute function public.default_operation_operator_fields();

drop trigger if exists trg_default_visits_operator on public.visits;
create trigger trg_default_visits_operator
before insert on public.visits
for each row execute function public.default_operation_operator_fields();

drop trigger if exists trg_default_seller_loads_operator on public.seller_loads;
create trigger trg_default_seller_loads_operator
before insert on public.seller_loads
for each row execute function public.default_operation_operator_fields();

create or replace function public.default_sale_item_operator_fields()
returns trigger
language plpgsql
as $$
declare
  product_owner uuid;
  sale_operator uuid;
begin
  select p.owner_operator_id into product_owner
  from public.products p
  where p.id = new.product_id
  limit 1;

  select s.seller_operator_id into sale_operator
  from public.sales s
  where s.id = new.sale_id
  limit 1;

  new.owner_operator_id := coalesce(new.owner_operator_id, product_owner, (select id from public.operators where code = 'MATCA' limit 1));
  new.custodian_operator_id := coalesce(new.custodian_operator_id, sale_operator, new.owner_operator_id);
  new.settlement_status := coalesce(new.settlement_status, 'PENDING');

  return new;
end;
$$;

drop trigger if exists trg_default_sale_item_operator_fields on public.sale_items;
create trigger trg_default_sale_item_operator_fields
before insert on public.sale_items
for each row execute function public.default_sale_item_operator_fields();

create index if not exists idx_products_owner_operator on public.products(owner_operator_id);
create index if not exists idx_operator_products_operator on public.operator_products(operator_id, active);
create index if not exists idx_operator_products_product on public.operator_products(product_id, active);
create index if not exists idx_operator_inventory_stock_lookup
on public.operator_inventory_stock(product_id, owner_operator_id, custodian_operator_id);
create index if not exists idx_operator_inventory_movements_product_operator
on public.operator_inventory_movements(product_id, owner_operator_id, custodian_operator_id, occurred_at desc);
create index if not exists idx_operator_transfers_source_target
on public.operator_inventory_transfers(source_operator_id, target_operator_id, status);
create index if not exists idx_commercial_agreements_lookup
on public.commercial_agreements(owner_operator_id, seller_operator_id, product_id, active);
create index if not exists idx_settlements_operator_status
on public.settlements(owner_operator_id, seller_operator_id, status);
create index if not exists idx_settlement_items_sale_item
on public.settlement_items(sale_item_id);

create or replace function public.apply_operator_inventory_movement()
returns trigger
language plpgsql
as $$
declare
  signed_quantity numeric(12, 2);
  updated_rows integer;
begin
  if new.quantity <= 0 then
    raise exception 'La cantidad del movimiento multioperador debe ser mayor a cero';
  end if;

  if new.direction = 'OUT' then
    update public.operator_inventory_stock
    set quantity = quantity - new.quantity,
        updated_at = now()
    where product_id = new.product_id
      and owner_operator_id = new.owner_operator_id
      and custodian_operator_id = new.custodian_operator_id
      and quantity >= new.quantity;

    get diagnostics updated_rows = row_count;

    if updated_rows = 0 then
      raise exception 'Inventario insuficiente para movimiento multioperador';
    end if;

    return new;
  end if;

  signed_quantity := new.quantity;

  insert into public.operator_inventory_stock (
    product_id,
    owner_operator_id,
    custodian_operator_id,
    quantity,
    updated_at
  )
  values (
    new.product_id,
    new.owner_operator_id,
    new.custodian_operator_id,
    signed_quantity,
    now()
  )
  on conflict (product_id, owner_operator_id, custodian_operator_id)
  do update set
    quantity = public.operator_inventory_stock.quantity + excluded.quantity,
    updated_at = now();

  return new;
end;
$$;

drop trigger if exists trg_apply_operator_inventory_movement on public.operator_inventory_movements;
create trigger trg_apply_operator_inventory_movement
after insert on public.operator_inventory_movements
for each row execute function public.apply_operator_inventory_movement();

drop trigger if exists trg_operators_updated_at on public.operators;
create trigger trg_operators_updated_at
before update on public.operators
for each row execute function public.set_updated_at();

drop trigger if exists trg_user_operator_memberships_updated_at on public.user_operator_memberships;
create trigger trg_user_operator_memberships_updated_at
before update on public.user_operator_memberships
for each row execute function public.set_updated_at();

drop trigger if exists trg_operator_products_updated_at on public.operator_products;
create trigger trg_operator_products_updated_at
before update on public.operator_products
for each row execute function public.set_updated_at();

drop trigger if exists trg_operator_inventory_transfers_updated_at on public.operator_inventory_transfers;
create trigger trg_operator_inventory_transfers_updated_at
before update on public.operator_inventory_transfers
for each row execute function public.set_updated_at();

drop trigger if exists trg_commercial_agreements_updated_at on public.commercial_agreements;
create trigger trg_commercial_agreements_updated_at
before update on public.commercial_agreements
for each row execute function public.set_updated_at();

drop trigger if exists trg_settlements_updated_at on public.settlements;
create trigger trg_settlements_updated_at
before update on public.settlements
for each row execute function public.set_updated_at();

alter table public.operators enable row level security;
alter table public.user_operator_memberships enable row level security;
alter table public.operator_products enable row level security;
alter table public.operator_inventory_stock enable row level security;
alter table public.operator_inventory_movements enable row level security;
alter table public.operator_inventory_transfers enable row level security;
alter table public.commercial_agreements enable row level security;
alter table public.settlements enable row level security;
alter table public.settlement_items enable row level security;

grant select, insert, update on public.operators to authenticated;
grant select, insert, update on public.user_operator_memberships to authenticated;
grant select, insert, update on public.operator_products to authenticated;
grant select, insert, update on public.operator_inventory_stock to authenticated;
grant select, insert on public.operator_inventory_movements to authenticated;
grant select, insert, update on public.operator_inventory_transfers to authenticated;
grant select, insert, update on public.commercial_agreements to authenticated;
grant select, insert, update on public.settlements to authenticated;
grant select, insert on public.settlement_items to authenticated;

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'operators',
    'user_operator_memberships',
    'operator_products',
    'operator_inventory_stock',
    'operator_inventory_movements',
    'operator_inventory_transfers',
    'commercial_agreements',
    'settlements',
    'settlement_items'
  ]
  loop
    execute format('drop policy if exists admin_manage_%I on public.%I', table_name, table_name);
    execute format(
      'create policy admin_manage_%I on public.%I for all to authenticated using (
        exists (
          select 1 from public.user_roles ur
          join public.roles r on r.id = ur.role_id
          where ur.user_id = auth.uid()
            and ur.deleted_at is null
            and r.name = ''Administrador''
        )
      ) with check (
        exists (
          select 1 from public.user_roles ur
          join public.roles r on r.id = ur.role_id
          where ur.user_id = auth.uid()
            and ur.deleted_at is null
            and r.name = ''Administrador''
        )
      )',
      table_name,
      table_name
    );
  end loop;
end $$;

drop policy if exists "Users read own operator memberships" on public.user_operator_memberships;
create policy "Users read own operator memberships"
on public.user_operator_memberships
for select
to authenticated
using (user_id = auth.uid());

drop policy if exists "Members read operator inventory stock" on public.operator_inventory_stock;
create policy "Members read operator inventory stock"
on public.operator_inventory_stock
for select
to authenticated
using (
  exists (
    select 1
    from public.user_operator_memberships membership
    where membership.user_id = auth.uid()
      and membership.active = true
      and membership.operator_id in (
        operator_inventory_stock.owner_operator_id,
        operator_inventory_stock.custodian_operator_id
      )
  )
);

drop policy if exists "Members read operator inventory movements" on public.operator_inventory_movements;
create policy "Members read operator inventory movements"
on public.operator_inventory_movements
for select
to authenticated
using (
  exists (
    select 1
    from public.user_operator_memberships membership
    where membership.user_id = auth.uid()
      and membership.active = true
      and membership.operator_id in (
        operator_inventory_movements.owner_operator_id,
        operator_inventory_movements.custodian_operator_id,
        operator_inventory_movements.source_operator_id,
        operator_inventory_movements.target_operator_id
      )
  )
);

drop policy if exists "Members read operator inventory transfers" on public.operator_inventory_transfers;
create policy "Members read operator inventory transfers"
on public.operator_inventory_transfers
for select
to authenticated
using (
  exists (
    select 1
    from public.user_operator_memberships membership
    where membership.user_id = auth.uid()
      and membership.active = true
      and membership.operator_id in (
        operator_inventory_transfers.owner_operator_id,
        operator_inventory_transfers.source_operator_id,
        operator_inventory_transfers.target_operator_id
      )
  )
);

drop policy if exists "Members read commercial agreements" on public.commercial_agreements;
create policy "Members read commercial agreements"
on public.commercial_agreements
for select
to authenticated
using (
  exists (
    select 1
    from public.user_operator_memberships membership
    where membership.user_id = auth.uid()
      and membership.active = true
      and membership.operator_id in (
        commercial_agreements.owner_operator_id,
        commercial_agreements.seller_operator_id
      )
  )
);

drop policy if exists "Members read settlements" on public.settlements;
create policy "Members read settlements"
on public.settlements
for select
to authenticated
using (
  exists (
    select 1
    from public.user_operator_memberships membership
    where membership.user_id = auth.uid()
      and membership.active = true
      and membership.operator_id in (
        settlements.owner_operator_id,
        settlements.seller_operator_id
      )
  )
);

drop policy if exists "Members read settlement items through settlement" on public.settlement_items;
create policy "Members read settlement items through settlement"
on public.settlement_items
for select
to authenticated
using (
  exists (
    select 1
    from public.settlements settlement
    join public.user_operator_memberships membership
      on membership.user_id = auth.uid()
     and membership.active = true
     and membership.operator_id in (settlement.owner_operator_id, settlement.seller_operator_id)
    where settlement.id = settlement_items.settlement_id
  )
);

drop policy if exists "Members read active operators" on public.operators;
create policy "Members read active operators"
on public.operators
for select
to authenticated
using (
  active = true
  and exists (
    select 1
    from public.user_operator_memberships membership
    where membership.user_id = auth.uid()
      and membership.operator_id = operators.id
      and membership.active = true
  )
);

drop policy if exists "Members read commercial catalog" on public.operator_products;
create policy "Members read commercial catalog"
on public.operator_products
for select
to authenticated
using (
  active = true
  and exists (
    select 1
    from public.user_operator_memberships membership
    where membership.user_id = auth.uid()
      and membership.operator_id = operator_products.operator_id
      and membership.active = true
  )
);

commit;
