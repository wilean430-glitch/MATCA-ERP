begin;
create function public.create_seller_load_with_items(p_load jsonb,p_items jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare l public.seller_loads%rowtype; old public.seller_loads%rowtype; i public.seller_load_items%rowtype;
  route uuid; plan uuid; x jsonb; now_at timestamptz:=clock_timestamp();
begin
  l:=jsonb_populate_record(null::public.seller_loads,p_load);
  now_at:=coalesce(l.created_at,now_at);
  if now_at>clock_timestamp()+interval '5 minutes' then raise exception 'Load timestamp is ahead of the server' using errcode='23514'; end if;
  if auth.uid() is null or l.id is null or l.seller_id is null or l.operator_id is null
    or not sync_private.can_warehouse(l.operator_id) or jsonb_typeof(p_items) is distinct from 'array'
    or jsonb_array_length(p_items) not between 1 and 500 then
    raise exception 'Warehouse permission and complete load required' using errcode='42501';
  end if;
  if not exists(select 1 from public.user_operator_memberships m join public.user_profiles u on u.user_id=m.user_id
    where m.user_id=l.seller_id and m.operator_id=l.operator_id and m.active and u.is_active and u.deleted_at is null
      and exists(select 1 from public.user_roles ur join public.roles r on r.id=ur.role_id
        where ur.user_id=l.seller_id and ur.deleted_at is null and r.deleted_at is null and r.name in ('Vendedor','Prospector'))) then
    raise exception 'Seller must be active in the operator' using errcode='23514';
  end if;
  if exists(select 1 from jsonb_array_elements(p_items) a where a->>'id' is null or a->>'product_id' is null
    or (a->>'seller_load_id')::uuid is distinct from l.id or a->>'expected_quantity' is null
    or (a->>'expected_quantity')::numeric not between 1 and 2147483647
    or (a->>'expected_quantity')::numeric<>trunc((a->>'expected_quantity')::numeric)
    or not exists(select 1 from public.products p where p.id=(a->>'product_id')::uuid and p.owner_operator_id=l.operator_id))
    or exists(select 1 from jsonb_array_elements(p_items) a group by a->>'id' having count(*)>1)
    or exists(select 1 from jsonb_array_elements(p_items) a group by a->>'product_id' having count(*)>1) then
    raise exception 'Invalid assigned products or quantities' using errcode='23514';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(l.id::text,2));
  select * into old from public.seller_loads where id=l.id for update;
  if found then
    if old.seller_id is distinct from l.seller_id or old.operator_id is distinct from l.operator_id
      or old.deleted_at is not null or jsonb_array_length(p_items)<>
        (select count(*) from public.seller_load_items where seller_load_id=old.id and deleted_at is null)
      or exists(select 1 from jsonb_array_elements(p_items) a where not exists(select 1 from public.seller_load_items si
        where si.seller_load_id=old.id and si.deleted_at is null and si.product_id=(a->>'product_id')::uuid
          and si.expected_quantity=(a->>'expected_quantity')::numeric)) then
      raise exception 'Existing load differs; it was not overwritten' using errcode='23514';
    end if;
    return jsonb_build_object('id',old.id,'updated_at',old.updated_at,'status',old.status,'load_plan_id',old.load_plan_id,
      'route_plan_id',old.route_plan_id,'route_id',(select route_id from public.load_plans where id=old.load_plan_id),'item_ids',
      (select jsonb_agg(jsonb_build_object('id',id,'product_id',product_id,'updated_at',updated_at)) from public.seller_load_items
        where seller_load_id=old.id and deleted_at is null));
  end if;
  if l.load_plan_id is not null then
    select p.route_id,p.id into route,plan from public.load_plans p join public.routes r on r.id=p.route_id
      where p.id=l.load_plan_id and p.seller_id=l.seller_id and p.deleted_at is null and r.owner_operator_id=l.operator_id for update of p;
    if not found or exists(select 1 from public.seller_loads where load_plan_id=plan and deleted_at is null) then
      raise exception 'Plan is unavailable or already assigned' using errcode='23514';
    end if;
    if exists(select 1 from public.load_plans where id=plan and status<>'preparado')
      or exists(select 1 from
        (select product_id,sum(prepared_quantity) quantity from public.load_plan_items where load_plan_id=plan group by product_id) prepared
        full join (select (a->>'product_id')::uuid product_id,(a->>'expected_quantity')::numeric quantity from jsonb_array_elements(p_items) a) requested using(product_id)
        where prepared.quantity is distinct from requested.quantity) then
      raise exception 'Load must match the prepared plan quantities' using errcode='23514';
    end if;
  else
    route:=nullif(p_load->>'route_id','')::uuid;
    if route is null and l.route_plan_id is not null then
      select r.id into route from public.routes r where r.id=l.route_plan_id and r.owner_operator_id=l.operator_id;
      if route is null then select rp.route_id into route from public.route_plans rp where rp.id=l.route_plan_id; end if;
    end if;
    if route is null then
      select min(r.id::text)::uuid into route from public.route_assignments a join public.routes r on r.id=a.route_id
        where a.user_id=l.seller_id and a.is_active and r.owner_operator_id=l.operator_id
        having count(distinct r.id)=1;
    end if;
    if route is null or not exists(select 1 from public.routes where id=route and owner_operator_id=l.operator_id and deleted_at is null) then
      raise exception 'Select one assigned route for this load' using errcode='23514';
    end if;
    plan:=l.id;
    insert into public.load_plans(id,route_id,seller_id,plan_date,status,suggested_by_system,authorized_by,authorized_at,prepared_by,prepared_at)
      values(plan,route,l.seller_id,(now_at at time zone 'America/Mexico_City')::date,'preparado',false,auth.uid(),now_at,auth.uid(),now_at);
    for x in select value from jsonb_array_elements(p_items) loop
      insert into public.load_plan_items(id,load_plan_id,product_id,suggested_quantity,authorized_quantity,prepared_quantity)
        values((x->>'id')::uuid,plan,(x->>'product_id')::uuid,(x->>'expected_quantity')::integer,(x->>'expected_quantity')::integer,(x->>'expected_quantity')::integer);
    end loop;
  end if;
  if l.route_plan_id is not null and not exists(select 1 from public.route_plans where id=l.route_plan_id and route_id=route and seller_id=l.seller_id) then
    l.route_plan_id:=null;
  end if;
  perform 1 from public.products where id in(select (a->>'product_id')::uuid from jsonb_array_elements(p_items) a) order by id for update;
  if exists(select 1 from jsonb_array_elements(p_items) a join public.products p on p.id=(a->>'product_id')::uuid
    where (a->>'expected_quantity')::numeric>p.current_stock-coalesce((select sum(si.expected_quantity) from public.seller_load_items si
      join public.seller_loads sl on sl.id=si.seller_load_id where si.product_id=p.id and si.deleted_at is null and sl.deleted_at is null
        and sl.operator_id=l.operator_id and sl.status='pendiente_recepcion'),0)) then
    raise exception 'Warehouse stock is already assigned or insufficient' using errcode='23514';
  end if;
  insert into public.seller_loads(id,load_plan_id,seller_id,route_plan_id,status,operator_id,created_at)
    values(l.id,plan,l.seller_id,l.route_plan_id,'pendiente_recepcion',l.operator_id,now_at) returning * into old;
  for x in select value from jsonb_array_elements(p_items) loop
    i:=jsonb_populate_record(null::public.seller_load_items,x);
    insert into public.seller_load_items(id,seller_load_id,product_id,expected_quantity,received_quantity,current_quantity,owner_operator_id,custodian_operator_id)
      values(i.id,old.id,i.product_id,i.expected_quantity,0,0,l.operator_id,l.operator_id);
  end loop;
  return jsonb_build_object('id',old.id,'updated_at',old.updated_at,'status',old.status,'load_plan_id',old.load_plan_id,
    'route_plan_id',old.route_plan_id,'route_id',route,'item_ids',
    (select jsonb_agg(jsonb_build_object('id',id,'product_id',product_id,'updated_at',updated_at)) from public.seller_load_items where seller_load_id=old.id));
