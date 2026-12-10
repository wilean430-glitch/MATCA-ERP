begin;
set local lock_timeout='3s';

-- Authoritative ledger, deliberately independent of warehouse stock and current_quantity.
-- Match rebuildReceivedInventory: per-product return frontier, first seller receipt,
-- and the legacy carga_id representation (the movement replaces the load entry).
create function sync_private.seller_stock_balance(p_seller uuid,p_product uuid,p_operator uuid)
returns numeric language plpgsql volatile security definer set search_path='' as $$
declare frontier timestamptz; first_receipt timestamptz; balance numeric;
begin
 if auth.uid() is null or sync_private.can_sell(p_operator,p_seller) is not true
  or not exists(select 1 from public.user_operator_memberships m join public.user_profiles u on u.user_id=m.user_id
    join public.operators o on o.id=m.operator_id where m.user_id=p_seller and m.operator_id=p_operator
    and m.active and u.is_active and u.deleted_at is null and o.active)
  or not exists(select 1 from public.products where id=p_product and owner_operator_id=p_operator) then
  raise exception 'Seller inventory permission required' using errcode='42501';
 end if;
 select max(r.inventory_closed_through_at) into frontier from public.route_receptions r
 join public.route_closures c on c.id=r.route_closure_id
 join public.route_reception_items i on i.route_reception_id=r.id
 where c.seller_id=p_seller and c.operator_id=p_operator and i.product_id=p_product and r.inventory_returned_at is not null;
 select min(received_at) into first_receipt from public.seller_loads where seller_id=p_seller and deleted_at is null and received_at is not null;
 select coalesce(sum(i.received_quantity),0) into balance from public.seller_load_items i
 join public.seller_loads l on l.id=i.seller_load_id
 where l.seller_id=p_seller and l.operator_id=p_operator and l.deleted_at is null and i.deleted_at is null
 and i.product_id=p_product and i.received_quantity>0 and l.received_at is not null
 and (frontier is null or l.received_at>frontier)
 and not exists(select 1 from public.movements m where m.seller_id=p_seller and m.product_id=p_product
  and m.quantity>0 and strpos(coalesce(m.notes,''),'carga_id='||l.id::text)>0);
 select balance+coalesce(sum(m.quantity),0) into balance from public.movements m
 where m.seller_id=p_seller and m.product_id=p_product
 and (frontier is null or m.created_at>frontier) and (first_receipt is null or m.created_at>=first_receipt);
 return balance;
end $$;
revoke all on function sync_private.seller_stock_balance(uuid,uuid,uuid) from public,anon;
grant execute on function sync_private.seller_stock_balance(uuid,uuid,uuid) to authenticated;

