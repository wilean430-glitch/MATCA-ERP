-- Review only: do not run against the hosted project before publication approval.
begin;
alter table public.seller_loads add column delivery_review jsonb;
-- Vehicle deliveries are independent of route plans. Existing references stay.
alter table public.seller_loads alter column load_plan_id drop not null;

create function sync_private.prepare_vehicle_delivery(p_header jsonb,p_items jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare l public.seller_loads%rowtype; existing public.seller_loads%rowtype; x jsonb;
begin
  l:=jsonb_populate_record(null::public.seller_loads,p_header);
  if auth.uid() is null or l.id is null or l.seller_id is null or l.operator_id is null
    or not sync_private.can_supervise(l.operator_id) then raise exception 'No tienes permiso para preparar la entrega.' using errcode='42501'; end if;
  if not exists(select 1 from public.user_operator_memberships m join public.user_profiles u on u.user_id=m.user_id
    where m.user_id=l.seller_id and m.operator_id=l.operator_id and m.active and u.is_active and u.deleted_at is null
      and exists(select 1 from public.user_roles ur join public.roles r on r.id=ur.role_id
        where ur.user_id=l.seller_id and ur.deleted_at is null and r.deleted_at is null and r.name in ('Vendedor','Prospector'))) then
    raise exception 'El destinatario debe estar activo en este operador.' using errcode='23514'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 100
    or exists(select 1 from jsonb_array_elements(p_items) a where a->>'id' is null or a->>'product_id' is null
      or (a->>'seller_load_id')::uuid is distinct from l.id or a->>'expected_quantity' is null
      or (a->>'expected_quantity')::numeric not between 1 and 2147483647
      or (a->>'expected_quantity')::numeric<>trunc((a->>'expected_quantity')::numeric)
      or not exists(select 1 from public.products p where p.id=(a->>'product_id')::uuid and p.owner_operator_id=l.operator_id
        and coalesce(to_jsonb(p)->>'is_raw_material','false')<>'true' and coalesce(to_jsonb(p)->>'item_type','')<>'MATERIA_PRIMA'
        and coalesce(to_jsonb(p)->>'is_sellable','true')<>'false' and coalesce(to_jsonb(p)->>'is_active','true')<>'false'))
    or exists(select 1 from jsonb_array_elements(p_items) a group by a->>'id' having count(*)>1)
    or exists(select 1 from jsonb_array_elements(p_items) a group by a->>'product_id' having count(*)>1) then
    raise exception 'Revisa los productos y las cantidades de la entrega.' using errcode='23514'; end if;
  perform pg_advisory_xact_lock(hashtextextended(l.id::text,2));
  select * into existing from public.seller_loads where id=l.id for update;
  if found then
    if existing.seller_id is distinct from l.seller_id or existing.operator_id is distinct from l.operator_id
      or existing.load_plan_id is not null or existing.deleted_at is not null
      or jsonb_array_length(p_items)<>(select count(*) from public.seller_load_items where seller_load_id=l.id and deleted_at is null)
      or exists(select 1 from jsonb_array_elements(p_items) a where not exists(select 1 from public.seller_load_items si
        where si.seller_load_id=l.id and si.deleted_at is null and si.product_id=(a->>'product_id')::uuid
          and si.expected_quantity=(a->>'expected_quantity')::numeric)) then
      raise exception 'Este envío ya existe con otros datos. No se creó otra entrega.' using errcode='23514'; end if;
    return jsonb_build_object('id',existing.id);
  end if;
  perform 1 from public.products where id in(select (a->>'product_id')::uuid from jsonb_array_elements(p_items) a) order by id for update;
  if exists(select 1 from jsonb_array_elements(p_items) a join public.products p on p.id=(a->>'product_id')::uuid
    where (a->>'expected_quantity')::numeric>p.current_stock-coalesce((select sum(si.expected_quantity) from public.seller_load_items si
      join public.seller_loads sl on sl.id=si.seller_load_id where si.product_id=p.id and si.deleted_at is null and sl.deleted_at is null
        and sl.operator_id=l.operator_id and sl.status='pendiente_recepcion'),0)) then
    raise exception 'No hay suficientes piezas libres en bodega.' using errcode='23514'; end if;
  insert into public.seller_loads(id,load_plan_id,seller_id,route_plan_id,status,operator_id,created_at)
    values(l.id,null,l.seller_id,null,'pendiente_recepcion',l.operator_id,clock_timestamp());
  for x in select value from jsonb_array_elements(p_items) loop
    insert into public.seller_load_items(id,seller_load_id,product_id,expected_quantity,received_quantity,current_quantity,owner_operator_id,custodian_operator_id)
      values((x->>'id')::uuid,l.id,(x->>'product_id')::uuid,(x->>'expected_quantity')::integer,0,0,l.operator_id,l.operator_id);
  end loop;
  return jsonb_build_object('id',l.id);
end; $$;
revoke all on function sync_private.prepare_vehicle_delivery(jsonb,jsonb) from public,anon,authenticated;

-- Retain the existing inventory transaction for older loads. New deliveries must
-- pass the reviewed version and actor checks below before entering it.
alter function public.receive_seller_load(uuid,jsonb,timestamptz,timestamptz) set schema sync_private;
revoke all on function sync_private.receive_seller_load(uuid,jsonb,timestamptz,timestamptz) from public,anon,authenticated;
create function public.receive_seller_load(p_load_id uuid,p_movements jsonb,p_expected_version timestamptz,p_received_at timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or not exists(select 1 from public.seller_loads l where l.id=p_load_id and l.deleted_at is null
    and (sync_private.can_warehouse(l.operator_id) or (l.seller_id=auth.uid() and sync_private.is_member(l.operator_id)
      and sync_private.has_role(array['Vendedor','Prospector'])))) then
    raise exception 'No tienes permiso para recibir esta carga.' using errcode='42501'; end if;
  if exists(select 1 from public.seller_loads where id=p_load_id and delivery_review is not null) then
    raise exception 'Revisa y confirma la entrega desde Inventario.' using errcode='23514';
  end if;
  return sync_private.receive_seller_load(p_load_id,p_movements,p_expected_version,p_received_at);
end; $$;
revoke all on function public.receive_seller_load(uuid,jsonb,timestamptz,timestamptz) from public,anon;
grant execute on function public.receive_seller_load(uuid,jsonb,timestamptz,timestamptz) to authenticated;

create function sync_private.guard_delivery_review() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  -- Keep the established journey start/close path working after receipt, while
  -- quantities, receipt evidence and identities remain protected.
  if tg_table_name='seller_loads' and tg_op='UPDATE' and current_user in ('authenticated','anon')
    and to_jsonb(old)->'delivery_review' is not null and to_jsonb(old)->'delivery_review'<>'null'::jsonb
    and (to_jsonb(new)-'updated_at'-'status'-'loaded_at')=(to_jsonb(old)-'updated_at'-'status'-'loaded_at')
    and (to_jsonb(new)->>'status'=to_jsonb(old)->>'status' or
      (to_jsonb(old)->>'received_at' is not null and to_jsonb(old)->>'status' in ('recibida_conforme','iniciada')
        and to_jsonb(new)->>'status' in ('iniciada','cerrada'))) then return new; end if;
  if current_user in ('authenticated','anon') and
    (case when tg_table_name='seller_loads' then
      to_jsonb(old)->'delivery_review' is not null and to_jsonb(old)->'delivery_review'<>'null'::jsonb
      or to_jsonb(new)->'delivery_review' is not null and to_jsonb(new)->'delivery_review'<>'null'::jsonb
    else exists(select 1 from public.seller_loads where id=coalesce(to_jsonb(new)->>'seller_load_id',to_jsonb(old)->>'seller_load_id')::uuid and delivery_review is not null) end) then
    raise exception 'La entrega se cambia únicamente desde su revisión.' using errcode='42501';
  end if;
  if tg_op='DELETE' then return old; else return new; end if;
end; $$;
create trigger delivery_review_header before insert or update or delete on public.seller_loads
for each row execute function sync_private.guard_delivery_review();
create trigger delivery_review_items before insert or update or delete on public.seller_load_items
for each row execute function sync_private.guard_delivery_review();
revoke all on function sync_private.guard_delivery_review() from public,anon,authenticated;

create function sync_private.load_delivery_workspace(p_action text,p_input jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  l public.seller_loads%rowtype; item jsonb; header jsonb; details jsonb; ack jsonb;
  op uuid; who uuid:=auth.uid(); version integer; stamp timestamptz:=clock_timestamp();
  review jsonb; events jsonb; movement_list jsonb; note text; target uuid;
begin
  if who is null then raise exception 'Inicia sesión.' using errcode='42501'; end if;
  if p_action='list' then
    op:=nullif(p_input->>'operatorId','')::uuid;
    target:=nullif(p_input->>'sellerId','')::uuid;
    if op is null or target is null or not (
      sync_private.can_supervise(op) or (who=target and sync_private.is_member(op)
      and sync_private.has_role(array['Vendedor','Prospector']))) then
      raise exception 'No tienes permiso para ver estas entregas.' using errcode='42501';
    end if;
  elsif p_action='prepare' then
    op:=(p_input->>'operatorId')::uuid; target:=(p_input->>'sellerId')::uuid;
    if not sync_private.can_supervise(op) then raise exception 'Solo administración o supervisión prepara entregas.' using errcode='42501'; end if;
    header:=jsonb_build_object('id',(p_input->>'id')::uuid,'seller_id',target,'operator_id',op,'created_at',stamp);
    if jsonb_typeof(p_input->'items') is distinct from 'array' then raise exception 'Agrega productos.' using errcode='23514'; end if;
    select coalesce(jsonb_agg(jsonb_build_object('id',(x->>'id')::uuid,'seller_load_id',header->'id',
      'product_id',(x->>'productId')::uuid,'expected_quantity',(x->>'quantity')::numeric)),'[]') into details
      from jsonb_array_elements(p_input->'items') x;
    if exists(select 1 from jsonb_array_elements(p_input->'items') x join public.products p on p.id=(x->>'productId')::uuid
      where coalesce(to_jsonb(p)->>'is_raw_material','false')='true' or to_jsonb(p)->>'item_type'='MATERIA_PRIMA'
        or coalesce(to_jsonb(p)->>'is_sellable','true')='false' or coalesce(to_jsonb(p)->>'is_active','true')='false') then
      raise exception 'Solo se entregan productos terminados activos para venta.' using errcode='23514'; end if;
    ack:=sync_private.prepare_vehicle_delivery(header,details);
    select * into l from public.seller_loads where id=(ack->>'id')::uuid for update;
    -- Retry of the same request returns the existing delivery, never resets it.
    if l.delivery_review is null then
      update public.seller_loads set delivery_review=jsonb_build_object('contract','vehicle-delivery-v1','revision',1,'state','pending',
        'events',jsonb_build_array(jsonb_build_object('action','prepared','actor',who,'at',stamp,'items',p_input->'items'))) where id=l.id;
    end if;
  elsif p_action='adopt' then
    select * into l from public.seller_loads where id=(p_input->>'id')::uuid and deleted_at is null for update;
    if not found or not sync_private.can_supervise(l.operator_id) then raise exception 'Solo supervisión puede revisar esta carga anterior.' using errcode='42501'; end if;
    op:=l.operator_id; target:=l.seller_id;
    if l.received_at is not null or l.status<>'pendiente_recepcion' or not exists(
      select 1 from public.seller_load_items where seller_load_id=l.id and deleted_at is null and expected_quantity>0) then
      raise exception 'La carga ya avanzó o no tiene productos para entregar.' using errcode='23514'; end if;
    if l.delivery_review is null then
      update public.seller_loads set delivery_review=jsonb_build_object('revision',1,'state','pending',
        'events',jsonb_build_array(jsonb_build_object('action','adopted','actor',who,'at',stamp))),updated_at=stamp where id=l.id;
    end if;
  else
    select * into l from public.seller_loads where id=(p_input->>'id')::uuid and deleted_at is null;
    if not found then raise exception 'No se encontró la entrega.' using errcode='23514'; end if;
    perform pg_advisory_xact_lock(hashtextextended(l.seller_id::text||':'||l.operator_id::text,7));
    stamp:=clock_timestamp();
    select * into l from public.seller_loads where id=(p_input->>'id')::uuid and deleted_at is null for update;
    if not found or l.delivery_review is null then raise exception 'No se encontró la entrega. Actualiza la lista.' using errcode='23514'; end if;
    op:=l.operator_id; target:=l.seller_id; review:=l.delivery_review;
    if not (sync_private.can_supervise(op) or (who=target and sync_private.is_member(op)
      and sync_private.has_role(array['Vendedor','Prospector']))) then
      raise exception 'No tienes permiso para esta entrega.' using errcode='42501'; end if;
    version:=(p_input->>'revision')::integer;
    if version is null or version<>(review->>'revision')::integer then
      raise exception 'La entrega cambió. Vuelve a revisarla antes de confirmar.' using errcode='40001'; end if;
    events:=coalesce(review->'events','[]'); note:=btrim(coalesce(p_input->>'note',''));
    if p_action in ('receive','exception') then
      if p_action='receive' and who<>target then raise exception 'La recepción normal la confirma quien recibe.' using errcode='42501'; end if;
      if p_action='exception' and (not sync_private.can_supervise(op) or length(note)<5
        or p_input->>'handed' is distinct from 'true') then
        raise exception 'Confirma la entrega física y escribe el motivo de la excepción.' using errcode='23514'; end if;
      if review->>'state'='received' then
        -- Receipt survived a lost response. Return it without moving any stock.
        null;
      else
        if review->>'state'<>'pending' or l.received_at is not null or l.status<>'pendiente_recepcion' then
          raise exception 'Hay una diferencia pendiente o la entrega ya cambió.' using errcode='23514'; end if;
        select jsonb_agg(jsonb_build_object('id',gen_random_uuid(),'batch_id',l.id,'product_id',i.product_id,
          'operator_id',op,'delta',-i.expected_quantity,'actor_user_id',who,'reason','SALIDA_ALMACEN_CARGA') order by i.product_id)
          into movement_list from public.seller_load_items i where i.seller_load_id=l.id and i.deleted_at is null;
        ack:=sync_private.receive_seller_load(l.id,movement_list,l.updated_at,stamp);
        review:=review||jsonb_build_object('state','received','receiver',who,'receivedAt',stamp,
          'receiptKind',p_action,'events',events||jsonb_build_array(jsonb_build_object('action',p_action,'actor',who,'at',stamp,'note',note)));
        update public.seller_loads set delivery_review=review where id=l.id;
      end if;
    elsif p_action='report' then
      if who<>target then raise exception 'La diferencia la reporta quien recibe.' using errcode='42501'; end if;
      if review->>'state'='difference' and review->>'note'=note then null;
      else
        if review->>'state'<>'pending' or l.received_at is not null or length(note)<3 or length(note)>1000 then
          raise exception 'Escribe la diferencia antes de enviarla.' using errcode='23514'; end if;
        update public.seller_loads set delivery_review=review||jsonb_build_object('state','difference','note',note,
          'events',events||jsonb_build_array(jsonb_build_object('action','difference','actor',who,'at',stamp,'note',note))),
          updated_at=stamp where id=l.id;
      end if;
    elsif p_action='correct' then
      if not sync_private.can_supervise(op) then raise exception 'Solo administración o supervisión corrige cantidades.' using errcode='42501'; end if;
      if review->>'state'<>'difference' or l.received_at is not null or l.status<>'pendiente_recepcion' then
        raise exception 'Esta entrega ya no admite correcciones.' using errcode='23514'; end if;
      details:=p_input->'items';
      if jsonb_typeof(details) is distinct from 'array' or jsonb_array_length(details) not between 1 and 100 then
        raise exception 'Agrega al menos un producto.' using errcode='23514'; end if;
      if exists(select 1 from jsonb_array_elements(details) x where x->>'productId' is null or x->>'quantity' is null
        or (x->>'quantity')::numeric not between 1 and 2147483647 or (x->>'quantity')::numeric<>trunc((x->>'quantity')::numeric)
        or not exists(select 1 from public.products p where p.id=(x->>'productId')::uuid and p.owner_operator_id=op
          and coalesce(to_jsonb(p)->>'is_raw_material','false')<>'true' and coalesce(to_jsonb(p)->>'item_type','')<>'MATERIA_PRIMA'
          and coalesce(to_jsonb(p)->>'is_sellable','true')<>'false' and coalesce(to_jsonb(p)->>'is_active','true')<>'false'))
        or exists(select 1 from jsonb_array_elements(details) x group by x->>'productId' having count(*)>1) then
        raise exception 'Revisa los productos y sus cantidades enteras.' using errcode='23514'; end if;
      perform 1 from public.products where id in(select (x->>'productId')::uuid from jsonb_array_elements(details) x) order by id for update;
      if exists(select 1 from jsonb_array_elements(details) x join public.products p on p.id=(x->>'productId')::uuid
        where (x->>'quantity')::numeric>p.current_stock-coalesce((select sum(si.expected_quantity) from public.seller_load_items si
          join public.seller_loads sl on sl.id=si.seller_load_id where si.product_id=p.id and si.deleted_at is null and sl.deleted_at is null
          and sl.operator_id=op and sl.status='pendiente_recepcion' and sl.id<>l.id),0)) then
        raise exception 'No hay suficientes piezas libres en bodega.' using errcode='23514'; end if;
      delete from public.seller_load_items where seller_load_id=l.id;
      delete from public.load_plan_items where load_plan_id=l.load_plan_id;
      for item in select value from jsonb_array_elements(details) loop
        insert into public.seller_load_items(id,seller_load_id,product_id,expected_quantity,received_quantity,current_quantity,owner_operator_id,custodian_operator_id)
          values(gen_random_uuid(),l.id,(item->>'productId')::uuid,(item->>'quantity')::integer,0,0,op,op);
        if l.load_plan_id is not null then
          insert into public.load_plan_items(id,load_plan_id,product_id,suggested_quantity,authorized_quantity,prepared_quantity)
            values(gen_random_uuid(),l.load_plan_id,(item->>'productId')::uuid,(item->>'quantity')::integer,(item->>'quantity')::integer,(item->>'quantity')::integer);
        end if;
      end loop;
      update public.seller_loads set delivery_review=review||jsonb_build_object('state','pending','revision',version+1,'note','',
        'events',events||jsonb_build_array(jsonb_build_object('action','corrected','actor',who,'at',stamp,'items',details))),updated_at=stamp where id=l.id;
    else raise exception 'Acción desconocida.' using errcode='23514'; end if;
  end if;
  return jsonb_build_object('deliveries',coalesce((select jsonb_agg(doc order by doc->>'created_at' desc) from (
    select to_jsonb(sl)||jsonb_build_object('route_id',(select route_id from public.load_plans where id=sl.load_plan_id),'items',coalesce((select jsonb_agg(to_jsonb(si)||jsonb_build_object('name',coalesce(to_jsonb(p)->>'name','Producto')) order by si.product_id)
      from public.seller_load_items si join public.products p on p.id=si.product_id where si.seller_load_id=sl.id and si.deleted_at is null),'[]')) doc
    from public.seller_loads sl where sl.operator_id=op and sl.seller_id=target and sl.deleted_at is null
      and (sl.delivery_review is not null or sl.status='pendiente_recepcion')
    order by (sl.received_at is null) desc,sl.created_at desc limit 50) q),'[]'));
end; $$;
revoke all on function sync_private.load_delivery_workspace(text,jsonb) from public,anon;
grant execute on function sync_private.load_delivery_workspace(text,jsonb) to authenticated;
create function public.load_delivery_workspace(p_action text,p_input jsonb default '{}') returns jsonb
language sql security invoker set search_path='' as $$ select sync_private.load_delivery_workspace(p_action,p_input) $$;
revoke all on function public.load_delivery_workspace(text,jsonb) from public,anon;
grant execute on function public.load_delivery_workspace(text,jsonb) to authenticated;
alter function sync_private.prepare_vehicle_delivery(jsonb,jsonb) set lock_timeout='3s';
alter function sync_private.load_delivery_workspace(text,jsonb) set lock_timeout='3s';
alter function public.receive_seller_load(uuid,jsonb,timestamptz,timestamptz) set lock_timeout='3s';
notify pgrst,'reload schema';
commit;

;
