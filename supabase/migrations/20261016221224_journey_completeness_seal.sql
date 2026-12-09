begin;
set local lock_timeout='3s';
set local statement_timeout='30s';

alter table public.route_closures add column sync_manifest jsonb;
create index route_closures_sealed_period on public.route_closures(seller_id,started_at,closed_at)
  where daily_closure_status='closed';

create function sync_private.manifest_time(value timestamptz)
returns text language sql immutable security invoker set search_path='' as $$
  select to_char(value at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
$$;
revoke all on function sync_private.manifest_time(timestamptz) from public,anon;
grant execute on function sync_private.manifest_time(timestamptz) to authenticated;

create function public.read_journey_manifest(p_closure_id uuid)
returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='3s' as $$
declare c public.route_closures%rowtype; j public.seller_journeys%rowtype; result jsonb;
begin
  select * into c from public.route_closures where id=p_closure_id and deleted_at is null;
  if auth.uid() is null or not found or not (c.seller_id=auth.uid() or sync_private.can_supervise(c.operator_id)) then
    raise exception 'No permission to verify this journey' using errcode='42501';
  end if;
  select * into j from public.seller_journeys where id=c.journey_id and deleted_at is null;
  if not found or j.seller_id is distinct from c.seller_id or j.operator_id is distinct from c.operator_id
    or j.status is distinct from 'completed' or j.finished_at is null or c.closed_at is distinct from j.finished_at
    or c.started_at is distinct from j.started_at then
    raise exception 'Falta la jornada completa y su periodo confirmado. Sincroniza el celular de origen.' using errcode='PT409';
  end if;
  with v as (select * from public.visits where seller_id=c.seller_id and operator_id=c.operator_id
      and deleted_at is null and coalesce(arrival_at,created_at) between j.started_at and j.finished_at
      and coalesce(lower(status),'') not in ('cancelada','cancelado','cancelled','canceled','anulada','anulado','anulado_por_admin')),
    s as (select * from public.sales where seller_id=c.seller_id and visit_id in(select id from v)
      and (seller_operator_id is null or seller_operator_id=c.operator_id) and deleted_at is null and superseded_by is null
      and coalesce(lower(status),'') not in ('cancelada','cancelado','cancelled','canceled','anulada','anulado','anulado_por_admin') and coalesce(sold_at,created_at) between j.started_at and j.finished_at),
    ch as (select * from public.change_headers where seller_id=c.seller_id and visit_id in(select id from v))
  select jsonb_build_object('contract','journey-v1','sellerId',c.seller_id,'operatorId',c.operator_id,
    'startedAt',sync_private.manifest_time(j.started_at),'finishedAt',sync_private.manifest_time(j.finished_at),
    'visits',(select coalesce(jsonb_agg(jsonb_build_array(id,store_id,status,domain_state,final_outcome,
      sync_private.manifest_time(arrival_at),sync_private.manifest_time(departure_at)) order by id),'[]') from v),
    'sales',(select coalesce(jsonb_agg(jsonb_build_array(visit_id,store_id,sale_type,status,subtotal,discount_total,total,
      sync_private.manifest_time(sold_at)) order by visit_id),'[]') from s),
    'saleItems',(select coalesce(jsonb_agg(jsonb_build_array(s.visit_id,i.product_id,i.quantity,i.unit_price,i.discount_amount,i.subtotal)
      order by s.visit_id,i.product_id),'[]') from public.sale_items i join s on s.id=i.sale_id where i.deleted_at is null and i.superseded_by is null),
    'payments',(select coalesce(jsonb_agg(jsonb_build_array(p.visit_id,p.store_id,p.status,p.amount,sync_private.manifest_time(p.paid_at),nullif(p.reference,''),p.payment_method_id,
      p.seller_payment_method,p.seller_cash_received,p.seller_cash_change)
      order by p.id),'[]') from public.payments p where p.seller_id=c.seller_id and p.deleted_at is null
      and coalesce(lower(p.status),'') not in ('cancelada','cancelado','cancelled','canceled','anulada','anulado','anulado_por_admin')
      and exists(select 1 from public.visits pv where pv.id=p.visit_id and pv.seller_id=c.seller_id
        and pv.operator_id=c.operator_id and pv.deleted_at is null)
      and coalesce(p.paid_at,p.created_at) between j.started_at and j.finished_at),
    'changes',(select coalesce(jsonb_agg(jsonb_build_array(id,visit_id,store_id,change_type) order by id),'[]') from ch),
    'changeItems',(select coalesce(jsonb_agg(jsonb_build_array(i.change_id,i.product_id,i.direction,i.quantity) order by i.id),'[]')
      from public.change_items i join ch on ch.id=i.change_id),
    'movements',(select coalesce(jsonb_agg(jsonb_build_array(m.id,m.visit_id,m.product_id,m.quantity,nullif(m.reason,''),m.seller_id) order by m.id),'[]')
      from public.movements m where m.visit_id in(select id from v))) into result;
  return result;
end $$;
revoke all on function public.read_journey_manifest(uuid) from public,anon;
grant execute on function public.read_journey_manifest(uuid) to authenticated;

create function sync_private.verify_journey_manifest(p_closure_id uuid, expected jsonb)
returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='3s' as $$
declare actual jsonb; key text; c public.route_closures%rowtype; entry jsonb; v public.visits%rowtype;
begin
  select * into c from public.route_closures where id=p_closure_id;
  if auth.uid() is null or not found or not sync_private.can_supervise(c.operator_id) then
    raise exception 'No permission to seal this journey' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(c.seller_id::text,471));
  if jsonb_typeof(expected) is distinct from 'object' or octet_length(expected::text)>20000000 then
    raise exception 'Invalid or oversized journey manifest' using errcode='23514';
  end if;
  -- Keep these functions VOLATILE: the read after a waited writer lock needs a fresh snapshot.
  actual:=public.read_journey_manifest(p_closure_id);
  if expected->>'contract' is distinct from 'journey-v1'
    or expected-array['visits','sales','saleItems','payments','changes','changeItems','movements']
      is distinct from actual-array['visits','sales','saleItems','payments','changes','changeItems','movements'] then
    raise exception 'Falta el manifiesto del celular de origen o su periodo no coincide. No se confirmo la liquidacion.' using errcode='PT409';
  end if;
  foreach key in array array['visits','sales','saleItems','payments','changes','changeItems','movements'] loop
    if jsonb_typeof(expected->key) is distinct from 'array' or jsonb_array_length(expected->key)>50000 then
      raise exception 'Invalid journey manifest collection' using errcode='23514';
    end if;
    if exists((select value from jsonb_array_elements(expected->key) except all select value from jsonb_array_elements(actual->key))
      union all (select value from jsonb_array_elements(actual->key) except all select value from jsonb_array_elements(expected->key))) then
      raise exception 'La jornada no esta completa en servidor: %. Sincroniza y revisa el origen; no se confirmo la liquidacion.',
        case key when 'visits' then 'visitas' when 'sales' then 'ventas' when 'saleItems' then 'productos vendidos'
          when 'payments' then 'cobros' when 'changes' then 'cambios' when 'changeItems' then 'productos de cambios'
          else 'movimientos de inventario' end using errcode='PT409';
    end if;
  end loop;
  if c.sales_count is distinct from jsonb_array_length(actual->'sales')
    or c.total_sold is distinct from (select coalesce(sum((x->>6)::numeric),0) from jsonb_array_elements(actual->'sales') x)
    or c.pieces_sold is distinct from (select coalesce(sum((x->>2)::numeric),0) from jsonb_array_elements(actual->'saleItems') x)
    or c.total_collected is distinct from (select coalesce(sum((x->>3)::numeric),0) from jsonb_array_elements(actual->'payments') x) then
    raise exception 'Los totales del cierre no coinciden con la jornada sincronizada.' using errcode='PT409';
  end if;
  for entry in select value from jsonb_array_elements(actual->'visits') loop
    if entry->>2 not in ('cerrada','completada') or entry->>3 is distinct from 'FINALIZADA' then
      raise exception 'Hay visitas iniciadas sin cierre confirmado.' using errcode='PT409';
    end if;
    select * into v from public.visits where id=(entry->>0)::uuid;
    if v.final_outcome='VENTA_REALIZADA' then perform sync_private.validate_visit_completion(v,null); end if;
  end loop;
  return jsonb_build_object('contract','journey-v1','hash',md5(actual::text),'verifiedAt',clock_timestamp(),
    'visits',jsonb_array_length(actual->'visits'),'sales',jsonb_array_length(actual->'sales'),
    'payments',jsonb_array_length(actual->'payments'),'movements',jsonb_array_length(actual->'movements'));
