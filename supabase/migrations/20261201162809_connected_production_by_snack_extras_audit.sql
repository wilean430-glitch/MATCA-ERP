-- LOCAL REVIEW ONLY. Not applied to hosted Supabase. Additive: no historical writes.
begin;
create table sync_private.production_connected_orders (
 id uuid primary key, worker_id uuid not null references public.production_staff(user_id),
 operator_id uuid not null references public.operators(id), due_date date not null,
 instructions text not null, specs jsonb not null, created_by uuid not null references auth.users(id), created_at timestamptz not null default now()
);
create table sync_private.production_connected_jobs (
 id uuid primary key default gen_random_uuid(), order_id uuid not null references sync_private.production_connected_orders(id),
 product_id uuid not null references public.products(id), spec jsonb not null, target numeric not null check(target between 1 and 999999 and target=trunc(target)),
 kind text not null check(kind in ('initial','extra')), source_id uuid references sync_private.production_connected_jobs(id),
 reserved numeric not null default 0 check(reserved between 0 and 999999),
 status text not null default 'pending' check(status in ('pending','active','completed','cancelled')),
 result jsonb, version integer not null default 0, created_at timestamptz not null default now(), started_at timestamptz, completed_at timestamptz
);
create index production_connected_orders_worker on sync_private.production_connected_orders(worker_id,due_date);
create index production_connected_jobs_order on sync_private.production_connected_jobs(order_id,created_at);
create index production_connected_jobs_source on sync_private.production_connected_jobs(source_id) where source_id is not null;
create table sync_private.production_connected_revisions (
 id uuid primary key, job_id uuid not null references sync_private.production_connected_jobs(id), version integer not null,
 before_value jsonb, after_value jsonb not null, reason text not null, actor_id uuid not null references auth.users(id), created_at timestamptz not null default now(), unique(job_id,version)
);
create table sync_private.production_connected_receipts (
 id uuid primary key, actor_id uuid not null references auth.users(id), command jsonb not null, result jsonb not null, created_at timestamptz not null default now()
);
alter table sync_private.production_connected_orders enable row level security;
alter table sync_private.production_connected_jobs enable row level security;
alter table sync_private.production_connected_revisions enable row level security;
alter table sync_private.production_connected_receipts enable row level security;
revoke all on sync_private.production_connected_orders,sync_private.production_connected_jobs,sync_private.production_connected_revisions,sync_private.production_connected_receipts from public,anon,authenticated;

create function sync_private.production_connected_allowed(p_order uuid) returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and exists(select 1 from sync_private.production_connected_orders o where o.id=p_order and
  (sync_private.production_staff_manager(o.operator_id) or (o.worker_id=auth.uid() and sync_private.has_role(array['Produccion'])
   and sync_private.is_member(o.operator_id) and exists(select 1 from public.production_staff s where s.user_id=auth.uid() and s.operator_id=o.operator_id and s.area='pack'))))
$$;
revoke all on function sync_private.production_connected_allowed(uuid) from public,anon,authenticated;

