begin;

alter table public.prospects
  add column if not exists prospectist_user_id uuid references auth.users(id) on delete cascade,
  add column if not exists store_id uuid references public.stores(id) on delete set null,
  add column if not exists detected_at timestamptz not null default now(),
  add column if not exists first_visit_at timestamptz,
  add column if not exists first_sale_id uuid references public.sales(id) on delete set null,
  add column if not exists first_sale_at timestamptz,
  add column if not exists follow_up_due_at timestamptz,
  add column if not exists second_visit_at timestamptz,
  add column if not exists lost_reason text,
  add column if not exists suggested_route_id uuid references public.routes(id) on delete set null,
  add column if not exists commercial_name text,
  add column if not exists responsible text,
  add column if not exists reference text,
  add column if not exists notes text,
  add column if not exists duplicate_flag boolean not null default false,
  add column if not exists duplicate_reason text;

do $$
begin
  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'prospects'
      and column_name = 'name'
  ) then
    update public.prospects
    set commercial_name = name
    where commercial_name is null
      and name is not null;
  end if;

  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'prospects'
      and column_name = 'contact_name'
  ) then
    update public.prospects
    set responsible = contact_name
    where responsible is null
      and contact_name is not null;
  end if;

  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'prospects'
      and column_name = 'converted_store_id'
  ) then
    update public.prospects
    set store_id = converted_store_id
    where store_id is null
      and converted_store_id is not null
      and exists (
        select 1
        from public.stores
        where stores.id = prospects.converted_store_id
      );
  end if;
end $$;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'prospects_status_check'
      and conrelid = 'public.prospects'::regclass
  ) then
    alter table public.prospects
      add constraint prospects_status_check
      check (
        status in (
          'DETECTADO',
          'PRIMERA_VISITA',
          'PRIMERA_VENTA',
          'EN_SEGUIMIENTO',
          'SEGUNDA_VISITA_PENDIENTE',
          'SEGUNDA_VISITA_REALIZADA',
          'PERDIDO',
          'CONSOLIDADO',
          'REQUIERE_REVISION'
        )
      )
      not valid;
  end if;
end $$;

create table if not exists public.prospect_followups (
  id uuid primary key default gen_random_uuid(),
  prospect_id uuid not null references public.prospects(id) on delete cascade,
  assigned_user_id uuid not null references auth.users(id) on delete cascade,
  due_at timestamptz not null,
  status text not null default 'PENDIENTE',
  result text,
  visit_id uuid references public.visits(id) on delete set null,
  rescheduled_for timestamptz,
  observations text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint prospect_followups_status_check check (status in ('PENDIENTE', 'REALIZADO', 'REPROGRAMADO', 'CANCELADO'))
);

create index if not exists idx_prospects_prospectist_user_id on public.prospects (prospectist_user_id);
create index if not exists idx_prospects_status on public.prospects (status);
create index if not exists idx_prospects_store_id on public.prospects (store_id);
create index if not exists idx_prospects_phone on public.prospects (phone);
create index if not exists idx_prospects_detected_at on public.prospects (detected_at desc);
create index if not exists idx_prospect_followups_prospect_id on public.prospect_followups (prospect_id);
create index if not exists idx_prospect_followups_assigned_user_id on public.prospect_followups (assigned_user_id);
create index if not exists idx_prospect_followups_status_due_at on public.prospect_followups (status, due_at);

drop trigger if exists trg_prospects_updated_at on public.prospects;
create trigger trg_prospects_updated_at
before update on public.prospects
for each row
execute function public.set_updated_at();

drop trigger if exists trg_prospect_followups_updated_at on public.prospect_followups;
create trigger trg_prospect_followups_updated_at
before update on public.prospect_followups
for each row
execute function public.set_updated_at();

alter table public.prospects enable row level security;
alter table public.prospect_followups enable row level security;

grant select, insert, update on public.prospects to authenticated;
grant select, insert, update on public.prospect_followups to authenticated;

