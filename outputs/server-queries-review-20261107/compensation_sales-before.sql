CREATE OR REPLACE FUNCTION sync_private.compensation_sales(person uuid, as_of timestamp with time zone)
 RETURNS TABLE(sale_id uuid, occurred_at timestamp with time zone, work_date date, pieces numeric, commission numeric, complete boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select s.id,coalesce(s.sold_at,s.created_at),
    (coalesce(s.sold_at,s.created_at) at time zone 'America/Mexico_City')::date,
    coalesce(sum(i.quantity),0)::numeric,
    round(coalesce(sum(i.quantity*case when r.commission_mode='fixed' then r.commission_fixed_amount
      else i.unit_price*r.commission_percent/100 end),0),2),
    count(i.id)>0 and coalesce(bool_and(i.quantity>0 and i.unit_price>=0 and i.discount_amount>=0
      and round(i.subtotal,2)=round(i.quantity*i.unit_price-i.discount_amount,2)),false)
      and round(coalesce(sum(i.quantity*i.unit_price),0),2)=round(s.subtotal,2)
      and s.discount_total>=coalesce(sum(i.discount_amount),0)
      and round(s.subtotal-s.discount_total,2)=round(s.total,2)
  from public.sales s join public.prospectist_compensation_accounts a on a.user_id=s.seller_id
  join public.stores st on st.id=s.store_id
  join lateral (select * from public.prospectist_compensation_rules v where v.user_id=person
    and v.effective_at<=coalesce(s.sold_at,s.created_at) order by v.effective_at desc limit 1) r on true
  left join public.sale_items i on i.sale_id=s.id and i.deleted_at is null and i.superseded_by is null
  where s.seller_id=person and s.deleted_at is null and s.superseded_by is null
    and lower(s.status) not in ('cancelada','cancelado','cancelled','canceled','anulada','borrador','draft')
    and s.total>0 and coalesce(s.sold_at,s.created_at)<=as_of
    and coalesce(s.seller_operator_id,st.owner_operator_id)=a.operator_id
  group by s.id,s.sold_at,s.created_at,s.subtotal,s.discount_total,s.total
$function$