create function sync_private.production_connected_snapshot() returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); orders jsonb; jobs jsonb; catalog jsonb; people jsonb; revisions jsonb;
begin
 if actor is null or not sync_private.has_role(array['Administrador','Supervisor','Produccion']) then raise exception 'Sin permiso para Producción.' using errcode='42501'; end if;
 select coalesce(jsonb_agg(to_jsonb(o) order by o.due_date desc,o.created_at desc),'[]') into orders from sync_private.production_connected_orders o where sync_private.production_connected_allowed(o.id);
 select coalesce(jsonb_agg(to_jsonb(j) order by j.created_at,j.id),'[]') into jobs from sync_private.production_connected_jobs j where sync_private.production_connected_allowed(j.order_id);
 select coalesce(jsonb_agg(to_jsonb(r) order by r.created_at,r.version),'[]') into revisions from sync_private.production_connected_revisions r join sync_private.production_connected_jobs j on j.id=r.job_id where sync_private.production_connected_allowed(j.order_id);
 select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'sku',p.sku,'unit',p.unit,'stock',coalesce(p.current_stock,0),
  'sellable',p.is_sellable,'operator_id',p.owner_operator_id,'weight_grams',nullif(to_jsonb(p)->>'size_grams','')::numeric) order by p.name),'[]') into catalog from public.products p
 where p.is_active and p.deleted_at is null and (sync_private.production_staff_manager(p.owner_operator_id) or exists(select 1 from public.production_staff s where s.user_id=actor and s.area='pack' and s.operator_id=p.owner_operator_id and sync_private.is_member(s.operator_id)));
 select coalesce(jsonb_agg(jsonb_build_object('user_id',s.user_id,'name',coalesce(nullif(p.display_name,''),p.full_name),'area',s.area,'operator_id',s.operator_id) order by p.full_name),'[]') into people
 from public.production_staff s join public.user_profiles p on p.user_id=s.user_id where p.is_active and p.deleted_at is null
 and (s.user_id=actor or sync_private.production_staff_manager(s.operator_id));
 return jsonb_build_object('actor_id',actor,'manager',sync_private.has_role(array['Administrador','Supervisor']), 'admin',sync_private.has_role(array['Administrador']),
 'today',(now() at time zone 'America/Mexico_City')::date,'orders',orders,'jobs',jobs,'products',catalog,'staff',people,'revisions',revisions,
 'confirmed_requests',(select coalesce(jsonb_agg(id),'[]') from sync_private.production_connected_receipts where actor_id=actor),
 'legacy_pending',(select coalesce(jsonb_agg(jsonb_build_object('product_id',t.product_id,'operator_id',t.operator_id,'target',t.target)),'[]') from public.production_staff_tasks t
  where t.area='pack' and t.status in ('pending','active') and (sync_private.production_staff_manager(t.operator_id) or t.worker_id=actor)),
 'legacy_orders',(select coalesce(jsonb_agg(jsonb_build_object('id',o.id,'orderNumber',o.order_number,'operator_id',o.operator_id,'responsible',o.responsible,'status',o.status,
  'items',(select coalesce(jsonb_agg(jsonb_build_object('productId',i.product_id,'suggestedQuantity',i.suggested_quantity,'producedQuantity',i.produced_quantity)),'[]') from public.smart_production_order_items i where i.production_order_id=o.id)) order by o.date desc),'[]')
  from public.smart_production_orders o where sync_private.production_staff_manager(o.operator_id)));
end; $$;

-- Validate a frozen, manager-reviewed per-botana recipe. Never infer kilograms from a product name.
create function sync_private.production_connected_spec(v jsonb,op uuid) returns void language plpgsql security definer set search_path='' as $$
declare i jsonb; grams numeric; p public.products%rowtype;
begin
 select * into p from public.products where id=(v->>'product_id')::uuid and owner_operator_id=op and is_active and deleted_at is null and is_sellable;
 if not found then raise exception 'La botana no pertenece a este almacén.' using errcode='23514'; end if;
 grams:=nullif(to_jsonb(p)->>'size_grams','')::numeric;
 if coalesce((v->>'weight_grams')::numeric,0) not between 0.001 and 100000 or (grams>0 and grams<>(v->>'weight_grams')::numeric)
  or coalesce((v->>'base_per_bag')::numeric,0) not between 0.000001 and 999999 or coalesce(v->>'family','') not in ('potato','plantain')
  or jsonb_typeof(v->'ready_base') is distinct from 'boolean' then raise exception 'Confirma presentación, familia y kilos por bolsa.' using errcode='23514'; end if;
 if (v->>'ready_base')::boolean and (v->>'base_per_bag')::numeric < (v->>'weight_grams')::numeric/1000 then raise exception 'El material listo no alcanza para el peso de la bolsa.' using errcode='23514'; end if;
 if not exists(select 1 from public.products where id=(v->>'base_id')::uuid and owner_operator_id=op and is_active and deleted_at is null and not is_sellable and lower(trim(unit)) in ('kg','kilo','kilos','kilogramo','kilogramos')) then
  raise exception 'Selecciona el material principal del almacén, medido en kg.' using errcode='23514'; end if;
 if jsonb_typeof(v->'inputs') is distinct from 'array' or jsonb_array_length(v->'inputs') not between 1 and 40 or exists(select 1 from jsonb_array_elements(v->'inputs') x group by x->>'product_id' having count(*)>1) then raise exception 'Configura insumos y empaque sin repetirlos.' using errcode='23514'; end if;
 for i in select value from jsonb_array_elements(v->'inputs') loop
  if coalesce((i->>'per_bag')::numeric,0) not between 0.000001 and 999999 or i->>'product_id' in (v->>'base_id',v->>'product_id')
   or not exists(select 1 from public.products where id=(i->>'product_id')::uuid and owner_operator_id=op and is_active and deleted_at is null and not is_sellable) then raise exception 'Insumo inválido o de otro almacén.' using errcode='23514'; end if;
 end loop;
