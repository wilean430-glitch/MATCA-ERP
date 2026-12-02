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
  ), sale_history as materialized (select * from sync_private.compensation_sales(person,as_of)),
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
