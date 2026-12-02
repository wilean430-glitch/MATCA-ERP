begin;
create or replace function public.update_sale_with_items(p_sale jsonb,p_items jsonb,p_expected_version timestamptz,p_expected_items jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare incoming public.sales%rowtype; old public.sales%rowtype; visit public.visits%rowtype;
  detail public.sale_items%rowtype; x jsonb; gross numeric; discounts numeric; financial_same boolean;
  stored_signature jsonb; signature jsonb;
begin
  if auth.uid() is null then raise exception 'A session is required' using errcode='42501'; end if;
  if jsonb_typeof(p_sale) is distinct from 'object' or jsonb_typeof(p_items) is distinct from 'array'
    or jsonb_typeof(p_expected_items) is distinct from 'array' then
    raise exception 'Complete sale, items and versions are required' using errcode='23514';
  end if;
  incoming:=jsonb_populate_record(null::public.sales,p_sale);
  select * into old from public.sales where id=incoming.id;
  if found then
    -- Creation also locks the visit first; keeping the order avoids deadlocks.
    select * into visit from public.visits where id=old.visit_id for update;
  end if;
  select * into old from public.sales where id=incoming.id for update;
  if not found or old.deleted_at is not null or old.superseded_by is not null then
    raise exception 'Sale is missing or retired' using errcode='23514';
  end if;
  select * into visit from public.visits where id=old.visit_id for update;
  if not found or visit.deleted_at is not null or incoming.visit_id is distinct from old.visit_id
    or incoming.seller_id is distinct from old.seller_id or incoming.store_id is distinct from old.store_id
    or (incoming.seller_operator_id is not null and incoming.seller_operator_id is distinct from visit.operator_id)
    or incoming.deleted_at is not null or incoming.superseded_by is not null then
    raise exception 'Sale identity cannot change' using errcode='23514';
  end if;
  if old.seller_id is distinct from auth.uid() and not sync_private.can_supervise(visit.operator_id) then
    raise exception 'No permission to modify this sale' using errcode='42501';
  end if;
  if incoming.subtotal is null or incoming.discount_total is null or incoming.total is null
    or incoming.subtotal not between 0 and 9999999999.99 or incoming.discount_total not between 0 and incoming.subtotal
    or incoming.total is distinct from incoming.subtotal-incoming.discount_total or jsonb_array_length(p_items)>500
    or exists(select 1 from jsonb_array_elements(p_items) a where jsonb_typeof(a) is distinct from 'object'
      or a->>'id' is null or a->>'product_id' is null or (a->>'sale_id')::uuid is distinct from old.id
      or a->>'quantity' is null or (a->>'quantity')::numeric not between 1 and 2147483647
      or (a->>'quantity')::numeric<>trunc((a->>'quantity')::numeric)
      or a->>'unit_price' is null or (a->>'unit_price')::numeric not between 0 and 9999999999.99
      or coalesce((a->>'discount_amount')::numeric,0) not between 0 and (a->>'quantity')::numeric*(a->>'unit_price')::numeric
      or a->>'subtotal' is null or (a->>'subtotal')::numeric is distinct from
        (a->>'quantity')::numeric*(a->>'unit_price')::numeric-coalesce((a->>'discount_amount')::numeric,0)
      or a->>'deleted_at' is not null or a->>'superseded_by' is not null)
    or exists(select 1 from jsonb_array_elements(p_items) a group by a->>'id' having count(*)>1)
    or exists(select 1 from jsonb_array_elements(p_items) a group by a->>'product_id' having count(*)>1) then
    raise exception 'Invalid sale or item amounts' using errcode='23514';
  end if;
  if exists(select 1 from jsonb_array_elements(p_items) a left join public.products p on p.id=(a->>'product_id')::uuid
    where p.id is null or (a->>'owner_operator_id' is not null and (a->>'owner_operator_id')::uuid is distinct from p.owner_operator_id)
      or (a->>'custodian_operator_id' is not null and (a->>'custodian_operator_id')::uuid is distinct from visit.operator_id)
      or (a->>'commercial_agreement_id' is not null and not exists(select 1 from public.commercial_agreements ag
        where ag.id=(a->>'commercial_agreement_id')::uuid and ag.active and ag.owner_operator_id=p.owner_operator_id and ag.seller_operator_id=visit.operator_id))) then
    raise exception 'Product ownership differs' using errcode='23514';
  end if;
  select coalesce(sum((a->>'quantity')::numeric*(a->>'unit_price')::numeric),0),coalesce(sum(coalesce((a->>'discount_amount')::numeric,0)),0),
    coalesce(jsonb_agg(jsonb_build_array((a->>'product_id')::uuid,(a->>'quantity')::numeric,(a->>'unit_price')::numeric,
      coalesce((a->>'discount_amount')::numeric,0),(a->>'subtotal')::numeric) order by (a->>'product_id')::uuid),'[]')
    into gross,discounts,signature from jsonb_array_elements(p_items) a;
  if incoming.subtotal is distinct from gross or incoming.discount_total<discounts then
    raise exception 'Sale does not match its detail' using errcode='23514';
  end if;
  perform 1 from public.sale_items where sale_id=old.id order by id for update;
  if exists(select 1 from jsonb_array_elements(p_items) a join public.sale_items si on si.id=(a->>'id')::uuid
    where si.sale_id<>old.id or si.product_id<>(a->>'product_id')::uuid or si.superseded_by is not null
      or (a ? 'owner_operator_id' and si.owner_operator_id is distinct from (a->>'owner_operator_id')::uuid)
      or (a ? 'custodian_operator_id' and si.custodian_operator_id is distinct from (a->>'custodian_operator_id')::uuid)
      or (a ? 'commercial_agreement_id' and si.commercial_agreement_id is distinct from (a->>'commercial_agreement_id')::uuid)) then
    raise exception 'Existing item identity and ownership cannot change' using errcode='23514';
  end if;
  select coalesce(jsonb_agg(jsonb_build_array(product_id,quantity,unit_price,discount_amount,subtotal) order by product_id),'[]')
    into stored_signature from public.sale_items where sale_id=old.id and deleted_at is null and superseded_by is null;
  financial_same:=stored_signature=signature and old.subtotal=incoming.subtotal and old.discount_total=incoming.discount_total and old.total=incoming.total;
  if financial_same and old.status is not distinct from incoming.status and old.sale_type is not distinct from incoming.sale_type then
    -- Exact replay after a lost response is safe even with an old version token.
    if (incoming.seller_flow_remission_printed_at is null or old.seller_flow_remission_printed_at is not null)
      and (incoming.seller_flow_receipt_printed_at is null or old.seller_flow_receipt_printed_at is not null) then
      return jsonb_build_object('id',old.id,'updated_at',old.updated_at,'item_ids',
        (select coalesce(jsonb_agg(jsonb_build_object('id',id,'product_id',product_id,'updated_at',updated_at)),'[]') from public.sale_items
          where sale_id=old.id and deleted_at is null and superseded_by is null));
    end if;
  end if;
  if p_expected_version is null or old.updated_at is distinct from p_expected_version
    or exists(select 1 from public.sale_items si where si.sale_id=old.id and si.deleted_at is null and si.superseded_by is null
      and not exists(select 1 from jsonb_array_elements(p_expected_items) a where (a->>'id')::uuid=si.id
        and (a->>'updated_at')::timestamptz=si.updated_at)) then
    raise exception 'Sale or detail changed on another device' using errcode='40001';
  end if;
  if not financial_same and (exists(select 1 from public.payments where visit_id=old.visit_id and deleted_at is null)
    or exists(select 1 from public.seller_journeys j where j.seller_id=old.seller_id and j.finished_at is not null
      and old.sold_at>=j.started_at and old.sold_at<=j.finished_at)) then
    raise exception 'Paid or finished journey sale requires reconciliation' using errcode='23514';
  end if;
  for x in select value from jsonb_array_elements(p_items) loop
    detail:=jsonb_populate_record(null::public.sale_items,x);
    if exists(select 1 from public.sale_items where id=detail.id and (sale_id<>old.id or product_id<>detail.product_id or superseded_by is not null)) then
      raise exception 'Item identity belongs to another sale or is retired' using errcode='23514';
    end if;
    insert into public.sale_items(id,sale_id,product_id,quantity,unit_price,discount_amount,subtotal,owner_operator_id,custodian_operator_id,commercial_agreement_id)
      values(detail.id,old.id,detail.product_id,detail.quantity,detail.unit_price,coalesce(detail.discount_amount,0),detail.subtotal,
        detail.owner_operator_id,detail.custodian_operator_id,detail.commercial_agreement_id)
      on conflict(id) do update set quantity=excluded.quantity,unit_price=excluded.unit_price,discount_amount=excluded.discount_amount,
        subtotal=excluded.subtotal,deleted_at=null,updated_at=clock_timestamp();
  end loop;
  update public.sale_items set deleted_at=clock_timestamp(),updated_at=clock_timestamp() where sale_id=old.id
    and deleted_at is null and superseded_by is null and id not in(select (a->>'id')::uuid from jsonb_array_elements(p_items) a);
  update public.sales set subtotal=incoming.subtotal,discount_total=incoming.discount_total,total=incoming.total,
    status=incoming.status,sale_type=incoming.sale_type,updated_at=clock_timestamp(),
    seller_flow_remission_printed_at=coalesce(seller_flow_remission_printed_at,incoming.seller_flow_remission_printed_at),
    seller_flow_remission_hash=coalesce(seller_flow_remission_hash,incoming.seller_flow_remission_hash),
    seller_flow_receipt_printed_at=coalesce(seller_flow_receipt_printed_at,incoming.seller_flow_receipt_printed_at),
    seller_flow_receipt_print_channel=coalesce(seller_flow_receipt_print_channel,incoming.seller_flow_receipt_print_channel)
    where id=old.id returning * into old;
  return jsonb_build_object('id',old.id,'updated_at',old.updated_at,'item_ids',
    (select coalesce(jsonb_agg(jsonb_build_object('id',id,'product_id',product_id,'updated_at',updated_at)),'[]') from public.sale_items
      where sale_id=old.id and deleted_at is null and superseded_by is null));
end; $$;
revoke all on function public.update_sale_with_items(jsonb,jsonb,timestamptz,jsonb) from public,anon;
grant execute on function public.update_sale_with_items(jsonb,jsonb,timestamptz,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
