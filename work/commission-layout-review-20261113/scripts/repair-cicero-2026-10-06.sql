-- Only the confirmed Oct 6 operation. No commission payment is changed.
begin;
lock table public.sales, public.sale_items, public.prospects, public.payments,
  public.prospectist_commission_payments in share row exclusive mode;
create schema if not exists matca_repair;
revoke all on schema matca_repair from public, anon, authenticated;
create table if not exists matca_repair.snapshots (
  repair_id text primary key, captured_at timestamptz not null default now(), data jsonb not null
);
alter table matca_repair.snapshots enable row level security;
revoke all on matca_repair.snapshots from public, anon, authenticated;
insert into matca_repair.snapshots(repair_id, data)
select 'cicero-2026-10-06-v1', jsonb_build_object(
  'sales', (select jsonb_agg(s) from public.sales s where seller_id = 'b414788b-c1a5-456a-8e85-ed1cff616d9c'),
  'sale_items', (select jsonb_agg(i) from public.sale_items i join public.sales s on s.id = i.sale_id where s.seller_id = 'b414788b-c1a5-456a-8e85-ed1cff616d9c'),
  'prospects', (select jsonb_agg(p) from public.prospects p where prospectist_user_id = 'b414788b-c1a5-456a-8e85-ed1cff616d9c'),
  'commission_payments', (select jsonb_agg(p order by id) from public.prospectist_commission_payments p where user_id = 'b414788b-c1a5-456a-8e85-ed1cff616d9c'),
  'payments', (select jsonb_agg(p order by id) from public.payments p where seller_id = 'b414788b-c1a5-456a-8e85-ed1cff616d9c'),
  'loads', (select jsonb_agg(l) from public.seller_loads l where seller_id = 'b414788b-c1a5-456a-8e85-ed1cff616d9c')
) on conflict (repair_id) do nothing;

create temp table repair_sales on commit drop as
select s.id, s.visit_id,
  first_value(s.id) over (partition by s.visit_id order by
    (select count(*) from public.sale_items i where i.sale_id = s.id and i.deleted_at is null) desc,
    s.created_at, s.id) as keep_id
from public.sales s where s.seller_id = 'b414788b-c1a5-456a-8e85-ed1cff616d9c'
  and s.sold_at >= '2026-10-06 00:00 America/Mexico_City'::timestamptz
  and s.sold_at < '2026-10-07 00:00 America/Mexico_City'::timestamptz and s.deleted_at is null;
create temp table repair_items on commit drop as
select i.id, s.keep_id as sale_id,
  first_value(i.id) over (partition by s.visit_id, i.product_id, i.quantity, i.unit_price, i.discount_amount, i.subtotal,
    i.owner_operator_id, i.custodian_operator_id, i.commercial_agreement_id, i.settlement_status
    order by (i.sale_id = s.keep_id) desc, i.created_at, i.id) as keep_id
from public.sale_items i join repair_sales s on s.id = i.sale_id where i.deleted_at is null;

-- Reject an unexpected dataset instead of guessing which financial rows to keep.
do $$ begin
  if (select count(distinct visit_id) from repair_sales) is distinct from 11::bigint
    or (select sum(i.quantity) from repair_items r join public.sale_items i on i.id = r.id where r.id = r.keep_id) is distinct from 162::numeric
    or (select sum(i.subtotal) from repair_items r join public.sale_items i on i.id = r.id where r.id = r.keep_id) is distinct from 2106::numeric
    or (select sum(p.amount) from public.payments p where p.seller_id = 'b414788b-c1a5-456a-8e85-ed1cff616d9c'
        and p.paid_at >= '2026-10-06 00:00 America/Mexico_City'::timestamptz
        and p.paid_at < '2026-10-07 00:00 America/Mexico_City'::timestamptz and p.deleted_at is null) is distinct from 2106::numeric
  then raise exception 'Los datos actuales no coinciden con 11 operaciones, 162 piezas y $2106. Reparacion cancelada.'; end if;
end $$;

