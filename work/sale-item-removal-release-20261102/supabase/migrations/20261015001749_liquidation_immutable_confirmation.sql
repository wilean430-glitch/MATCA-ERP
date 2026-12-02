begin;

create unique index if not exists route_closures_one_live_journey
  on public.route_closures(journey_id) where journey_id is not null and deleted_at is null;
create unique index if not exists route_closures_one_live_execution
  on public.route_closures(route_execution_id) where route_execution_id is not null and deleted_at is null;

create or replace function sync_private.guard_liquidation_business_identity()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if tg_op='DELETE' then
    if old.daily_closure_status='closed' then
      raise exception 'Una liquidacion confirmada no puede eliminarse' using errcode='23514';
    end if;
    return old;
  end if;
  if new.journey_id is not null and not exists(select 1 from public.seller_journeys j
    where j.id=new.journey_id and j.seller_id=new.seller_id and j.operator_id=new.operator_id and j.deleted_at is null) then
    raise exception 'La jornada no corresponde al vendedor y operador del cierre' using errcode='23514';
  end if;
  if new.daily_closure_status='closed' and new.daily_closure_snapshot->'identity' is not null
    and ((new.daily_closure_snapshot->'identity'->>'closureId')::uuid is distinct from new.id
      or (new.daily_closure_snapshot->'identity'->>'routeId')::uuid is distinct from new.route_id
      or (new.daily_closure_snapshot->'identity'->>'sellerId')::uuid is distinct from new.seller_id
      or (new.daily_closure_snapshot->'identity'->>'routeExecutionId')::uuid is distinct from new.route_execution_id) then
    raise exception 'El resumen no corresponde a la identidad del cierre' using errcode='23514';
  end if;
  return new;
end;
$$;
revoke all on function sync_private.guard_liquidation_business_identity() from public,anon,authenticated;
drop trigger if exists guard_liquidation_business_identity on public.route_closures;
create trigger guard_liquidation_business_identity before insert or update or delete on public.route_closures
for each row execute function sync_private.guard_liquidation_business_identity();

create or replace function sync_private.guard_liquidation_receipt_integrity()
returns trigger language plpgsql security invoker set search_path='' as $$
declare
  before_row jsonb; after_row jsonb; row_data jsonb; closure_id uuid; financial_status text;
begin
  if tg_op<>'INSERT' then before_row:=to_jsonb(old); end if;
  if tg_op<>'DELETE' then after_row:=to_jsonb(new); end if;
  -- Inventory-return markers are written only by the existing privileged return transaction.
  if tg_table_name='route_receptions' and tg_op='UPDATE' and current_user in ('postgres','service_role')
    and before_row->>'inventory_returned_at' is null and after_row->>'inventory_returned_at' is not null
    and after_row->>'inventory_closed_through_at' is not null
    and before_row-array['inventory_returned_at','inventory_closed_through_at','updated_at']
      =after_row-array['inventory_returned_at','inventory_closed_through_at','updated_at'] then
    return new;
  end if;
  for row_data in select value from jsonb_array_elements(jsonb_build_array(before_row,after_row)) where value<>'null'::jsonb loop
    if tg_table_name='route_reception_items' then
      select r.route_closure_id into closure_id from public.route_receptions r where r.id=(row_data->>'route_reception_id')::uuid;
    else closure_id:=(row_data->>'route_closure_id')::uuid;
    end if;
    if closure_id is null then raise exception 'Falta el cierre del comprobante' using errcode='23514'; end if;
    select c.daily_closure_status into financial_status from public.route_closures c where c.id=closure_id for update;
    if not found then raise exception 'El cierre no esta disponible para este usuario' using errcode='42501'; end if;
    if financial_status='closed' then
      raise exception 'El comprobante y los productos de una liquidacion confirmada son inmutables' using errcode='23514';
    end if;
  end loop;
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function sync_private.guard_liquidation_receipt_integrity() from public,anon,authenticated;
drop trigger if exists guard_liquidation_receipt_integrity on public.route_closure_items;
create trigger guard_liquidation_receipt_integrity before insert or update or delete on public.route_closure_items
for each row execute function sync_private.guard_liquidation_receipt_integrity();
drop trigger if exists guard_liquidation_receipt_integrity on public.route_receptions;
create trigger guard_liquidation_receipt_integrity before insert or update or delete on public.route_receptions
for each row execute function sync_private.guard_liquidation_receipt_integrity();
drop trigger if exists guard_liquidation_receipt_integrity on public.route_reception_items;
create trigger guard_liquidation_receipt_integrity before insert or update or delete on public.route_reception_items
for each row execute function sync_private.guard_liquidation_receipt_integrity();

notify pgrst,'reload schema';
commit;
