-- LOCAL REVIEW ONLY: not applied to hosted Supabase.
-- No existing assignments, calendars, visits, sales, payments or inventory are rewritten.
begin;
create table sync_private.route_combinations (
 id uuid primary key, seller_id uuid not null references auth.users(id), operator_id uuid not null references public.operators(id),
 work_date date not null, primary_route_id uuid not null references public.routes(id), name text not null,
 sources jsonb not null, stops jsonb not null, reason text not null, status text not null default 'confirmed' check(status in ('confirmed','cancelled')),
 revision integer not null default 1, created_by uuid not null references auth.users(id), created_at timestamptz not null default clock_timestamp(),
 started_at timestamptz, journey_id uuid references public.seller_journeys(id), execution_id uuid references public.route_executions(id)
);
create unique index route_combination_one_day on sync_private.route_combinations(seller_id,work_date) where status='confirmed';
create index route_combination_operator_date on sync_private.route_combinations(operator_id,work_date);
create table sync_private.route_combination_receipts (
 id uuid primary key,actor_id uuid not null references auth.users(id),command jsonb not null,
 plan_id uuid not null references sync_private.route_combinations(id),created_at timestamptz not null default clock_timestamp()
);
create table sync_private.route_combination_audit (
 id bigint generated always as identity primary key,plan_id uuid not null references sync_private.route_combinations(id),
 actor_id uuid not null references auth.users(id),action text not null,previous_value jsonb,confirmed_value jsonb not null,created_at timestamptz not null default clock_timestamp()
);
alter table sync_private.route_combinations enable row level security;
alter table sync_private.route_combination_receipts enable row level security;
alter table sync_private.route_combination_audit enable row level security;
revoke all on sync_private.route_combinations,sync_private.route_combination_receipts,sync_private.route_combination_audit from public,anon,authenticated;

create function sync_private.combination_manager(op uuid) returns boolean language sql stable security invoker set search_path='' as $$
 select auth.uid() is not null and (sync_private.has_role(array['Administrador']) or sync_private.has_role(array['Supervisor']) and sync_private.is_member(op))
$$;
revoke all on function sync_private.combination_manager(uuid) from public,anon;
grant execute on function sync_private.combination_manager(uuid) to authenticated;

create function sync_private.combination_person(seller uuid,op uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.user_profiles p join public.user_operator_memberships m on m.user_id=p.user_id and m.operator_id=op and m.active
 join public.user_roles u on u.user_id=p.user_id and u.deleted_at is null join public.roles r on r.id=u.role_id and r.deleted_at is null and r.name='Prospector'
 where p.user_id=seller and p.is_active and p.deleted_at is null)
$$;
revoke all on function sync_private.combination_person(uuid,uuid) from public,anon,authenticated;

create function sync_private.combination_store(sid uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('id',s.id,'name',s.name,'code',s.code,'owner_operator_id',s.owner_operator_id,'operative_status',s.operative_status,
 'visit_day',s.visit_day,'visit_frequency',s.visit_frequency,'store_locations',(select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'address',l.address,'reference',l.reference,'latitude',l.latitude,'longitude',l.longitude,'is_primary',l.is_primary) order by l.is_primary desc,l.id),'[]')
 from public.store_locations l where l.store_id=s.id and l.deleted_at is null)) from public.stores s where s.id=sid
$$;
revoke all on function sync_private.combination_store(uuid) from public,anon,authenticated;

