begin;
set local lock_timeout = '3s';
set local statement_timeout = '30s';

alter table public.visits
  add column domain_state text,
  add column final_outcome text,
  add column no_sale_reason text,
  add column tendero_ausente_reason text,
  add column closed_store_photo_id text,
  add column attempts jsonb not null default '[]'::jsonb;

-- Retain the existing operator/seller policies from sync_profile_permissions.
alter table public.visits enable row level security;

alter table public.visits drop constraint if exists visits_status_check;
alter table public.visits add constraint visits_status_check check (status in
  ('pendiente','en_curso','cerrada','cancelada','synced','conflict','reenviada_al_final','completada'));

-- Nullable additions deliberately leave existing financial records untouched.
alter table public.payments
  add column seller_payment_method text,
  add column seller_cash_received numeric(12,2),
  add column seller_cash_change numeric(12,2),
  add constraint payments_seller_method_check check (seller_payment_method is null or
    seller_payment_method in ('EFECTIVO','TRANSFERENCIA','TARJETA','PAGO_MIXTO','CREDITO','PAGO_PARCIAL')),
  add constraint payments_seller_received_check check (seller_cash_received is null or
    seller_cash_received between 0 and 9999999999.99),
  add constraint payments_seller_change_check check (seller_cash_change is null or
    seller_cash_change between 0 and 9999999999.99),
  add constraint payments_seller_cash_balance_check check (
    seller_payment_method is distinct from 'EFECTIVO' or seller_cash_received is null or
    seller_cash_change is null or
    (amount is not null and seller_cash_received >= amount and
      seller_cash_received - seller_cash_change = amount));

create index payments_sync_visit on public.payments(visit_id) where deleted_at is null;
create index movements_sync_visit on public.movements(visit_id,reason);

create function sync_private.valid_visit_attempts(p_attempts jsonb,p_visit_id uuid)
returns boolean language plpgsql immutable security invoker set search_path = '' as $$
declare a jsonb; n bigint; started timestamptz; finished timestamptz;
begin
  if jsonb_typeof(p_attempts) is distinct from 'array' then return false; end if;
  if jsonb_array_length(p_attempts) > 2 then return false; end if;
  for a,n in select value,ordinality from jsonb_array_elements(p_attempts) with ordinality loop
    if jsonb_typeof(a) is distinct from 'object'
      or jsonb_typeof(a->'id') is distinct from 'string' or coalesce(a->>'id','') = ''
      or jsonb_typeof(a->'visitId') is distinct from 'string' or coalesce(a->>'visitId','') = ''
      or a->'attemptNumber' is distinct from to_jsonb(n)
      or jsonb_typeof(a->'startedAt') is distinct from 'string' then return false; end if;
    if (a->>'visitId')::uuid is distinct from p_visit_id then return false; end if;
    started := (a->>'startedAt')::timestamptz;
    finished := (a->>'finishedAt')::timestamptz;
    if started is null or not isfinite(started) or
      (finished is not null and (not isfinite(finished) or finished < started)) then return false; end if;
    if exists(select 1 from jsonb_each(a) e where
      (e.key in ('finishedAt','reason','closedStorePhotoId') and jsonb_typeof(e.value) not in ('string','null')) or
      (e.key in ('arrivalLocation','departureLocation') and jsonb_typeof(e.value) not in ('object','null'))) then
      return false;
    end if;
  end loop;
  return not exists(select 1 from jsonb_array_elements(p_attempts) x group by x->>'id' having count(*)>1);
exception when invalid_datetime_format or datetime_field_overflow or invalid_text_representation then return false;
end $$;
revoke all on function sync_private.valid_visit_attempts(jsonb,uuid) from public,anon;
grant execute on function sync_private.valid_visit_attempts(jsonb,uuid) to authenticated;

alter table public.visits
  add constraint visits_domain_state_check check (domain_state is null or
    domain_state in ('PENDIENTE','EN_PRIMER_INTENTO','REENVIADA_AL_FINAL','EN_SEGUNDO_INTENTO','FINALIZADA')),
  add constraint visits_final_outcome_check check (final_outcome is null or
    final_outcome in ('VENTA_REALIZADA','SIN_VENTA','TIENDA_CERRADA','NO_ESTABA_TENDERO')),
  add constraint visits_attempts_check check (sync_private.valid_visit_attempts(attempts,id));

