begin;

create table public.production_staff (
 user_id uuid primary key references auth.users(id), operator_id uuid not null references public.operators(id),
 area text not null check(area in ('fry','pack','label')), updated_at timestamptz not null default now()
);
create table public.production_staff_tasks (
 id uuid primary key default gen_random_uuid(), worker_id uuid not null references public.production_staff(user_id),
 operator_id uuid not null references public.operators(id), area text not null check(area in ('fry','pack','label')),
 product_id uuid not null references public.products(id), product_name text not null, unit text not null,
 target numeric not null check(target>0 and target<=999999), actual numeric check(actual>=0 and actual<=target),
 due_date date not null, status text not null default 'pending' check(status in ('pending','active','completed','cancelled')),
 inputs jsonb not null, consumed jsonb, instructions text not null default '', reason text,
 created_by uuid not null references auth.users(id), created_at timestamptz not null default now(),
 started_at timestamptz, completed_at timestamptz
);
create index production_staff_tasks_worker on public.production_staff_tasks(worker_id,due_date);
create index production_staff_tasks_operator on public.production_staff_tasks(operator_id,due_date);
create table public.production_staff_rates (
 worker_id uuid not null references public.production_staff(user_id), week date not null check(extract(isodow from week)=1),
 amount numeric(12,2) not null check(amount>=0), created_by uuid not null references auth.users(id), created_at timestamptz not null default now(),
 primary key(worker_id,week)
);
create table public.production_staff_payments (
 id uuid primary key, worker_id uuid not null references public.production_staff(user_id), week date not null,
 amount numeric(12,2) not null check(amount>0), kind text not null check(kind in ('advance','salary')),
 note text not null default '', created_by uuid not null references auth.users(id), created_at timestamptz not null default now()
);
create index production_staff_payments_worker on public.production_staff_payments(worker_id,week);
create table public.production_staff_requests (
 id uuid primary key, worker_id uuid not null references public.production_staff(user_id), week date not null,
 amount numeric(12,2) not null check(amount>0), note text not null default '',
 status text not null default 'pending' check(status in ('pending','paid','rejected')), created_at timestamptz not null default now()
);
create unique index production_staff_one_pending_request on public.production_staff_requests(worker_id,week) where status='pending';
create table public.production_staff_audit (
 id uuid primary key, actor_id uuid not null references auth.users(id), command jsonb not null,
 result jsonb not null, created_at timestamptz not null default now()
);

alter table public.production_staff enable row level security;
alter table public.production_staff_tasks enable row level security;
alter table public.production_staff_rates enable row level security;
alter table public.production_staff_payments enable row level security;
alter table public.production_staff_requests enable row level security;
alter table public.production_staff_audit enable row level security;
revoke all on public.production_staff,public.production_staff_tasks,public.production_staff_rates,
 public.production_staff_payments,public.production_staff_requests,public.production_staff_audit from public,anon,authenticated;
-- Only authenticated, checked RPCs expose this module. No direct table writes, even for a manager.

create function sync_private.production_staff_manager(p_operator uuid) returns boolean
language sql stable set search_path='' as $$
 select sync_private.has_role(array['Administrador']) or
  (sync_private.has_role(array['Supervisor']) and sync_private.is_member(p_operator))
$$;

create function sync_private.production_staff_balance(p_worker uuid,p_week date) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('worker_id',p_worker,'week',p_week,'salary',r.amount,
  'paid',coalesce(p.paid,0),'pending',greatest(r.amount-coalesce(p.paid,0),0))
 from (select amount from public.production_staff_rates where worker_id=p_worker and week<=p_week order by week desc limit 1) r
 cross join lateral (select sum(amount) paid from public.production_staff_payments where worker_id=p_worker and week=p_week) p
$$;
revoke all on function sync_private.production_staff_balance(uuid,date) from public,anon,authenticated;

create function sync_private.production_staff_snapshot() returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); manager boolean; payroll boolean; today date:=(now() at time zone 'America/Mexico_City')::date;
 week date; people jsonb; tasks jsonb; catalog jsonb; weeks jsonb; payments jsonb; requests jsonb;