create function sync_private.combination_value(p sync_private.route_combinations) returns jsonb language sql stable security definer set search_path='' as $$
 select to_jsonb(p)||jsonb_build_object('stops',(select coalesce(jsonb_agg(x.value||jsonb_build_object('combination_id',p.id,'stores',sync_private.combination_store((x.value->>'store_id')::uuid),
 'is_active',exists(select 1 from public.stores live where live.id=(x.value->>'store_id')::uuid and live.owner_operator_id=p.operator_id and live.deleted_at is null and coalesce(live.operative_status,'activa')<>'inactiva'),
 'combination_completed',exists(select 1 from public.visits v where v.operator_id=p.operator_id and v.store_id=(x.value->>'store_id')::uuid and v.deleted_at is null
 and v.departure_at is not null and v.status in ('cerrada','completada','completed','closed','FINALIZADA')
 and (coalesce(v.arrival_at,v.created_at) at time zone 'America/Mexico_City')::date=p.work_date
 and v.created_at>=p.created_at)) order by x.ordinality),'[]') from jsonb_array_elements(p.stops) with ordinality x))
$$;
revoke all on function sync_private.combination_value(sync_private.route_combinations) from public,anon,authenticated;

-- Compose with the existing calendar/recovery readers instead of weakening their checks.
alter function sync_private.prospector_day_stores(uuid,uuid,date) rename to combination_base_day_stores;
create function sync_private.prospector_day_stores(route_key uuid,seller_key uuid,work_day date)
returns table(store_id uuid,kind text,ordinal bigint) language plpgsql stable security definer set search_path='' as $$
declare p sync_private.route_combinations%rowtype; op uuid;
begin
 select owner_operator_id into op from public.routes where id=route_key;
 if auth.uid() is null or not (sync_private.combination_manager(op) or seller_key=auth.uid() and sync_private.is_member(op) and sync_private.has_role(array['Prospector'])) then raise exception 'Sin permiso para consultar estas paradas.' using errcode='42501'; end if;
 select * into p from sync_private.route_combinations c where c.primary_route_id=route_key and c.seller_id=seller_key and c.work_date=work_day and c.status='confirmed';
 if found then
  if not (sync_private.combination_manager(p.operator_id) or seller_key=auth.uid() and sync_private.is_member(p.operator_id) and sync_private.has_role(array['Prospector'])) then raise exception 'Sin permiso para este recorrido.' using errcode='42501'; end if;
  return query select (x.value->>'store_id')::uuid,coalesce(x.value->>'stop_kind','route'),x.ordinality from jsonb_array_elements(p.stops) with ordinality x
  join public.stores s on s.id=(x.value->>'store_id')::uuid where s.owner_operator_id=p.operator_id and s.deleted_at is null and coalesce(s.operative_status,'activa')<>'inactiva' order by x.ordinality;
 else return query select * from sync_private.combination_base_day_stores(route_key,seller_key,work_day);
 end if;
end; $$;
revoke all on function sync_private.prospector_day_stores(uuid,uuid,date) from public,anon;
grant execute on function sync_private.prospector_day_stores(uuid,uuid,date) to authenticated;

alter function sync_private.owns_prospector_route(uuid,uuid,uuid) rename to combination_base_owns_route;
create function sync_private.owns_prospector_route(route_key uuid,seller_key uuid,operator_key uuid) returns boolean language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null then return false; end if;
 if not (sync_private.combination_manager(operator_key) or seller_key=auth.uid() and sync_private.is_member(operator_key) and sync_private.has_role(array['Prospector'])) then return false; end if;
 if sync_private.combination_base_owns_route(route_key,seller_key,operator_key) then return true; end if;
 return sync_private.combination_person(seller_key,operator_key) and exists(select 1 from sync_private.route_combinations c
  where c.primary_route_id=route_key and c.seller_id=seller_key and c.operator_id=operator_key and c.status='confirmed'
  and (c.work_date=(clock_timestamp() at time zone 'America/Mexico_City')::date or exists(select 1 from public.seller_journeys j where j.id=c.journey_id and j.status='active' and j.deleted_at is null)));
end; $$;
revoke all on function sync_private.owns_prospector_route(uuid,uuid,uuid) from public,anon;
grant execute on function sync_private.owns_prospector_route(uuid,uuid,uuid) to authenticated;

