begin;

create or replace function sync_private.guard_visit_operational_write()
returns trigger language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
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
end $$;

commit;