begin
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
  where m.user_id=p.user_id and m.active and sync_private.production_staff_manager(m.operator_id))));
 select coalesce(jsonb_agg(to_jsonb(t) order by t.due_date,t.created_at),'[]') into tasks
 from public.production_staff_tasks t where (t.worker_id=actor and exists(select 1 from public.production_staff s
  where s.user_id=actor and s.area=t.area and s.operator_id=t.operator_id)) or sync_private.production_staff_manager(t.operator_id);
 select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'sku',p.sku,'unit',p.unit,
  'stock',coalesce(p.current_stock,0),'sellable',p.is_sellable,'operator_id',p.owner_operator_id) order by p.name),'[]') into catalog
 from public.products p where p.is_active and p.deleted_at is null and
  (sync_private.production_staff_manager(p.owner_operator_id) or exists(select 1 from public.production_staff s where s.user_id=actor
   and s.operator_id=p.owner_operator_id and sync_private.is_member(s.operator_id)));
 select coalesce(jsonb_agg(sync_private.production_staff_balance(s.user_id,d::date) order by d desc),'[]') into weeks
 from public.production_staff s cross join lateral (select min(r.week) first_week from public.production_staff_rates r where r.worker_id=s.user_id) f
 cross join lateral generate_series(f.first_week,week,'7 days'::interval) d
 where payroll or s.user_id=actor;
 select coalesce(jsonb_agg(to_jsonb(p) order by p.created_at desc),'[]') into payments from public.production_staff_payments p
 where payroll or p.worker_id=actor;
 select coalesce(jsonb_agg(to_jsonb(r) order by r.created_at desc),'[]') into requests from public.production_staff_requests r
 where payroll or r.worker_id=actor;
 return jsonb_build_object('actor_id',actor,'manager',manager,'payroll_admin',payroll,'today',today,'week',week,
  'default_operator_id',(select id from public.operators where code='MATCA' and active limit 1),
  'staff',people,'tasks',tasks,'products',catalog,'weeks',weeks,'payments',payments,'requests',requests);
end; $$;