-- Runs before guard_visit_movement_insert: seller lock must precede the visit lock.
create function sync_private.guard_seller_stock_movement()
returns trigger language plpgsql security definer set search_path='' set lock_timeout='3s' as $$
declare op uuid; v public.visits%rowtype; prior public.movements%rowtype; available numeric; expected numeric; reference uuid;
begin
 -- Direct warehouse audits retain their existing identity/warehouse guards.
 -- Never let a seller row change its reason to escape ledger immutability.
 if (tg_op='INSERT' and new.reason='SALIDA_VENTA_DIRECTA')
  or (tg_op<>'INSERT' and old.reason='SALIDA_VENTA_DIRECTA') then
  if tg_op='DELETE' then return old; else return new; end if;
 end if;
 if tg_op<>'INSERT' then
  perform pg_advisory_xact_lock(hashtextextended(old.seller_id::text,471));
  if tg_op='UPDATE' and to_jsonb(new)=to_jsonb(old) then return new; end if;
  raise exception 'Seller ledger is immutable; use an audited adjustment' using errcode='23514';
 end if;
 if current_setting('transaction_isolation')<>'read committed' then
  raise exception 'Seller stock writes require READ COMMITTED; retry in a new transaction' using errcode='40001';
 end if;
 if new.seller_id is null then raise exception 'Seller required' using errcode='23514'; end if;
 perform pg_advisory_xact_lock(hashtextextended(new.seller_id::text,471));
 select owner_operator_id into op from public.products where id=new.product_id;
 if auth.uid() is null or op is null or sync_private.can_sell(op,new.seller_id) is not true then
  raise exception 'Seller inventory permission required' using errcode='42501';
 end if;
 select * into prior from public.movements where id=new.id;
 if found then
  if prior.seller_id is distinct from new.seller_id or prior.store_id is distinct from new.store_id
   or prior.visit_id is distinct from new.visit_id or prior.product_id is distinct from new.product_id
   or prior.quantity is distinct from new.quantity or prior.reason is distinct from new.reason
   or prior.created_at is distinct from new.created_at or prior.notes is distinct from new.notes then
   raise exception 'Movement identity was already consumed' using errcode='23514';
  end if;
  return new; -- Exact legacy ON CONFLICT replay; later original guards still apply.
 end if;
 if new.quantity is null or new.quantity=0 or new.quantity<>trunc(new.quantity)
  or new.quantity not between -2147483647 and 2147483647 then
  raise exception 'Integral nonzero seller quantity required' using errcode='23514';
 end if;
 if new.reason='AJUSTE_SALDO_VENDEDOR' then
  if sync_private.has_role(array['Administrador']) is not true or sync_private.can_supervise(op) is not true then
   raise exception 'Administrator adjustment required' using errcode='42501';
  end if;
  -- Normalize before this early guard's chronology check; the existing admin guard
  -- validates justification/membership and applies the same statement timestamp.
  new.created_at:=statement_timestamp();
 else
  select * into v from public.visits where id=new.visit_id;
  if not found or v.deleted_at is not null or v.seller_id is distinct from new.seller_id
   or v.store_id is distinct from new.store_id or v.operator_id is distinct from op then
   raise exception 'Movement must match seller visit/store/operator' using errcode='23514';
  end if;
  if new.created_at is null or new.created_at>clock_timestamp()+interval '5 minutes' then
   raise exception 'Movement chronology required' using errcode='23514';
  end if;
  if new.reason='SALIDA_VENTA_VENDEDOR' and new.quantity<0 then
   select sum(i.quantity) into expected from public.sale_items i join public.sales s on s.id=i.sale_id
    where s.visit_id=new.visit_id and s.seller_id=new.seller_id and s.store_id=new.store_id
    and s.deleted_at is null and s.superseded_by is null and s.status in ('capturada','confirmada','cobrada')
    and i.deleted_at is null and i.superseded_by is null and i.product_id=new.product_id;
   if expected is null or -new.quantity + coalesce((select sum(-m.quantity) from public.movements m
    where m.seller_id=new.seller_id and m.visit_id=new.visit_id and m.product_id=new.product_id and m.reason=new.reason),0)>expected then
    raise exception 'Sale movement must consume its exact active detail once' using errcode='23514';
   end if;
  elsif new.reason in ('ENTRADA_CAMBIO_VENDEDOR','SALIDA_CAMBIO_VENDEDOR') then
   reference:=substring(coalesce(new.notes,'') from 'cambio_id=([0-9a-fA-F-]{36})')::uuid;
   select sum(i.quantity) into expected from public.change_items i join public.change_headers h on h.id=i.change_id
    where h.id=reference and h.visit_id=new.visit_id and h.seller_id=new.seller_id and h.store_id=new.store_id
    and i.product_id=new.product_id
    and i.direction=case when new.quantity>0 then 'received' else 'delivered' end
    and (new.quantity<0 or h.change_type='CAMBIO_SABOR');
   if expected is null or abs(new.quantity) is distinct from expected
    or (new.reason='ENTRADA_CAMBIO_VENDEDOR') is distinct from (new.quantity>0)
    or exists(select 1 from public.movements m where m.seller_id=new.seller_id and m.product_id=new.product_id
      and m.reason=new.reason and strpos(coalesce(m.notes,''),'cambio_id='||reference::text)>0) then
    raise exception 'Change movement requires its exact authorized source' using errcode='23514';
   end if;
  else
   raise exception 'Unsupported seller stock source; use receipt/change/admin contracts' using errcode='23514';
  end if;
 end if;
 -- Backdated new movements must not disappear behind the ledger's opening/frontier.
 if (
  new.created_at<(select min(received_at) from public.seller_loads where seller_id=new.seller_id and deleted_at is null)
  or exists(select 1 from public.route_receptions r join public.route_closures c on c.id=r.route_closure_id
    join public.route_reception_items i on i.route_reception_id=r.id where c.seller_id=new.seller_id
    and c.operator_id=op and i.product_id=new.product_id and r.inventory_returned_at is not null
    and new.created_at<=r.inventory_closed_through_at)) then
  raise exception 'Historical stock requires manual reconciliation' using errcode='PT409';
 end if;
 available:=sync_private.seller_stock_balance(new.seller_id,new.product_id,op);
 if new.quantity<0 and available+new.quantity<0 then
  raise exception 'Insufficient seller stock' using errcode='23514';
 end if;
 return new;