alter function sync_private.journey_route_allowed(uuid,uuid,uuid,date) rename to combination_base_journey_allowed;
create function sync_private.journey_route_allowed(route_key uuid,seller_key uuid,operator_key uuid,day_key date) returns boolean language sql stable security definer set search_path='' as $$
 select (sync_private.combination_manager(operator_key) or seller_key=auth.uid() and sync_private.is_member(operator_key) and sync_private.has_role(array['Prospector'])) and (sync_private.combination_base_journey_allowed(route_key,seller_key,operator_key,day_key)
 or (auth.uid() is not null and sync_private.combination_person(seller_key,operator_key) and exists(select 1 from sync_private.route_combinations c
 where c.primary_route_id=route_key and c.seller_id=seller_key and c.operator_id=operator_key and c.work_date=day_key and c.status='confirmed')))
$$;
revoke all on function sync_private.journey_route_allowed(uuid,uuid,uuid,date) from public,anon;
grant execute on function sync_private.journey_route_allowed(uuid,uuid,uuid,date) to authenticated;

-- Older hosted calendars have no recovery-date helper. Preserve their physical-date
-- behavior as the fallback; never install unrelated recovery tables or workflows.
do $compat$
begin
 if to_regprocedure('sync_private.trial_visit_date(public.visits)') is null then
  execute $fn$create function sync_private.combination_base_trial_date(v public.visits) returns date language sql stable security invoker set search_path='' as 'select (coalesce(v.arrival_at,v.created_at) at time zone ''America/Mexico_City'')::date'$fn$;
 else
  alter function sync_private.trial_visit_date(public.visits) rename to combination_base_trial_date;
 end if;
end $compat$;
revoke all on function sync_private.combination_base_trial_date(public.visits) from public,anon;
grant execute on function sync_private.combination_base_trial_date(public.visits) to authenticated;
create function sync_private.trial_visit_date(v public.visits) returns date language sql stable security definer set search_path='' as $$
 select coalesce((select (src->>'source_date')::date from sync_private.route_combinations c
 cross join lateral jsonb_array_elements(c.stops) st cross join lateral jsonb_array_elements(st->'combination_sources') src
 where (sync_private.combination_manager(v.operator_id) or auth.uid()=v.seller_id and sync_private.is_member(v.operator_id)) and c.status='confirmed' and c.seller_id=v.seller_id and c.operator_id=v.operator_id and c.primary_route_id=v.route_id and (st->>'store_id')::uuid=v.store_id
 and src->>'kind'='prospect' and c.work_date=(coalesce(v.arrival_at,v.created_at) at time zone 'America/Mexico_City')::date order by c.created_at limit 1),sync_private.combination_base_trial_date(v))
$$;
revoke all on function sync_private.trial_visit_date(public.visits) from public,anon;
grant execute on function sync_private.trial_visit_date(public.visits) to authenticated;

-- Wire the logical date into either calendar generation. Only known date
-- expressions are replaced; all ownership, frequency and trial guards remain.
do $calendar$
declare f regprocedure; definition text;
begin
 for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='sync_private' and p.proname in ('combination_base_day_stores','prospector_regular_day_stores','guard_prospect_trial_review')
 loop
  definition:=pg_get_functiondef(f);
  definition:=replace(definition,'(coalesce(v.arrival_at,v.created_at) at time zone ''America/Mexico_City'')::date','sync_private.trial_visit_date(v)');
  definition:=replace(definition,'(v.arrival_at at time zone ''America/Mexico_City'')::date','sync_private.trial_visit_date(v)');
  definition:=replace(definition,'extract(dow from coalesce(v.arrival_at,v.created_at) at time zone ''America/Mexico_City'')','extract(dow from sync_private.trial_visit_date(v))');
  definition:=replace(definition,'extract(dow from v.arrival_at at time zone ''America/Mexico_City'')','extract(dow from sync_private.trial_visit_date(v))');
  execute definition;
 end loop;
end $calendar$;