create function sync_private.production_staff_command(p_id uuid,p_command jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare actor uuid:=auth.uid(); action text:=p_command->>'action'; worker uuid; s public.production_staff%rowtype;
 t public.production_staff_tasks%rowtype; old public.production_staff_audit%rowtype; req public.production_staff_requests%rowtype;
 op uuid; pid uuid; qty numeric; amount numeric; week date; today date:=(now() at time zone 'America/Mexico_City')::date;
 x jsonb; consumed jsonb; movements jsonb:='[]'; result jsonb; existing numeric;
begin
 if p_id is null or jsonb_typeof(p_command) is distinct from 'object' or
  not sync_private.has_role(array['Administrador','Supervisor','Produccion']) then
  raise exception 'Sesion y solicitud valida requeridas.' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_id::text,0));
 select * into old from public.production_staff_audit where id=p_id;
 if found then
  if old.actor_id<>actor or old.command<>p_command then raise exception 'La identidad de la solicitud ya fue utilizada.' using errcode='23514'; end if;
  return old.result;
 end if;
 week:=today-(extract(isodow from today)::integer-1);
 if action='assign' then
  if not sync_private.has_role(array['Administrador']) then raise exception 'Solo Administracion asigna areas.' using errcode='42501'; end if;
  worker:=(p_command->>'worker_id')::uuid; op:=(p_command->>'operator_id')::uuid;
  if not exists(select 1 from public.user_profiles p join public.user_roles u on u.user_id=p.user_id join public.roles r on r.id=u.role_id
    where p.user_id=worker and p.is_active and p.deleted_at is null and u.deleted_at is null and r.deleted_at is null and r.name='Produccion')
   or not exists(select 1 from public.operators o where o.id=op and o.active) then
   raise exception 'Confirma el rol y operador activo de la persona.' using errcode='23514'; end if;
  perform 1 from public.production_staff where user_id=worker for update;
  if exists(select 1 from public.production_staff_tasks where worker_id=worker and status in ('pending','active')) then
   raise exception 'Termina o cancela sus ordenes abiertas antes de cambiar el area.' using errcode='23514'; end if;
  insert into public.production_staff(user_id,operator_id,area) values(worker,op,p_command->>'area')
   on conflict(user_id) do update set operator_id=excluded.operator_id,area=excluded.area,updated_at=now();
  update public.user_operator_memberships set active=true where user_id=worker and operator_id=op;
  if not found then insert into public.user_operator_memberships(user_id,operator_id,role_label,is_primary,active)
   values(worker,op,'Produccion',not exists(select 1 from public.user_operator_memberships m where m.user_id=worker and m.active),true); end if;
 elsif action in ('rate','payment','request','reject') then
  worker:=case when action='request' then actor else (p_command->>'worker_id')::uuid end;
  select * into s from public.production_staff where user_id=worker for update;
  if not found then raise exception 'Asigna primero el area de trabajo.' using errcode='23514'; end if;
  if action<>'request' and not sync_private.has_role(array['Administrador']) then
   raise exception 'Solo Administracion registra sueldos y pagos.' using errcode='42501'; end if;
  if action='request' and not sync_private.is_member(s.operator_id) then raise exception 'Sin operador activo.' using errcode='42501'; end if;
  if action<>'request' then week:=(p_command->>'week')::date; end if;
  if week is null or extract(isodow from week)<>1 or week>today+7 then raise exception 'Selecciona el lunes de la semana.' using errcode='23514'; end if;
  amount:=round((p_command->>'amount')::numeric,2);
  if action='rate' then
   if amount is null or amount<0 or amount>999999 or week<today-(extract(isodow from today)::integer-1) then
    raise exception 'Configura un sueldo valido desde esta semana o la siguiente.' using errcode='23514'; end if;
   if exists(select 1 from public.production_staff_payments where worker_id=worker and production_staff_payments.week>=week)
    or exists(select 1 from public.production_staff_rates where worker_id=worker and production_staff_rates.week=week) then
    raise exception 'Ese sueldo ya esta fijado. Programa el cambio para la siguiente semana.' using errcode='23514'; end if;
   insert into public.production_staff_rates values(worker,week,amount,actor,now());
  elsif action='reject' then
   update public.production_staff_requests set status='rejected' where id=(p_command->>'request_id')::uuid and worker_id=worker and status='pending';
   if not found then raise exception 'Solicitud no disponible.' using errcode='23514'; end if;
  else
   result:=sync_private.production_staff_balance(worker,week);
   if result is null or amount is null or amount<=0 or amount>(result->>'pending')::numeric then
    raise exception 'El importe supera el saldo o falta configurar el sueldo.' using errcode='23514'; end if;
   if action='request' then
    insert into public.production_staff_requests(id,worker_id,week,amount,note) values(p_id,worker,week,amount,left(coalesce(p_command->>'note',''),1000));
   else
    if p_command->>'request_id' is not null then
     select * into req from public.production_staff_requests where id=(p_command->>'request_id')::uuid for update;
     if not found or req.worker_id<>worker or req.week<>week or req.status<>'pending' or req.amount<>amount then
      raise exception 'La solicitud no coincide con el pago.' using errcode='23514'; end if;
     update public.production_staff_requests set status='paid' where id=req.id;
    end if;
    insert into public.production_staff_payments(id,worker_id,week,amount,kind,note,created_by)
     values(p_id,worker,week,amount,p_command->>'kind',left(coalesce(p_command->>'note',''),1000),actor);
   end if;
  end if;
 elsif action='create' then
  worker:=(p_command->>'worker_id')::uuid;
  select * into s from public.production_staff where user_id=worker for update;
  if not found or not sync_private.production_staff_manager(s.operator_id) then raise exception 'Sin permiso para preparar esa orden.' using errcode='42501'; end if;
  pid:=(p_command->>'product_id')::uuid; qty:=(p_command->>'target')::numeric;
  if exists(select 1 from public.products p where p.id=pid and lower(coalesce(p.unit,'pzas')) in ('pieza','piezas','pza','pzas','bolsa','bolsas')
    and qty<>trunc(qty)) then raise exception 'Las piezas o bolsas requieren una cantidad entera.' using errcode='23514'; end if;
  if jsonb_typeof(p_command->'inputs') is distinct from 'array' or jsonb_array_length(p_command->'inputs') not between 1 and 50 then
   raise exception 'Configura los insumos necesarios.' using errcode='23514'; end if;
  if exists(select 1 from jsonb_array_elements(p_command->'inputs') i group by i->>'product_id' having count(*)>1) then
   raise exception 'No repitas insumos en la orden.' using errcode='23514'; end if;
  for x in select value from jsonb_array_elements(p_command->'inputs') loop
   if (x->>'quantity')::numeric is null or (x->>'quantity')::numeric<=0 or (x->>'quantity')::numeric>999999
    or x->>'product_id'=pid::text or not exists(select 1 from public.products p where p.id=(x->>'product_id')::uuid
     and p.owner_operator_id=s.operator_id and p.is_active and p.deleted_at is null) then
    raise exception 'Insumo invalido o de otro almacen.' using errcode='23514'; end if;
  end loop;
  insert into public.production_staff_tasks(id,worker_id,operator_id,area,product_id,product_name,unit,target,due_date,inputs,instructions,created_by)
   select p_id,worker,s.operator_id,s.area,p.id,p.name,coalesce(nullif(p.unit,''),'pzas'),qty,(p_command->>'due_date')::date,
    p_command->'inputs',left(coalesce(p_command->>'instructions',''),3000),actor from public.products p
    where p.id=pid and p.owner_operator_id=s.operator_id and p.is_active and p.deleted_at is null
    and ((s.area='pack' and p.is_sellable) or (s.area<>'pack' and not p.is_sellable));
  if not found then raise exception 'Selecciona un producto de salida adecuado para el area y almacen.' using errcode='23514'; end if;
 elsif action in ('start','complete','cancel') then
  select * into t from public.production_staff_tasks where id=(p_command->>'task_id')::uuid for update;
  if not found then raise exception 'Orden no encontrada.' using errcode='23514'; end if;
  if not sync_private.production_staff_manager(t.operator_id) and not (t.worker_id=actor and
   sync_private.has_role(array['Produccion']) and sync_private.is_member(t.operator_id) and exists(select 1 from public.production_staff assigned
    where assigned.user_id=actor and assigned.area=t.area and assigned.operator_id=t.operator_id)) then raise exception 'Esa orden no pertenece a tu area.' using errcode='42501'; end if;
  if action='cancel' then
   if not sync_private.production_staff_manager(t.operator_id) or t.status not in ('pending','active') then raise exception 'No se puede cancelar.' using errcode='23514'; end if;
   update public.production_staff_tasks set status='cancelled' where id=t.id;
  elsif action='start' then
   if t.status<>'pending' then raise exception 'La orden ya cambio de estado. Actualiza la pantalla.' using errcode='23514'; end if;
   update public.production_staff_tasks set status='active',started_at=now() where id=t.id;
  else
   if t.status<>'active' then raise exception 'La orden no esta en proceso o ya fue cerrada.' using errcode='23514'; end if;
   qty:=(p_command->>'actual')::numeric; consumed:=p_command->'consumed';
   if qty is null or qty<0 or qty>t.target
    or (lower(t.unit) in ('pieza','piezas','pza','pzas','bolsa','bolsas') and qty<>trunc(qty))
    or (qty<>t.target and nullif(trim(p_command->>'reason'),'') is null)
    or jsonb_typeof(consumed) is distinct from 'array' or jsonb_array_length(consumed)<>jsonb_array_length(t.inputs)
    or exists(select 1 from jsonb_array_elements(consumed) i group by i->>'product_id' having count(*)>1) then
    raise exception 'Revisa resultado, motivo e insumos utilizados.' using errcode='23514'; end if;
   for x in select value from jsonb_array_elements(consumed) loop
    if not exists(select 1 from jsonb_array_elements(t.inputs) i where i->>'product_id'=x->>'product_id')
     or (x->>'quantity')::numeric is null or (x->>'quantity')::numeric<0 or (x->>'quantity')::numeric>999999 then
     raise exception 'Consumo invalido.' using errcode='23514'; end if;
    if (x->>'quantity')::numeric>0 then movements:=movements||jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),
      'batch_id',t.id,'product_id',x->>'product_id','operator_id',t.operator_id,'delta',-(x->>'quantity')::numeric,
      'actor_user_id',actor,'reason','CONSUMO_PRODUCCION','notes','Orden de area '||t.area||' '||t.id)); end if;
   end loop;
   if qty>0 and jsonb_array_length(movements)=0 then raise exception 'Registra los insumos utilizados.' using errcode='23514'; end if;
   if qty>0 then movements:=movements||jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'batch_id',t.id,
    'product_id',t.product_id,'operator_id',t.operator_id,'delta',qty,'actor_user_id',actor,
    'reason',case when t.area='pack' then 'ENTRADA_PRODUCCION' when t.area='fry' then 'ENTRADA_FRITURA' else 'ENTRADA_ETIQUETADO' end,
    'notes','Entrega de area '||t.area||' '||t.id)); end if;
   if jsonb_array_length(movements)>0 then perform public.apply_warehouse_batch(movements); end if;
   update public.production_staff_tasks set status='completed',actual=qty,consumed=consumed,
    reason=left(p_command->>'reason',2000),completed_at=now() where id=t.id;
  end if;
 else raise exception 'Operacion desconocida.' using errcode='23514'; end if;
 result:=jsonb_build_object('id',p_id,'ok',true);
 insert into public.production_staff_audit values(p_id,actor,p_command,result,now());
 return result;