end $$;
revoke all on function sync_private.guard_seller_stock_movement() from public,anon,authenticated;
create trigger a0_guard_seller_stock before insert or update or delete on public.movements
 for each row execute function sync_private.guard_seller_stock_movement();

-- Received physical sources are append-only. Receipt RPCs can fill unreceived
-- sources; delivery_review and return/current_quantity/status projections remain legal.
create function sync_private.guard_seller_stock_source()
returns trigger language plpgsql security invoker set search_path='' as $$
declare l public.seller_loads%rowtype; sid uuid;
begin
 if tg_table_name='seller_loads' then
  sid:=case when tg_op='DELETE' then old.seller_id else new.seller_id end;
  perform pg_advisory_xact_lock(hashtextextended(sid::text,471));
  if tg_op='INSERT' then
   if new.received_at is not null and current_user not in ('postgres','service_role') then
    raise exception 'Physical receipt requires receive_seller_load' using errcode='42501';
   end if;
   return new;
  end if;
  if old.received_at is not null and (tg_op='DELETE' or
    jsonb_build_array(old.id,old.seller_id,old.operator_id,old.received_at,old.deleted_at)
     is distinct from jsonb_build_array(new.id,new.seller_id,new.operator_id,new.received_at,new.deleted_at)) then
   raise exception 'Received load source is immutable' using errcode='23514';
  end if;
  if tg_op='UPDATE' and old.received_at is distinct from new.received_at and current_user not in ('postgres','service_role') then
   raise exception 'Physical receipt requires receive_seller_load' using errcode='42501';
  end if;
 else
  select * into l from public.seller_loads where id=case when tg_op='INSERT' then new.seller_load_id else old.seller_load_id end;
  perform pg_advisory_xact_lock(hashtextextended(l.seller_id::text,471));
  if l.received_at is not null and (tg_op in ('INSERT','DELETE') or
    jsonb_build_array(old.id,old.seller_load_id,old.product_id,old.received_quantity,old.expected_quantity,
      old.deleted_at,old.owner_operator_id,old.custodian_operator_id)
     is distinct from jsonb_build_array(new.id,new.seller_load_id,new.product_id,new.received_quantity,new.expected_quantity,
      new.deleted_at,new.owner_operator_id,new.custodian_operator_id)) then
   raise exception 'Received load detail is immutable' using errcode='23514';
  end if;
  if tg_op<>'DELETE' and current_user not in ('postgres','service_role') and coalesce(new.received_quantity,0)<>coalesce(case when tg_op='UPDATE' then old.received_quantity else 0 end,0) then
   raise exception 'Physical receipt requires receive_seller_load' using errcode='42501';
  end if;
 end if;
 if tg_op='DELETE' then return old; else return new; end if;
end $$;
revoke all on function sync_private.guard_seller_stock_source() from public,anon,authenticated;
create trigger a0_guard_seller_stock_source before insert or update or delete on public.seller_loads
 for each row execute function sync_private.guard_seller_stock_source();
create trigger a0_guard_seller_stock_source before insert or update or delete on public.seller_load_items
 for each row execute function sync_private.guard_seller_stock_source();