create function sync_private.route_combination_preview(p_seller uuid,p_date date,p_sources jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare op uuid; a jsonb; r public.routes%rowtype; today date:=(clock_timestamp() at time zone 'America/Mexico_City')::date;
 candidates jsonb:='[]'; normalized jsonb:='[]'; selected jsonb; eligible jsonb; d record; duplicates integer; attended integer; n integer:=0;
begin
 if auth.uid() is null or jsonb_typeof(p_sources) is distinct from 'array' or jsonb_array_length(p_sources) not between 2 and 8 or p_date is null or p_date<today or p_date>today+30 then raise exception 'Selecciona de dos a ocho rutas y una fecha desde hoy hasta 30 días.' using errcode='23514'; end if;
 if extract(dow from p_date)=0 then raise exception 'El domingo no es un día de trabajo.' using errcode='23514'; end if;
 if exists(select 1 from jsonb_array_elements(p_sources) x group by x->>'route_id' having count(*)>1) then raise exception 'No repitas una ruta en la combinación.' using errcode='23514'; end if;
 for a in select value from jsonb_array_elements(p_sources) loop
  select * into r from public.routes where id=(a->>'route_id')::uuid and deleted_at is null and is_active;
  if not found or r.owner_operator_id is null or not sync_private.combination_manager(r.owner_operator_id) then raise exception 'Ruta fuera del operador autorizado.' using errcode='42501'; end if;
  if op is null then op:=r.owner_operator_id; elsif op<>r.owner_operator_id then raise exception 'Combina rutas del mismo operador.' using errcode='42501'; end if;
  if (a->>'source_date')::date is null or (a->>'source_date')::date>p_date or (a->>'source_date')::date<p_date-90
   or sync_private.prospect_weekday(r.visit_day) is distinct from extract(dow from (a->>'source_date')::date)::integer then raise exception 'La fecha de origen debe corresponder al día de esa ruta, dentro de los últimos 90 días.' using errcode='23514'; end if;
  normalized:=normalized||jsonb_build_array(jsonb_build_object('route_id',r.id,'source_date',a->>'source_date','name',r.name));
  for d in select * from sync_private.combination_base_day_stores(r.id,p_seller,(a->>'source_date')::date) loop
   n:=n+1;
   candidates:=candidates||jsonb_build_array(jsonb_build_object('store_id',d.store_id,'kind',d.kind,'rank',n,'source',jsonb_build_object('route_id',r.id,'source_date',a->>'source_date','name',r.name,'kind',d.kind)));
  end loop;
 end loop;
 if not sync_private.combination_person(p_seller,op) then raise exception 'Selecciona un prospectista activo de este operador.' using errcode='42501'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('id','combination-stop:'||s.store_id,'store_id',s.store_id,'route_id',normalized->0->>'route_id','sequence',s.rank,'is_active',true,
 'stop_kind',case when s.prospect then 'prospect' else 'route' end,
 'prospect_id',(select p.id from public.prospects p where p.store_id=s.store_id and p.prospectist_user_id=p_seller and p.deleted_at is null and p.status='EN_PRUEBA' order by p.id limit 1),
 'combination_sources',s.origins,'stores',sync_private.combination_store(s.store_id)) order by s.rank,s.store_id),'[]') into selected
 from (select (x->>'store_id')::uuid store_id,min((x->>'rank')::integer) rank,bool_or(x->>'kind'='prospect') prospect,
 jsonb_agg(x->'source' order by (x->>'rank')::integer) origins from jsonb_array_elements(candidates) x group by x->>'store_id') s
 join public.stores st on st.id=s.store_id and st.owner_operator_id=op and st.deleted_at is null and coalesce(st.operative_status,'activa')<>'inactiva';
 duplicates:=jsonb_array_length(candidates)-jsonb_array_length(selected);
 select coalesce(jsonb_agg(x order by (x->>'sequence')::integer),'[]') into eligible from jsonb_array_elements(selected) x where not exists(
 select 1 from public.visits v where v.operator_id=op and v.store_id=(x->>'store_id')::uuid and v.deleted_at is null
 and ((v.status='en_curso') or (v.departure_at is not null and v.status in ('cerrada','completada','completed','closed','FINALIZADA') and coalesce(v.final_outcome,'') not in ('TIENDA_CERRADA','TENDERO_AUSENTE','NO_ESTABA_TENDERO')
 and (coalesce(v.arrival_at,v.created_at) at time zone 'America/Mexico_City')::date between (select date_trunc('week',max((z->>'source_date')::date)::timestamp)::date from jsonb_array_elements(x->'combination_sources') z) and p_date)));
 attended:=jsonb_array_length(selected)-jsonb_array_length(eligible);
 return jsonb_build_object('actor_id',auth.uid(),'seller_id',p_seller,'operator_id',op,'work_date',p_date,'sources',normalized,'stops',eligible,
 'duplicate_count',duplicates,'attended_count',attended,'fingerprint',md5(jsonb_build_array(p_seller,p_date,normalized,eligible)::text));
