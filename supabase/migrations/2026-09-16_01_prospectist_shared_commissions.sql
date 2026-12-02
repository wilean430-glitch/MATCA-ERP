begin;

create table if not exists public.prospectist_rules (
  user_id uuid primary key references auth.users(id) on delete cascade,
  commission_mode text not null default 'percent',
  commission_percent numeric(8, 2) not null default 3,
  commission_fixed_amount numeric(12, 2) not null default 0,
  weekly_support numeric(12, 2) not null default 0,
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint prospectist_rules_commission_mode_check check (commission_mode in ('percent', 'fixed')),
  constraint prospectist_rules_non_negative_check check (
    commission_percent >= 0
    and commission_fixed_amount >= 0
    and weekly_support >= 0
  )
);

create table if not exists public.prospectist_commission_payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  requested_amount numeric(12, 2) not null default 0,
  paid_amount numeric(12, 2) not null default 0,
  note text not null default '',
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  constraint prospectist_commission_payments_non_negative_check check (
    requested_amount >= 0
    and paid_amount >= 0
  )
);

create index if not exists idx_prospectist_commission_payments_user_created
on public.prospectist_commission_payments (user_id, created_at desc);

drop trigger if exists trg_prospectist_rules_updated_at on public.prospectist_rules;
create trigger trg_prospectist_rules_updated_at
before update on public.prospectist_rules
for each row
execute function public.set_updated_at();

alter table public.prospectist_rules enable row level security;
alter table public.prospectist_commission_payments enable row level security;

grant select, insert, update on public.prospectist_rules to authenticated;
grant select, insert, update on public.prospectist_commission_payments to authenticated;

drop policy if exists "Prospectist rules readable by owner and admin" on public.prospectist_rules;
drop policy if exists "Prospectist rules managed by admin" on public.prospectist_rules;

create policy "Prospectist rules readable by owner and admin"
on public.prospectist_rules
for select
to authenticated
using (
  user_id = auth.uid()
  or exists (
    select 1
    from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid()
      and ur.deleted_at is null
      and r.name in ('Administrador', 'Supervisor')
  )
);

create policy "Prospectist rules managed by admin"
on public.prospectist_rules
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

drop policy if exists "Prospectist payments readable by owner and admin" on public.prospectist_commission_payments;
drop policy if exists "Prospectist payments request by owner" on public.prospectist_commission_payments;
drop policy if exists "Prospectist payments managed by admin" on public.prospectist_commission_payments;

create policy "Prospectist payments readable by owner and admin"
on public.prospectist_commission_payments
for select
to authenticated
using (
  user_id = auth.uid()
  or exists (
    select 1
    from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid()
      and ur.deleted_at is null
      and r.name in ('Administrador', 'Supervisor')
  )
);

create policy "Prospectist payments request by owner"
on public.prospectist_commission_payments
for insert
to authenticated
with check (
  user_id = auth.uid()
  and paid_amount = 0
);

create policy "Prospectist payments managed by admin"
on public.prospectist_commission_payments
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
