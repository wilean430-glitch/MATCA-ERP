-- A transfer changes future weekdays only. Keep historical weekdays keyed by
-- the first day of each new schedule, including multiple moves of one trial.
alter table public.prospects add column route_trial_calendar jsonb;
create function sync_private.trial_weekday_at(history jsonb, current_day text, slot date)
returns integer language sql immutable set search_path='' as $$
 select sync_private.prospect_weekday(coalesce(
 (select j->>'day' from jsonb_array_elements(history) with ordinality e(j,n)
 where slot<(j->>'until')::date order by n limit 1),current_day))
$$;
revoke all on function sync_private.trial_weekday_at(jsonb,text,date) from public,anon;
grant execute on function sync_private.trial_weekday_at(jsonb,text,date) to authenticated;

-- Only the owner executing the reviewed RPC may write the schedule ledger.
create function sync_private.protect_route_trial_calendar() returns trigger language plpgsql set search_path='' as $$
begin
 if (tg_op='INSERT' and new.route_trial_calendar is not null)
 or (tg_op='UPDATE' and (new.route_trial_calendar is distinct from old.route_trial_calendar
 or (old.route_trial_calendar is not null and old.status in ('EN_PRUEBA','ESPERA_RUTA')
 and (new.visit_day is distinct from old.visit_day or new.suggested_route_id is distinct from old.suggested_route_id
 or new.first_sale_id is distinct from old.first_sale_id or new.store_id is distinct from old.store_id
 or new.prospectist_user_id is distinct from old.prospectist_user_id)))) then
   if current_user<>pg_get_userbyid((select proowner from pg_proc where oid='sync_private.protect_route_trial_calendar()'::regprocedure))
   then raise exception 'El seguimiento cambió de ruta. Sincroniza antes de volver a guardar.'; end if;
 end if;
 return new;
end $$;
create trigger a_protect_route_trial_calendar before insert or update on public.prospects
 for each row execute function sync_private.protect_route_trial_calendar();

-- Modify only known calendar expressions, retaining the installed recovery and
-- combined-visit rules. Abort on schema drift instead of replacing unknown code.
do $patch$
declare
 f regprocedure; def text; old_expr text;