end; $$;

create function sync_private.route_combination_day(p_seller uuid,p_date date) returns jsonb language plpgsql security definer set search_path='' as $$
declare p sync_private.route_combinations%rowtype;
begin
 if auth.uid() is null then raise exception 'Inicia sesión para consultar tu recorrido.' using errcode='42501'; end if;
 select * into p from sync_private.route_combinations c where c.seller_id=p_seller and c.work_date=p_date and c.status='confirmed';
 if not found then
  if p_seller<>auth.uid() and not sync_private.has_role(array['Administrador','Supervisor']) then raise exception 'Sin permiso para consultar a otra persona.' using errcode='42501'; end if;
  return jsonb_build_object('actor_id',auth.uid(),'plan',null,'confirmed_requests',(select coalesce(jsonb_agg(id),'[]') from sync_private.route_combination_receipts where actor_id=auth.uid()));
 end if;
 if not (sync_private.combination_manager(p.operator_id) or p_seller=auth.uid() and sync_private.is_member(p.operator_id) and sync_private.has_role(array['Prospector'])) then raise exception 'Sin permiso para este recorrido.' using errcode='42501'; end if;
 return jsonb_build_object('actor_id',auth.uid(),'plan',sync_private.combination_value(p),'confirmed_requests',(select coalesce(jsonb_agg(id),'[]') from sync_private.route_combination_receipts where actor_id=auth.uid()));
end; $$;

create function sync_private.route_combination_admin(p_operator uuid,p_date date) returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 if not sync_private.combination_manager(p_operator) then raise exception 'Solo Administración o Supervisión de este operador.' using errcode='42501'; end if;
 return jsonb_build_object('actor_id',auth.uid(),'operator_id',p_operator,'today',(clock_timestamp() at time zone 'America/Mexico_City')::date,
 'confirmed_requests',(select coalesce(jsonb_agg(id),'[]') from sync_private.route_combination_receipts where actor_id=auth.uid()),
 'staff',(select coalesce(jsonb_agg(jsonb_build_object('id',p.user_id,'name',coalesce(nullif(p.display_name,''),p.full_name)) order by p.full_name),'[]') from public.user_profiles p where sync_private.combination_person(p.user_id,p_operator)),
 'routes',(select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'name',r.name,'visit_day',r.visit_day) order by r.name),'[]') from public.routes r where r.owner_operator_id=p_operator and r.is_active and r.deleted_at is null),
 'plans',(select coalesce(jsonb_agg(sync_private.combination_value(p) order by p.work_date desc,p.created_at desc),'[]') from sync_private.route_combinations p where p.operator_id=p_operator and p.work_date between p_date-90 and p_date+30));
end; $$;

