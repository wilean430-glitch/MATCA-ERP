-- Definitions obtained by read-only catalog inspection. Test database only.
CREATE OR REPLACE FUNCTION sync_private.guard_controlled_journey()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare approval public.additional_journey_requests%rowtype;
begin
 perform pg_advisory_xact_lock(hashtextextended(new.seller_id::text,711));
 if tg_op='UPDATE' then
  if old.status='completed' and (new.status<>'completed' or new.finished_at is distinct from old.finished_at) then raise exception 'La jornada terminada conserva su cierre.' using errcode='23514'; end if;
  if old.deleted_at is not null and new is distinct from old then raise exception 'La jornada fue anulada. Sincroniza el equipo.' using errcode='PT409'; end if;
  if new.seller_id is distinct from old.seller_id or new.operator_id is distinct from old.operator_id
   or new.started_at is distinct from old.started_at or new.additional_request_id is distinct from old.additional_request_id
   or old.route_id is not null and new.route_id is distinct from old.route_id then
   raise exception 'No se puede cambiar la identidad de una jornada.' using errcode='23514'; end if;
  if new.deleted_at is distinct from old.deleted_at then
   if not sync_private.can_supervise(old.operator_id) or new.voided_by is distinct from auth.uid()
    or length(trim(coalesce(new.void_reason,''))) not between 3 and 240 then
    raise exception 'Solo administración o supervisión puede anular un inicio vacío, con motivo.' using errcode='42501'; end if;
   perform sync_private.assert_empty_journey(old);
  elsif new.void_reason is distinct from old.void_reason or new.voided_by is distinct from old.voided_by then
   raise exception 'La anulación requiere una operación completa.' using errcode='23514'; end if;
  return new;
 end if;
 if new.deleted_at is not null or new.void_reason is not null or new.voided_by is not null then raise exception 'No se puede crear una jornada anulada.' using errcode='23514'; end if;
 if new.started_at>clock_timestamp()+interval '5 minutes' or exists(select 1 from public.seller_journeys j where j.seller_id=new.seller_id and j.deleted_at is null and j.status='completed' and j.finished_at>=new.started_at) then
  raise exception 'El inicio no puede anteceder al cierre anterior ni estar en el futuro. Revisa la fecha del equipo.' using errcode='PT409'; end if;
 if exists(select 1 from public.seller_journeys j where j.seller_id=new.seller_id and j.deleted_at is null and j.status='completed'
  and (j.started_at at time zone 'America/Mexico_City')::date=(new.started_at at time zone 'America/Mexico_City')::date) then
  select * into approval from public.additional_journey_requests where id=new.additional_request_id for update;
  if not found or new.status<>'active' or approval.status<>'approved' or approval.seller_id<>new.seller_id or approval.operator_id is distinct from new.operator_id
   or approval.route_id is distinct from new.route_id or approval.work_date<>(new.started_at at time zone 'America/Mexico_City')::date
   or approval.work_date<>(clock_timestamp() at time zone 'America/Mexico_City')::date
   or not sync_private.journey_route_allowed(new.route_id,new.seller_id,new.operator_id,approval.work_date) then
   raise exception 'Tu jornada de ese día ya terminó. Solicita y espera autorización para una jornada adicional.' using errcode='PT409'; end if;
 elsif new.additional_request_id is not null then raise exception 'La autorización no corresponde a una jornada adicional.' using errcode='PT409'; end if;
 return new;
end $function$
;
CREATE OR REPLACE FUNCTION sync_private.guard_sealed_journey_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
 SET lock_timeout TO '3s'
AS $function$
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
end $function$
;
CREATE OR REPLACE FUNCTION sync_private.guard_visit_operational_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
 SET lock_timeout TO '3s'
AS $function$
begin
  -- Stage 2 REST writers serialize the array before assigning the JSONB column.
  if jsonb_typeof(new.attempts)='string' then
    begin
      new.attempts := (new.attempts #>> '{}')::jsonb;
    exception when invalid_text_representation then
      raise exception 'Invalid serialized visit attempts' using errcode='23514';
    end;
  end if;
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
end $function$
;
