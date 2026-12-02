const fs=require('node:fs');
const base='work/production-reads-review-20261107/',source=fs.readFileSync(base+'supabase/migrations/20261023190821_production_staff_workspace.sql','utf8');
let sql=source.slice(source.indexOf('create function sync_private.production_staff_snapshot()'),source.indexOf('create function sync_private.production_staff_command('));
function change(from,to){if(!sql.includes(from))throw Error('SQL anchor missing: '+from.slice(0,90));sql=sql.replace(from,to);}
change('create function sync_private.production_staff_snapshot()', 'create or replace function sync_private.production_staff_view_snapshot(p_view text,p_task uuid default null,p_worker uuid default null)');
change('week date; people jsonb; tasks jsonb; catalog jsonb; weeks jsonb; payments jsonb; requests jsonb;', "week date; people jsonb; tasks jsonb:='[]'; catalog jsonb:='[]'; weeks jsonb:='[]'; payments jsonb:='[]'; requests jsonb:='[]'; product_ids text[];");
change(" if not sync_private.has_role(array['Administrador','Supervisor','Produccion']) then", ` if actor is null then raise exception 'Inicia sesión para consultar Producción.' using errcode='42501'; end if;
 if p_view is null or p_view not in ('full','work','orders','history','stock','detail','team','pay') then
  raise exception 'Consulta de Producción no válida.' using errcode='22023'; end if;
 if p_view='detail' and p_task is null then raise exception 'Selecciona una orden.' using errcode='22023'; end if;
 if not sync_private.has_role(array['Administrador','Supervisor','Produccion']) then`);
change('where m.user_id=p.user_id and m.active and sync_private.production_staff_manager(m.operator_id))));', 'where m.user_id=p.user_id and m.active and sync_private.production_staff_manager(m.operator_id))))\n and (p_worker is null or p.user_id=p_worker);');
change(" select coalesce(jsonb_agg(to_jsonb(t) order by t.due_date,t.created_at),'[]') into tasks", " if p_view in ('full','work','orders','history','stock','detail') then\n select coalesce(jsonb_agg(to_jsonb(t) order by t.due_date,t.created_at),'[]') into tasks");
change('from public.production_staff_tasks t where (t.worker_id=actor', 'from public.production_staff_tasks t where ((t.worker_id=actor');
change('where s.user_id=actor and s.area=t.area and s.operator_id=t.operator_id)) or sync_private.production_staff_manager(t.operator_id);', `where s.user_id=actor and s.area=t.area and s.operator_id=t.operator_id)) or sync_private.production_staff_manager(t.operator_id))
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
 if p_view in ('full','orders','stock','detail') then`);
change('and s.operator_id=p.owner_operator_id and sync_private.is_member(s.operator_id)));', `and s.operator_id=p.owner_operator_id and sync_private.is_member(s.operator_id)))
 and (p_view in ('full','orders') or p.id::text=any(coalesce(product_ids,array[]::text[])));
 end if;
 if p_view in ('full','pay') then`);
change('where payroll or s.user_id=actor;', 'where (payroll or s.user_id=actor) and (p_worker is null or s.user_id=p_worker);');
change('where payroll or p.worker_id=actor;', 'where (payroll or p.worker_id=actor) and (p_worker is null or p.worker_id=p_worker);');
change('where payroll or r.worker_id=actor;', 'where (payroll or r.worker_id=actor) and (p_worker is null or r.worker_id=p_worker);\n end if;');
change("'staff',people,'tasks',tasks", "'view',p_view,'task_id',p_task,'worker_id',p_worker,'staff',people,'tasks',tasks");
sql=`-- Additive read API. The original full snapshot and all command functions stay intact.
-- Keep the existing private authorization checks and public SECURITY INVOKER boundary.
`+sql+`
revoke all on function sync_private.production_staff_view_snapshot(text,uuid,uuid) from public,anon;
grant execute on function sync_private.production_staff_view_snapshot(text,uuid,uuid) to authenticated;
create or replace function public.production_staff_view_snapshot(p_view text,p_task uuid default null,p_worker uuid default null)
returns jsonb language sql security invoker set search_path='' as $$
 select sync_private.production_staff_view_snapshot(p_view,p_task,p_worker)
$$;
revoke all on function public.production_staff_view_snapshot(text,uuid,uuid) from public,anon;
grant execute on function public.production_staff_view_snapshot(text,uuid,uuid) to authenticated;
notify pgrst, 'reload schema';
`;
const file=base+'supabase/migrations/20261107192950_production_staff_scoped_reads.sql';fs.writeFileSync(file,sql);console.log(file);