end; $$;
revoke all on function sync_private.production_connected_spec(jsonb,uuid) from public,anon,authenticated;

create function sync_private.production_connected_command(p_id uuid,p_command jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare actor uuid:=auth.uid(); action text:=p_command->>'action'; op uuid; worker uuid; oid uuid; jid uuid;
 o sync_private.production_connected_orders%rowtype; j sync_private.production_connected_jobs%rowtype; src sync_private.production_connected_jobs%rowtype;
 receipt sync_private.production_connected_receipts%rowtype; s public.production_staff%rowtype;
 x jsonb; v jsonb; val jsonb; oldval jsonb; inputs jsonb; movements jsonb:='[]'; answer jsonb; q numeric; used numeric; delta numeric; actual numeric; withdraw numeric; leftover numeric; reason text;
begin
 if actor is null or p_id is null or jsonb_typeof(p_command) is distinct from 'object' or not sync_private.has_role(array['Administrador','Supervisor','Produccion']) then raise exception 'Sesión y solicitud válidas requeridas.' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('production-connected-request:'||p_id::text,0));
 select * into receipt from sync_private.production_connected_receipts where id=p_id;
 if found then
  if receipt.actor_id<>actor or receipt.command<>p_command then raise exception 'La solicitud ya fue utilizada con otros datos.' using errcode='23514'; end if;
  return receipt.result;
 end if;
 if action='create' then
  worker:=(p_command->>'worker_id')::uuid;
  select * into s from public.production_staff where user_id=worker for update;
  if not found or s.area<>'pack' or not sync_private.production_staff_manager(s.operator_id) then raise exception 'Selecciona una persona de Producción de tu operador.' using errcode='42501'; end if;
  op:=s.operator_id; oid:=p_id;
 else
  oid:=(p_command->>'order_id')::uuid;
  if not coalesce(sync_private.production_connected_allowed(oid),false) then raise exception 'Este pedido no pertenece a tu área.' using errcode='42501'; end if;
  select * into o from sync_private.production_connected_orders where id=oid;
  op:=o.operator_id; worker:=o.worker_id;
 end if;
 -- Serializes remainder allocation/correction across orders, including simultaneous phones.
 perform pg_advisory_xact_lock(hashtextextended('production-connected-operator:'||op::text,0));
 -- Same worker lock is shared with legacy starts (trigger below).
 perform pg_advisory_xact_lock(hashtextextended('production-active-worker:'||worker::text,0));
 if action='create' then
  if not exists(select 1 from public.user_profiles p where p.user_id=worker and p.is_active and p.deleted_at is null) or not exists(select 1 from public.user_roles u join public.roles r on r.id=u.role_id where u.user_id=worker and u.deleted_at is null and r.deleted_at is null and r.name='Produccion')
   or not exists(select 1 from public.user_operator_memberships m where m.user_id=worker and m.operator_id=op and m.active) then raise exception 'Confirma el acceso activo de la persona.' using errcode='23514'; end if;
  if jsonb_typeof(p_command->'specs') is distinct from 'array' or jsonb_array_length(p_command->'specs') not between 1 and 60 or jsonb_typeof(p_command->'lines') is distinct from 'array' or jsonb_array_length(p_command->'lines') not between 1 and 60
   or (p_command->>'due_date')::date is null then raise exception 'Revisa fecha y botanas del pedido.' using errcode='23514'; end if;
  if exists(select 1 from jsonb_array_elements(p_command->'specs') e group by e->>'product_id' having count(*)>1) or exists(select 1 from jsonb_array_elements(p_command->'lines') e group by e->>'product_id' having count(*)>1) then raise exception 'No repitas botanas en el pedido.' using errcode='23514'; end if;
  for v in select value from jsonb_array_elements(p_command->'specs') loop perform sync_private.production_connected_spec(v,op); end loop;
  insert into sync_private.production_connected_orders(id,worker_id,operator_id,due_date,instructions,specs,created_by) values(oid,worker,op,(p_command->>'due_date')::date,left(coalesce(p_command->>'instructions',''),3000),p_command->'specs',actor);
  for x in select value from jsonb_array_elements(p_command->'lines') loop
   select value into v from jsonb_array_elements(p_command->'specs') where value->>'product_id'=x->>'product_id';
   if v is null then raise exception 'Falta la receta revisada de una botana.' using errcode='23514'; end if;
   insert into sync_private.production_connected_jobs(order_id,product_id,spec,target,kind) values(oid,(x->>'product_id')::uuid,v,(x->>'target')::numeric,'initial');
  end loop;
 elsif action='extra' then
  select value into v from jsonb_array_elements(o.specs) where value->>'product_id'=p_command->>'product_id';
  if v is null then raise exception 'Esta botana aún no tiene insumos revisados en el pedido. Pide a Administración que prepare otro pedido.' using errcode='23514'; end if;
  q:=(p_command->>'target')::numeric;
  if q is null or q<1 or q>999999 or q<>trunc(q) then raise exception 'Indica bolsas enteras para la tanda extra.' using errcode='23514'; end if;
  if not exists(select 1 from sync_private.production_connected_jobs where order_id=oid and status='completed') then raise exception 'Registra primero un resultado del pedido.' using errcode='23514'; end if;
  jid:=nullif(p_command->>'source_id','')::uuid;
  if jid is not null then
   select * into src from sync_private.production_connected_jobs where id=jid and order_id=oid for update;
   if not found or src.status<>'completed' or not (src.spec->>'ready_base')::boolean or not (v->>'ready_base')::boolean or src.spec->>'base_id'<>v->>'base_id' or src.spec->>'family'<>v->>'family' or (src.result->>'leftover_kind'<>'plain' and src.product_id<>(v->>'product_id')::uuid) then raise exception 'Ese sobrante no es compatible con la botana.' using errcode='23514'; end if;
   select coalesce(sum(case when status='completed' then (result->>'withdraw')::numeric else reserved end),0) into used from sync_private.production_connected_jobs where source_id=jid and status<>'cancelled';
   if used+q*(v->>'base_per_bag')::numeric>(src.result->>'leftover')::numeric+0.000001 then raise exception 'El sobrante ya está usado o reservado. Actualiza el pedido.' using errcode='23514'; end if;
  end if;
  insert into sync_private.production_connected_jobs(order_id,product_id,spec,target,kind,source_id,reserved) values(oid,(v->>'product_id')::uuid,v,q,'extra',jid,case when jid is null then 0 else q*(v->>'base_per_bag')::numeric end);
 elsif action in ('start','cancel','complete','correct') then
  select * into j from sync_private.production_connected_jobs where id=(p_command->>'job_id')::uuid and order_id=oid for update;
  if not found then raise exception 'La tanda no pertenece al pedido.' using errcode='23514'; end if;
  if action='start' then
   if j.status<>'pending' then raise exception 'La tanda ya cambió. Actualiza el pedido.' using errcode='23514'; end if;
   if exists(select 1 from sync_private.production_connected_jobs a join sync_private.production_connected_orders b on b.id=a.order_id where b.worker_id=worker and a.status='active') or exists(select 1 from public.production_staff_tasks where worker_id=worker and status='active') then raise exception 'Termina la botana en proceso antes de iniciar otra.' using errcode='23514'; end if;
   update sync_private.production_connected_jobs set status='active',started_at=now() where id=j.id;
  elsif action='cancel' then
   if j.status not in ('pending','active') or not sync_private.production_staff_manager(op) then raise exception 'Solo un encargado puede cancelar una tanda abierta.' using errcode='42501'; end if;
   update sync_private.production_connected_jobs set status='cancelled' where id=j.id;
  else
   if action='correct' then
    if not sync_private.has_role(array['Administrador']) then raise exception 'Solo Administración puede corregir una captura.' using errcode='42501'; end if;
    if j.status<>'completed' or j.version is distinct from (p_command->>'expected_version')::integer then raise exception 'El resultado cambió. Actualiza antes de corregir.' using errcode='23514'; end if;
    oldval:=j.result;
   elsif j.status<>'active' then raise exception 'La tanda no está en proceso o ya fue registrada.' using errcode='23514'; end if;
   val:=p_command->'result'; actual:=(val->>'actual')::numeric; withdraw:=(val->>'withdraw')::numeric; leftover:=(val->>'leftover')::numeric; inputs:=val->'consumed'; reason:=trim(coalesce(p_command->>'reason',val->>'reason',''));
   if actual is null or actual not between 0 and 999999 or actual<>trunc(actual) or withdraw is null or withdraw not between 0 and 999999 or leftover is null or leftover not between 0 and 999999
    or (withdraw=0 and (actual>0 or leftover>0)) or coalesce(val->>'leftover_kind','') not in ('plain','same') then raise exception 'Revisa bolsas, kilos y sobrante.' using errcode='23514'; end if;
   if leftover>0 and not (j.spec->>'ready_base')::boolean then raise exception 'No declares sobrante frito de materia cruda.' using errcode='23514'; end if;
   if (j.spec->>'ready_base')::boolean and actual*(j.spec->>'weight_grams')::numeric/1000+leftover>withdraw+0.000001 then raise exception 'Las bolsas y el sobrante pesan más que el material utilizado.' using errcode='23514'; end if;
   if (action='correct' or actual<>j.target or leftover>0 or abs(withdraw-j.target*(j.spec->>'base_per_bag')::numeric)>0.000001) and reason='' then raise exception 'Explica el motivo de la diferencia o corrección.' using errcode='23514'; end if;
   if jsonb_typeof(inputs) is distinct from 'array' or jsonb_array_length(inputs)<>jsonb_array_length(j.spec->'inputs') or exists(select 1 from jsonb_array_elements(inputs) e group by e->>'product_id' having count(*)>1) then raise exception 'Los insumos no coinciden con el pedido.' using errcode='23514'; end if;
   for x in select value from jsonb_array_elements(inputs) loop
    select value into v from jsonb_array_elements(j.spec->'inputs') where value->>'product_id'=x->>'product_id';
    q:=(x->>'quantity')::numeric;
    if v is null or q is null or q not between 0 and 999999 then raise exception 'Revisa los insumos utilizados.' using errcode='23514'; end if;
    if abs(q-j.target*(v->>'per_bag')::numeric)>0.000001 and reason='' then raise exception 'Explica el consumo diferente al pedido.' using errcode='23514'; end if;
    if exists(select 1 from public.products p where p.id=(x->>'product_id')::uuid and lower(trim(p.unit)) in ('pieza','piezas','pza','pzas','bolsa','bolsas')) and (q<>trunc(q) or q<actual*(v->>'per_bag')::numeric) then raise exception 'Revisa las bolsas y stickers: deben alcanzar para el resultado registrado.' using errcode='23514'; end if;
   end loop;
   if j.source_id is not null then
    select * into src from sync_private.production_connected_jobs where id=j.source_id for update;
    select coalesce(sum(case when status='completed' then (result->>'withdraw')::numeric else reserved end),0) into used from sync_private.production_connected_jobs where source_id=j.source_id and id<>j.id and status<>'cancelled';
    if withdraw>j.reserved+0.000001 or used+withdraw>(src.result->>'leftover')::numeric+0.000001 then raise exception 'El consumo supera el sobrante disponible o reservado.' using errcode='23514'; end if;
    if src.result->>'leftover_kind'<>'plain' and (val->>'leftover_kind'='plain' and leftover>0) then raise exception 'Un sobrante sazonado no puede convertirse en natural sin sazonar.' using errcode='23514'; end if;
   end if;
   -- Protect all consumers AND reservations when revising an origin batch.
   select coalesce(sum(case when status='completed' then (result->>'withdraw')::numeric else reserved end),0) into used from sync_private.production_connected_jobs where source_id=j.id and status<>'cancelled';
   if leftover+0.000001<used or (val->>'leftover_kind'='same' and exists(select 1 from sync_private.production_connected_jobs where source_id=j.id and status<>'cancelled' and product_id<>j.product_id)) then raise exception 'Ese sobrante ya se usó o está reservado. La corrección afectaría otra tanda.' using errcode='23514'; end if;
   -- Sum net changes per product before committing the warehouse transaction.
   for x in select jsonb_build_object('product_id',product_id,'delta',sum(qty)) from (
    select j.product_id::text product_id, actual-coalesce((oldval->>'actual')::numeric,0) qty
    union all select j.spec->>'base_id',case when j.source_id is null then coalesce((oldval->>'withdraw')::numeric,0)-withdraw else 0 end
    union all select a->>'product_id',-(a->>'quantity')::numeric from jsonb_array_elements(inputs) a
    union all select a->>'product_id',(a->>'quantity')::numeric from jsonb_array_elements(coalesce(oldval->'consumed','[]'::jsonb)) a
   ) changes group by product_id having abs(sum(qty))>0.000000001 loop
    movements:=movements||jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'batch_id',p_id,'product_id',x->>'product_id','operator_id',op,'delta',(x->>'delta')::numeric,'actor_user_id',actor,
     'reason',case when action='correct' then 'CORRECCION_PRODUCCION' when x->>'product_id'=j.product_id::text then 'ENTRADA_PRODUCCION' else 'CONSUMO_PRODUCCION' end,'notes','Pedido '||oid||' · tanda '||j.id||' · revisión '||(j.version+1)::text));
   end loop;
   if jsonb_array_length(movements)>0 then perform public.apply_warehouse_batch(movements); end if;
   insert into sync_private.production_connected_revisions(id,job_id,version,before_value,after_value,reason,actor_id) values(p_id,j.id,j.version+1,oldval,val,left(reason,2000),actor);
   update sync_private.production_connected_jobs set status='completed',result=val,version=version+1,completed_at=coalesce(completed_at,now()) where id=j.id;
  end if;
 else raise exception 'Operación desconocida.' using errcode='23514'; end if;
 answer:=jsonb_build_object('ok',true,'id',p_id,'actor_id',actor,'order_id',oid);
 insert into sync_private.production_connected_receipts values(p_id,actor,p_command,answer,now());
 return answer;
