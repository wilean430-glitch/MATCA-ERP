begin;

create table public.sync_device_health (
  user_id uuid not null references auth.users(id),
  device_id uuid not null,
  sequence bigint not null check (sequence between 1 and 9007199254740991),
  status jsonb not null,
  received_at timestamptz not null default clock_timestamp(),
  last_attempt_at timestamptz,
  last_success_at timestamptz,
  primary key (user_id, device_id)
);
alter table public.sync_device_health enable row level security;
create index sync_device_health_received_idx on public.sync_device_health(received_at desc);

create function sync_private.can_read_device_health(target_user uuid)
returns boolean language sql stable security invoker set search_path='' as $$
  select sync_private.has_role(array['Administrador','Supervisor','Vendedor','Prospector','Produccion','Socio'])
    and (target_user=auth.uid() or (
      sync_private.has_role(array['Administrador','Supervisor']) and exists(
        select 1 from public.user_operator_memberships mine
        join public.user_operator_memberships theirs on theirs.operator_id=mine.operator_id
        join public.operators o on o.id=mine.operator_id
        where mine.user_id=auth.uid() and theirs.user_id=target_user and mine.active and theirs.active and o.active
      )
    ));
$$;
revoke all on function sync_private.can_read_device_health(uuid) from public,anon;
grant execute on function sync_private.can_read_device_health(uuid) to authenticated;

create policy sync_health_read on public.sync_device_health for select to authenticated
  using(sync_private.can_read_device_health(user_id));
create policy sync_health_insert on public.sync_device_health for insert to authenticated
  with check(user_id=auth.uid() and sync_private.can_read_device_health(user_id));
create policy sync_health_update on public.sync_device_health for update to authenticated
  using(user_id=auth.uid() and sync_private.can_read_device_health(user_id))
  with check(user_id=auth.uid() and sync_private.can_read_device_health(user_id));
revoke all on public.sync_device_health from public,anon,authenticated;
grant select,insert,update on public.sync_device_health to authenticated;

-- Direct REST writes receive the same validation and server-owned timestamps as RPCs.
create function sync_private.validate_device_health()
returns trigger language plpgsql security invoker set search_path='' as $$
declare
  allowed constant text[] := array['protocol','release','platform','visibility','online',
    'pending','syncing','waiting','errors','unknown_owner','oldest_pending_at','last_download_at',
    'storage_persistent','storage_warning','cycle_id','cycle_state','cycle_duration_ms','error_categories'];
  k text;
  changed_cycle boolean;
