begin;
set local lock_timeout='3s';
set local statement_timeout='30s';

-- Warehouse audits have no seller-stock owner. Preserve that distinction.
alter table public.movements alter column seller_id drop not null;
alter table public.movements add constraint movements_seller_or_direct_warehouse
  check(seller_id is not null or reason is not distinct from 'SALIDA_VENTA_DIRECTA');

create function sync_private.valid_direct_sale_movement(m public.movements,v public.visits)
returns boolean language sql stable security invoker set search_path='' as $$
  select m.reason='SALIDA_VENTA_DIRECTA' and m.seller_id is null and v.route_id is null
    and m.visit_id=v.id and m.store_id=v.store_id and m.quantity between -99999999.99 and -0.01
    and exists(select 1 from public.warehouse_movements w where w.id=m.id
      and w.product_id=m.product_id and w.delta=m.quantity and w.reason='SALIDA_VENTA_DIRECTA'
      and w.operator_id=v.operator_id and w.actor_user_id=v.seller_id)
$$;
revoke all on function sync_private.valid_direct_sale_movement(public.movements,public.visits) from public,anon;
grant execute on function sync_private.valid_direct_sale_movement(public.movements,public.visits) to authenticated;

create function sync_private.guard_direct_sale_audit()
returns trigger language plpgsql security invoker set search_path='' set lock_timeout='3s' as $$
declare v public.visits%rowtype;
begin
  if tg_op='UPDATE' and old.reason='SALIDA_VENTA_DIRECTA' and to_jsonb(new) is distinct from to_jsonb(old) then
    raise exception 'La auditoria de almacen es inmutable.' using errcode='23514';
  end if;
  if new.reason is distinct from 'SALIDA_VENTA_DIRECTA' then return new; end if;
  select * into v from public.visits where id=new.visit_id for update;
  if auth.uid() is null or not found or not sync_private.can_sell(v.operator_id,v.seller_id)
    or not sync_private.can_supervise(v.operator_id) then
    raise exception 'No permission for this direct warehouse sale' using errcode='42501';
  end if;
  if sync_private.valid_direct_sale_movement(new,v) is not true then
    raise exception 'La auditoria no coincide con la salida de almacen confirmada.' using errcode='23514';
  end if;
  return new;
end $$;
revoke all on function sync_private.guard_direct_sale_audit() from public,anon,authenticated;
create trigger guard_direct_sale_audit before insert or update on public.movements
  for each row execute function sync_private.guard_direct_sale_audit();

create policy sync_direct_sale_audit_insert on public.movements for insert to authenticated
  with check(exists(select 1 from public.visits v where v.id=movements.visit_id
    and sync_private.can_sell(v.operator_id,v.seller_id) and sync_private.can_supervise(v.operator_id)
    and sync_private.valid_direct_sale_movement(movements,v)));
create policy sync_direct_sale_audit_read on public.movements for select to authenticated
  using(reason='SALIDA_VENTA_DIRECTA' and exists(select 1 from public.visits v where v.id=movements.visit_id
    and sync_private.can_read_user(v.seller_id)));

-- Retain every financial check and the original route-stock validator.
do $$
declare definition text; needle text; replacement text;
begin
  definition:=pg_get_functiondef('sync_private.validate_visit_completion(public.visits,jsonb)'::regprocedure);
  needle:='and m.seller_id=v.seller_id and m.store_id=v.store_id)) then';
  if position(needle in definition)=0 then raise exception 'Unexpected completion identity validator'; end if;
  definition:=replace(definition,needle,'and (m.seller_id=v.seller_id or sync_private.valid_direct_sale_movement(m,v)) and m.store_id=v.store_id)) then');
  needle:='  if exists(select 1 from public.movements m where m.visit_id=v.id and m.reason=''SALIDA_VENTA_VENDEDOR''';
  if position(needle in definition)=0 then raise exception 'Unexpected completion stock validator'; end if;
  replacement:=$direct$
  if exists(select 1 from public.movements m where m.visit_id=v.id and m.reason='SALIDA_VENTA_DIRECTA') then
    if v.route_id is not null
      or exists(select 1 from public.movements m where m.visit_id=v.id and m.reason='SALIDA_VENTA_VENDEDOR')
      or exists(select 1 from public.movements m where m.visit_id=v.id and m.reason='SALIDA_VENTA_DIRECTA'
        and sync_private.valid_direct_sale_movement(m,v) is not true)
      or exists(select 1 from
        (select i.product_id,sum(i.quantity) quantity from public.sale_items i where i.sale_id=sale.id
          and i.deleted_at is null and i.superseded_by is null group by i.product_id) expected
        full join
        (select m.product_id,sum(-m.quantity) quantity from public.movements m where m.visit_id=v.id
          and m.reason='SALIDA_VENTA_DIRECTA' group by m.product_id) actual using(product_id)
        where expected.quantity is distinct from actual.quantity) then
      raise exception 'Direct sale warehouse audits do not match the complete sale' using errcode='23514';
    end if;
    return;
  end if;
$direct$;
  definition:=replace(definition,needle,replacement||needle);
  execute definition;
end $$;
notify pgrst,'reload schema';
commit;
