begin;
create table public.admin_visit_itineraries (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id),
 operator_id uuid not null references public.operators(id),
 title text not null check(length(title) between 1 and 160),
 active boolean not null default true,
 payload jsonb not null check(coalesce(jsonb_typeof(payload)='object' and jsonb_typeof(payload->'stops')='array' and jsonb_array_length(payload->'stops') between 1 and 100,false)),
 created_at timestamptz not null default clock_timestamp()
);
create index admin_visit_itineraries_owner_active on public.admin_visit_itineraries(user_id,operator_id,created_at desc) where active;
alter table public.admin_visit_itineraries enable row level security;
revoke all on public.admin_visit_itineraries from public,anon,authenticated;
grant select on public.admin_visit_itineraries to authenticated;
create policy admin_visit_itineraries_own_read on public.admin_visit_itineraries for select to authenticated
 using(user_id=(select auth.uid()) and (select sync_private.has_role(array['Administrador'])));
comment on table public.admin_visit_itineraries is 'Read-only personal visit plans prepared after administrator approval. Does not change regular routes, inventory, visits or commissions. No client writes.';
commit;
