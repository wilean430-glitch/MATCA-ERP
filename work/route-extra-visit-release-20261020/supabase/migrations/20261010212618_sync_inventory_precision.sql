begin;

-- Preserve existing piece counts while allowing exact raw-material quantities.
alter table public.products alter column current_stock type numeric using current_stock::numeric;

commit;