create function sync_private.route_combination_response(request_id uuid,p sync_private.route_combinations) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('ok',true,'id',request_id,'actor_id',auth.uid(),'plan',sync_private.combination_value(p),
 'journey',(select to_jsonb(j) from public.seller_journeys j where j.id=p.journey_id),
 'execution',(select to_jsonb(e) from public.route_executions e where e.id=p.execution_id))
$$;
revoke all on function sync_private.route_combination_response(uuid,sync_private.route_combinations) from public,anon,authenticated;

create function sync_private.route_combination_command(p_id uuid,p_command jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare actor uuid:=auth.uid(); action text:=p_command->>'action'; old sync_private.route_combination_receipts%rowtype;
 p sync_private.route_combinations%rowtype; before_value jsonb; proposal jsonb; selected jsonb; item jsonb; excluded jsonb; seller uuid; op uuid; day date; jid uuid; eid uuid;
 today date:=(clock_timestamp() at time zone 'America/Mexico_City')::date; started timestamptz;
begin
 if actor is null or p_id is null or jsonb_typeof(p_command) is distinct from 'object' then raise exception 'Sesión y solicitud válidas requeridas.' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('combination-request:'||p_id,0));
 select * into old from sync_private.route_combination_receipts where id=p_id;
 if found then
  if old.actor_id<>actor or old.command<>p_command then raise exception 'La solicitud ya fue usada con otros datos.' using errcode='PT409'; end if;
  select * into p from sync_private.route_combinations where id=old.plan_id;
  if not (sync_private.combination_manager(p.operator_id) or p.seller_id=actor and sync_private.combination_person(actor,p.operator_id)) then raise exception 'Sin permiso para recuperar esta solicitud.' using errcode='42501'; end if;
  return sync_private.route_combination_response(p_id,p);
 end if;
 if action='confirm' then seller:=(p_command->>'seller_id')::uuid;
 else select seller_id into seller from sync_private.route_combinations where id=(p_command->>'plan_id')::uuid; end if;
 if seller is null then raise exception 'No se encontró el recorrido.' using errcode='23514'; end if;
 -- Shares the existing journey lock: confirmation/cancellation cannot race a real start.
 perform pg_advisory_xact_lock(hashtextextended(seller::text,711));
 if action='confirm' then
  day:=(p_command->>'work_date')::date;
  proposal:=sync_private.route_combination_preview(seller,day,p_command->'sources');
  op:=(proposal->>'operator_id')::uuid;
  if proposal->>'fingerprint' is distinct from p_command->>'fingerprint' then raise exception 'Las visitas o las tiendas cambiaron. Vuelve a revisar el recorrido antes de confirmar.' using errcode='PT409'; end if;
  if exists(select 1 from public.seller_journeys j where j.seller_id=seller and j.status='active' and j.deleted_at is null) or exists(select 1 from public.route_executions e where e.seller_id=seller and e.status='active' and e.deleted_at is null) then raise exception 'Este prospectista tiene una jornada abierta. Revisa su cierre antes de combinar rutas.' using errcode='PT409'; end if;
  if exists(select 1 from sync_private.route_combinations c where c.seller_id=seller and c.work_date=day and c.status='confirmed') then raise exception 'Ya tiene una combinación para esta fecha. Revísala antes de crear otra.' using errcode='PT409'; end if;
  excluded:=coalesce(p_command->'excluded','[]');
  if jsonb_typeof(excluded) is distinct from 'array' or exists(select 1 from jsonb_array_elements_text(excluded) x where not exists(select 1 from jsonb_array_elements(proposal->'stops') s where s->>'store_id'=x)) then raise exception 'La selección de tiendas no coincide con la propuesta.' using errcode='23514'; end if;
  select coalesce(jsonb_agg(x order by ord),'[]') into selected from jsonb_array_elements(proposal->'stops') with ordinality s(x,ord) where not exists(select 1 from jsonb_array_elements_text(excluded) z where z=x->>'store_id');
  if jsonb_array_length(selected)=0 or length(trim(coalesce(p_command->>'reason',''))) not between 3 and 500 then raise exception 'Incluye al menos una visita e indica el motivo.' using errcode='23514'; end if;
  insert into sync_private.route_combinations(id,seller_id,operator_id,work_date,primary_route_id,name,sources,stops,reason,created_by)
  values(p_id,seller,op,day,((proposal->'sources')->0->>'route_id')::uuid,(select string_agg(x->>'name',' + ' order by n) from jsonb_array_elements(proposal->'sources') with ordinality s(x,n)),proposal->'sources',selected,trim(p_command->>'reason'),actor) returning * into p;
 else
  select * into p from sync_private.route_combinations where id=(p_command->>'plan_id')::uuid for update;
  if p.status<>'confirmed' then raise exception 'Esta combinación fue cancelada. Actualiza tu ruta.' using errcode='PT409'; end if;
  before_value:=to_jsonb(p);
  if action='cancel' then
   if not sync_private.combination_manager(p.operator_id) then raise exception 'Solo Administración o Supervisión puede cancelar.' using errcode='42501'; end if;
   if p.revision is distinct from (p_command->>'revision')::integer or p.started_at is not null or exists(select 1 from public.seller_journeys j where j.seller_id=seller and j.status='active' and j.deleted_at is null)
    or exists(select 1 from public.visits v where v.seller_id=seller and v.route_id=p.primary_route_id and v.deleted_at is null and v.created_at>=p.created_at and (v.created_at at time zone 'America/Mexico_City')::date=p.work_date) then raise exception 'El recorrido ya cambió o comenzó. No se puede retirar ni reiniciar su avance.' using errcode='PT409'; end if;
   update sync_private.route_combinations set status='cancelled',revision=revision+1 where id=p.id returning * into p;
  elsif action='start' then
   if actor<>seller or not sync_private.combination_person(seller,p.operator_id) or not sync_private.has_role(array['Prospector']) then raise exception 'Solo el prospectista asignado puede iniciar su recorrido.' using errcode='42501'; end if;
   if p.work_date<>today then raise exception 'La combinación solo se puede iniciar en su fecha programada.' using errcode='PT409'; end if;
   if p.started_at is null then
    if exists(select 1 from public.seller_journeys j where j.seller_id=seller and j.status='active' and j.deleted_at is null)
     or exists(select 1 from public.route_executions e where e.seller_id=seller and e.status='active' and e.deleted_at is null) then raise exception 'Hay otra jornada abierta. Revisa su cierre antes de iniciar.' using errcode='PT409'; end if;
    if exists(select 1 from public.seller_journeys j where j.seller_id=seller and j.status='completed' and j.deleted_at is null and (j.started_at at time zone 'America/Mexico_City')::date=today) then raise exception 'Tu jornada de hoy ya terminó. Revisa la autorización de una jornada adicional desde Mi día.' using errcode='PT409'; end if;
    started:=clock_timestamp();jid:=gen_random_uuid();eid:=gen_random_uuid();
    insert into public.seller_journeys(id,seller_id,operator_id,route_id,started_at,finished_at,status) values(jid,seller,p.operator_id,p.primary_route_id,started,null,'active');
    insert into public.route_executions(id,route_assignment_id,route_id,seller_id,operator_id,started_at,completed_at,current_store_id,status)
     values(eid,null,p.primary_route_id,seller,p.operator_id,started,null,null,'active');
    update sync_private.route_combinations set started_at=started,journey_id=jid,execution_id=eid,revision=revision+1 where id=p.id returning * into p;
   end if;
  else raise exception 'Operación de combinación no válida.' using errcode='23514';
  end if;
 end if;
 insert into sync_private.route_combination_audit(plan_id,actor_id,action,previous_value,confirmed_value) values(p.id,actor,action,before_value,to_jsonb(p));
 insert into sync_private.route_combination_receipts(id,actor_id,command,plan_id) values(p_id,actor,p_command,p.id);
 return sync_private.route_combination_response(p_id,p);
