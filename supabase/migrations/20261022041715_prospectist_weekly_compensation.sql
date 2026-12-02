begin;
set local lock_timeout='3s';
set local statement_timeout='30s';

create table public.prospectist_compensation_accounts (
  user_id uuid primary key references auth.users(id),
  operator_id uuid not null references public.operators(id),
  start_date date not null check(extract(isodow from start_date)=1),
  opening_balance numeric(14,2) not null default 0,
  created_at timestamptz not null default clock_timestamp()
);
create table public.prospectist_compensation_rules (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id),
  effective_at timestamptz not null, commission_mode text not null check(commission_mode in ('fixed','percent')),
  commission_percent numeric(8,2) not null check(commission_percent>=0),
  commission_fixed_amount numeric(12,2) not null check(commission_fixed_amount>=0),
  weekly_support numeric(12,2) not null check(weekly_support>=0),
  created_by uuid, created_at timestamptz not null default clock_timestamp(), unique(user_id,effective_at)
);
create table public.prospectist_compensation_reconciliations (
  user_id uuid primary key references public.prospectist_compensation_accounts(user_id),
  request_id uuid not null unique, amount numeric(14,2) not null,
  reason text not null check(length(trim(reason))>=15), created_by uuid not null references auth.users(id),
  created_at timestamptz not null default clock_timestamp()
);
create index compensation_accounts_operator on public.prospectist_compensation_accounts(operator_id);

alter table public.prospectist_compensation_accounts enable row level security;
alter table public.prospectist_compensation_rules enable row level security;
alter table public.prospectist_compensation_reconciliations enable row level security;
revoke all on public.prospectist_compensation_accounts,public.prospectist_compensation_rules,
  public.prospectist_compensation_reconciliations from public,anon,authenticated;
grant select on public.prospectist_compensation_accounts,public.prospectist_compensation_rules,
  public.prospectist_compensation_reconciliations to authenticated;
grant insert on public.prospectist_compensation_reconciliations to authenticated;
create policy compensation_account_read on public.prospectist_compensation_accounts for select to authenticated using (
  sync_private.has_role(array['Administrador','Supervisor','Prospector','Vendedor','Socio'])
  and sync_private.is_member(operator_id)
  and (user_id=auth.uid() or sync_private.can_supervise(operator_id))
);
create policy compensation_rules_read on public.prospectist_compensation_rules for select to authenticated using (
  exists(select 1 from public.prospectist_compensation_accounts a where a.user_id=prospectist_compensation_rules.user_id)
);
create policy compensation_reconciliation_read on public.prospectist_compensation_reconciliations for select to authenticated using (
  exists(select 1 from public.prospectist_compensation_accounts a where a.user_id=prospectist_compensation_reconciliations.user_id)
);
create policy compensation_reconciliation_insert on public.prospectist_compensation_reconciliations for insert to authenticated with check (
  sync_private.has_role(array['Administrador']) and created_by=auth.uid()
  and exists(select 1 from public.prospectist_compensation_accounts a where a.user_id=prospectist_compensation_reconciliations.user_id
    and sync_private.is_member(a.operator_id) and sync_private.can_supervise(a.operator_id))
);

-- Import the existing balance, not additional supports for historical weeks.
-- Initial rule versions preserve the old historical rate. Later edits are dated.
insert into public.prospectist_compensation_accounts(user_id,operator_id,start_date)
select r.user_id,m.operator_id,date_trunc('week',statement_timestamp() at time zone 'America/Mexico_City')::date
from public.prospectist_rules r cross join lateral (
  select operator_id from public.user_operator_memberships where user_id=r.user_id and active
    order by is_primary desc,created_at,id limit 1
) m;
insert into public.prospectist_compensation_rules(user_id,effective_at,commission_mode,commission_percent,commission_fixed_amount,weekly_support)
select r.user_id,'-infinity',r.commission_mode,r.commission_percent,r.commission_fixed_amount,r.weekly_support
from public.prospectist_rules r join public.prospectist_compensation_accounts a on a.user_id=r.user_id;