end $$;
revoke all on function sync_private.verify_journey_manifest(uuid,jsonb) from public,anon;
grant execute on function sync_private.verify_journey_manifest(uuid,jsonb) to authenticated;

create function sync_private.guard_journey_liquidation_seal()
returns trigger language plpgsql security invoker set search_path='' set lock_timeout='3s' as $$
declare seal jsonb; cash numeric;
begin
  if tg_op='DELETE' then
    if old.sync_manifest is not null then
      raise exception 'El manifiesto original no puede eliminarse.' using errcode='PT409';
    end if;
    return old;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(new.seller_id::text,471));
  if tg_op='UPDATE' and old.sync_manifest is not null and new.sync_manifest is distinct from old.sync_manifest then
    raise exception 'El manifiesto original es inmutable. Requiere conciliacion.' using errcode='PT409';
  end if;
  if tg_op='UPDATE' and old.sync_manifest is not null
    and (new.id is distinct from old.id or new.seller_id is distinct from old.seller_id
      or new.operator_id is distinct from old.operator_id or new.journey_id is distinct from old.journey_id
      or new.started_at is distinct from old.started_at or new.closed_at is distinct from old.closed_at
      or new.deleted_at is distinct from old.deleted_at) then
    raise exception 'El periodo e identidad del manifiesto son inmutables.' using errcode='PT409';
  end if;
  if new.sync_manifest is not null and (tg_op='INSERT' or old.sync_manifest is null) and auth.uid() is distinct from new.seller_id then
    raise exception 'El manifiesto debe enviarlo la cuenta que realizo la jornada.' using errcode='42501';
  end if;
  if new.sync_manifest is not null and (tg_op='INSERT' or old.sync_manifest is null)
    and not exists(select 1 from public.seller_journeys j where j.id=new.journey_id
      and j.seller_id=new.seller_id and j.operator_id=new.operator_id and j.deleted_at is null
      and j.status='completed' and j.started_at=new.started_at and j.finished_at=new.closed_at) then
    raise exception 'Falta sincronizar el fin de jornada antes del manifiesto.' using errcode='PT409';
  end if;
  if tg_op='UPDATE' and old.daily_closure_status='closed' then return new; end if;
  if new.daily_closure_status is distinct from 'closed' then return new; end if;
  if tg_op='INSERT' then
    raise exception 'Sincroniza primero el cierre de la jornada antes de liquidar.' using errcode='PT409';
  end if;
  if new.sync_manifest is null then
    raise exception 'Falta la lista original de la jornada. Actualiza y sincroniza el celular del vendedor antes de liquidar.' using errcode='PT409';
  end if;
  if new.sync_manifest is distinct from new.daily_closure_snapshot->'journeyManifest' then
    raise exception 'El resumen no corresponde al manifiesto original de la jornada.' using errcode='PT409';
  end if;
  if new.sales_count is distinct from old.sales_count or new.total_sold is distinct from old.total_sold
    or new.pieces_sold is distinct from old.pieces_sold or new.total_collected is distinct from old.total_collected then
    raise exception 'Los totales de la jornada cambiaron durante la confirmacion.' using errcode='PT409';
  end if;
  seal:=sync_private.verify_journey_manifest(new.id,new.sync_manifest);
  if exists(select 1 from jsonb_array_elements(new.sync_manifest->'payments') p
    where coalesce(p->>7,'') not in ('EFECTIVO','CASH','TRANSFERENCIA','TRANSFER','TARJETA','CARD')
      and not(coalesce(p->>7,'')='' and p->>6 is null
        and (p->>5 is null or p->>5 ~* '^EFECTIVO([[:space:]]|$)'))) then
    raise exception 'Falta identificar la forma de pago de un cobro.' using errcode='PT409';
  end if;
  select coalesce(sum((p->>3)::numeric),0) into cash from jsonb_array_elements(new.sync_manifest->'payments') p
    where coalesce(p->>7,'') in ('EFECTIVO','CASH','');
  if (new.daily_closure_snapshot->'money'->>'expectedCash')::numeric is distinct from cash then
    raise exception 'El efectivo esperado no coincide con los cobros completos de la jornada.' using errcode='PT409';
  end if;
  new.daily_closure_snapshot:=jsonb_set(new.daily_closure_snapshot,'{serverSeal}',seal);
  return new;