end; $$;

revoke all on function sync_private.route_combination_preview(uuid,date,jsonb),sync_private.route_combination_day(uuid,date),sync_private.route_combination_admin(uuid,date),sync_private.route_combination_command(uuid,jsonb) from public,anon;
grant execute on function sync_private.route_combination_preview(uuid,date,jsonb),sync_private.route_combination_day(uuid,date),sync_private.route_combination_admin(uuid,date),sync_private.route_combination_command(uuid,jsonb) to authenticated;
create function public.route_combination_preview(p_seller uuid,p_date date,p_sources jsonb) returns jsonb language sql security invoker set search_path='' as $$select sync_private.route_combination_preview(p_seller,p_date,p_sources)$$;
create function public.route_combination_day(p_seller uuid,p_date date) returns jsonb language sql security invoker set search_path='' as $$select sync_private.route_combination_day(p_seller,p_date)$$;
create function public.route_combination_admin(p_operator uuid,p_date date) returns jsonb language sql security invoker set search_path='' as $$select sync_private.route_combination_admin(p_operator,p_date)$$;
create function public.route_combination_command(p_id uuid,p_command jsonb) returns jsonb language sql security invoker set search_path='' as $$select sync_private.route_combination_command(p_id,p_command)$$;
revoke all on function public.route_combination_preview(uuid,date,jsonb),public.route_combination_day(uuid,date),public.route_combination_admin(uuid,date),public.route_combination_command(uuid,jsonb) from public,anon;
grant execute on function public.route_combination_preview(uuid,date,jsonb),public.route_combination_day(uuid,date),public.route_combination_admin(uuid,date),public.route_combination_command(uuid,jsonb) to authenticated;
notify pgrst,'reload schema';
create function sync_private.route_combination_history(p_seller uuid) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or (auth.uid()<>p_seller and not sync_private.has_role(array['Administrador','Supervisor'])) then raise exception 'Sin permiso para consultar este historial.' using errcode='42501'; end if;
 return jsonb_build_object('actor_id',auth.uid(),'plans',(select coalesce(jsonb_agg(sync_private.combination_value(c) order by c.work_date),'[]') from sync_private.route_combinations c
 where c.seller_id=p_seller and c.status='confirmed' and (sync_private.combination_manager(c.operator_id) or c.seller_id=auth.uid() and sync_private.is_member(c.operator_id))));
