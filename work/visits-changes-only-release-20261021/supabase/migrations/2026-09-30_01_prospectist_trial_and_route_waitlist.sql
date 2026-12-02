begin;

alter table public.prospects
  add column if not exists visit_day text,
  add column if not exists trial_started_at timestamptz,
  add column if not exists trial_ends_at timestamptz,
  add column if not exists route_waiting_since timestamptz,
  add column if not exists route_waiting_reason text;

alter table public.stores
  add column if not exists commercial_status text not null default 'active';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'prospects_visit_day_check'
      and conrelid = 'public.prospects'::regclass
  ) then
    alter table public.prospects
      add constraint prospects_visit_day_check
      check (visit_day is null or visit_day in ('lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'stores_commercial_status_check'
      and conrelid = 'public.stores'::regclass
  ) then
    alter table public.stores
      add constraint stores_commercial_status_check
      check (commercial_status in ('trial', 'active'));
  end if;

  if exists (
    select 1 from pg_constraint
    where conname = 'prospects_status_check'
      and conrelid = 'public.prospects'::regclass
  ) then
    alter table public.prospects drop constraint prospects_status_check;
  end if;

  alter table public.prospects
    add constraint prospects_status_check
    check (
      status in (
        'DETECTADO',
        'PRIMERA_VISITA',
        'PRIMERA_VENTA',
        'EN_PRUEBA',
        'ESPERA_RUTA',
        'EN_SEGUIMIENTO',
        'SEGUNDA_VISITA_PENDIENTE',
        'SEGUNDA_VISITA_REALIZADA',
        'PERDIDO',
        'CONSOLIDADO',
        'REQUIERE_REVISION'
      )
    ) not valid;
end $$;

create index if not exists idx_prospects_trial_due
  on public.prospects(status, trial_ends_at)
  where status in ('EN_PRUEBA', 'ESPERA_RUTA');

create index if not exists idx_prospects_route_waitlist
  on public.prospects(suggested_route_id, route_waiting_since)
  where status = 'ESPERA_RUTA';

create or replace function public.process_matured_prospect_trials(target_prospectist_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  effective_user_id uuid;
  is_admin boolean;
  prospect_row record;
  target_route_id uuid;
  target_route_name text;
  target_route_capacity integer;
  candidate_route_id uuid;
  candidate_route_name text;
  candidate_route_capacity integer;
  active_stops integer;
  next_sequence integer;
  consolidated_count integer := 0;
  waiting_count integer := 0;
  now_at timestamptz := now();
begin
  select exists (
    select 1
    from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid()
      and ur.deleted_at is null
      and r.name in ('Administrador', 'Supervisor')
  ) into is_admin;

  if target_prospectist_id is not null and target_prospectist_id <> auth.uid() and not is_admin then
    raise exception 'No tienes permiso para procesar la lista de espera de otro prospectista.';
  end if;

  effective_user_id := case when is_admin then target_prospectist_id else auth.uid() end;

  for prospect_row in
    select p.*
    from public.prospects p
    where p.status in ('EN_PRUEBA', 'ESPERA_RUTA')
      and p.trial_ends_at is not null
      and p.trial_ends_at <= now_at
      and (effective_user_id is null or p.prospectist_user_id = effective_user_id)
    order by p.trial_ends_at, p.created_at
    for update skip locked
  loop
    target_route_id := null;
    target_route_name := null;
    target_route_capacity := null;

    if prospect_row.suggested_route_id is not null then
      select r.id, r.name, r.max_stores into target_route_id, target_route_name, target_route_capacity
      from public.routes r
      where r.id = prospect_row.suggested_route_id
        and r.default_seller_id = prospect_row.prospectist_user_id
        and r.deleted_at is null
      for update;
    end if;

    if target_route_id is null then
      select r.id, r.name, r.max_stores into target_route_id, target_route_name, target_route_capacity
      from public.routes r
      where r.default_seller_id = prospect_row.prospectist_user_id
        and r.deleted_at is null
      order by r.name
      limit 1
      for update;
    end if;

    if target_route_id is null then
      update public.prospects
      set status = 'ESPERA_RUTA',
          route_waiting_since = coalesce(route_waiting_since, now_at),
          route_waiting_reason = 'El prospectista aun no tiene una ruta fija asignada.',
          updated_at = now_at
      where id = prospect_row.id;
      waiting_count := waiting_count + 1;
      continue;
    end if;

    select count(*)::integer, coalesce(max(rs.sequence), 0)::integer
      into active_stops, next_sequence
    from public.route_stores rs
    where rs.route_id = target_route_id
      and rs.is_active = true;

    if exists (
      select 1 from public.route_stores rs
      where rs.route_id = target_route_id
        and rs.store_id = prospect_row.store_id
        and rs.is_active = true
    ) then
      update public.prospects
      set status = 'CONSOLIDADO',
          suggested_route_id = target_route_id,
          route_waiting_since = null,
          route_waiting_reason = null,
          updated_at = now_at
      where id = prospect_row.id;
      update public.stores set commercial_status = 'active', updated_at = now_at where id = prospect_row.store_id;
      consolidated_count := consolidated_count + 1;
      continue;
    end if;

    if coalesce(target_route_capacity, 0) > 0 and active_stops >= target_route_capacity then
      candidate_route_id := null;
      select r.id, r.name, r.max_stores into candidate_route_id, candidate_route_name, candidate_route_capacity
      from public.routes r
      where r.default_seller_id = prospect_row.prospectist_user_id
        and r.deleted_at is null
        and r.id <> target_route_id
        and (
          coalesce(r.max_stores, 0) <= 0
          or (select count(*) from public.route_stores rs where rs.route_id = r.id and rs.is_active = true) < r.max_stores
        )
      order by r.name
      limit 1
      for update;

      if candidate_route_id is not null then
        target_route_id := candidate_route_id;
        target_route_name := candidate_route_name;
        target_route_capacity := candidate_route_capacity;
        select count(*)::integer, coalesce(max(rs.sequence), 0)::integer
          into active_stops, next_sequence
        from public.route_stores rs
        where rs.route_id = target_route_id and rs.is_active = true;
      end if;
    end if;

    if coalesce(target_route_capacity, 0) > 0 and active_stops >= target_route_capacity then
      update public.prospects
      set status = 'ESPERA_RUTA',
          suggested_route_id = target_route_id,
          route_waiting_since = coalesce(route_waiting_since, now_at),
          route_waiting_reason = 'La ruta alcanzo su capacidad maxima.',
          updated_at = now_at
      where id = prospect_row.id;
      waiting_count := waiting_count + 1;
      continue;
    end if;

    insert into public.route_stores(route_id, store_id, sequence, is_active)
    values (target_route_id, prospect_row.store_id, next_sequence + 1, true)
    on conflict do nothing;

    update public.prospects
    set status = 'CONSOLIDADO',
        suggested_route_id = target_route_id,
        route_waiting_since = null,
        route_waiting_reason = null,
        updated_at = now_at
    where id = prospect_row.id;

    update public.stores
    set commercial_status = 'active', updated_at = now_at
    where id = prospect_row.store_id;

    consolidated_count := consolidated_count + 1;
  end loop;

  return jsonb_build_object('consolidated', consolidated_count, 'waiting', waiting_count);
end;
$$;

revoke all on function public.process_matured_prospect_trials(uuid) from public;
grant execute on function public.process_matured_prospect_trials(uuid) to authenticated;

do $$
declare
  existing_job_id bigint;
begin
  if to_regclass('cron.job') is not null then
    execute 'select jobid from cron.job where jobname = $1 limit 1'
      into existing_job_id using 'mature-prospect-trials';
    if existing_job_id is not null then
      execute 'select cron.unschedule($1)' using existing_job_id;
    end if;
    execute 'select cron.schedule($1, $2, $3)'
      using 'mature-prospect-trials', '*/15 * * * *', 'select public.process_matured_prospect_trials(null);';
  else
    raise notice 'pg_cron is not enabled; matured trials will be processed when an administrator or prospectist opens the app or saves a route.';
  end if;
exception when others then
  raise notice 'Could not schedule background prospect-trial processing: %', sqlerrm;
end $$;

commit;
