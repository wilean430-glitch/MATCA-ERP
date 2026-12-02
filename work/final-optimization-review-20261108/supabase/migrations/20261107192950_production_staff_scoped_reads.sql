-- Additive read API. The original full snapshot and all command functions stay intact.
-- Keep the existing private authorization checks and public SECURITY INVOKER boundary.
create or replace function sync_private.production_staff_view_snapshot(p_view text,p_task uuid default null,p_worker uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); manager boolean; payroll boolean; today date:=(now() at time zone 'America/Mexico_City')::date;
 week date; people jsonb; tasks jsonb:='[]'; catalog jsonb:='[]'; weeks jsonb:='[]'; payments jsonb:='[]'; requests jsonb:='[]'; product_ids text[];
begin
 if actor is null then raise exception 'Inicia sesión para consultar Producción.' using errcode='42501'; end if;
 if p_view is null or p_view not in ('full','work','orders','history','stock','detail','team','pay') then
  raise exception 'Consulta de Producción no válida.' using errcode='22023'; end if;
 if p_view='detail' and p_task is null then raise exception 'Selecciona una orden.' using errcode='22023'; end if;
 if not sync_private.has_role(array['Administrador','Supervisor','Produccion']) then
  raise exception 'Sin permiso para Produccion.' using errcode='42501'; end if;
 manager:=sync_private.has_role(array['Administrador','Supervisor']); payroll:=sync_private.has_role(array['Administrador']);
 week:=today-(extract(isodow from today)::integer-1);
 select coalesce(jsonb_agg(jsonb_build_object('user_id',p.user_id,'name',coalesce(nullif(p.display_name,''),p.full_name),
  'area',s.area,'operator_id',coalesce(s.operator_id,(select m.operator_id from public.user_operator_memberships m
   where m.user_id=p.user_id and m.active order by m.is_primary desc,m.created_at limit 1))) order by p.full_name),'[]') into people
 from public.user_profiles p left join public.production_staff s on s.user_id=p.user_id
 where p.is_active and p.deleted_at is null and exists(select 1 from public.user_roles u join public.roles r on r.id=u.role_id
  where u.user_id=p.user_id and u.deleted_at is null and r.deleted_at is null and r.name='Produccion')
 and (p.user_id=actor or payroll or (manager and exists(select 1 from public.user_operator_memberships m
  where m.user_id=p.user_id and m.active and sync_private.production_staff_manager(m.operator_id))))
 and (p_worker is null or p.user_id=p_worker);
 if p_view in ('full','work','orders','history','stock','detail') then
 select coalesce(jsonb_agg(to_jsonb(t) order by t.due_date,t.created_at),'[]') into tasks
 from public.production_staff_tasks t where ((t.worker_id=actor and exists(select 1 from public.production_staff s
  where s.user_id=actor and s.area=t.area and s.operator_id=t.operator_id)) or sync_private.production_staff_manager(t.operator_id))
 and (p_worker is null or t.worker_id=p_worker)
 and (p_view<>'detail' or t.id=p_task)
 and (p_view<>'stock' or t.status in ('pending','active'))
 and (p_view<>'history' or t.status in ('completed','cancelled'))
 and (p_view<>'work' or (t.status in ('pending','active') and t.due_date<=today)
  or (t.completed_at at time zone 'America/Mexico_City')::date=today);
 end if;
 if p_view in ('stock','detail') then
  select array_agg(distinct product_id) into product_ids from (
   select t->>'product_id' product_id from jsonb_array_elements(tasks) t
   union all
   select i->>'product_id' from jsonb_array_elements(tasks) t cross join lateral
    jsonb_array_elements(coalesce(t->'inputs','[]'::jsonb)||coalesce(nullif(t->'consumed','null'::jsonb),'[]'::jsonb)) i
  ) related;
 end if;
 if p_view in ('full','orders','stock','detail') then
 select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'sku',p.sku,'unit',p.unit,
  'stock',coalesce(p.current_stock,0),'sellable',p.is_sellable,'operator_id',p.owner_operator_id) order by p.name),'[]') into catalog
 from public.products p where p.is_active and p.deleted_at is null and
  (sync_private.production_staff_manager(p.owner_operator_id) or exists(select 1 from public.production_staff s where s.user_id=actor
   and s.operator_id=p.owner_operator_id and sync_private.is_member(s.operator_id)))
 and (p_view in ('full','orders') or p.id::text=any(coalesce(product_ids,array[]::text[])));
 end if;
 if p_view in ('full','pay') then
 select coalesce(jsonb_agg(sync_private.production_staff_balance(s.user_id,d::date) order by d desc),'[]') into weeks
 from public.production_staff s cross join lateral (select min(r.week) first_week from public.production_staff_rates r where r.worker_id=s.user_id) f
 cross join lateral generate_series(f.first_week,week,'7 days'::interval) d
 where (payroll or s.user_id=actor) and (p_worker is null or s.user_id=p_worker);
 select coalesce(jsonb_agg(to_jsonb(p) order by p.created_at desc),'[]') into payments from public.production_staff_payments p
 where (payroll or p.worker_id=actor) and (p_worker is null or p.worker_id=p_worker);
 select coalesce(jsonb_agg(to_jsonb(r) order by r.created_at desc),'[]') into requests from public.production_staff_requests r
 where (payroll or r.worker_id=actor) and (p_worker is null or r.worker_id=p_worker);
 end if;
 return jsonb_build_object('actor_id',actor,'manager',manager,'payroll_admin',payroll,'today',today,'week',week,
  'default_operator_id',(select id from public.operators where code='MATCA' and active limit 1),
  'view',p_view,'task_id',p_task,'worker_id',p_worker,'staff',people,'tasks',tasks,'products',catalog,'weeks',weeks,'payments',payments,'requests',requests);
end; $$;


revoke all on function sync_private.production_staff_view_snapshot(text,uuid,uuid) from public,anon;
grant execute on function sync_private.production_staff_view_snapshot(text,uuid,uuid) to authenticated;
create or replace function public.production_staff_view_snapshot(p_view text,p_task uuid default null,p_worker uuid default null)
returns jsonb language sql security invoker set search_path='' as $$
 select sync_private.production_staff_view_snapshot(p_view,p_task,p_worker)
$$;
revoke all on function public.production_staff_view_snapshot(text,uuid,uuid) from public,anon;
grant execute on function public.production_staff_view_snapshot(text,uuid,uuid) to authenticated;
notify pgrst, 'reload schema';