end $$;
revoke all on function sync_private.guard_journey_liquidation_seal() from public,anon,authenticated;
create trigger guard_journey_liquidation_seal before insert or update or delete on public.route_closures
  for each row execute function sync_private.guard_journey_liquidation_seal();

-- Serialize every writer with financial confirmation, including INSERT phantoms.
-- A confirmed v1 seal cannot silently become stale after money is accepted.
create function sync_private.guard_sealed_journey_write()
returns trigger language plpgsql security invoker set search_path='' set lock_timeout='3s' as $$
declare row_data jsonb; seller uuid; occurred timestamptz; linked_visit uuid; old_seller uuid; new_seller uuid;
begin
  if tg_op='UPDATE' and to_jsonb(new)-array['updated_at','sync_status'] = to_jsonb(old)-array['updated_at','sync_status'] then return new; end if;
  -- Lock both identities in deterministic order for reassignment attempts.
  if tg_op<>'INSERT' then old_seller:=(to_jsonb(old)->>'seller_id')::uuid; end if;
  if tg_op<>'DELETE' then new_seller:=(to_jsonb(new)->>'seller_id')::uuid; end if;
  for seller in select distinct x from unnest(array[old_seller,new_seller]) x where x is not null order by x loop
    perform pg_advisory_xact_lock(hashtextextended(seller::text,471));
  end loop;
  for row_data in select value from jsonb_array_elements(case when tg_op='INSERT' then jsonb_build_array(to_jsonb(new))
      when tg_op='DELETE' then jsonb_build_array(to_jsonb(old)) else jsonb_build_array(to_jsonb(old),to_jsonb(new)) end) loop
    seller:=null; occurred:=null; linked_visit:=null;
    if tg_table_name='seller_journeys' then seller:=(row_data->>'seller_id')::uuid; occurred:=(row_data->>'started_at')::timestamptz;
    elsif tg_table_name='visits' then seller:=(row_data->>'seller_id')::uuid; occurred:=coalesce((row_data->>'arrival_at')::timestamptz,(row_data->>'created_at')::timestamptz);
    elsif tg_table_name='sales' then seller:=(row_data->>'seller_id')::uuid; occurred:=coalesce((row_data->>'sold_at')::timestamptz,(row_data->>'created_at')::timestamptz);
    elsif tg_table_name='payments' then seller:=(row_data->>'seller_id')::uuid; occurred:=coalesce((row_data->>'paid_at')::timestamptz,(row_data->>'created_at')::timestamptz);
    elsif tg_table_name='sale_items' then select s.seller_id,coalesce(s.sold_at,s.created_at) into seller,occurred from public.sales s where s.id=(row_data->>'sale_id')::uuid;
    elsif tg_table_name='change_items' then select h.visit_id into linked_visit from public.change_headers h where h.id=(row_data->>'change_id')::uuid;
    else linked_visit:=(row_data->>'visit_id')::uuid; end if;
    if linked_visit is not null then select v.seller_id,coalesce(v.arrival_at,v.created_at) into seller,occurred from public.visits v where v.id=linked_visit; end if;
    if seller is null then continue; end if;
    perform pg_advisory_xact_lock(hashtextextended(seller::text,471));
    if tg_table_name='seller_journeys' and exists(select 1 from public.route_closures c
      where c.journey_id=(row_data->>'id')::uuid and c.sync_manifest is not null) then
      raise exception 'La jornada ya tiene manifiesto; no se puede cambiar su periodo ni identidad.' using errcode='PT409';
    end if;
    if exists(select 1 from public.route_closures c where c.seller_id=seller and c.daily_closure_status='closed'
      and c.daily_closure_snapshot->'serverSeal'->>'contract'='journey-v1' and occurred between c.started_at and c.closed_at) then
      raise exception 'La jornada ya tiene liquidacion verificada. Requiere conciliacion; no se modificaron sus movimientos.' using errcode='PT409';
    end if;
  end loop;
  if tg_op='DELETE' then return old; end if; return new;
