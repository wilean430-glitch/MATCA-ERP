begin;
set local lock_timeout='3s';
-- This read-only helper retains the original formula, invoker security and RLS.
-- Older sales are already represented by the immutable opening balance.
do $guard$
declare sales record; person record; helper record;
begin
 select prosrc,prosecdef,provolatile into sales from pg_proc where oid='sync_private.compensation_sales(uuid,timestamptz)'::regprocedure;
 select prosrc,prosecdef,provolatile into person from pg_proc where oid='sync_private.compensation_person(uuid,timestamptz)'::regprocedure;
 if sales.prosecdef or sales.provolatile<>'s' or md5(btrim(regexp_replace(sales.prosrc,'\s+',' ','g')))<>'5c18d8ee6a7076c9461a51699e132931'
 or person.prosecdef or person.provolatile<>'s' or md5(btrim(regexp_replace(person.prosrc,'\s+',' ','g'))) not in ('daf4e0afea73ec06f6ecd9ab233b8877','831966b4180539f024b54abe1315db77') then
  raise exception 'Commission read source changed; review before applying.';
 end if;
 if to_regprocedure('sync_private.compensation_sales(uuid,timestamptz,date)') is not null then
  select prosrc,prosecdef,provolatile into helper from pg_proc where oid=to_regprocedure('sync_private.compensation_sales(uuid,timestamptz,date)');
  if helper.prosecdef or helper.provolatile<>'s' or md5(btrim(regexp_replace(helper.prosrc,'\s+',' ','g')))<>'177ced6263e066b7897f7ee883b3365d' then
   raise exception 'Existing commission period helper differs; review before applying.';
  end if;
 end if;
end $guard$;

CREATE OR REPLACE FUNCTION sync_private.compensation_sales(person uuid, as_of timestamp with time zone, p_start_date date)
 RETURNS TABLE(sale_id uuid, occurred_at timestamp with time zone, work_date date, pieces numeric, commission numeric, complete boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with authorized_rules as materialized (
    select v.* from public.prospectist_compensation_rules v where v.user_id=person
  )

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
  join lateral (select * from authorized_rules v where v.user_id=person
    and v.effective_at<=coalesce(s.sold_at,s.created_at) order by v.effective_at desc limit 1) r on true
  left join public.sale_items i on i.sale_id=s.id and i.deleted_at is null and i.superseded_by is null
  where s.seller_id=person and s.deleted_at is null and s.superseded_by is null
    and lower(s.status) not in ('cancelada','cancelado','cancelled','canceled','anulada','borrador','draft')
    and (p_start_date is null or (coalesce(s.sold_at,s.created_at) at time zone 'America/Mexico_City')::date >= p_start_date)
    and s.total>0 and coalesce(s.sold_at,s.created_at)<=as_of
    and coalesce(s.seller_operator_id,st.owner_operator_id)=a.operator_id
  group by s.id,s.sold_at,s.created_at,s.subtotal,s.discount_total,s.total
$function$;
revoke all on function sync_private.compensation_sales(uuid,timestamptz,date) from public,anon;
grant execute on function sync_private.compensation_sales(uuid,timestamptz,date) to authenticated;

CREATE OR REPLACE FUNCTION sync_private.compensation_person(person uuid, as_of timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with account as (select a.*,a.opening_balance+coalesce(r.amount,0) opening,r.reason reconciliation
    from public.prospectist_compensation_accounts a left join public.prospectist_compensation_reconciliations r on r.user_id=a.user_id
    where a.user_id=person), dates as (
    select (as_of at time zone 'America/Mexico_City')::date today,
      date_trunc('week',as_of at time zone 'America/Mexico_City')::date week_start
  ), cutoff as (
    select case when as_of>=(week_start+5+time '14:00') at time zone 'America/Mexico_City'
      then (week_start+5+time '14:00') at time zone 'America/Mexico_City'
      else (week_start-2+time '14:00') at time zone 'America/Mexico_City' end at from dates
  ), sale_history as materialized (select * from sync_private.compensation_sales(person,as_of,(select start_date from account))),
  eligible_sales as (select s.* from sale_history s,account a where s.work_date>=a.start_date and s.complete),
  supports as (
    select w::date work_date,v.weekly_support amount,(w::date+time '00:00') at time zone 'America/Mexico_City' occurred_at
    from account a,dates d,generate_series(a.start_date::timestamp,d.week_start::timestamp,interval '1 week') w
    join lateral (select weekly_support from public.prospectist_compensation_rules h where h.user_id=person
      and h.effective_at<=(w::date+time '00:00') at time zone 'America/Mexico_City' order by h.effective_at desc limit 1) v on true
  ), paid as (
    select p.* from public.prospectist_commission_payments p,account a
    where p.user_id=person and p.created_at>=(a.start_date+time '00:00') at time zone 'America/Mexico_City' and p.created_at<=as_of
  ), amounts as (
    select a.opening+coalesce((select sum(commission) from eligible_sales),0)+coalesce((select sum(amount) from supports),0)
      -coalesce((select sum(paid_amount) from paid),0) balance,
      a.opening+coalesce((select sum(commission) from eligible_sales,cutoFF c where occurred_at<=c.at),0)
      +coalesce((select sum(amount) from supports,cutoff c where occurred_at<=c.at),0)
      -coalesce((select sum(paid_amount) from paid),0) overdue from account a
  )
  select jsonb_build_object('userId',a.user_id,'operatorId',a.operator_id,'startDate',a.start_date,
    'openingBalance',a.opening,'reconciliation',a.reconciliation,
    'generated',coalesce((select sum(commission) from eligible_sales),0),
    'weeklyGenerated',coalesce((select sum(commission) from eligible_sales s,dates d where s.work_date>=d.week_start),0),
    'weeklySupport',coalesce((select sum(amount) from supports s,dates d where s.work_date=d.week_start),0),
    'supportTotal',coalesce((select sum(amount) from supports),0),
    'paid',coalesce((select sum(paid_amount) from paid),0),
    'weeklyPaid',coalesce((select sum(paid_amount) from paid p,dates d where (p.created_at at time zone 'America/Mexico_City')::date>=d.week_start),0),
    'pending',greatest(0,m.balance),'credit',greatest(0,-m.balance),'overdue',greatest(0,m.overdue),
    'incompleteSales',(select count(*) from sale_history s where not s.complete and s.work_date>=a.start_date),
    'days',coalesce((select jsonb_agg(jsonb_build_object('date',x.work_date,'commission',x.commission,'pieces',x.pieces) order by x.work_date desc)
      from (select work_date,sum(commission) commission,sum(pieces) pieces from eligible_sales group by work_date) x),'[]'::jsonb),
    'supports',coalesce((select jsonb_agg(jsonb_build_object('date',work_date,'amount',amount) order by work_date desc) from supports),'[]'::jsonb),
    'payments',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'paid',p.paid_amount,'requested',p.requested_amount,
      'date',p.created_at,'note',p.note,'applies',(p.created_at at time zone 'America/Mexico_City')::date>=a.start_date) order by p.created_at desc,p.id)
      from public.prospectist_commission_payments p where p.user_id=person and p.created_at<=as_of),'[]'::jsonb))
  from account a,amounts m
$function$;
commit;
