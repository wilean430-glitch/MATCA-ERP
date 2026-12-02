begin;
create table public.field_location_state (
  user_id uuid not null references auth.users(id),
  device_id uuid not null,
  sequence bigint not null check(sequence between 1 and 9007199254740991),
  state text not null check(state in ('active','paused','denied','unavailable')),
  latitude double precision,
  longitude double precision,
  accuracy_m double precision,
  fix_age_ms integer,
  located_at timestamptz,
  received_at timestamptz not null default clock_timestamp(),
  primary key(user_id,device_id),
  constraint location_coordinates_check check (
    (state='active' and latitude is not null and latitude between -90 and 90
      and longitude is not null and longitude between -180 and 180
      and accuracy_m is not null and accuracy_m between 0 and 10000
      and fix_age_ms is not null and fix_age_ms between 0 and 60000)
    or (state<>'active' and latitude is null and longitude is null and accuracy_m is null and fix_age_ms is null)
  )
);
alter table public.field_location_state enable row level security;

create function sync_private.can_share_location() returns boolean
language sql stable security invoker set search_path='' as $$
  select sync_private.has_role(array['Vendedor','Prospector']) and exists(
    select 1 from public.user_operator_memberships m join public.operators o on o.id=m.operator_id
    where m.user_id=auth.uid() and m.active and o.active);
$$;
revoke all on function sync_private.can_share_location() from public,anon;
grant execute on function sync_private.can_share_location() to authenticated;
create policy field_location_read on public.field_location_state for select to authenticated using (
  sync_private.can_read_device_health(user_id) and exists(
    select 1 from public.user_profiles p where p.user_id=field_location_state.user_id and p.is_active and p.deleted_at is null)
);
create policy field_location_insert on public.field_location_state for insert to authenticated
  with check(user_id=auth.uid() and sync_private.can_share_location());
create policy field_location_update on public.field_location_state for update to authenticated
  using(user_id=auth.uid() and sync_private.can_share_location())
  with check(user_id=auth.uid() and sync_private.can_share_location());
revoke all on public.field_location_state from public,anon,authenticated;
grant select,insert,update on public.field_location_state to authenticated;

create function sync_private.validate_field_location() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if new.user_id is distinct from auth.uid() or not sync_private.can_share_location() then
    raise exception using errcode='42501',message='Solo puedes compartir tu propia ubicacion.';
  end if;
  if tg_op='UPDATE' and (new.user_id is distinct from old.user_id or new.device_id is distinct from old.device_id) then
    raise exception using errcode='23514',message='La identidad del dispositivo es inmutable.';
  end if;
  if tg_op='UPDATE' and new.sequence<=old.sequence then
    raise exception using errcode='PT409',message='Reporte de ubicacion anterior al confirmado.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text,7417));
  if tg_op='INSERT' and not exists(select 1 from public.field_location_state where user_id=new.user_id and device_id=new.device_id)
    and (select count(*) from public.field_location_state where user_id=new.user_id)>=100 then
    raise exception using errcode='54000',message='Demasiados dispositivos de ubicacion.';
  end if;
  new.received_at:=clock_timestamp();
  new.located_at:=case when new.state='active' then new.received_at-new.fix_age_ms*interval '1 millisecond' else null end;
  return new;
end;
$$;
revoke all on function sync_private.validate_field_location() from public,anon;
grant execute on function sync_private.validate_field_location() to authenticated;
create trigger field_location_guard before insert or update on public.field_location_state
  for each row execute function sync_private.validate_field_location();

create function public.report_field_location(p_user_id uuid,p_device_id uuid,p_sequence bigint,
  p_state text,p_latitude double precision default null,p_longitude double precision default null,
  p_accuracy_m double precision default null,p_fix_age_ms integer default null)
returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='2s' set statement_timeout='5s' as $$
declare current_row public.field_location_state;
begin
  if p_user_id is distinct from auth.uid() or not sync_private.can_share_location() then
    raise exception using errcode='42501',message='No autorizado para compartir ubicacion.';
  end if;
  -- Serialize replay checks as well as inserts, including concurrent tabs.
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text,7417));
  select * into current_row from public.field_location_state where user_id=p_user_id and device_id=p_device_id;
  if current_row.sequence>=p_sequence then
    return jsonb_build_object('protocol',1,'accepted',false,'userId',p_user_id,'deviceId',p_device_id,'sequence',current_row.sequence,'receivedAt',current_row.received_at);
  end if;
  insert into public.field_location_state(user_id,device_id,sequence,state,latitude,longitude,accuracy_m,fix_age_ms)
    values(p_user_id,p_device_id,p_sequence,p_state,p_latitude,p_longitude,p_accuracy_m,p_fix_age_ms)
    on conflict(user_id,device_id) do update set sequence=excluded.sequence,state=excluded.state,
      latitude=excluded.latitude,longitude=excluded.longitude,accuracy_m=excluded.accuracy_m,fix_age_ms=excluded.fix_age_ms
    returning * into current_row;
  return jsonb_build_object('protocol',1,'accepted',true,'userId',p_user_id,'deviceId',p_device_id,'sequence',current_row.sequence,'receivedAt',current_row.received_at);
end;
$$;
revoke all on function public.report_field_location(uuid,uuid,bigint,text,double precision,double precision,double precision,integer) from public,anon;
grant execute on function public.report_field_location(uuid,uuid,bigint,text,double precision,double precision,double precision,integer) to authenticated;

create function public.operational_monitor_live(p_actor_id uuid) returns jsonb
language plpgsql stable security invoker set search_path='' set row_security=on as $$
declare snapshot jsonb; locations jsonb; location_count bigint;
begin
  snapshot:=public.operational_monitor_snapshot(p_actor_id);
  select count(*) into location_count from public.field_location_state l where exists(
    select 1 from jsonb_array_elements(snapshot->'workers') w where w->>'id'=l.user_id::text);
  if location_count>5000 then
    raise exception using errcode='54000',message='Demasiadas ubicaciones para una consulta completa.';
  end if;
  select coalesce(jsonb_agg(to_jsonb(l) order by l.user_id,l.device_id),'[]'::jsonb) into locations
  from public.field_location_state l where exists(
    select 1 from jsonb_array_elements(snapshot->'workers') w where w->>'id'=l.user_id::text);
  if jsonb_array_length(locations)>5000 or octet_length(locations::text)>2000000 then
    raise exception using errcode='54000',message='Ubicaciones exceden el limite de consulta completa.';
  end if;
  snapshot:=snapshot||jsonb_build_object('locations',locations);
  if octet_length(snapshot::text)>20000000 then
    raise exception using errcode='54000',message='Monitoreo completo excede el limite de respuesta.';
  end if;
  return snapshot;
end;
$$;
revoke all on function public.operational_monitor_live(uuid) from public,anon;
grant execute on function public.operational_monitor_live(uuid) to authenticated;
commit;