end $$;
revoke all on function sync_private.guard_sealed_journey_write() from public,anon,authenticated;
create trigger guard_sealed_journey_write before insert or update or delete on public.visits for each row execute function sync_private.guard_sealed_journey_write();
create trigger guard_sealed_journey_write before insert or update or delete on public.sales for each row execute function sync_private.guard_sealed_journey_write();
create trigger guard_sealed_journey_write before insert or update or delete on public.sale_items for each row execute function sync_private.guard_sealed_journey_write();
create trigger guard_sealed_journey_write before insert or update or delete on public.payments for each row execute function sync_private.guard_sealed_journey_write();
create trigger guard_sealed_journey_write before insert or update or delete on public.change_headers for each row execute function sync_private.guard_sealed_journey_write();
create trigger guard_sealed_journey_write before insert or update or delete on public.change_items for each row execute function sync_private.guard_sealed_journey_write();
create trigger guard_sealed_journey_write before insert or update or delete on public.movements for each row execute function sync_private.guard_sealed_journey_write();
create trigger guard_sealed_journey_write before update or delete on public.seller_journeys for each row execute function sync_private.guard_sealed_journey_write();

-- Return the stored server proof on both first confirmation and lost-response replay.
do $patch$
declare definition text; needle text := $needle$return jsonb_build_object('id',closure.id,'updated_at',closure.updated_at,'reception_id',existing.id);$needle$;
begin
  definition:=pg_get_functiondef('public.confirm_route_liquidation(uuid,jsonb,jsonb,jsonb,timestamptz)'::regprocedure);
  if length(definition)-length(replace(definition,needle,''))<>2*length(needle) then
    raise exception 'Unexpected liquidation RPC definition; seal ACK patch aborted';
  end if;
  execute replace(definition,needle,$replacement$return jsonb_build_object('id',closure.id,'updated_at',closure.updated_at,
    'reception_id',existing.id,'server_seal',closure.daily_closure_snapshot->'serverSeal');$replacement$);
end $patch$;

notify pgrst,'reload schema';
commit;