end; $$;

-- Existing area reassignment must not orphan a connected pending order.
create function sync_private.production_connected_staff_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if (old.area,old.operator_id) is distinct from (new.area,new.operator_id) and exists(select 1 from sync_private.production_connected_orders o join sync_private.production_connected_jobs j on j.order_id=o.id where o.worker_id=old.user_id and j.status in ('pending','active')) then raise exception 'Termina o cancela sus pedidos abiertos antes de cambiar el área.' using errcode='23514'; end if;
 return new;
end; $$;
create trigger production_connected_staff_guard before update on public.production_staff for each row execute function sync_private.production_connected_staff_guard();
create function sync_private.production_connected_legacy_start_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.status='active' and (tg_op='INSERT' or old.status is distinct from new.status) then
  perform pg_advisory_xact_lock(hashtextextended('production-active-worker:'||new.worker_id::text,0));
  if exists(select 1 from public.production_staff_tasks where worker_id=new.worker_id and status='active' and id<>new.id)
   or exists(select 1 from sync_private.production_connected_jobs j join sync_private.production_connected_orders o on o.id=j.order_id where o.worker_id=new.worker_id and j.status='active') then raise exception 'Termina la botana en proceso antes de iniciar otra.' using errcode='23514'; end if;
 end if;
 return new;
end; $$;
create trigger production_connected_legacy_start_guard before insert or update on public.production_staff_tasks for each row execute function sync_private.production_connected_legacy_start_guard();
revoke all on function sync_private.production_connected_staff_guard(),sync_private.production_connected_legacy_start_guard() from public,anon,authenticated;
revoke all on function sync_private.production_connected_snapshot(),sync_private.production_connected_command(uuid,jsonb) from public,anon;
grant execute on function sync_private.production_connected_snapshot(),sync_private.production_connected_command(uuid,jsonb) to authenticated;
create function public.production_connected_snapshot() returns jsonb language sql security invoker set search_path='' as $$select sync_private.production_connected_snapshot()$$;
create function public.production_connected_command(p_id uuid,p_command jsonb) returns jsonb language sql security invoker set search_path='' as $$select sync_private.production_connected_command(p_id,p_command)$$;
revoke all on function public.production_connected_snapshot(),public.production_connected_command(uuid,jsonb) from public,anon;
grant execute on function public.production_connected_snapshot(),public.production_connected_command(uuid,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;


;