-- Freeze commercial sources once physical consumption is present, including legacy
-- movements. Drafts remain editable through the existing RPCs.
create function sync_private.guard_consumed_seller_source()
returns trigger language plpgsql security definer set search_path='' as $$
declare visit uuid; seller uuid; ref uuid; changed boolean; existing_item public.sale_items%rowtype;
begin
 if tg_table_name='sales' then
  visit:=old.visit_id; seller:=old.seller_id;
  changed:=tg_op='DELETE' or to_jsonb(old)-array['updated_at','sync_status','seller_flow_remission_printed_at','seller_flow_remission_hash','seller_flow_receipt_printed_at','seller_flow_receipt_print_channel','status']
   is distinct from to_jsonb(new)-array['updated_at','sync_status','seller_flow_remission_printed_at','seller_flow_remission_hash','seller_flow_receipt_printed_at','seller_flow_receipt_print_channel','status']
   or new.status not in ('capturada','confirmada','cobrada');
 elsif tg_table_name='sale_items' then
  -- The existing versioned RPC upserts unchanged detail while advancing status/proof.
  -- Permit only the exact live item here; ON CONFLICT's UPDATE is checked again below.
  if tg_op='INSERT' then
   select * into existing_item from public.sale_items where id=new.id;
   if found and existing_item.deleted_at is null and existing_item.superseded_by is null
    and new.sale_id is not distinct from existing_item.sale_id and new.product_id is not distinct from existing_item.product_id
    and new.quantity is not distinct from existing_item.quantity and new.unit_price is not distinct from existing_item.unit_price
    and coalesce(new.discount_amount,0) is not distinct from existing_item.discount_amount
    and new.subtotal is not distinct from existing_item.subtotal
    and (new.owner_operator_id is null or new.owner_operator_id=existing_item.owner_operator_id)
    and (new.custodian_operator_id is null or new.custodian_operator_id=existing_item.custodian_operator_id)
    and (new.commercial_agreement_id is null or new.commercial_agreement_id=existing_item.commercial_agreement_id)
    and new.deleted_at is null and new.superseded_by is null then return new; end if;
  end if;
  select s.visit_id,s.seller_id into visit,seller from public.sales s where s.id=case when tg_op='INSERT' then new.sale_id else old.sale_id end;
  changed:=tg_op<>'UPDATE' or to_jsonb(old)-'updated_at' is distinct from to_jsonb(new)-'updated_at';
 else
  if tg_table_name='change_headers' then
   ref:=old.id; visit:=old.visit_id; seller:=old.seller_id;
  else
   ref:=case when tg_op='INSERT' then new.change_id else old.change_id end;
   select h.visit_id,h.seller_id into visit,seller from public.change_headers h where h.id=ref;
  end if;
  changed:=tg_op<>'UPDATE' or to_jsonb(old)-array['updated_at','sync_status'] is distinct from to_jsonb(new)-array['updated_at','sync_status'];
 end if;
 perform pg_advisory_xact_lock(hashtextextended(seller::text,471));
 if changed and exists(select 1 from public.movements m where m.seller_id=seller and m.visit_id=visit
  and ((ref is null and m.reason='SALIDA_VENTA_VENDEDOR') or (ref is not null and strpos(coalesce(m.notes,''),'cambio_id='||ref::text)>0))) then
  raise exception 'Consumed seller source is immutable; reconcile with an audited correction' using errcode='23514';
 end if;
 if tg_op='DELETE' then return old; else return new; end if;
end $$;
revoke all on function sync_private.guard_consumed_seller_source() from public,anon,authenticated;
create trigger a0_guard_consumed_stock before update or delete on public.sales for each row execute function sync_private.guard_consumed_seller_source();
create trigger a0_guard_consumed_stock before insert or update or delete on public.sale_items for each row execute function sync_private.guard_consumed_seller_source();
create trigger a0_guard_consumed_stock before update or delete on public.change_headers for each row execute function sync_private.guard_consumed_seller_source();
create trigger a0_guard_consumed_stock before insert or update or delete on public.change_items for each row execute function sync_private.guard_consumed_seller_source();

create function public.commit_seller_sale_with_items(p_sale jsonb,p_items jsonb,p_movements jsonb,
 p_expected_version timestamptz default null,p_expected_items jsonb default null)
returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='3s' as $$
declare s public.sales%rowtype; v public.visits%rowtype; incoming_move public.movements%rowtype; prior public.movements%rowtype;
 x jsonb; result jsonb; exists_sale boolean;