begin
 foreach f in array array['sync_private.guard_prospect_trial_review()'::regprocedure,
 'sync_private.combination_base_day_stores(uuid,uuid,date)'::regprocedure] loop
   def:=pg_get_functiondef(f);
   if f='sync_private.guard_prospect_trial_review()'::regprocedure then
     old_expr:='extract(dow from sync_private.trial_visit_date(v))=expected_day';
     if array_length(string_to_array(def,old_expr),1)<>3 or position('first_due := first_due +' in def)=0
       or position('if tg_op = ''UPDATE'' and old.trial_decision is not null then' in def)=0 then raise exception 'Revisar versión del calendario de prueba'; end if;
     def:=replace(def,old_expr,'extract(dow from sync_private.trial_visit_date(v))=sync_private.trial_weekday_at(new.route_trial_calendar,new.visit_day,sync_private.trial_visit_date(v))');
     def:=replace(def,'first_due := first_due + ((expected_day-extract(dow from first_due)::integer+7)%7);',
       'first_due := sync_private.next_route_date(coalesce(new.route_trial_calendar->0->>''day'',new.visit_day),first_due);');
     def:=replace(def,'if tg_op = ''UPDATE'' and old.trial_decision is not null then',
       'if tg_op=''UPDATE'' and new.route_trial_calendar is distinct from old.route_trial_calendar then return new; end if;
        if tg_op = ''UPDATE'' and old.trial_decision is not null then');
     if position('sync_private.next_route_date(coalesce(new.route_trial_calendar' in def)=0 then raise exception 'Revisar primer seguimiento'; end if;
   else
     old_expr:='extract(dow from sync_private.trial_visit_date(v))=sync_private.prospect_weekday(p.visit_day)';
     if array_length(string_to_array(def,old_expr),1)<>3 or position('base.start_day+((sync_private.prospect_weekday(p.visit_day)' in def)=0 then raise exception 'Revisar versión del recorrido'; end if;
     def:=replace(def,old_expr,'extract(dow from sync_private.trial_visit_date(v))=sync_private.trial_weekday_at(p.route_trial_calendar,p.visit_day,sync_private.trial_visit_date(v))');
     def:=replace(def,'base.start_day+((sync_private.prospect_weekday(p.visit_day)','base.start_day+((sync_private.prospect_weekday(coalesce(p.route_trial_calendar->0->>''day'',p.visit_day))');
   end if;
   execute def;
 end loop;
end $patch$;

-- Retire direct writes by old clients. Keep the atomic transfer and all its
-- existing integrity checks except the blanket prospect veto, replaced below.
do $upgrade$
declare f regprocedure:='public.transfer_fixed_stops(uuid,uuid,uuid[],text,boolean,uuid[],uuid[],text,text)'::regprocedure;
 def text:=pg_get_functiondef(f); veto text:=$veto$ if exists(select from public.prospects where deleted_at is null and status in ('EN_PRUEBA','ESPERA_RUTA')
 and (store_id=any(affected) or (p_merge and suggested_route_id=p_from)))
 then raise exception 'Hay prospectos en seguimiento. Revisa su asignación antes de continuar.'; end if;$veto$;
begin
 if position(veto in replace(def,chr(13),''))=0 then raise exception 'Revisar versión del traslado'; end if;
 execute replace(replace(def,chr(13),''),veto,'');
end $upgrade$;
revoke execute on function public.transfer_fixed_stops(uuid,uuid,uuid[],text,boolean,uuid[],uuid[],text,text),
 public.reactivate_and_merge_fixed_stops(uuid,uuid,uuid[],text,boolean,uuid[],uuid[],text,text) from public,anon,authenticated;
create table sync_private.fixed_route_receipts(
 actor uuid not null, request_id uuid not null, payload jsonb not null, result jsonb not null,
 created_at timestamptz not null default now(),primary key(actor,request_id));
revoke all on sync_private.fixed_route_receipts from public,anon,authenticated;

-- Preview and confirmation share the same checks. Serialize only the short
-- confirmation, never wait behind field writes or contact external services.
create function public.review_fixed_routes(p_plan jsonb,p_token text default null,p_request uuid default null)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='4s' as $$
declare
 a public.routes; b public.routes; src uuid[]; dst uuid[]; moving uuid[]; affected uuid[];
 trials uuid[]; workers uuid[]; errors text[]:='{}'; r record;
 t date:=(now() at time zone 'America/Mexico_City')::date;
 d text:=p_plan->>'day'; m boolean:=(p_plan->>'merge')::boolean;
 actor uuid:=auth.uid(); receipt sync_private.fixed_route_receipts;
 token text; result jsonb; n int; op uuid; names text;
begin
 if actor is null or sync_private.has_role(array['Administrador','Supervisor']) is not true
 then raise exception 'Revisa tu sesión y permiso de administración o supervisión.'; end if;
 if p_plan->>'version' is distinct from '1' or m is null or sync_private.prospect_weekday(d) is null
 or (p_token is null)<>(p_request is null) then raise exception 'Actualiza MATCA y revisa el día elegido.'; end if;
 if p_request is not null then
   perform pg_advisory_xact_lock(hashtextextended(actor::text||p_request::text,0));
   select * into receipt from sync_private.fixed_route_receipts where request_id=p_request and fixed_route_receipts.actor=auth.uid();
   if found then
     if receipt.payload<>p_plan then raise exception 'El intento corresponde a otra selección.'; end if;
     return receipt.result;
   end if;
   lock table public.routes,public.route_stores,public.stores,public.prospects,public.route_assignments
     in share row exclusive mode nowait;
   lock table public.visits,public.sales,public.payments,public.seller_journeys,public.route_executions,
     public.visit_recoveries,sync_private.route_combinations in share mode nowait;
 end if;
 select * into a from public.routes where id=(p_plan->>'source')::uuid;
 select * into b from public.routes where id=(p_plan->>'target')::uuid;
 op:=a.owner_operator_id;
 if a.id is null or b.id is null or op is null or op is distinct from b.owner_operator_id
 or sync_private.can_supervise(op) is not true or sync_private.is_member(op) is not true
 then raise exception 'Elige dos rutas del mismo operador con permiso vigente.'; end if;
 if a.id=b.id or a.deleted_at is not null or a.is_active is not true then errors:=errors||array['Elige un origen activo distinto del destino.']; end if;
 if b.deleted_at is not null or b.is_active is null or (not m and not b.is_active)
 or (p_plan->>'reactivate')::boolean is distinct from (not b.is_active)
 then errors:=errors||array['Actualiza el destino. Solo puedes reactivar al unir y nunca si está archivado.']; end if;
 if (not m and d is distinct from b.visit_day) or a.visit_day is distinct from p_plan->>'oldSource'
 or b.visit_day is distinct from p_plan->>'oldTarget' then errors:=errors||array['Cambió el día. Actualiza ambas rutas.']; end if;
 src:=array(select store_id from public.route_stores where route_id=a.id and is_active order by 1);
 dst:=array(select store_id from public.route_stores where route_id=b.id and is_active order by 1);
 moving:=array(select value::uuid from jsonb_array_elements_text(p_plan->'move') order by 1);
 if src<>array(select value::uuid from jsonb_array_elements_text(p_plan->'from') order by 1)
 or dst<>array(select value::uuid from jsonb_array_elements_text(p_plan->'before') order by 1)
 or cardinality(moving)=0 or not moving<@src or cardinality(moving)<>(select count(distinct x) from unnest(moving)x)
 or (m and moving<>src) then raise exception 'Actualiza las listas y selecciona las tiendas de nuevo.'; end if;
 if b.max_stores>0 and cardinality(dst||moving)>b.max_stores then
 errors:=errors||array[format('%s necesita %s espacios más. Amplía el cupo.',b.name,cardinality(dst||moving)-b.max_stores)]; end if;
 affected:=case when m then src||dst else moving end;
 for r in select s.name,s.id,s.route_id,x.k from (select id,count(*) k from unnest(src||dst) id group by id)x
 left join public.stores s on s.id=x.id and s.owner_operator_id=op and s.deleted_at is null loop
   if r.id is null then errors:=errors||array['Revisa tiendas eliminadas o de otro operador.'];
   elsif r.k>1 or (r.route_id is not null and r.route_id<>case when r.id=any(src) then a.id else b.id end)
     or exists(select from public.route_stores where store_id=r.id and is_active and route_id not in(a.id,b.id))
   then errors:=errors||array[format('%s tiene asignaciones incompatibles. Corrige la ruta fija.',r.name)]; end if;
 end loop;
 if m then
 select string_agg(name,', ') into names from public.stores where route_id=a.id and deleted_at is null and owner_operator_id=op and not id=any(src);
 if names is not null then errors:=errors||array['Revisa tiendas fuera de la lista de origen: '||names]; end if;
 end if;
 trials:=array(select id from public.prospects where deleted_at is null and status in ('EN_PRUEBA','ESPERA_RUTA')
 and (store_id=any(moving) or (m and (suggested_route_id=a.id or (d is distinct from b.visit_day and
 (suggested_route_id=b.id or store_id=any(dst)))))) order by id);
 for r in select p.*,s.name as shop,s.owner_operator_id,s.deleted_at as removed from public.prospects p
 left join public.stores s on s.id=p.store_id where p.id=any(trials) loop
   if r.owner_operator_id is distinct from op or r.removed is not null then
     errors:=errors||array[format('Revisa el operador y la tienda del seguimiento %s.',left(r.id::text,8))];
   elsif (r.suggested_route_id is not null and r.suggested_route_id not in (a.id,b.id))
    or (r.status='ESPERA_RUTA' and r.store_id=any(affected))
    or (r.status='EN_PRUEBA' and (r.first_sale_id is null or r.prospectist_user_id is null or not exists(select from public.sales x where x.id=r.first_sale_id and x.seller_id=r.prospectist_user_id and x.store_id=r.store_id and x.deleted_at is null and x.total>0 and x.status not in ('cancelada','cancelado','cancelled','canceled','anulada'))
       or sync_private.prospect_weekday(r.visit_day) is null or r.trial_decision is not null))
   then errors:=errors||array[format('%s: revisa su seguimiento y asignación antes de mover.',r.shop)];
   else affected:=array_append(affected,r.store_id); end if;
 end loop;
 for r in select id,name from public.stores where id=any(affected) and owner_operator_id=op loop
   if exists(select from public.visits where store_id=r.id and deleted_at is null and status='en_curso')
   then errors:=errors||array[r.name||': termina la visita abierta.']; end if;
   if exists(select from public.visits where store_id=r.id and deleted_at is null and
     ((coalesce(arrival_at,created_at) at time zone 'America/Mexico_City')::date=t or (departure_at at time zone 'America/Mexico_City')::date=t))
   then errors:=errors||array[r.name||': visita de hoy. Espera a mañana.']; end if;
   if exists(select from public.sales where store_id=r.id and deleted_at is null and (coalesce(sold_at,created_at) at time zone 'America/Mexico_City')::date=t)
   then errors:=errors||array[r.name||': venta de hoy. Espera a mañana.']; end if;
   if exists(select from public.payments where store_id=r.id and deleted_at is null and (coalesce(paid_at,created_at) at time zone 'America/Mexico_City')::date=t)
   then errors:=errors||array[r.name||': cobro de hoy. Espera a mañana.']; end if;
 end loop;

 for r in select rt.name,j.*,u.full_name from (
 select 'jornada' kind,route_id,seller_id,started_at from public.seller_journeys where status='active' and deleted_at is null
 union all select 'ejecución',route_id,seller_id,started_at from public.route_executions where status='active' and deleted_at is null
 ) j join public.routes rt on rt.id=j.route_id left join public.user_profiles u on u.user_id=j.seller_id
 where j.route_id in(a.id,b.id) loop
 errors:=errors||array[format('%s: termina la %s de %s (%s).',r.name,r.kind,coalesce(r.full_name,'responsable'),(r.started_at at time zone 'America/Mexico_City')::date)];
 end loop;
 for r in select * from sync_private.route_combinations c where c.status='confirmed' and c.work_date>=t and c.operator_id=op
 and (c.primary_route_id in(a.id,b.id) or exists(select from jsonb_array_elements(c.sources) j where j->>'route_id' in(a.id::text,b.id::text))
 or exists(select from jsonb_array_elements(c.stops) j where (j->>'store_id')::uuid=any(affected))) loop
 errors:=errors||array[format('Revisa la combinación %s del %s antes de mover.',r.name,r.work_date)];
 end loop;
 for r in select v.*,s.name from public.visit_recoveries v left join public.stores s on s.id=v.store_id and s.owner_operator_id=op
 where v.operator_id=op and (v.status='pending' or (v.status='approved' and v.target_date>=t))
 and (v.store_id=any(affected) or (m and a.id in(v.source_route_id,v.target_route_id))
 or (d is distinct from b.visit_day and v.target_route_id=b.id)) loop
 errors:=errors||array[format('Resuelve la reprogramación de %s (%s).',r.name,coalesce(r.target_date,r.source_date))];
 end loop;
 workers:=array[a.default_seller_id,b.default_seller_id]||array(select user_id from public.route_assignments
 where route_id in(a.id,b.id) and is_active and assigned_date>=t)||array(select prospectist_user_id from public.prospects where id=any(trials));
 for r in select distinct coalesce(u.full_name,'Vendedor') as who from public.sync_device_health h
 left join public.user_profiles u on u.user_id=h.user_id
 where h.user_id=any(workers) and h.received_at>=now()-interval '24 hours'
 and exists(select from jsonb_each_text(h.status) s where s.key in ('pending','syncing','waiting','errors','unknown_owner') and s.value not in ('0','false','')) loop
 errors:=errors||array[r.who||': sincroniza el celular antes de continuar.'];
 end loop;
 token:=md5(jsonb_build_array(t,p_plan,a,b,
 (select jsonb_agg(rs order by rs.id) from public.route_stores rs where route_id in(a.id,b.id)),
 (select jsonb_agg(p order by p.id) from public.prospects p where id=any(trials)),
 (select jsonb_agg(s order by s.id) from public.stores s where s.id=any(src||dst||affected)),
 (select jsonb_agg(ra order by to_jsonb(ra)) from public.route_assignments ra where route_id in(a.id,b.id) and is_active and assigned_date>=t))::text);
 result:=jsonb_build_object('token',token,'blockers',errors,'trials',cardinality(trials),
 'otherSeller',(select count(*) from public.prospects where id=any(trials) and prospectist_user_id is distinct from b.default_seller_id),
 'transfers',(select count(*) from public.prospects where id=any(trials) and suggested_route_id=a.id),
 'weekly',(select count(*) from public.stores where id=any(dst||moving) and lower(trim(visit_frequency))='semanal'),
 'fortnightly',(select count(*) from public.stores where id=any(dst||moving) and lower(trim(visit_frequency))='quincenal'),
 'firstWeek',(select count(*) from public.stores s join public.route_stores rs on rs.store_id=s.id and rs.is_active
 where s.id=any(dst||moving) and rs.route_id in(a.id,b.id) and lower(trim(s.visit_frequency))='quincenal'
 and sync_private.route_store_due(s.visit_frequency,coalesce(rs.visit_cycle_start_date,s.visit_cycle_start_date),sync_private.next_route_date(d,greatest(t,b.first_visit_date)))),
 'assignments',(select count(*) from public.route_assignments where m and is_active and assigned_date>=t
 and (route_id=a.id or (route_id=b.id and b.visit_day is distinct from d and extract(dow from assigned_date)<>sync_private.prospect_weekday(d)))),
 'saved',false);
 if p_request is null then return result; end if;
 if token<>p_token then raise exception 'Algo cambió. Revisa otra vez el resumen.'; end if;
 if cardinality(errors)>0 then return result; end if;
 if not b.is_active then
 n:=public.reactivate_and_merge_fixed_stops(a.id,b.id,moving,d,m,src,dst,b.visit_day,a.visit_day);
 else
 n:=public.transfer_fixed_stops(a.id,b.id,moving,d,m,src,dst,b.visit_day,a.visit_day);
 end if;
 update public.prospects p set suggested_route_id=b.id,
 route_trial_calendar=case when p.status='EN_PRUEBA'
 then coalesce(p.route_trial_calendar,'[]'::jsonb)||jsonb_build_array(jsonb_build_object('day',p.visit_day,'until',t))
 else p.route_trial_calendar end,
 visit_day=case when p.status='EN_PRUEBA' then lower(d) else p.visit_day end,updated_at=now()
 where id=any(trials);
 if (select count(*) from public.prospects where id=any(trials) and suggested_route_id=b.id and status in ('EN_PRUEBA','ESPERA_RUTA'))<>cardinality(trials)
 then raise exception 'Cambió el seguimiento. Se canceló el traslado.'; end if;
 result:=result||jsonb_build_object('saved',true,'total',n);
 insert into sync_private.fixed_route_receipts(actor,request_id,payload,result) values(actor,p_request,p_plan,result);
 return result;
exception when lock_not_available then raise exception 'Hay cambios en curso. Espera unos segundos y vuelve a revisar.';
end $$;
revoke all on function public.review_fixed_routes(jsonb,text,uuid) from public,anon;
grant execute on function public.review_fixed_routes(jsonb,text,uuid) to authenticated;