end; $$;
revoke all on function public.create_seller_load_with_items(jsonb,jsonb) from public,anon;
grant execute on function public.create_seller_load_with_items(jsonb,jsonb) to authenticated;

create function public.receive_seller_load(p_load_id uuid,p_movements jsonb,p_expected_version timestamptz,p_received_at timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare l public.seller_loads%rowtype; x jsonb; m public.warehouse_movements%rowtype; stamp timestamptz;
begin
  if auth.uid() is null or jsonb_typeof(p_movements) is distinct from 'array'
    or jsonb_array_length(p_movements) not between 1 and 500 then
    raise exception 'Session and complete load movements required' using errcode='42501';
  end if;
  select * into l from public.seller_loads where id=p_load_id for update;
  if not found or l.deleted_at is not null or l.operator_id is null or not (
    sync_private.can_warehouse(l.operator_id) or (l.seller_id=auth.uid() and sync_private.is_member(l.operator_id)
      and sync_private.has_role(array['Vendedor','Prospector']))) then
    raise exception 'No permission to receive this load' using errcode='42501';
  end if;
  perform 1 from public.seller_load_items where seller_load_id=l.id order by id for update;
  if exists(select 1 from public.seller_load_items where seller_load_id=l.id and deleted_at is null group by product_id having count(*)>1)
    or exists(select 1 from jsonb_array_elements(p_movements) a group by a->>'id' having count(*)>1)
    or exists(select 1 from jsonb_array_elements(p_movements) a group by a->>'product_id' having count(*)>1)
    or jsonb_array_length(p_movements)<>(select count(*) from public.seller_load_items where seller_load_id=l.id and deleted_at is null and expected_quantity>0)
    or exists(select 1 from jsonb_array_elements(p_movements) a where (a->>'batch_id')::uuid is distinct from l.id
      or (a->>'operator_id')::uuid is distinct from l.operator_id or (a->>'actor_user_id')::uuid is distinct from auth.uid()
      or a->>'reason' is distinct from 'SALIDA_ALMACEN_CARGA'
      or not exists(select 1 from public.seller_load_items i join public.products p on p.id=i.product_id
        where i.seller_load_id=l.id and i.deleted_at is null and i.product_id=(a->>'product_id')::uuid
          and i.expected_quantity>0 and (a->>'delta')::numeric=-i.expected_quantity
          and p.owner_operator_id=l.operator_id)) then
    raise exception 'Receipt must match every assigned product and quantity' using errcode='23514';
  end if;
  if l.received_at is not null then
    if exists(select 1 from jsonb_array_elements(p_movements) a where not exists(select 1 from public.warehouse_movements w
      where w.id=(a->>'id')::uuid and w.batch_id=l.id and w.product_id=(a->>'product_id')::uuid
        and w.operator_id=l.operator_id and w.actor_user_id=auth.uid() and w.delta=(a->>'delta')::numeric and w.reason=a->>'reason')) then
      raise exception 'Historical receipt cannot be debited again; reconciliation required' using errcode='23514';
    end if;
  else
    if l.status<>'pendiente_recepcion' or p_expected_version is null or l.updated_at is distinct from p_expected_version then
      raise exception 'Load changed on another device' using errcode='40001';
    end if;
    stamp:=coalesce(p_received_at,clock_timestamp());
    if stamp<l.created_at or stamp>clock_timestamp()+interval '5 minutes' then
      raise exception 'Receipt timestamp differs from load chronology' using errcode='23514';
    end if;
    perform 1 from public.products where id in(select (a->>'product_id')::uuid from jsonb_array_elements(p_movements) a) order by id for update;
    for x in select value from jsonb_array_elements(p_movements) loop
      m:=jsonb_populate_record(null::public.warehouse_movements,x);
      update public.products set current_stock=current_stock+m.delta where id=m.product_id and current_stock>=-m.delta;
      if not found then raise exception 'Insufficient warehouse stock' using errcode='23514'; end if;
      insert into public.warehouse_movements(id,batch_id,product_id,operator_id,delta,actor_user_id,reason)
        values(m.id,l.id,m.product_id,l.operator_id,m.delta,auth.uid(),m.reason);
      insert into public.operator_inventory_movements(id,product_id,owner_operator_id,custodian_operator_id,quantity,
        direction,movement_type,reference_type,reference_id,actor_user_id,occurred_at)
        values(m.id,m.product_id,l.operator_id,l.operator_id,-m.delta,'OUT','LOAD','seller_load',l.id,auth.uid(),stamp);
    end loop;
    update public.seller_load_items set received_quantity=expected_quantity,current_quantity=expected_quantity,updated_at=clock_timestamp()
      where seller_load_id=l.id and deleted_at is null;
    update public.seller_loads set status='recibida_conforme',received_at=stamp,updated_at=clock_timestamp()
      where id=l.id returning * into l;
  end if;
  return jsonb_build_object('id',l.id,'updated_at',l.updated_at,'status',l.status,'load_plan_id',l.load_plan_id,
    'route_plan_id',l.route_plan_id,'route_id',(select route_id from public.load_plans where id=l.load_plan_id),'movements',p_movements,'item_ids',
    (select jsonb_agg(jsonb_build_object('id',id,'product_id',product_id,'updated_at',updated_at)) from public.seller_load_items
      where seller_load_id=l.id and deleted_at is null));
end; $$;
revoke all on function public.receive_seller_load(uuid,jsonb,timestamptz,timestamptz) from public,anon;
grant execute on function public.receive_seller_load(uuid,jsonb,timestamptz,timestamptz) to authenticated;
notify pgrst,'reload schema';
commit;