begin
 if auth.uid() is null then raise exception 'Session required' using errcode='42501'; end if;
 if current_setting('transaction_isolation')<>'read committed' then
  raise exception 'Seller stock writes require READ COMMITTED; retry in a new transaction' using errcode='40001';
 end if;
 if jsonb_typeof(p_sale) is distinct from 'object' or jsonb_typeof(p_items) is distinct from 'array'
  or jsonb_typeof(p_movements) is distinct from 'array' then
  raise exception 'Complete seller sale packet required' using errcode='23514';
 end if;
 s:=jsonb_populate_record(null::public.sales,p_sale);
 -- Lock before any existing sale RPC obtains its visit/row locks.
 perform pg_advisory_xact_lock(hashtextextended(s.seller_id::text,471));
 select * into v from public.visits where id=s.visit_id;
 if not found or sync_private.can_sell(v.operator_id,s.seller_id) is not true then
  raise exception 'Seller permission required' using errcode='42501';
 end if;
 if v.seller_id is distinct from s.seller_id or v.store_id is distinct from s.store_id or v.deleted_at is not null
  or s.status is null or s.status not in ('capturada','confirmada','cobrada') then
  raise exception 'Active sale and matching seller visit required' using errcode='23514';
 end if;
 if jsonb_array_length(p_items) not between 1 and 500 or jsonb_array_length(p_movements) not between 1 and 500
  or exists(select 1 from jsonb_array_elements(p_movements) a where a->>'id' is null
   or (a->>'seller_id')::uuid is distinct from s.seller_id or (a->>'visit_id')::uuid is distinct from s.visit_id
   or (a->>'store_id')::uuid is distinct from s.store_id or a->>'reason' is distinct from 'SALIDA_VENTA_VENDEDOR'
   or a->>'quantity' is null or (a->>'quantity')::numeric not between -2147483647 and -1
   or (a->>'quantity')::numeric<>trunc((a->>'quantity')::numeric)
   or a->>'created_at' is null
   or not exists(select 1 from jsonb_array_elements(p_items) i where (i->>'product_id')::uuid=(a->>'product_id')::uuid
     ))
  or exists(select 1 from jsonb_array_elements(p_movements) a group by (a->>'id')::uuid having count(*)>1)
  or exists(select 1 from jsonb_array_elements(p_items) i where (i->>'quantity')::numeric is distinct from
    (select sum(-(a->>'quantity')::numeric) from jsonb_array_elements(p_movements) a where a->>'product_id'=i->>'product_id')) then
  raise exception 'Stock packet must match every sale item exactly' using errcode='23514';
 end if;
 -- Preserve can_sell authorization; validate active target membership/profile and ownership on replay.
 perform sync_private.seller_stock_balance(s.seller_id,(a->>'product_id')::uuid,v.operator_id)
  from jsonb_array_elements(p_items) a;
 -- Existing immutable IDs are the only acceptable historical consumption evidence.
 for x in select value from jsonb_array_elements(p_movements) loop
  incoming_move:=jsonb_populate_record(null::public.movements,x);
  select * into prior from public.movements where id=incoming_move.id;
  if found and (prior.seller_id is distinct from incoming_move.seller_id or prior.visit_id is distinct from incoming_move.visit_id
   or prior.store_id is distinct from incoming_move.store_id or prior.product_id is distinct from incoming_move.product_id
   or prior.quantity is distinct from incoming_move.quantity or prior.reason is distinct from incoming_move.reason
   or prior.created_at is distinct from incoming_move.created_at or prior.notes is distinct from incoming_move.notes) then
   raise exception 'Movement replay differs from immutable evidence' using errcode='23514';
  end if;
 end loop;
 if exists(select 1 from public.movements ledger where ledger.seller_id=s.seller_id and ledger.visit_id=s.visit_id
  and ledger.reason='SALIDA_VENTA_VENDEDOR' and not exists(select 1 from jsonb_array_elements(p_movements) a where (a->>'id')::uuid=ledger.id)) then
  raise exception 'Different movement identities already consumed this sale' using errcode='23514';
 end if;
 select exists(select 1 from public.sales where id=s.id) into exists_sale;
 if p_expected_version is null or not exists_sale then
  -- create's existing-content branch validates exact money/detail before any version check.
  result:=public.create_sale_with_items(p_sale,p_items);
 else
  result:=public.update_sale_with_items(p_sale,p_items,p_expected_version,p_expected_items);
 end if;
 if (result->>'id')::uuid is distinct from s.id then
  raise exception 'Sale alias requires identity reconciliation before stock commitment' using errcode='23514';
 end if;
 for x in select value from jsonb_array_elements(p_movements) order by value->>'product_id' loop
  incoming_move:=jsonb_populate_record(null::public.movements,x);
  if not exists(select 1 from public.movements where id=incoming_move.id) then
   insert into public.movements(id,seller_id,visit_id,store_id,product_id,quantity,reason,created_at,notes)
   values(incoming_move.id,incoming_move.seller_id,incoming_move.visit_id,incoming_move.store_id,incoming_move.product_id,incoming_move.quantity,incoming_move.reason,incoming_move.created_at,incoming_move.notes);
  end if;
 end loop;
 return result||jsonb_build_object('movement_ids',(select jsonb_agg(jsonb_build_object('id',ledger.id,'created_at',ledger.created_at) order by ledger.id)
  from public.movements ledger where ledger.id in(select (a->>'id')::uuid from jsonb_array_elements(p_movements) a)));
end $$;
revoke all on function public.commit_seller_sale_with_items(jsonb,jsonb,jsonb,timestamptz,jsonb) from public,anon;
grant execute on function public.commit_seller_sale_with_items(jsonb,jsonb,jsonb,timestamptz,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