end; $$;

revoke all on function sync_private.production_staff_manager(uuid),sync_private.production_staff_snapshot(),
 sync_private.production_staff_command(uuid,jsonb) from public,anon;
grant execute on function sync_private.production_staff_snapshot(),sync_private.production_staff_command(uuid,jsonb) to authenticated;
create function public.production_staff_snapshot() returns jsonb language sql security invoker set search_path='' as $$select sync_private.production_staff_snapshot()$$;
create function public.production_staff_command(p_id uuid,p_command jsonb) returns jsonb language sql security invoker set search_path='' as $$select sync_private.production_staff_command(p_id,p_command)$$;
revoke all on function public.production_staff_snapshot(),public.production_staff_command(uuid,jsonb) from public,anon;
grant execute on function public.production_staff_snapshot(),public.production_staff_command(uuid,jsonb) to authenticated;

-- Only the already-identified worker is assigned; no salary, tasks or balances are invented.
insert into public.production_staff(user_id,operator_id,area)
 select p.user_id,o.id,'pack' from public.user_profiles p
 join public.operators o on o.code='MATCA' and o.active
 where p.email='geidycanul6@gmail.com' and p.is_active and p.deleted_at is null
 and exists(select 1 from public.user_roles u join public.roles r on r.id=u.role_id where u.user_id=p.user_id
  and u.deleted_at is null and r.deleted_at is null and r.name='Produccion')
 on conflict(user_id) do nothing;
insert into public.user_operator_memberships(user_id,operator_id,role_label,is_primary,active)
 select s.user_id,s.operator_id,'Produccion',true,true from public.production_staff s
 join public.user_profiles p on p.user_id=s.user_id where p.email='geidycanul6@gmail.com'
 and not exists(select 1 from public.user_operator_memberships m where m.user_id=s.user_id and m.operator_id=s.operator_id);
notify pgrst,'reload schema';
commit;
