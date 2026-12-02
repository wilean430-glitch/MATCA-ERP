begin;

-- New-sale creation only. Existing financial edits retain their versioned workflow.
create or replace function public.create_sale_with_items(p_sale jsonb, p_items jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  incoming public.sales%rowtype;
  existing public.sales%rowtype;
  visit public.visits%rowtype;
  detail public.sale_items%rowtype;
  item jsonb;
  signature jsonb;
  stored_signature jsonb;
  gross numeric;
  discounts numeric;
begin
  if auth.uid() is null then raise exception 'A session is required' using errcode='42501'; end if;
  if jsonb_typeof(p_sale) is distinct from 'object' or jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'Sale and product detail are required' using errcode='23514';
  end if;
  incoming := jsonb_populate_record(null::public.sales, p_sale);
  if incoming.id is null or incoming.visit_id is null or incoming.seller_id is null or incoming.store_id is null
    or incoming.deleted_at is not null or incoming.superseded_by is not null
    or incoming.subtotal is null or incoming.discount_total is null or incoming.total is null
    or incoming.subtotal not between 0 and 9999999999.99
    or incoming.discount_total not between 0 and incoming.subtotal
    or incoming.total is distinct from incoming.subtotal - incoming.discount_total then
    raise exception 'Sale identity or amounts are invalid' using errcode='23514';
  end if;
  -- Serializes competing creations for the same visit, including differing local IDs.
  select * into visit from public.visits where id=incoming.visit_id for update;
  if not found or visit.deleted_at is not null or visit.seller_id is distinct from incoming.seller_id
    or visit.store_id is distinct from incoming.store_id then
    raise exception 'Visit does not match this sale' using errcode='23514';
  end if;
  if incoming.seller_id is distinct from auth.uid() and not sync_private.can_supervise(visit.operator_id) then
    raise exception 'No permission to create this sale' using errcode='42501';
  end if;
  if incoming.seller_operator_id is not null and incoming.seller_operator_id is distinct from visit.operator_id then
    raise exception 'Sale operator does not match its visit' using errcode='23514';
  end if;
  if exists(select 1 from jsonb_array_elements(p_items) x join public.products p on p.id=(x->>'product_id')::uuid
    where (x->>'owner_operator_id' is not null and (x->>'owner_operator_id')::uuid is distinct from
      coalesce(p.owner_operator_id,(select id from public.operators where code='MATCA' limit 1)))
      or (x->>'custodian_operator_id' is not null and (x->>'custodian_operator_id')::uuid is distinct from visit.operator_id)
      or (x->>'commercial_agreement_id' is not null and not exists(select 1 from public.commercial_agreements a
        where a.id=(x->>'commercial_agreement_id')::uuid and a.active
          and a.owner_operator_id=coalesce(p.owner_operator_id,(select id from public.operators where code='MATCA' limit 1))
          and a.seller_operator_id=visit.operator_id))) then
    raise exception 'Product ownership or commercial agreement does not match' using errcode='23514';
  end if;
  if jsonb_array_length(p_items)>500 or exists(select 1 from jsonb_array_elements(p_items) x where
    jsonb_typeof(x) is distinct from 'object' or x->>'id' is null or x->>'product_id' is null
    or (x->>'sale_id')::uuid is distinct from incoming.id
    or x->>'quantity' is null or (x->>'quantity')::numeric not between 1 and 2147483647
    or (x->>'quantity')::numeric <> trunc((x->>'quantity')::numeric)
    or x->>'unit_price' is null or (x->>'unit_price')::numeric not between 0 and 9999999999.99
    or coalesce((x->>'discount_amount')::numeric,0) not between 0 and (x->>'quantity')::numeric*(x->>'unit_price')::numeric
    or x->>'subtotal' is null
    or (x->>'subtotal')::numeric is distinct from (x->>'quantity')::numeric*(x->>'unit_price')::numeric-coalesce((x->>'discount_amount')::numeric,0)
    or x->>'deleted_at' is not null or x->>'superseded_by' is not null)
    or exists(select 1 from jsonb_array_elements(p_items) x group by x->>'product_id' having count(*)>1)
    or exists(select 1 from jsonb_array_elements(p_items) x group by x->>'id' having count(*)>1) then
    raise exception 'Product quantities, amounts or identities are invalid' using errcode='23514';
  end if;
  select coalesce(sum((x->>'quantity')::numeric*(x->>'unit_price')::numeric),0),
    coalesce(sum(coalesce((x->>'discount_amount')::numeric,0)),0),
    coalesce(jsonb_agg(jsonb_build_array((x->>'product_id')::uuid,(x->>'quantity')::numeric,
      (x->>'unit_price')::numeric,coalesce((x->>'discount_amount')::numeric,0),(x->>'subtotal')::numeric,
      x->>'owner_operator_id',x->>'custodian_operator_id',x->>'commercial_agreement_id') order by (x->>'product_id')::uuid),'[]'::jsonb)
    into gross, discounts, signature from jsonb_array_elements(p_items) x;
  if incoming.subtotal is distinct from gross or incoming.discount_total < discounts then
    raise exception 'Sale totals do not match its products' using errcode='23514';
  end if;
  select * into existing from public.sales where id=incoming.id;
  if found and (existing.visit_id is distinct from incoming.visit_id or existing.deleted_at is not null or existing.superseded_by is not null) then
    raise exception 'Sale identity was already used or retired' using errcode='23514';
  end if;
  if existing.id is null then
    if (select count(*) from public.sales where visit_id=incoming.visit_id and deleted_at is null and superseded_by is null)>1 then
      raise exception 'Legacy duplicates require reconciliation' using errcode='23514';
    end if;
    select * into existing from public.sales where visit_id=incoming.visit_id and deleted_at is null and superseded_by is null;
  end if;
  if existing.id is not null then
    select coalesce(jsonb_agg(jsonb_build_array(product_id,quantity,unit_price,discount_amount,subtotal,
      owner_operator_id::text,custodian_operator_id::text,commercial_agreement_id::text) order by product_id),'[]'::jsonb)
      into stored_signature from public.sale_items where sale_id=existing.id and deleted_at is null and superseded_by is null;
    -- Defaults may have been filled by existing operator triggers. Compare financial values first.
    if existing.seller_id is distinct from incoming.seller_id or existing.store_id is distinct from incoming.store_id
      or existing.subtotal is distinct from incoming.subtotal or existing.discount_total is distinct from incoming.discount_total
      or existing.total is distinct from incoming.total or existing.sale_type is distinct from coalesce(incoming.sale_type,'contado')
      or existing.status is distinct from coalesce(incoming.status,'capturada')
      or (select coalesce(jsonb_agg(jsonb_build_array(value->0,value->1,value->2,value->3,value->4) order by value->>0),'[]'::jsonb) from jsonb_array_elements(stored_signature))
        is distinct from (select coalesce(jsonb_agg(jsonb_build_array(value->0,value->1,value->2,value->3,value->4) order by value->>0),'[]'::jsonb) from jsonb_array_elements(signature))
      or exists(select 1 from jsonb_array_elements(p_items) x join public.sale_items si
        on si.sale_id=existing.id and si.product_id=(x->>'product_id')::uuid and si.deleted_at is null and si.superseded_by is null
        where (x->>'owner_operator_id' is not null and (x->>'owner_operator_id')::uuid is distinct from si.owner_operator_id)
          or (x->>'custodian_operator_id' is not null and (x->>'custodian_operator_id')::uuid is distinct from si.custodian_operator_id)
          or (x->>'commercial_agreement_id' is not null and (x->>'commercial_agreement_id')::uuid is distinct from si.commercial_agreement_id)) then
      raise exception 'Existing sale has different money or products' using errcode='23514';
    end if;
    return jsonb_build_object('id',existing.id,'updated_at',existing.updated_at,'item_ids',
      (select coalesce(jsonb_agg(jsonb_build_object('id',id,'product_id',product_id,'updated_at',updated_at)),'[]'::jsonb) from public.sale_items
        where sale_id=existing.id and deleted_at is null and superseded_by is null));
  end if;
  insert into public.sales(id,client_uuid,visit_id,store_id,seller_id,sale_number,sale_type,status,
    subtotal,discount_total,total,sold_at,sync_status,idempotency_key,seller_operator_id,
    seller_flow_remission_printed_at,seller_flow_remission_hash,seller_flow_receipt_printed_at,seller_flow_receipt_print_channel)
  values(incoming.id,incoming.client_uuid,incoming.visit_id,incoming.store_id,incoming.seller_id,incoming.sale_number,
    coalesce(incoming.sale_type,'contado'),coalesce(incoming.status,'capturada'),incoming.subtotal,incoming.discount_total,incoming.total,
    coalesce(incoming.sold_at,now()),'synced',incoming.idempotency_key,visit.operator_id,
    incoming.seller_flow_remission_printed_at,incoming.seller_flow_remission_hash,
    incoming.seller_flow_receipt_printed_at,incoming.seller_flow_receipt_print_channel)
  returning * into existing;
  for item in select value from jsonb_array_elements(p_items) loop
    detail := jsonb_populate_record(null::public.sale_items,item);
    insert into public.sale_items(id,sale_id,product_id,quantity,unit_price,discount_amount,subtotal,
      owner_operator_id,custodian_operator_id,commercial_agreement_id)
    values(detail.id,existing.id,detail.product_id,detail.quantity,detail.unit_price,coalesce(detail.discount_amount,0),detail.subtotal,
      detail.owner_operator_id,detail.custodian_operator_id,detail.commercial_agreement_id);
  end loop;
  return jsonb_build_object('id',existing.id,'updated_at',existing.updated_at,'item_ids',
    (select coalesce(jsonb_agg(jsonb_build_object('id',id,'product_id',product_id,'updated_at',updated_at)),'[]'::jsonb) from public.sale_items where sale_id=existing.id));
end;
$$;
revoke all on function public.create_sale_with_items(jsonb,jsonb) from public,anon;
grant execute on function public.create_sale_with_items(jsonb,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
