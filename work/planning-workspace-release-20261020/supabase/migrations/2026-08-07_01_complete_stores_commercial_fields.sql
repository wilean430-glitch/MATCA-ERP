begin;

alter table public.stores
  add column if not exists operative_status text,
  add column if not exists priority integer,
  add column if not exists commercial_name text,
  add column if not exists legal_name text,
  add column if not exists responsible text,
  add column if not exists phone text,
  add column if not exists whatsapp text,
  add column if not exists address text,
  add column if not exists reference text,
  add column if not exists visit_day text,
  add column if not exists visit_frequency text,
  add column if not exists store_type text,
  add column if not exists channel text,
  add column if not exists experience text,
  add column if not exists observations text,
  add column if not exists route_id uuid references public.routes(id) on delete set null,
  add column if not exists deleted_at timestamptz;

create index if not exists idx_stores_deleted_at
on public.stores(deleted_at);

create index if not exists idx_stores_route_id
on public.stores(route_id);

commit;
