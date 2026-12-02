begin;
alter table public.stores add column if not exists visit_cycle_start_date date;
comment on column public.stores.visit_cycle_start_date is 'First scheduled visit date for the fortnightly cycle; no visit is recorded by setting this date.';
notify pgrst, 'reload schema';
commit;