create function sync_private.compensation_sales(person uuid,as_of timestamptz)
returns table(sale_id uuid,occurred_at timestamptz,work_date date,pieces numeric,commission numeric,complete boolean)
language sql stable security invoker set search_path='' as $$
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
$$;
revoke all on function sync_private.compensation_sales(uuid,timestamptz) from public,anon;
grant execute on function sync_private.compensation_sales(uuid,timestamptz) to authenticated;
update public.prospectist_compensation_accounts a set opening_balance=
  coalesce((select sum(commission) from sync_private.compensation_sales(a.user_id,statement_timestamp())
    where complete and work_date<a.start_date),0)
  -coalesce((select sum(paid_amount) from public.prospectist_commission_payments p where p.user_id=a.user_id
    and p.created_at<(a.start_date::timestamp at time zone 'America/Mexico_City')),0);

create function sync_private.capture_compensation_rule()
returns trigger language plpgsql security definer set search_path='' as $$
declare op uuid; effective timestamptz:=clock_timestamp();
begin
  if new.commission_percent::text in ('NaN','Infinity','-Infinity') or new.commission_fixed_amount::text in ('NaN','Infinity','-Infinity')
    or new.weekly_support::text in ('NaN','Infinity','-Infinity') then raise exception 'Importe de comision no valido.' using errcode='23514'; end if;
  if tg_op='UPDATE' and (new.commission_mode,new.commission_percent,new.commission_fixed_amount,new.weekly_support)
    is not distinct from (old.commission_mode,old.commission_percent,old.commission_fixed_amount,old.weekly_support) then return new; end if;
  select operator_id into op from public.user_operator_memberships where user_id=new.user_id and active
    order by is_primary desc,created_at,id limit 1;
  if op is null then raise exception 'El prospectista necesita un operador activo.' using errcode='23514'; end if;
  if not exists(select 1 from public.prospectist_compensation_accounts where user_id=new.user_id) then
    insert into public.prospectist_compensation_accounts(user_id,operator_id,start_date)
      values(new.user_id,op,date_trunc('week',effective at time zone 'America/Mexico_City')::date);
    effective:=date_trunc('week',effective at time zone 'America/Mexico_City') at time zone 'America/Mexico_City';
  end if;
  insert into public.prospectist_compensation_rules(user_id,effective_at,commission_mode,commission_percent,commission_fixed_amount,weekly_support,created_by)
    values(new.user_id,effective,new.commission_mode,new.commission_percent,new.commission_fixed_amount,new.weekly_support,auth.uid());
  return new;
end $$;
revoke all on function sync_private.capture_compensation_rule() from public,anon,authenticated;
create trigger capture_compensation_rule after insert or update on public.prospectist_rules
  for each row execute function sync_private.capture_compensation_rule();

create function sync_private.guard_compensation_history()
returns trigger language plpgsql security invoker set search_path='' as $$
declare a public.prospectist_compensation_accounts%rowtype;
begin
  if tg_op<>'INSERT' then
    if tg_op='UPDATE' and to_jsonb(new)=to_jsonb(old) then return old; end if;
    raise exception 'El historial de comisiones y pagos se conserva; no puede borrarse ni reescribirse.' using errcode='23514';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text,815));
  select * into a from public.prospectist_compensation_accounts where user_id=new.user_id;
  if not found or not coalesce(sync_private.has_role(array['Administrador']) and sync_private.is_member(a.operator_id),false) then
    raise exception 'Solo administracion del operador puede conciliar el saldo anterior.' using errcode='42501'; end if;
  new.amount:=-a.opening_balance; new.created_by:=auth.uid(); new.created_at:=clock_timestamp();
  return new;
end $$;
revoke all on function sync_private.guard_compensation_history() from public,anon,authenticated;
create trigger immutable_compensation_rules before update or delete on public.prospectist_compensation_rules
  for each row execute function sync_private.guard_compensation_history();
create trigger immutable_compensation_accounts before update or delete on public.prospectist_compensation_accounts
  for each row execute function sync_private.guard_compensation_history();
create trigger guard_compensation_reconciliation before insert or update or delete on public.prospectist_compensation_reconciliations
  for each row execute function sync_private.guard_compensation_history();