drop policy if exists "Prospectors can read own prospects" on public.prospects;
drop policy if exists "Prospectors can create own prospects" on public.prospects;
drop policy if exists "Prospectors can update own prospects" on public.prospects;
drop policy if exists "Admins and supervisors manage prospects" on public.prospects;

create policy "Prospectors can read own prospects"
on public.prospects
for select
to authenticated
using (
  prospectist_user_id = auth.uid()
  or exists (
    select 1
    from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid()
      and ur.deleted_at is null
      and r.name in ('Administrador', 'Supervisor')
  )
);

create policy "Prospectors can create own prospects"
on public.prospects
for insert
to authenticated
with check (
  prospectist_user_id = auth.uid()
  or exists (
    select 1
    from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid()
      and ur.deleted_at is null
      and r.name in ('Administrador', 'Supervisor')
  )
);

create policy "Prospectors can update own prospects"
on public.prospects
for update
to authenticated
using (
  prospectist_user_id = auth.uid()
  or exists (
    select 1
    from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid()
      and ur.deleted_at is null
      and r.name in ('Administrador', 'Supervisor')
  )
)
with check (
  prospectist_user_id = auth.uid()
  or exists (
    select 1
    from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid()
      and ur.deleted_at is null
      and r.name in ('Administrador', 'Supervisor')
  )
);

create policy "Admins and supervisors manage prospects"
on public.prospects
for all
to authenticated
using (
  exists (
    select 1
    from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid()
      and ur.deleted_at is null
      and r.name in ('Administrador', 'Supervisor')
  )
)
with check (
  exists (
    select 1
    from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid()
      and ur.deleted_at is null
      and r.name in ('Administrador', 'Supervisor')
  )
);

drop policy if exists "Prospectors can read own followups" on public.prospect_followups;
drop policy if exists "Prospectors can create own followups" on public.prospect_followups;
drop policy if exists "Prospectors can update own followups" on public.prospect_followups;
drop policy if exists "Admins and supervisors manage followups" on public.prospect_followups;

create policy "Prospectors can read own followups"
on public.prospect_followups
for select
to authenticated
using (
  exists (
    select 1
    from public.prospects p
    where p.id = prospect_followups.prospect_id
      and p.prospectist_user_id = auth.uid()
  )
  or exists (
    select 1
    from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid()
      and ur.deleted_at is null
      and r.name in ('Administrador', 'Supervisor')
  )
);

create policy "Prospectors can create own followups"
on public.prospect_followups
for insert
to authenticated
with check (
  exists (
    select 1
    from public.prospects p
    where p.id = prospect_followups.prospect_id
      and p.prospectist_user_id = auth.uid()
  )
  or exists (
    select 1
    from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid()
      and ur.deleted_at is null
      and r.name in ('Administrador', 'Supervisor')
  )
);

create policy "Prospectors can update own followups"
on public.prospect_followups
for update
to authenticated
using (
  exists (
    select 1
    from public.prospects p
    where p.id = prospect_followups.prospect_id
      and p.prospectist_user_id = auth.uid()
  )
  or exists (
    select 1
    from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid()
      and ur.deleted_at is null
      and r.name in ('Administrador', 'Supervisor')
  )
)
with check (
  exists (
    select 1
    from public.prospects p
    where p.id = prospect_followups.prospect_id
      and p.prospectist_user_id = auth.uid()
  )
  or exists (
    select 1
    from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid()
      and ur.deleted_at is null
      and r.name in ('Administrador', 'Supervisor')
  )
);

create policy "Admins and supervisors manage followups"
on public.prospect_followups
for all
to authenticated
using (
  exists (
    select 1
    from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid()
      and ur.deleted_at is null
      and r.name in ('Administrador', 'Supervisor')
  )
)
with check (
  exists (
    select 1
    from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid()
      and ur.deleted_at is null
      and r.name in ('Administrador', 'Supervisor')
  )
);

commit;