end; $$;
create function sync_private.route_combination_monitor(p_actor uuid) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or auth.uid()<>p_actor or not sync_private.has_role(array['Administrador','Supervisor']) then raise exception 'Sin permiso para Monitoreo.' using errcode='42501'; end if;
 return jsonb_build_object('actor_id',auth.uid(),'plans',(select coalesce(jsonb_agg(sync_private.combination_value(c)),'[]') from sync_private.route_combinations c
 where c.status='confirmed' and sync_private.combination_manager(c.operator_id) and (c.work_date=(clock_timestamp() at time zone 'America/Mexico_City')::date
 or exists(select 1 from public.seller_journeys j where j.id=c.journey_id and j.status='active' and j.deleted_at is null))));
end; $$;
revoke all on function sync_private.route_combination_history(uuid),sync_private.route_combination_monitor(uuid) from public,anon;
grant execute on function sync_private.route_combination_history(uuid),sync_private.route_combination_monitor(uuid) to authenticated;
create function public.route_combination_history(p_seller uuid) returns jsonb language sql security invoker set search_path='' as $$select sync_private.route_combination_history(p_seller)$$;
create function public.route_combination_monitor(p_actor uuid) returns jsonb language sql security invoker set search_path='' as $$select sync_private.route_combination_monitor(p_actor)$$;
revoke all on function public.route_combination_history(uuid),public.route_combination_monitor(uuid) from public,anon;
grant execute on function public.route_combination_history(uuid),public.route_combination_monitor(uuid) to authenticated;
commit;

;
