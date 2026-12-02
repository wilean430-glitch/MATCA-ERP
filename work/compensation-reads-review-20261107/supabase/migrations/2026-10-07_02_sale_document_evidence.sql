begin;

alter table public.sales
  add column if not exists seller_flow_remission_printed_at timestamptz,
  add column if not exists seller_flow_remission_hash text,
  add column if not exists seller_flow_receipt_printed_at timestamptz,
  add column if not exists seller_flow_receipt_print_channel text;

comment on column public.sales.seller_flow_remission_printed_at is
  'Client-confirmed remission print timestamp; not proof of physical printer delivery.';
comment on column public.sales.seller_flow_receipt_printed_at is
  'Client-confirmed payment receipt print timestamp; not the payment timestamp.';

notify pgrst, 'reload schema';
commit;