update public.sale_items i set deleted_at = now(), superseded_by = r.keep_id
from repair_items r where i.id = r.id and r.id <> r.keep_id;
update public.sale_items i set sale_id = r.sale_id
from repair_items r where i.id = r.id and r.id = r.keep_id and i.sale_id <> r.sale_id;
update public.prospects p set first_sale_id = r.keep_id
from repair_sales r where p.first_sale_id = r.id and r.id <> r.keep_id;
update public.sales s set deleted_at = now(), superseded_by = r.keep_id
from repair_sales r where s.id = r.id and r.id <> r.keep_id;

-- A sale/visit and a product/sale are single records in this application's flow.
create unique index if not exists idx_sales_live_visit on public.sales(visit_id)
  where deleted_at is null and visit_id is not null;
create unique index if not exists idx_sale_items_live_product on public.sale_items(sale_id, product_id)
  where deleted_at is null;

insert into public.seller_journeys(id, seller_id, operator_id, route_id, started_at, finished_at, status)
values ('0d3b2287-818f-4d97-b461-ce4128f8bb22', 'b414788b-c1a5-456a-8e85-ed1cff616d9c',
  '9eb71413-8d16-4f6a-84cc-19dd6588f7bc', '8d7c419e-665a-422f-b2fb-1949b69afa7a',
  '2026-10-06T21:07:57.763Z', '2026-10-07T03:30:00Z', 'completed') on conflict (id) do nothing;
insert into public.route_executions(id, route_assignment_id, route_id, seller_id, operator_id, seller_load_id,
  started_at, completed_at, current_store_id, status)
values ('64146a96-fc81-4413-9a39-49e10a0bcf2b', 'ad1be562-cf86-4d5f-b3c7-e87474cb5dc7',
  '8d7c419e-665a-422f-b2fb-1949b69afa7a', 'b414788b-c1a5-456a-8e85-ed1cff616d9c',
  '9eb71413-8d16-4f6a-84cc-19dd6588f7bc', 'b432f235-935c-4419-89cd-8d5a20777a75',
  '2026-10-06T21:07:57.763Z', '2026-10-07T03:30:00Z', null, 'completed') on conflict (id) do nothing;
insert into public.route_closures(id, seller_id, route_plan_id, seller_load_id, route_id, route_execution_id,
  journey_id, operator_id, status, started_at, submitted_at, closed_at, notes,
  assigned_stores, visited_stores, pending_stores, sales_count, total_sold, total_collected, pieces_sold)
values ('dc9fbd01-0db5-421e-bd08-f8eb79d67803', 'b414788b-c1a5-456a-8e85-ed1cff616d9c', null,
  'b432f235-935c-4419-89cd-8d5a20777a75', '8d7c419e-665a-422f-b2fb-1949b69afa7a',
  '64146a96-fc81-4413-9a39-49e10a0bcf2b', '0d3b2287-818f-4d97-b461-ce4128f8bb22',
  '9eb71413-8d16-4f6a-84cc-19dd6588f7bc', 'closed', '2026-10-06T21:07:57.763Z', '2026-10-07T03:30:00Z',
  '2026-10-07T03:30:00Z', 'Conciliacion autorizada: 11 ventas, 162 piezas, $2106. Fin 21:30 confirmado por administrador. Recepcion pendiente.',
  5, 5, 0, 11, 2106, 2106, 162) on conflict (id) do nothing;

do $$ declare current_payments jsonb; old_payments jsonb; begin
  select jsonb_agg(p order by id) into current_payments from public.prospectist_commission_payments p
    where user_id = 'b414788b-c1a5-456a-8e85-ed1cff616d9c';
  select data->'commission_payments' into old_payments from matca_repair.snapshots where repair_id = 'cicero-2026-10-06-v1';
  if current_payments is distinct from old_payments then raise exception 'Los pagos cambiaron; validar el respaldo antes de continuar.'; end if;
  if (select sum(total) from public.sales where id in (select keep_id from repair_sales) and deleted_at is null) is distinct from 2106::numeric
    or (select sum(i.quantity) from public.sale_items i where sale_id in (select keep_id from repair_sales) and deleted_at is null) is distinct from 162::numeric
  then raise exception 'Conciliacion final incorrecta; toda la transaccion se revierte.'; end if;
end $$;
notify pgrst, 'reload schema';
commit;
