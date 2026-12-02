begin;
create table public.sync_repair_receipts (
 id uuid primary key default gen_random_uuid(),
 actor_user_id uuid not null references auth.users(id), repair_key text not null unique,
 packet jsonb not null check(jsonb_typeof(packet)='object'), created_at timestamptz not null default now()
);
create index sync_repair_receipts_actor_created on public.sync_repair_receipts(actor_user_id,created_at);
alter table public.sync_repair_receipts enable row level security;
revoke all on public.sync_repair_receipts from public,anon,authenticated;
grant select on public.sync_repair_receipts to authenticated;
create policy own_sync_repair_receipts on public.sync_repair_receipts for select to authenticated using(actor_user_id=(select auth.uid()));
comment on table public.sync_repair_receipts is 'Audited administrative reconciliation receipts. Clients can only read their own exact intents; no client writes.';
commit;