begin
  if new.user_id is distinct from auth.uid() or not sync_private.can_read_device_health(new.user_id) then
    raise exception using errcode='42501',message='Cannot report health for another account';
  end if;
  if tg_op='UPDATE' and (new.user_id is distinct from old.user_id or new.device_id is distinct from old.device_id) then
    raise exception using errcode='23514',message='Device health identity is immutable';
  end if;
  if tg_op='UPDATE' and new.sequence<=old.sequence then
    raise exception using errcode='PT409',message='Device health sequence is stale';
  end if;
  if jsonb_typeof(new.status) is distinct from 'object' or octet_length(new.status::text)>4096
    or new.status-allowed<>'{}'::jsonb or not new.status ?& allowed then
    raise exception using errcode='22023',message='Invalid device health fields';
  end if;
  if new.status->'protocol'<>'1'::jsonb
    or jsonb_typeof(new.status->'release')<>'string'
    or not (new.status->>'release' ~ '^[0-9]{4}\.[0-9]{2}\.[0-9]{2}-[a-z0-9.-]{1,80}$')
    or jsonb_typeof(new.status->'platform')<>'string' or not (new.status->>'platform'=any(array['android','ios','desktop','unknown']))
    or jsonb_typeof(new.status->'visibility')<>'string' or not (new.status->>'visibility'=any(array['visible','hidden']))
    or jsonb_typeof(new.status->'online')<>'boolean'
    or jsonb_typeof(new.status->'storage_warning')<>'boolean'
    or jsonb_typeof(new.status->'storage_persistent') not in ('boolean','null')
    or jsonb_typeof(new.status->'cycle_state')<>'string' or not (new.status->>'cycle_state'=any(array['unknown','running','success','incomplete','error','blocked'])) then
    raise exception using errcode='22023',message='Invalid device health values';
  end if;
  foreach k in array array['pending','syncing','waiting','errors','unknown_owner'] loop
    if jsonb_typeof(new.status->k)<>'number' or not (new.status->>k ~ '^[0-9]{1,7}$') then
      raise exception using errcode='22023',message='Invalid device health counter';
    end if;
  end loop;
  foreach k in array array['oldest_pending_at','last_download_at'] loop
    if new.status->k<>'null'::jsonb then
      if jsonb_typeof(new.status->k)<>'string' or not (new.status->>k ~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}T') then
        raise exception using errcode='22023',message='Invalid device health date';
      end if;
      perform (new.status->>k)::timestamptz;
    end if;
  end loop;
  if new.status->'cycle_id'<>'null'::jsonb then
    if jsonb_typeof(new.status->'cycle_id')<>'string' then
      raise exception using errcode='22023',message='Invalid cycle UUID';
    end if;
    perform (new.status->>'cycle_id')::uuid;
  elsif new.status->>'cycle_state'<>'unknown' then
    raise exception using errcode='22023',message='Missing cycle UUID';
  end if;
  if new.status->'cycle_duration_ms'<>'null'::jsonb and (
    jsonb_typeof(new.status->'cycle_duration_ms')<>'number'
    or not (new.status->>'cycle_duration_ms' ~ '^[0-9]{1,8}$')
    or (new.status->>'cycle_duration_ms')::bigint>86400000) then
    raise exception using errcode='22023',message='Invalid cycle duration';
  end if;
  if jsonb_typeof(new.status->'error_categories')<>'array' or jsonb_array_length(new.status->'error_categories')>8 then
    raise exception using errcode='22023',message='Invalid health categories';
  end if;
  if exists(select 1 from jsonb_array_elements(new.status->'error_categories') e where
    jsonb_typeof(e)<>'string' or not (e#>>'{}'=any(array['network','auth','conflict','validation','dependency','recovery','storage','other']))) then
    raise exception using errcode='22023',message='Invalid health category';
  end if;
  if tg_op='INSERT' and not exists(select 1 from public.sync_device_health h where h.user_id=new.user_id and h.device_id=new.device_id) then
    perform pg_advisory_xact_lock(hashtextextended('sync-health:'||new.user_id::text,0));
    if (select count(*) from public.sync_device_health h where h.user_id=new.user_id)>=100 then
      raise exception using errcode='54000',message='Device registration limit reached';
    end if;
  end if;
  changed_cycle := tg_op='INSERT' or new.status->>'cycle_id' is distinct from old.status->>'cycle_id';
  new.received_at := clock_timestamp();
  new.last_attempt_at := case when new.status->'cycle_id'<>'null'::jsonb and changed_cycle then new.received_at
    when tg_op='UPDATE' then old.last_attempt_at else null end;
  new.last_success_at := case when new.status->>'cycle_state'='success' and
    (changed_cycle or old.status->>'cycle_state' is distinct from 'success') then new.received_at
    when tg_op='UPDATE' then old.last_success_at else null end;
  return new;
end;
$$;
revoke all on function sync_private.validate_device_health() from public,anon;
create trigger sync_device_health_validate before insert or update on public.sync_device_health
  for each row execute function sync_private.validate_device_health();

create function public.report_sync_health(p_user_id uuid,p_device_id uuid,p_sequence bigint,p_status jsonb)
returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='2s' as $$
declare h public.sync_device_health; accepted boolean;
begin
  if auth.uid() is null or p_user_id is distinct from auth.uid() or p_device_id is null then
    raise exception using errcode='42501',message='An active account and device are required';
  end if;
  insert into public.sync_device_health(user_id,device_id,sequence,status)
    values(auth.uid(),p_device_id,p_sequence,p_status)
    on conflict(user_id,device_id) do update set sequence=excluded.sequence,status=excluded.status
      where sync_device_health.sequence<excluded.sequence
    returning * into h;
  accepted := found;
  if not accepted then select * into h from public.sync_device_health where user_id=auth.uid() and device_id=p_device_id; end if;
  return jsonb_build_object('protocol',1,'accepted',accepted,'userId',h.user_id,'deviceId',h.device_id,'sequence',h.sequence,'receivedAt',h.received_at);
end;
$$;
revoke all on function public.report_sync_health(uuid,uuid,bigint,jsonb) from public,anon;
grant execute on function public.report_sync_health(uuid,uuid,bigint,jsonb) to authenticated;

create function public.list_sync_device_health()
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare result jsonb;
begin
  if not sync_private.has_role(array['Administrador','Supervisor','Vendedor','Prospector','Produccion','Socio']) then
    raise exception using errcode='42501',message='Active app role required';
  end if;
  select jsonb_build_object('protocol',1,'userId',auth.uid(),'serverNow',statement_timestamp(),'devices',coalesce(jsonb_agg(
    to_jsonb(h)||jsonb_build_object('display_name',coalesce(nullif(p.display_name,''),nullif(p.full_name,''),'Usuario'))
    order by h.received_at desc,h.user_id,h.device_id),'[]'::jsonb)) into result
    from public.sync_device_health h left join public.user_profiles p on p.user_id=h.user_id;
  if jsonb_array_length(result->'devices')>5000 or octet_length(result::text)>2000000 then
    raise exception using errcode='54000',message='Health listing exceeds explicit limit';
  end if;
  return result;
end;
$$;
revoke all on function public.list_sync_device_health() from public,anon;
grant execute on function public.list_sync_device_health() to authenticated;
notify pgrst,'reload schema';
commit;