create trigger immutable_compensation_payments before update or delete on public.prospectist_commission_payments
  for each row execute function sync_private.guard_compensation_history();

create function public.reconcile_prospectist_compensation(p_user_id uuid,p_start_date date,p_expected_opening numeric,p_reason text,p_request_id uuid)
returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='3s' as $$
declare a public.prospectist_compensation_accounts%rowtype; r public.prospectist_compensation_reconciliations%rowtype;
begin
  if sync_private.has_role(array['Administrador']) is not true then raise exception 'Solo administracion puede conciliar.' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text,815));
  select * into a from public.prospectist_compensation_accounts where user_id=p_user_id;
  if not found or sync_private.is_member(a.operator_id) is not true then raise exception 'Usuario fuera del operador autorizado.' using errcode='42501'; end if;
  select * into r from public.prospectist_compensation_reconciliations where user_id=p_user_id;
  if found then
    if r.request_id=p_request_id and r.reason=p_reason then return to_jsonb(r); end if;
    raise exception 'El saldo anterior ya se concilio.' using errcode='PT409';
  end if;
  if a.start_date is distinct from p_start_date or a.opening_balance is distinct from p_expected_opening then
    raise exception 'El saldo inicial cambio. Revisa antes de conciliar.' using errcode='PT409'; end if;
  insert into public.prospectist_compensation_reconciliations(user_id,request_id,amount,reason,created_by)
    values(p_user_id,p_request_id,-a.opening_balance,p_reason,auth.uid()) returning * into r;
  return to_jsonb(r);
end $$;
revoke all on function public.reconcile_prospectist_compensation(uuid,date,numeric,text,uuid) from public,anon;
grant execute on function public.reconcile_prospectist_compensation(uuid,date,numeric,text,uuid) to authenticated;

create function sync_private.compensation_person(person uuid,as_of timestamptz)
returns jsonb language sql stable security invoker set search_path='' as $$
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
$$;
revoke all on function sync_private.compensation_person(uuid,timestamptz) from public,anon;
grant execute on function sync_private.compensation_person(uuid,timestamptz) to authenticated;

create function public.prospectist_compensation_snapshot(p_user_id uuid default null)
returns jsonb language plpgsql stable security invoker set search_path='' set row_security=on set statement_timeout='10s' as $$
declare people jsonb; result jsonb; actor uuid:=auth.uid(); as_of timestamptz:=statement_timestamp(); manager boolean;
begin
  manager:=coalesce(sync_private.has_role(array['Administrador','Supervisor']),false);
  if actor is null or not (manager or coalesce(sync_private.has_role(array['Prospector','Vendedor','Socio']),false)) then
    raise exception 'No autorizado para consultar comisiones.' using errcode='42501'; end if;
  if not manager and p_user_id is not null and p_user_id<>actor then raise exception 'Solo puedes consultar tus comisiones.' using errcode='42501'; end if;
  select coalesce(jsonb_agg(sync_private.compensation_person(a.user_id,as_of)||jsonb_build_object('name',
    coalesce(nullif(p.display_name,''),nullif(p.full_name,''),'Prospectista')) order by a.user_id),'[]') into people
  from public.prospectist_compensation_accounts a left join public.user_profiles p on p.user_id=a.user_id
  where (manager or a.user_id=actor) and (p_user_id is null or a.user_id=p_user_id);
  result:=jsonb_build_object('protocol',1,'complete',true,'actorId',actor,'snapshotAt',as_of,'people',people);
  if jsonb_array_length(people)>5000 or octet_length(result::text)>20000000 then
    raise exception 'La consulta completa excede el limite de comisiones.' using errcode='54000'; end if;
  return result;
end $$;
revoke all on function public.prospectist_compensation_snapshot(uuid) from public,anon;
grant execute on function public.prospectist_compensation_snapshot(uuid) to authenticated;
create index if not exists sales_seller_compensation_date on public.sales(seller_id,sold_at) where deleted_at is null and superseded_by is null;
notify pgrst,'reload schema';
commit;