create function sync_private.validate_visit_completion(v public.visits, movement_ids jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
declare sale public.sales%rowtype; sale_count bigint; gross numeric; discounts numeric;
  item_count bigint; paid numeric; payment_count bigint;
begin
  if movement_ids is not null then
    if jsonb_typeof(movement_ids) is distinct from 'array' then
      raise exception 'Completion movement ids must be an array' using errcode='23514';
    end if;
    if exists(select 1 from jsonb_array_elements(movement_ids) x where jsonb_typeof(x)<>'string')
      or exists(select 1 from jsonb_array_elements_text(movement_ids) x group by x having count(*)>1) then
      raise exception 'Invalid or duplicate completion movement ids' using errcode='23514';
    end if;
    begin
      if exists(select 1 from jsonb_array_elements_text(movement_ids) x group by x::uuid having count(*)>1) then
        raise exception 'Duplicate completion movement ids' using errcode='23514';
      end if;
      if exists(select 1 from jsonb_array_elements_text(movement_ids) x where not exists(
        select 1 from public.movements m where m.id=x::uuid and m.visit_id=v.id
          and m.seller_id=v.seller_id and m.store_id=v.store_id)) then
        raise exception 'Completion movement is missing or belongs to another visit' using errcode='23514';
      end if;
    exception when invalid_text_representation then
      raise exception 'Completion movement id must be a UUID' using errcode='23514';
    end;
  end if;
  if v.final_outcome is distinct from 'VENTA_REALIZADA' then return; end if;
  -- The caller holds the visit lock, as do the existing atomic sale write RPCs.
  select count(*) into sale_count from public.sales s where s.visit_id=v.id
    and s.deleted_at is null and s.superseded_by is null;
  if sale_count<>1 then raise exception 'Completed visit requires one active sale' using errcode='23514'; end if;
  select * into sale from public.sales s where s.visit_id=v.id
    and s.deleted_at is null and s.superseded_by is null;
  if sale.seller_id is distinct from v.seller_id or sale.store_id is distinct from v.store_id
    or (sale.seller_operator_id is not null and sale.seller_operator_id is distinct from v.operator_id)
    or sale.status is null or sale.status not in ('capturada','confirmada','cobrada')
    or sale.sale_type is null or sale.sale_type not in ('contado','credito')
    or sale.subtotal is null or sale.subtotal not between 0 and 9999999999.99
    or sale.discount_total is null or sale.discount_total not between 0 and sale.subtotal
    or sale.total is null or sale.total not between 0 and 9999999999.99
    or sale.total is distinct from sale.subtotal-sale.discount_total then
    raise exception 'Completed visit sale identity, status or totals are invalid' using errcode='23514';
  end if;
  select count(*),sum(i.quantity*i.unit_price),sum(coalesce(i.discount_amount,0))
    into item_count,gross,discounts from public.sale_items i where i.sale_id=sale.id
      and i.deleted_at is null and i.superseded_by is null;
  if item_count not between 1 and 500 or sale.subtotal is distinct from gross or sale.discount_total<discounts
    or exists(select 1 from public.sale_items i where i.sale_id=sale.id and i.deleted_at is null and i.superseded_by is null
      and (i.product_id is null or i.quantity is null or i.quantity<=0 or i.unit_price is null
        or i.unit_price not between 0 and 9999999999.99
        or coalesce(i.discount_amount,0) not between 0 and i.quantity*i.unit_price
        or i.subtotal is null or i.subtotal is distinct from i.quantity*i.unit_price-coalesce(i.discount_amount,0)))
    or exists(select 1 from public.sale_items i where i.sale_id=sale.id and i.deleted_at is null and i.superseded_by is null
      group by i.product_id having count(*)>1) then
    raise exception 'Completed visit requires complete valid sale items' using errcode='23514';
  end if;
  if exists(select 1 from public.payments p where p.visit_id=v.id and p.deleted_at is null
    and coalesce(lower(p.status),'') not in ('cancelado','cancelada','anulado','anulada','anulado_por_admin')
    and (p.seller_id is distinct from v.seller_id or p.store_id is distinct from v.store_id
      or p.status not in ('capturado','registrado','confirmado') or p.status is null
      or p.amount is null or p.amount not between 0 and 9999999999.99 or p.paid_at is null)) then
    raise exception 'Completed visit payment identity, status or amounts are invalid' using errcode='23514';
  end if;
  select count(*),coalesce(sum(p.amount),0) into payment_count,paid from public.payments p
    where p.visit_id=v.id and p.deleted_at is null and p.status in ('capturado','registrado','confirmado')
      and p.seller_id=v.seller_id and p.store_id=v.store_id;
  if paid>sale.total or (sale.sale_type='contado' and (payment_count=0 or paid is distinct from sale.total)) then
    raise exception 'Completed cash sale requires confirmed payments matching its total' using errcode='23514';
  end if;
  if exists(select 1 from public.movements m where m.visit_id=v.id and m.reason='SALIDA_VENTA_VENDEDOR'
    and (m.seller_id is distinct from v.seller_id or m.store_id is distinct from v.store_id
      or m.product_id is null or m.quantity is null or m.quantity not between -99999999.99 and -0.01))
    or exists(
      select 1 from
        (select i.product_id,sum(i.quantity) quantity from public.sale_items i
          where i.sale_id=sale.id and i.deleted_at is null and i.superseded_by is null group by i.product_id) expected
        full join
        (select m.product_id,sum(-m.quantity) quantity from public.movements m
          where m.visit_id=v.id and m.reason='SALIDA_VENTA_VENDEDOR'
            and m.seller_id=v.seller_id and m.store_id=v.store_id group by m.product_id) actual using(product_id)
      where expected.quantity is distinct from actual.quantity) then
    raise exception 'Completed visit sale movements do not match product quantities' using errcode='23514';
  end if;
end $$;
revoke all on function sync_private.validate_visit_completion(public.visits,jsonb) from public,anon;
grant execute on function sync_private.validate_visit_completion(public.visits,jsonb) to authenticated;

create function sync_private.guard_visit_operational_write()
returns trigger language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
begin
  if tg_op='UPDATE' then
    if new.id is distinct from old.id or new.seller_id is distinct from old.seller_id
      or new.store_id is distinct from old.store_id or new.operator_id is distinct from old.operator_id then
      raise exception 'Visit identity is immutable' using errcode='23514';
    end if;
    if (old.status='cancelada' and (new.status is distinct from old.status or new.domain_state is distinct from old.domain_state))
      or ((old.domain_state='FINALIZADA' or old.status in ('cerrada','completada','closed','completed','FINALIZADA'))
        and (not coalesce(new.status in ('cerrada','completada'),false)
          or (new.domain_state is distinct from old.domain_state and new.domain_state is distinct from 'FINALIZADA')))
      or (old.final_outcome is not null and new.final_outcome is distinct from old.final_outcome) then
      raise exception 'Terminal visit cannot reopen or reverse outcome' using errcode='23514';
    end if;
  end if;
  if (new.domain_state is not null and new.domain_state is distinct from case
        when new.status='pendiente' then 'PENDIENTE'
        when new.status='reenviada_al_final' then 'REENVIADA_AL_FINAL'
        when new.status in ('cerrada','completada') then 'FINALIZADA'
        when new.status='en_curso' and new.domain_state in ('EN_PRIMER_INTENTO','EN_SEGUNDO_INTENTO') then new.domain_state
        else null end)
    or (new.final_outcome is not null and (new.domain_state is distinct from 'FINALIZADA'
      or not coalesce(new.status in ('cerrada','completada'),false))) then
    raise exception 'Visit state and outcome disagree' using errcode='23514';
  end if;
  if new.final_outcome='VENTA_REALIZADA' then
    perform sync_private.validate_visit_completion(new,null);
  end if;
  return new;
end $$;
revoke all on function sync_private.guard_visit_operational_write() from public,anon;
grant execute on function sync_private.guard_visit_operational_write() to authenticated;
-- Run after existing operator/default triggers so their final identity is checked too.
create trigger zz_guard_visit_operational_write before insert or update on public.visits
  for each row execute function sync_private.guard_visit_operational_write();

create function sync_private.guard_visit_child_insert()
returns trigger language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare parent public.visits%rowtype; credit public.sales%rowtype; sale_count bigint; collected numeric;
begin
  if new.visit_id is null then return new; end if;
  -- Serialize child creation against both direct UPDATE and sync_visit completion.
  select * into parent from public.visits where id=new.visit_id for update;
  if not found then raise exception 'Referenced visit is missing or inaccessible' using errcode='23514'; end if;
  if parent.domain_state='FINALIZADA' then
    if tg_table_name<>'payments' then
      raise exception 'Finalized visit cannot receive new movements' using errcode='23514';
    end if;
    -- Credit collections may follow the visit; neither sale totals nor sold stock change.
    select count(*) into sale_count from public.sales s where s.visit_id=parent.id
      and s.deleted_at is null and s.superseded_by is null;
    select * into credit from public.sales s where s.visit_id=parent.id
      and s.deleted_at is null and s.superseded_by is null;
    if sale_count<>1 or credit.sale_type is distinct from 'credito'
      or credit.status is null or credit.status not in ('capturada','confirmada','cobrada')
      or credit.seller_id is distinct from parent.seller_id or credit.store_id is distinct from parent.store_id
      or (credit.seller_operator_id is not null and credit.seller_operator_id is distinct from parent.operator_id)
      or credit.subtotal is null or credit.subtotal not between 0 and 9999999999.99
      or credit.discount_total is null or credit.discount_total not between 0 and credit.subtotal
      or credit.total is null or credit.total not between 0.01 and 9999999999.99
      or credit.total is distinct from credit.subtotal-credit.discount_total
      or new.seller_id is distinct from parent.seller_id or new.store_id is distinct from parent.store_id
      or new.amount is null or new.amount not between 0.01 and 9999999999.99
      or new.deleted_at is not null or new.status is null or new.status not in ('capturado','registrado','confirmado')
      or new.paid_at is null then
      raise exception 'Finalized visit only accepts valid collections for its active credit sale' using errcode='23514';
    end if;
    if exists(select 1 from public.payments p where p.visit_id=parent.id and p.deleted_at is null
      and coalesce(lower(p.status),'') not in ('cancelado','cancelada','anulado','anulada','anulado_por_admin')
      and (p.seller_id is distinct from parent.seller_id or p.store_id is distinct from parent.store_id
        or p.status is null or p.status not in ('capturado','registrado','confirmado')
        or p.amount is null or p.amount not between 0 and 9999999999.99 or p.paid_at is null)) then
      raise exception 'Existing credit payments require reconciliation' using errcode='23514';
    end if;
    select coalesce(sum(p.amount),0) into collected from public.payments p where p.visit_id=parent.id
      and p.deleted_at is null and p.status in ('capturado','registrado','confirmado')
      and p.seller_id=parent.seller_id and p.store_id=parent.store_id;
    if collected+new.amount>credit.total then
      raise exception 'Credit collection exceeds the remaining sale balance' using errcode='23514';
    end if;
  end if;
  return new;
end $$;
revoke all on function sync_private.guard_visit_child_insert() from public,anon;
grant execute on function sync_private.guard_visit_child_insert() to authenticated;
create trigger guard_visit_payment_insert before insert on public.payments
  for each row execute function sync_private.guard_visit_child_insert();
create trigger guard_visit_movement_insert before insert on public.movements
  for each row execute function sync_private.guard_visit_child_insert();

create function sync_private.guard_sale_cancellation()
returns trigger language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare visit_ids uuid[]; visit_id uuid;
begin
  if new.status is distinct from 'cancelada' then return new; end if;
  if tg_op='UPDATE' then
    if old.status='cancelada' then return new; end if;
    visit_ids := array[old.visit_id,new.visit_id];
  else
    visit_ids := array[new.visit_id];
  end if;
  -- Check both references if a legacy writer also attempts to reassign the sale.
  for visit_id in select distinct id from unnest(visit_ids) id order by id loop
    perform 1 from public.visits v where v.id=visit_id for update;
    if not found then raise exception 'Cancellation requires an accessible visit' using errcode='23514'; end if;
  end loop;
  if exists(select 1 from public.payments p where p.visit_id=any(visit_ids) and p.deleted_at is null
      and p.amount>0 and coalesce(lower(p.status),'') not in ('cancelado','cancelada','anulado','anulada','anulado_por_admin'))
    or exists(select 1 from public.movements m where m.visit_id=any(visit_ids) and m.reason='SALIDA_VENTA_VENDEDOR') then
    raise exception 'Paid or stock-applied sale requires reconciliation before cancellation' using errcode='23514';
  end if;
  return new;
end $$;
revoke all on function sync_private.guard_sale_cancellation() from public,anon;
grant execute on function sync_private.guard_sale_cancellation() to authenticated;
create trigger zz_guard_sale_cancellation before insert or update on public.sales
  for each row execute function sync_private.guard_sale_cancellation();

create function public.sync_visit(p_visit jsonb,p_expected_version timestamptz)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare
  packet jsonb;
  previous public.visits%rowtype;
  incoming public.visits%rowtype;
  saved public.visits%rowtype;
  exists_already boolean;
  columns_sql text;
  values_sql text;
  assignments_sql text;
  allowed text[] := array['id','client_uuid','store_id','seller_id','operator_id','route_id',
    'route_plan_id','route_plan_stop_id','prospect_id','status','arrival_at','departure_at',
    'arrival_latitude','arrival_longitude','departure_latitude','departure_longitude',
    'device_id','idempotency_key','created_at','domain_state','final_outcome','no_sale_reason',
    'tendero_ausente_reason','closed_store_photo_id','attempts'];
begin
  if auth.uid() is null then raise exception 'Session required' using errcode='42501'; end if;
  if jsonb_typeof(p_visit) is distinct from 'object' then
    raise exception 'Visit object required' using errcode='23514';
  end if;
  -- Client timestamps and generated visit_number are never written or used as CAS tokens.
  packet := p_visit - array['updated_at','visit_number','sync_status','completion_movement_ids'];
  if exists(select 1 from jsonb_object_keys(packet) k where not (k=any(allowed)) or
    not exists(select 1 from pg_catalog.pg_attribute a where a.attrelid='public.visits'::regclass
      and a.attname=k and a.attnum>0 and not a.attisdropped)) then
    raise exception 'Unsupported visit field' using errcode='23514';
  end if;
  if jsonb_typeof(packet->'attempts') = 'string' then
    begin
      packet := jsonb_set(packet,'{attempts}',(packet->>'attempts')::jsonb);
    exception when invalid_text_representation then
      raise exception 'Invalid serialized visit attempts' using errcode='23514';
    end;
  end if;
  incoming := jsonb_populate_record(null::public.visits,packet);
  if incoming.id is null then raise exception 'Visit id required' using errcode='23514'; end if;
  -- Also serialize first uploads where no row exists yet. RLS still governs every table access.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(incoming.id::text,7103));
  select * into previous from public.visits where id=incoming.id for update;
  exists_already := found;
  if exists_already then
    incoming := jsonb_populate_record(previous,packet);
    if incoming.seller_id is distinct from previous.seller_id
      or incoming.store_id is distinct from previous.store_id
      or incoming.operator_id is distinct from previous.operator_id then
      raise exception 'Visit seller, store and operator are immutable' using errcode='23514';
    end if;
  else
    packet := jsonb_build_object('status','pendiente','attempts','[]'::jsonb) || packet;
    incoming := jsonb_populate_record(null::public.visits,packet);
  end if;
  if incoming.seller_id is null or incoming.store_id is null then
    raise exception 'Visit seller and store required' using errcode='23514';
  end if;
  if not coalesce(sync_private.can_sell(incoming.operator_id,incoming.seller_id),false) then
    raise exception 'No permission to sync this visit' using errcode='42501';
  end if;
  if exists_already and previous.deleted_at is not null then
    raise exception 'Deleted visit cannot be synced' using errcode='23514';
  end if;
  -- Compare typed values, including only the submitted keys merged into the stored row.
  -- A lost response is acknowledged even if its expected version is now stale.
  if exists_already and to_jsonb(incoming) = to_jsonb(previous) then
    if incoming.domain_state='FINALIZADA' or incoming.status in ('cerrada','completada') then
      perform sync_private.validate_visit_completion(incoming,p_visit->'completion_movement_ids');
    elsif p_visit ? 'completion_movement_ids' then
      raise exception 'Completion movements require a terminal visit' using errcode='23514';
    end if;
    return jsonb_build_object('id',previous.id,'updated_at',previous.updated_at,'visit_number',previous.visit_number);
  end if;
  if exists_already and (p_expected_version is null or p_expected_version is distinct from previous.updated_at) then
    raise exception 'Visit changed on another device' using errcode='PT409';
  end if;
  if not exists_already and p_expected_version is not null then
    raise exception 'Expected visit no longer exists or is inaccessible' using errcode='PT409';
  end if;
  if not sync_private.valid_visit_attempts(incoming.attempts,incoming.id) then
    raise exception 'Invalid visit attempts' using errcode='23514';
  end if;
  if incoming.domain_state is null then
    incoming.domain_state := case incoming.status
      when 'cerrada' then 'FINALIZADA' when 'completada' then 'FINALIZADA'
      when 'reenviada_al_final' then 'REENVIADA_AL_FINAL'
      when 'en_curso' then case when jsonb_array_length(incoming.attempts)>=2 then 'EN_SEGUNDO_INTENTO' else 'EN_PRIMER_INTENTO' end
      else 'PENDIENTE' end;
    packet := jsonb_set(packet,'{domain_state}',to_jsonb(incoming.domain_state));
  end if;
  if incoming.status is null or incoming.status not in ('pendiente','en_curso','reenviada_al_final','cerrada','completada')
    or incoming.domain_state not in ('PENDIENTE','EN_PRIMER_INTENTO','REENVIADA_AL_FINAL','EN_SEGUNDO_INTENTO','FINALIZADA')
    or (incoming.domain_state='PENDIENTE' and incoming.status<>'pendiente')
    or (incoming.domain_state in ('EN_PRIMER_INTENTO','EN_SEGUNDO_INTENTO') and incoming.status<>'en_curso')
    or (incoming.domain_state='REENVIADA_AL_FINAL' and incoming.status<>'reenviada_al_final')
    or (incoming.domain_state='FINALIZADA' and incoming.status not in ('cerrada','completada'))
    or (incoming.final_outcome is not null and (incoming.domain_state<>'FINALIZADA' or
      incoming.final_outcome not in ('VENTA_REALIZADA','SIN_VENTA','TIENDA_CERRADA','NO_ESTABA_TENDERO')))
    or not sync_private.valid_visit_attempts(incoming.attempts,incoming.id) then
    raise exception 'Invalid visit state, outcome or attempts' using errcode='23514';
  end if;
  if exists_already and (
    (previous.status='cancelada')
    or ((previous.domain_state='FINALIZADA' or previous.status in ('cerrada','completada','closed','completed','FINALIZADA'))
      and (incoming.domain_state<>'FINALIZADA' or incoming.status not in ('cerrada','completada')))
    or (previous.final_outcome is not null and incoming.final_outcome is distinct from previous.final_outcome)) then
    raise exception 'Terminal visit cannot reopen or reverse outcome' using errcode='23514';
  end if;
  -- Validate completion evidence on new writes and exact replays, without storing it.
  if incoming.domain_state='FINALIZADA' then
    perform sync_private.validate_visit_completion(incoming,p_visit->'completion_movement_ids');
  elsif p_visit ? 'completion_movement_ids' then
    raise exception 'Completion movements require a terminal visit' using errcode='23514';
  end if;
  packet := packet || jsonb_build_object('updated_at',clock_timestamp());
  if exists_already then
    select string_agg(format('%I = (jsonb_populate_record(null::public.visits,$1)).%I',k,k),',')
      into assignments_sql from jsonb_object_keys(packet) k where k<>'id';
    execute format('update public.visits set %s where id=$2 returning *',assignments_sql)
      into saved using packet,incoming.id;
  else
    -- Insert only supplied columns, retaining all table defaults and generated identities.
    select string_agg(format('%I',k),','),
      string_agg(format('(jsonb_populate_record(null::public.visits,$1)).%I',k),',')
      into columns_sql,values_sql from jsonb_object_keys(packet) k;
    execute format('insert into public.visits(%s) select %s returning *',columns_sql,values_sql)
      into saved using packet;
  end if;
  if saved.id is null then raise exception 'Visit write denied' using errcode='42501'; end if;
  return jsonb_build_object('id',saved.id,'updated_at',saved.updated_at,'visit_number',saved.visit_number);
end $$;
revoke all on function public.sync_visit(jsonb,timestamptz) from public,anon;
grant execute on function public.sync_visit(jsonb,timestamptz) to authenticated;

notify pgrst,'reload schema';

commit;
