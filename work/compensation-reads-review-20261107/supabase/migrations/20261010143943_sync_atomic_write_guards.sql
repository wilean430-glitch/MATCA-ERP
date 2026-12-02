begin;
-- Keep the existing invoker permissions; the wrappers restore the transaction flag on success and failure.
alter function public.create_sale_with_items(jsonb,jsonb) set schema sync_private;
alter function public.update_sale_with_items(jsonb,jsonb,timestamptz,jsonb) set schema sync_private;
revoke all on function sync_private.create_sale_with_items(jsonb,jsonb),sync_private.update_sale_with_items(jsonb,jsonb,timestamptz,jsonb) from public,anon;
grant execute on function sync_private.create_sale_with_items(jsonb,jsonb),sync_private.update_sale_with_items(jsonb,jsonb,timestamptz,jsonb) to authenticated;
create function public.create_sale_with_items(p_sale jsonb,p_items jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare previous_flag text:=current_setting('matca.atomic_sale_write',true); result jsonb;
begin
  perform set_config('matca.atomic_sale_write','on',true);
  result:=sync_private.create_sale_with_items(p_sale,p_items);
  perform set_config('matca.atomic_sale_write',coalesce(previous_flag,''),true);
  return result;
exception when others then
  perform set_config('matca.atomic_sale_write',coalesce(previous_flag,''),true);
  raise;
end; $$;
create function public.update_sale_with_items(p_sale jsonb,p_items jsonb,p_expected_version timestamptz,p_expected_items jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare previous_flag text:=current_setting('matca.atomic_sale_write',true); result jsonb;
begin
  perform set_config('matca.atomic_sale_write','on',true);
  result:=sync_private.update_sale_with_items(p_sale,p_items,p_expected_version,p_expected_items);
  perform set_config('matca.atomic_sale_write',coalesce(previous_flag,''),true);
  return result;
exception when others then
  perform set_config('matca.atomic_sale_write',coalesce(previous_flag,''),true);
  raise;
end; $$;
revoke all on function public.create_sale_with_items(jsonb,jsonb),public.update_sale_with_items(jsonb,jsonb,timestamptz,jsonb) from public,anon;
grant execute on function public.create_sale_with_items(jsonb,jsonb),public.update_sale_with_items(jsonb,jsonb,timestamptz,jsonb) to authenticated;
create function sync_private.guard_sale_packet()
returns trigger language plpgsql security invoker set search_path='' as $$
declare proof_fields text[]:=array['updated_at','seller_flow_remission_printed_at','seller_flow_remission_hash',
  'seller_flow_receipt_printed_at','seller_flow_receipt_print_channel'];
begin
  if current_user not in ('authenticated','anon') or current_setting('matca.atomic_sale_write',true)='on' then
    if tg_op='DELETE' then return old; else return new; end if;
  end if;
  if tg_table_name='sales' and tg_op='UPDATE' then
  if to_jsonb(new)-proof_fields=to_jsonb(old)-proof_fields
    and (old.seller_flow_remission_printed_at is null or new.seller_flow_remission_printed_at is not distinct from old.seller_flow_remission_printed_at)
    and (old.seller_flow_receipt_printed_at is null or new.seller_flow_receipt_printed_at is not distinct from old.seller_flow_receipt_printed_at)
    and (old.seller_flow_remission_hash is null or new.seller_flow_remission_hash is not distinct from old.seller_flow_remission_hash)
    and (old.seller_flow_receipt_print_channel is null or new.seller_flow_receipt_print_channel is not distinct from old.seller_flow_receipt_print_channel) then
    return new;
  end if;
  end if;
  raise exception 'Actualiza MATCA para sincronizar la venta completa. Tus pendientes siguen guardados.' using errcode='42501';
end; $$;
create trigger sync_sale_packet_guard before insert or update or delete on public.sales for each row execute function sync_private.guard_sale_packet();
create trigger sync_sale_item_packet_guard before insert or update or delete on public.sale_items for each row execute function sync_private.guard_sale_packet();
revoke all on function sync_private.guard_sale_packet() from public,anon,authenticated;

create function sync_private.guard_load_receipt()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if new.id is distinct from old.id or new.seller_id is distinct from old.seller_id
    or new.operator_id is distinct from old.operator_id or new.load_plan_id is distinct from old.load_plan_id
    or new.route_plan_id is distinct from old.route_plan_id then
    raise exception 'Assigned load identity cannot change' using errcode='23514';
  end if;
  if old.status in ('cerrada','cancelada') and new.status is distinct from old.status then
    raise exception 'Closed or cancelled load cannot reopen' using errcode='23514';
  end if;
  if current_user in ('authenticated','anon') and old.received_at is distinct from new.received_at then
    raise exception 'Inventory reception requires receive_seller_load' using errcode='42501';
  end if;
  return new;
end; $$;
create trigger sync_load_receipt_guard before update on public.seller_loads for each row execute function sync_private.guard_load_receipt();
create function sync_private.guard_inventory_ledger()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if current_user in ('authenticated','anon') and (tg_op in ('UPDATE','DELETE')
    or (tg_op='INSERT' and new.reference_type='operator_inventory_transfer')) then
    raise exception 'Confirmed ledger cannot be rewritten; transfers require their atomic RPC' using errcode='42501';
  end if;
  if tg_op='DELETE' then return old; else return new; end if;
end; $$;
create trigger sync_inventory_ledger_guard before insert or update or delete on public.operator_inventory_movements
  for each row execute function sync_private.guard_inventory_ledger();
revoke all on function sync_private.guard_load_receipt(),sync_private.guard_inventory_ledger() from public,anon,authenticated;
create function sync_private.guard_production_packet()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if current_user in ('authenticated','anon') then
    raise exception 'Actualiza MATCA para guardar la produccion o transferencia completa. Tus pendientes siguen guardados.' using errcode='42501';
  end if;
  if tg_op='DELETE' then return old; else return new; end if;
end; $$;
create trigger sync_smart_production_packet_guard before insert or update or delete on public.smart_production_orders
  for each row execute function sync_private.guard_production_packet();
create trigger sync_smart_production_item_packet_guard before insert or update or delete on public.smart_production_order_items
  for each row execute function sync_private.guard_production_packet();
create trigger sync_transfer_packet_guard before insert or update or delete on public.operator_inventory_transfers
  for each row execute function sync_private.guard_production_packet();
revoke all on function sync_private.guard_production_packet() from public,anon,authenticated;
notify pgrst,'reload schema';
commit;
