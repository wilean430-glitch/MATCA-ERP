begin;
create function sync_private.team_directory_snapshot() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=auth.uid(); payroll boolean; people jsonb;
 week_start date:=date_trunc('week',now() at time zone 'America/Mexico_City')::date;
begin
 if not sync_private.has_role(array['Administrador','Supervisor']) then
  raise exception 'Sin permiso para consultar Equipo.' using errcode='42501'; end if;
 payroll:=sync_private.has_role(array['Administrador']);
 select coalesce(jsonb_agg(jsonb_build_object(
  'user_id',p.user_id,'name',coalesce(nullif(p.display_name,''),nullif(p.full_name,''),'Sin nombre'),
  'full_name',p.full_name,'email',p.email,'is_active',p.is_active,'roles',rr.names,
  'area',case when 'Produccion'=any(rr.names) then s.area end,
  'operator_name',o.name,
  'weekly_salary',case when payroll and 'Produccion'=any(rr.names) then rate.amount end,
  'salary_since',case when payroll and 'Produccion'=any(rr.names) then rate.week end,
  'weekly_support',case when payroll and 'Prospector'=any(rr.names) then
    case when support.id is not null then support.weekly_support
     when not exists(select 1 from public.prospectist_compensation_rules h where h.user_id=p.user_id) then legacy.weekly_support end end,
  'commission_mode',case when payroll and 'Prospector'=any(rr.names) then coalesce(support.commission_mode,legacy.commission_mode) end,
  'commission_fixed_amount',case when payroll and 'Prospector'=any(rr.names) then coalesce(support.commission_fixed_amount,legacy.commission_fixed_amount) end,
  'commission_percent',case when payroll and 'Prospector'=any(rr.names) then coalesce(support.commission_percent,legacy.commission_percent) end
 ) order by p.is_active desc,p.full_name,p.user_id),'[]') into people
 from public.user_profiles p
 cross join lateral(select array_agg(distinct r.name order by r.name) names from public.user_roles u
  join public.roles r on r.id=u.role_id where u.user_id=p.user_id and u.deleted_at is null and r.deleted_at is null
  and r.name in ('Produccion','Prospector','Vendedor','Supervisor')) rr
 left join public.production_staff s on s.user_id=p.user_id
 left join lateral(select m.operator_id from public.user_operator_memberships m where m.user_id=p.user_id and m.active
  order by m.is_primary desc,m.created_at,m.id limit 1) member on true
 left join public.operators o on o.id=coalesce(s.operator_id,member.operator_id)
 left join lateral(select amount,week from public.production_staff_rates r where payroll and r.worker_id=p.user_id and r.week<=week_start
  order by r.week desc limit 1) rate on true
 left join lateral(select h.* from public.prospectist_compensation_rules h where payroll and h.user_id=p.user_id
  and h.effective_at<=now() order by h.effective_at desc,h.id limit 1) support on true
 left join public.prospectist_rules legacy on payroll and legacy.user_id=p.user_id
  and not exists(select 1 from public.prospectist_compensation_rules h where h.user_id=p.user_id)
 where p.deleted_at is null and cardinality(rr.names)>0 and (payroll or p.user_id=actor
  or exists(select 1 from public.user_operator_memberships m where m.user_id=p.user_id and m.active
   and sync_private.production_staff_manager(m.operator_id)));
 return jsonb_build_object('actor_id',actor,'can_view_pay',payroll,'can_manage',payroll,'people',people);
end; $$;
revoke all on function sync_private.team_directory_snapshot() from public,anon;
grant execute on function sync_private.team_directory_snapshot() to authenticated;
create function public.team_directory_snapshot() returns jsonb language sql stable security invoker set search_path='' as $$
 select sync_private.team_directory_snapshot()
$$;
revoke all on function public.team_directory_snapshot() from public,anon;
grant execute on function public.team_directory_snapshot() to authenticated;
notify pgrst,'reload schema';
commit;
