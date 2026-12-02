begin;

alter table public.routes
  add column if not exists deleted_at timestamptz;

create index if not exists idx_routes_deleted_at
on public.routes(deleted_at);

commit;
