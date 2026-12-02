begin;
create table sync_private.denue_catalog(id text primary key,payload jsonb not null);
create table sync_private.denue_source(id boolean primary key default true check(id),payload jsonb not null);
create table sync_private.denue_plans(id uuid primary key,operator_id uuid not null references public.operators(id),created_by uuid not null references auth.users(id),assignee uuid references auth.users(id),payload jsonb not null);
create index denue_plans_operator on sync_private.denue_plans(operator_id,assignee);
create table sync_private.denue_claims(operator_id uuid not null, business_id text not null references sync_private.denue_catalog(id),plan_id uuid not null references sync_private.denue_plans(id),owner_id uuid not null references auth.users(id),primary key(operator_id,business_id));
create table sync_private.denue_leads(operator_id uuid not null,business_id text not null,plan_id uuid not null references sync_private.denue_plans(id),owner_id uuid not null references auth.users(id),store_id uuid not null unique,prospect_id uuid not null unique,followup_id uuid not null unique,created_at timestamptz not null default now(),payload jsonb not null,primary key(operator_id,business_id),foreign key(operator_id,business_id) references sync_private.denue_claims(operator_id,business_id));
create table sync_private.denue_proposals(id uuid primary key,operator_id uuid not null,actor_id uuid not null,route_id uuid not null,ids jsonb not null,road jsonb not null,created_at timestamptz not null default now());
create index denue_leads_owner on sync_private.denue_leads(operator_id,owner_id);
alter table sync_private.denue_catalog enable row level security;
alter table sync_private.denue_source enable row level security;
alter table sync_private.denue_plans enable row level security;
alter table sync_private.denue_claims enable row level security;
alter table sync_private.denue_leads enable row level security;
alter table sync_private.denue_proposals enable row level security;
revoke all on sync_private.denue_catalog,sync_private.denue_source,sync_private.denue_plans,sync_private.denue_claims,sync_private.denue_leads,sync_private.denue_proposals from public,anon,authenticated;

create function sync_private.denue_norm(v text) returns text language sql immutable set search_path='' as $$select trim(regexp_replace(lower(translate(coalesce(v,''),'áéíóúñÁÉÍÓÚÑ','aeiounAEIOUN')),'[^a-z0-9]+',' ','g'))$$;
create function sync_private.denue_distance(a float8,b float8,c float8,d float8) returns float8 language sql immutable strict set search_path='' as $$select 6371000*2*asin(sqrt(least(1.0,greatest(0.0,power(sin(radians(c-a)/2),2)+cos(radians(a))*cos(radians(c))*power(sin(radians(d-b)/2),2)))))$$;
create function sync_private.denue_actor(op uuid) returns boolean language plpgsql stable security definer set search_path='' as $$begin
 if auth.uid() is null or not sync_private.is_member(op) or not sync_private.has_role(array['Administrador','Supervisor','Vendedor','Prospector']) then raise exception 'No tienes acceso comercial a este operador.' using errcode='42501';end if;
 return sync_private.has_role(array['Administrador','Supervisor']) and sync_private.can_supervise(op);end$$;

create function sync_private.denue_matches(op uuid,b jsonb,ignore_store uuid default null,ignore_business text default null) returns jsonb language sql stable security definer set search_path='' as $$
 with candidates as (
 select s.id::text id,s.id store_id,s.name,s.phone,coalesce(l.latitude::float8,91) lat,coalesce(l.longitude::float8,181) lon,
 coalesce(p.prospectist_user_id,r.default_seller_id) owner_id,coalesce(p.status,s.commercial_status) status,coalesce(p.visit_day,r.visit_day) visit_day,p.follow_up_due_at next_due
 from public.stores s left join lateral(select latitude,longitude from public.store_locations where store_id=s.id and deleted_at is null order by is_primary desc,id limit 1) l on true
 left join lateral(select * from public.prospects where store_id=s.id and deleted_at is null order by created_at desc limit 1)p on true
 left join lateral(select rr.* from public.route_stores rs join public.routes rr on rr.id=rs.route_id where rs.store_id=s.id and rs.is_active and rs.deleted_at is null and rr.deleted_at is null order by rs.sequence nulls last limit 1)r on true
 where s.owner_operator_id=op and s.deleted_at is null and s.id is distinct from ignore_store
 union all select p.id::text,p.store_id,coalesce(p.commercial_name,p.name),p.phone,p.latitude::float8,p.longitude::float8,p.prospectist_user_id,p.status,p.visit_day,p.follow_up_due_at from public.prospects p
 where p.deleted_at is null and p.latitude is not null and (exists(select 1 from public.stores s where s.id=p.store_id and s.owner_operator_id=op and s.deleted_at is null) or p.store_id is null and exists(select 1 from public.user_operator_memberships m where m.operator_id=op and m.user_id=p.prospectist_user_id and m.active))
 union all select l.business_id,l.store_id,l.payload#>>'{fields,commercial_name}',l.payload#>>'{fields,phone}',(l.payload#>>'{fields,latitude}')::float8,(l.payload#>>'{fields,longitude}')::float8,l.owner_id,'Ficha DENUE reservada',l.payload#>>'{fields,visit_day}',null::timestamptz from sync_private.denue_leads l where l.operator_id=op and l.business_id is distinct from ignore_business and not exists(select 1 from public.stores s where s.id=l.store_id)
 ), measured as(select c.*,sync_private.denue_distance((b->>'lat')::float8,(b->>'lon')::float8,c.lat,c.lon) dist,
 right(regexp_replace(coalesce(c.phone,''),'\D','','g'),10) phone_key,
 sync_private.denue_norm(regexp_replace(lower(c.name),'\m(tienda|abarrotes|six|minisuper|super|de|la|el|los|las|y|comercial|sin|nombre)\M','','g')) name_key,
 sync_private.denue_norm(regexp_replace(lower(b->>'name'),'\m(tienda|abarrotes|six|minisuper|super|de|la|el|los|las|y|comercial|sin|nombre)\M','','g')) biz_name from candidates c), matched as(select m.*,
 ((length(phone_key)=10 and phone_key=right(regexp_replace(coalesce(b->>'phone',''),'\D','','g'),10) and dist<=250) or (length(name_key)>=4 and name_key=biz_name and dist<=100)) strong
 from measured m where dist<=40 or (length(phone_key)=10 and phone_key=right(regexp_replace(coalesce(b->>'phone',''),'\D','','g'),10)) or (length(name_key)>=4 and name_key=biz_name and dist<=250))
 select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'storeId',m.store_id,'name',m.name,'kind',case when strong then 'client' else 'possible' end,'ownerId',owner_id,'ownerName',(select coalesce(display_name,full_name) from public.user_profiles where user_id=m.owner_id and is_active and deleted_at is null limit 1),'status',m.status,'day',m.visit_day,'nextFollowUp',m.next_due,'distance',m.dist,'reason',case when strong then 'Coincide con un registro existente' else 'Revisa nombre, teléfono y ubicación' end)),'[]') from (select distinct on(coalesce(store_id::text,id)) * from matched order by coalesce(store_id::text,id),strong desc,dist) m
$$;

create function sync_private.denue_reconcile(op uuid,biz text) returns void language plpgsql security definer set search_path='' as $$
declare l sync_private.denue_leads; s public.sales; v public.visits; f jsonb; due date; ending date; result jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended('denue:'||op::text,0));
 select * into l from sync_private.denue_leads where operator_id=op and business_id=biz for update;
 if not found or l.owner_id is distinct from auth.uid() or l.payload->>'status'<>'sale_pending' then return;end if;
 select ss.* into s from public.sales ss join public.visits vv on vv.id=ss.visit_id where ss.store_id=l.store_id and ss.seller_id=l.owner_id and ss.seller_operator_id=op
 and ss.deleted_at is null and ss.superseded_by is null and ss.status not in ('cancelada','conflict') and ss.total>0 and ss.seller_flow_receipt_printed_at is not null
 and vv.seller_id=l.owner_id and vv.store_id=l.store_id and vv.operator_id=op and vv.deleted_at is null and vv.status in ('cerrada','completada') and vv.domain_state='FINALIZADA' and vv.final_outcome='VENTA_REALIZADA' and vv.departure_at is not null
 and ss.total=(select coalesce(sum(p.amount),0) from public.payments p where p.visit_id=vv.id and p.seller_id=l.owner_id and p.store_id=l.store_id and p.deleted_at is null and p.status in ('registrado','capturado','synced'))
 and ss.total=(select coalesce(sum(i.subtotal),0) from public.sale_items i where i.sale_id=ss.id and i.deleted_at is null and i.quantity>0)
 and exists(select 1 from public.sale_items i where i.sale_id=ss.id and i.deleted_at is null and i.quantity>0)
 and not exists(select 1 from public.sale_items i where i.sale_id=ss.id and i.deleted_at is null group by i.product_id having sum(i.quantity)<>-(select coalesce(sum(m.quantity),0) from public.movements m where m.visit_id=vv.id and m.store_id=l.store_id and m.seller_id=l.owner_id and m.product_id=i.product_id and m.reason='SALIDA_VENTA_VENDEDOR'))
 order by ss.sold_at,ss.id limit 1;
 if not found then return;end if;
 select * into v from public.visits where id=s.visit_id;f=l.payload->'fields';due=(s.sold_at at time zone 'America/Mexico_City')::date+14;
 due=due+((sync_private.prospect_weekday(f->>'visit_day')-extract(dow from due)::integer+7)%7);ending=due+14;
 insert into public.prospects(id,name,commercial_name,responsible,contact_name,phone,address,reference,notes,latitude,longitude,status,assigned_to,created_by,prospectist_user_id,store_id,detected_at,first_visit_at,first_sale_id,first_sale_at,trial_started_at,trial_ends_at,follow_up_due_at,suggested_route_id,visit_day)
 values(l.prospect_id,f->>'commercial_name',f->>'commercial_name',nullif(f->>'responsible',''),nullif(f->>'responsible',''),nullif(f->>'phone',''),f->>'address',f->>'reference',f->>'notes',(f->>'latitude')::numeric,(f->>'longitude')::numeric,'EN_PRUEBA',l.owner_id,l.owner_id,l.owner_id,l.store_id,l.created_at,v.arrival_at,s.id,s.sold_at,s.sold_at,(ending+time '12:00') at time zone 'America/Mexico_City',(due+time '12:00') at time zone 'America/Mexico_City',(l.payload->>'suggestedRouteId')::uuid,f->>'visit_day');
 insert into public.prospect_followups(id,prospect_id,assigned_user_id,due_at,status,observations) values(l.followup_id,l.prospect_id,l.owner_id,(due+time '12:00') at time zone 'America/Mexico_City','PENDIENTE','Primera venta DENUE finalizada; seguimiento quincenal.');
 update public.stores set commercial_status='trial',converted_from_prospect_id=l.prospect_id where id=l.store_id and owner_operator_id=op;
 result=l.payload||jsonb_build_object('status','trial','firstSaleId',s.id,'firstSaleAt',s.sold_at,'nextVisit',due,'trialEnd',ending,'pendingInterestDate',null,'version',(l.payload->>'version')::int+1,'updatedAt',clock_timestamp());
 update sync_private.denue_leads set payload=result where operator_id=op and business_id=biz;
 update sync_private.denue_plans set payload=jsonb_set(payload,'{onboardings}',coalesce(payload->'onboardings','{}')||jsonb_build_object(biz,result))||jsonb_build_object('version',(payload->>'version')::int+1) where id=l.plan_id;
end$$;

create function sync_private.denue_workspace(op uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare manager boolean; ctx jsonb; ps jsonb; x record;
begin manager=sync_private.denue_actor(op);
 for x in select business_id from sync_private.denue_leads where operator_id=op and owner_id=auth.uid() and payload->>'status'='sale_pending' loop perform sync_private.denue_reconcile(op,x.business_id);end loop;
 select coalesce(jsonb_agg(payload order by payload->>'createdAt' desc),'[]') into ps from sync_private.denue_plans where operator_id=op and (manager or assignee=auth.uid());
 ctx=jsonb_build_object('review',false,'captured_at',clock_timestamp(),'operator_id',op,'admin_id',auth.uid(),'source',coalesce((select payload from sync_private.denue_source where id),'{}'),
 'workers',(select coalesce(jsonb_agg(jsonb_build_object('id',p.user_id,'name',coalesce(nullif(p.display_name,''),p.full_name),'roles',(select coalesce(jsonb_agg(r.name order by r.name),'[]') from public.user_roles ur join public.roles r on r.id=ur.role_id and r.deleted_at is null where ur.user_id=p.user_id and ur.deleted_at is null))),'[]') from public.user_profiles p where p.is_active and p.deleted_at is null and (manager or p.user_id=auth.uid()) and exists(select 1 from public.user_operator_memberships m where m.operator_id=op and m.user_id=p.user_id and m.active)),
 'routes',(select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'name',r.name,'code',r.code,'day',r.visit_day,'sellerId',r.default_seller_id)),'[]') from public.routes r where r.owner_operator_id=op and r.is_active and r.deleted_at is null and (manager or r.default_seller_id=auth.uid() or exists(select 1 from public.route_assignments a where a.route_id=r.id and a.user_id=auth.uid() and a.is_active))),
 'stores',case when manager then (select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'code',s.code,'phone',s.phone,'address',s.address,'status',s.commercial_status,'locations',(select coalesce(jsonb_agg(jsonb_build_object('lat',l.latitude,'lon',l.longitude,'primary',l.is_primary)),'[]') from public.store_locations l where l.store_id=s.id and l.deleted_at is null))),'[]') from public.stores s where s.owner_operator_id=op and s.deleted_at is null) else '[]'::jsonb end,
 'stops',case when manager then (select coalesce(jsonb_agg(jsonb_build_object('routeId',rs.route_id,'storeId',rs.store_id,'sequence',rs.sequence)),'[]') from public.route_stores rs join public.routes r on r.id=rs.route_id where r.owner_operator_id=op and rs.is_active and rs.deleted_at is null and r.deleted_at is null) else '[]'::jsonb end,
 'prospects',case when manager then (select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',coalesce(p.commercial_name,p.name),'phone',p.phone,'address',p.address,'lat',p.latitude,'lon',p.longitude,'storeId',p.store_id,'status',p.status,'ownerId',p.prospectist_user_id,'routeId',p.suggested_route_id,'day',p.visit_day,'nextFollowUp',p.follow_up_due_at,'trialStarted',p.trial_started_at,'trialEnds',p.trial_ends_at,'decision',p.trial_decision)),'[]') from public.prospects p where p.deleted_at is null and (exists(select 1 from public.stores s where s.id=p.store_id and s.owner_operator_id=op) or p.store_id is null and exists(select 1 from public.user_operator_memberships m where m.operator_id=op and m.user_id=p.prospectist_user_id and m.active))) else '[]'::jsonb end);
 return jsonb_build_object('context',ctx,'plans',ps,'catalog',case when manager then (select coalesce(jsonb_agg(payload order by id),'[]') from sync_private.denue_catalog) else '[]'::jsonb end);
end$$;

create function sync_private.denue_action(op uuid,action text,input jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare manager boolean; p sync_private.denue_plans; prop sync_private.denue_proposals; l sync_private.denue_leads; bid text; biz jsonb; ids jsonb; bs jsonb='[]'; matches jsonb; rev jsonb; road jsonb; result jsonb; f jsonb; before_fields jsonb; expected int; plan_id uuid; recipient uuid; dt date; day_key text; target_route uuid; mode text; at_time timestamptz=clock_timestamp(); ev jsonb; old_event jsonb; origin jsonb;
begin
 manager=sync_private.denue_actor(op);if input is null or jsonb_typeof(input)<>'object' or length(input::text)>450000 then raise exception 'Solicitud no válida.' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended('denue:'||op::text,0));
 if action in ('road_context','road_save','draft') then
  if not manager then raise exception 'Solo administración o supervisión puede preparar recorridos.' using errcode='42501';end if;
  ids=input->'ids';if jsonb_typeof(ids) is distinct from 'array' or jsonb_array_length(ids) not between 1 and 20 or (select count(distinct value) from jsonb_array_elements_text(ids))<>jsonb_array_length(ids) then raise exception 'Selecciona de 1 a 20 negocios distintos.';end if;
  target_route=(input->>'routeId')::uuid;if not exists(select 1 from public.routes where id=target_route and owner_operator_id=op and is_active and deleted_at is null) then raise exception 'Ruta no disponible.' using errcode='42501';end if;
  for bid in select value from jsonb_array_elements_text(ids) loop
   select payload into biz from sync_private.denue_catalog where id=bid;if biz is null then raise exception 'Negocio DENUE no disponible.';end if;
   if exists(select 1 from sync_private.denue_claims where operator_id=op and business_id=bid and denue_claims.plan_id is distinct from nullif(input->>'id','')::uuid) then raise exception 'Ese negocio ya tiene un responsable e historial.' using errcode='PT409';end if;
   matches=sync_private.denue_matches(op,biz);
   if exists(select 1 from jsonb_array_elements(matches)m where m->>'kind'<>'possible') then raise exception 'El negocio ya existe en MATCA. Conserva su responsable.' using errcode='PT409';end if;
   if jsonb_array_length(matches)>0 and not coalesce(input->'reviewedIds','[]')?bid then return jsonb_build_object('error','Revisa las coincidencias antes de agregar el negocio.','matches',matches);end if;
   bs=bs||jsonb_build_array(biz);
  end loop;
  if action='road_context' then
   perform pg_advisory_xact_lock(74261903);if (select coalesce(sum(requests),0) from sync_private.road_route_usage where work_date=(at_time at time zone 'America/Mexico_City')::date)>=60 then raise exception 'Se alcanzó el límite diario de cálculos.' using errcode='PT429';end if;
   if exists(select 1 from sync_private.road_route_usage where actor_id=auth.uid() and work_date=(at_time at time zone 'America/Mexico_City')::date and (requests>=30 or last_requested_at>at_time-interval '30 seconds')) then raise exception 'Espera antes de volver a calcular; se conserva tu selección.' using errcode='PT429';end if;
   insert into sync_private.road_route_usage(actor_id,work_date,requests,last_requested_at) values(auth.uid(),(at_time at time zone 'America/Mexico_City')::date,1,at_time) on conflict(actor_id,work_date) do update set requests=sync_private.road_route_usage.requests+1,last_requested_at=at_time;
   select jsonb_build_array(l.latitude,l.longitude) into origin from public.route_stores rs join public.stores s on s.id=rs.store_id join public.store_locations l on l.store_id=s.id and l.deleted_at is null where rs.route_id=target_route and rs.is_active and rs.deleted_at is null and s.owner_operator_id=op and s.deleted_at is null order by rs.sequence,l.is_primary desc,l.id limit 1;
   if origin is null then raise exception 'La ruta no tiene GPS de salida.';end if;return jsonb_build_object('businesses',bs,'origin',origin);
  elsif action='road_save' then
   road=input->'road';if jsonb_typeof(road->'positions') is distinct from 'array' or jsonb_array_length(road->'positions') not between 2 and 30000 or jsonb_typeof(road->'ids') is distinct from 'array' or not (road->'ids') @> ids or not ids @> (road->'ids') or jsonb_array_length(road->'ids')<>jsonb_array_length(ids) or jsonb_typeof(road->'meters') is distinct from 'number' or jsonb_typeof(road->'seconds') is distinct from 'number' or (road->>'meters')::numeric<=0 or (road->>'seconds')::numeric<0 or road->>'provider' is distinct from 'openrouteservice' then raise exception 'El trazo por calles está incompleto.';end if;
   if exists(select 1 from jsonb_array_elements(road->'positions')x where jsonb_typeof(x)<>'array' or jsonb_array_length(x)<>2 or jsonb_typeof(x->0) is distinct from 'number' or jsonb_typeof(x->1) is distinct from 'number' or (x->>0)::numeric not between -90 and 90 or (x->>1)::numeric not between -180 and 180) then raise exception 'Coordenadas de trazo no válidas.';end if;
   plan_id=gen_random_uuid();insert into sync_private.denue_proposals(id,operator_id,actor_id,route_id,ids,road) values(plan_id,op,auth.uid(),target_route,ids,road);
   delete from sync_private.denue_proposals where created_at<at_time-interval '1 day';return road||jsonb_build_object('proposalId',plan_id);
  end if;
  select * into prop from sync_private.denue_proposals where id=(input->>'proposalId')::uuid and operator_id=op and actor_id=auth.uid() and route_id=target_route and created_at>at_time-interval '1 hour';
  if not found or not prop.ids @> ids or not ids @> prop.ids then raise exception 'Vuelve a calcular el recorrido por calles.' using errcode='PT409';end if;
  plan_id=(input->>'id')::uuid;select * into p from sync_private.denue_plans where id=plan_id for update;
  if found and (p.operator_id<>op or p.assignee is not null) then raise exception 'No puedes reemplazar este recorrido.' using errcode='42501';end if;
  dt=(input->>'date')::date;if dt is null or length(trim(input->>'name')) not between 1 and 160 then raise exception 'Confirma nombre y fecha.';end if;
  select jsonb_agg(c.payload order by x.n) into bs from jsonb_array_elements_text(prop.road->'ids') with ordinality x(id,n) join sync_private.denue_catalog c on c.id=x.id;
  result=jsonb_build_object('id',plan_id,'operatorId',op,'createdBy',auth.uid(),'createdAt',coalesce(p.payload->>'createdAt',at_time::text),'routeId',target_route,'date',dt,'name',trim(input->>'name'),'businesses',bs,'road',prop.road,'assignee',null,'status','draft','version',coalesce((p.payload->>'version')::int,0)+1,'reviewedIds',coalesce(input->'reviewedIds','[]'),'contacts','[]'::jsonb,'onboardings','{}'::jsonb);
  insert into sync_private.denue_plans(id,operator_id,created_by,payload) values(plan_id,op,auth.uid(),result) on conflict(id) do update set payload=result;return result;
 end if;
 plan_id=coalesce(nullif(input->>'planId',''),nullif(input->>'id',''))::uuid;
 select * into p from sync_private.denue_plans where id=plan_id and operator_id=op for update;
 if not found or not manager and p.assignee is distinct from auth.uid() then raise exception 'Recorrido no disponible para tu perfil.' using errcode='42501';end if;
 if action='first-sale' then if p.assignee is distinct from auth.uid() then raise exception 'Solo el responsable puede confirmar su primera venta.' using errcode='42501';end if;perform sync_private.denue_reconcile(op,input->>'businessId');return (select payload from sync_private.denue_plans where id=plan_id);end if;
 if action='contact' then
  select value into old_event from jsonb_array_elements(p.payload->'contacts') where value->>'eventId'=input->>'eventId' limit 1;
  if old_event is not null then if old_event->>'actor'<>auth.uid()::text or (old_event-'at'-'actor') is distinct from jsonb_build_object('id',input->>'id','outcome',input->>'outcome','note',trim(input->>'note'),'followUp',input->'followUp','eventId',input->>'eventId') then raise exception 'El reintento contiene datos distintos.' using errcode='PT409';end if;return p.payload;end if;
 end if;
 if (input->>'version')::int is distinct from (p.payload->>'version')::int then raise exception 'El recorrido cambió. Actualiza antes de guardar.' using errcode='PT409';end if;
 result=p.payload;
 if action='assign' then
  if not manager then raise exception 'Solo administración o supervisión puede asignar.' using errcode='42501';end if;
  recipient=(input->>'assignee')::uuid;if p.assignee is not null and p.assignee<>recipient then raise exception 'El negocio ya tiene responsable. Requiere una transferencia explícita.';end if;
  if not exists(select 1 from public.user_profiles up join public.user_operator_memberships m on m.user_id=up.user_id join public.user_roles ur on ur.user_id=up.user_id and ur.deleted_at is null join public.roles r on r.id=ur.role_id and r.deleted_at is null where up.user_id=recipient and up.is_active and up.deleted_at is null and m.operator_id=op and m.active and r.name in ('Prospector','Vendedor')) then raise exception 'Elige un vendedor o prospectista activo de tu operador.';end if;
  for biz in select value from jsonb_array_elements(result->'businesses') loop
   matches=sync_private.denue_matches(op,biz);if exists(select 1 from jsonb_array_elements(matches)m where m->>'kind'<>'possible') then raise exception 'Un negocio ya existe en MATCA. Revisa antes de asignar.';end if;
   if jsonb_array_length(matches)>0 and not coalesce(result->'reviewedIds','[]')?(biz->>'id') then raise exception 'Revisa las coincidencias antes de asignar.';end if;
   insert into sync_private.denue_claims(operator_id,business_id,plan_id,owner_id) values(op,biz->>'id',plan_id,recipient) on conflict(operator_id,business_id) do nothing;
   if not exists(select 1 from sync_private.denue_claims where operator_id=op and business_id=biz->>'id' and denue_claims.plan_id=p.id and owner_id=recipient) then raise exception 'Otro recorrido ya tiene ese negocio.' using errcode='PT409';end if;
  end loop;result=result||jsonb_build_object('assignee',recipient,'status','assigned');update sync_private.denue_plans set assignee=recipient where id=plan_id;
 elsif action='contact' then
  bid=input->>'id';if p.assignee is null or not (result->'businesses') @> jsonb_build_array(jsonb_build_object('id',bid)) or (result->>'date')::date>(at_time at time zone 'America/Mexico_City')::date then raise exception 'No puedes registrar este contacto.';end if;
  if input->>'occurredAt' is not null then if (input->>'occurredAt')::timestamptz>at_time+interval '5 minutes' or (input->>'occurredAt')::timestamptz<at_time-interval '30 days' or ((input->>'occurredAt')::timestamptz at time zone 'America/Mexico_City')::date<(result->>'date')::date then raise exception 'La fecha del resultado requiere revisión.';end if;at_time=(input->>'occurredAt')::timestamptz;end if;
  mode=input->>'outcome';if mode not in ('interested','closed','absent','not_interested','not_found','wrong_location') or mode is null or length(input->>'note')>1000 or (input->>'eventId')::uuid is null then raise exception 'Resultado no válido.';end if;
  select value into ev from jsonb_array_elements(result->'contacts') with ordinality x(value,n) where value->>'id'=bid order by n desc limit 1;
  if ev is not null and (ev->>'followUp' is null or (ev->>'followUp')::date>(at_time at time zone 'America/Mexico_City')::date) then raise exception 'Este contacto ya tiene resultado. Espera la fecha del seguimiento.';end if;
  dt=nullif(input->>'followUp','')::date;
  if mode in ('interested','closed','absent') and dt is null or dt<(at_time at time zone 'America/Mexico_City')::date or mode in ('not_found','wrong_location') and dt is not null then raise exception 'Confirma una fecha válida para el resultado.';end if;
  ev=jsonb_build_object('id',bid,'outcome',mode,'note',trim(coalesce(input->>'note','')),'followUp',dt,'eventId',input->>'eventId','at',at_time,'actor',auth.uid());result=jsonb_set(result,'{contacts}',coalesce(result->'contacts','[]')||jsonb_build_array(ev));
 elsif action='customer' then
  bid=input->>'businessId';if p.assignee is distinct from auth.uid() or not sync_private.has_role(array['Prospector','Vendedor']) or (result->>'date')::date>(at_time at time zone 'America/Mexico_City')::date or not (result->'businesses') @> jsonb_build_array(jsonb_build_object('id',bid)) then raise exception 'Solo el responsable asignado puede preparar la venta.' using errcode='42501';end if;
  select * into l from sync_private.denue_leads where operator_id=op and business_id=bid for update;if found and l.payload->>'status'='trial' then raise exception 'Usa los permisos normales para editar una tienda que ya está en prueba.';end if;
  f=input->'fields';mode=input->>'mode';if mode is null or mode not in ('sale','save','interest') or jsonb_typeof(f) is distinct from 'object' then raise exception 'Acción o ficha no válida.';end if;
  if length(trim(coalesce(f->>'commercial_name',''))) not between 1 and 200 or length(coalesce(f->>'responsible',''))>200 or length(coalesce(f->>'phone',''))>200 or length(coalesce(f->>'address',''))>600 or length(coalesce(f->>'reference',''))>200 or length(coalesce(f->>'notes',''))>1000 then raise exception 'Confirma los datos de la ficha.';end if;
  if jsonb_typeof(f->'latitude') is distinct from 'number' or jsonb_typeof(f->'longitude') is distinct from 'number' or (f->>'latitude')::numeric not between -90 and 90 or (f->>'longitude')::numeric not between -180 and 180 then raise exception 'Confirma una ubicación GPS válida.';end if;
  if coalesce(f->>'phone','')<>'' and regexp_replace(f->>'phone','\D','','g')!~'^(52)?[0-9]{10}$' then raise exception 'Revisa el teléfono actual.';end if;
  day_key=sync_private.denue_norm(f->>'visit_day');select r.id into target_route from public.routes r where r.owner_operator_id=op and r.is_active and r.deleted_at is null and sync_private.denue_norm(r.visit_day)=day_key and (r.default_seller_id=auth.uid() or exists(select 1 from public.route_assignments a where a.route_id=r.id and a.user_id=auth.uid() and a.is_active)) order by r.id limit 1;
  if target_route is null then raise exception 'No tienes una ruta asignada para ese día. Solicita revisión a administración.';end if;
  f=jsonb_build_object('commercial_name',trim(f->>'commercial_name'),'responsible',trim(coalesce(f->>'responsible','')),'phone',trim(coalesce(f->>'phone','')),'address',trim(coalesce(f->>'address','')),'reference',trim(coalesce(f->>'reference','')),'notes',trim(coalesce(f->>'notes','')),'visit_day',day_key,'latitude',(f->>'latitude')::numeric,'longitude',(f->>'longitude')::numeric);
  biz=jsonb_build_object('name',f->>'commercial_name','phone',f->>'phone','lat',f->'latitude','lon',f->'longitude');matches=sync_private.denue_matches(op,biz,l.store_id,bid);
  if exists(select 1 from jsonb_array_elements(matches)m where m->>'kind'<>'possible') then return jsonb_build_object('error','Los datos corregidos coinciden con un cliente o prospecto existente. No se creará otra tienda.','matches',matches);end if;
  if exists(select 1 from jsonb_array_elements(matches)m where not coalesce(input->'reviewedMatchIds','[]')?(m->>'id')) then return jsonb_build_object('error','Revisa las coincidencias antes de guardar.','matches',matches);end if;
  dt=nullif(input->>'followUp','')::date;if mode='interest' and (dt is null or dt<(at_time at time zone 'America/Mexico_City')::date) then raise exception 'Elige una fecha para volver.';end if;
  if l.business_id is null then
   insert into sync_private.denue_leads(operator_id,business_id,plan_id,owner_id,store_id,prospect_id,followup_id,payload) values(op,bid,plan_id,auth.uid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'{}') returning * into l;
  end if;
  select payload into biz from sync_private.denue_catalog where id=bid;before_fields=coalesce(l.payload->'fields',jsonb_build_object('commercial_name',biz->>'name','responsible','','phone',biz->>'phone','address',biz->>'address','reference','','notes','','visit_day',day_key,'latitude',biz->'lat','longitude',biz->'lon'));
  rev=coalesce(l.payload->'corrections','[]');if before_fields is distinct from f then rev=rev||jsonb_build_array(jsonb_build_object('actor',auth.uid(),'at',at_time,'before',before_fields,'after',f));end if;
  ev=jsonb_build_object('businessId',bid,'storeId',l.store_id,'prospectId',l.prospect_id,'ownerId',auth.uid(),'operatorId',op,'source',biz,'fields',f,'version',coalesce((l.payload->>'version')::int,0)+1,'updatedAt',at_time,'status',case when mode='sale' then 'sale_pending' else coalesce(l.payload->>'status','contact') end,'firstSaleId',null,'firstSaleAt',null,'nextVisit',null,'trialEnd',null,'suggestedRouteId',target_route,'pendingInterestDate',case when mode='interest' then to_jsonb(dt) else l.payload->'pendingInterestDate' end,'corrections',rev);
  if mode='sale' then
   if exists(select 1 from public.stores where id=l.store_id and (owner_operator_id<>op or deleted_at is not null)) then raise exception 'La ficha reservada no está disponible.';end if;
   insert into public.stores(id,code,name,commercial_name,legal_name,responsible,phone,address,reference,observations,owner_operator_id,operative_status,commercial_status) values(l.store_id,'DN-'||upper(substr(l.store_id::text,1,12)),f->>'commercial_name',f->>'commercial_name',f->>'commercial_name',nullif(f->>'responsible',''),nullif(f->>'phone',''),f->>'address',f->>'reference',f->>'notes',op,'activa','trial') on conflict(id) do update set name=excluded.name,commercial_name=excluded.commercial_name,responsible=excluded.responsible,phone=excluded.phone,address=excluded.address,reference=excluded.reference,observations=excluded.observations;
   if exists(select 1 from public.store_locations where store_id=l.store_id and is_primary and deleted_at is null) then update public.store_locations set latitude=(f->>'latitude')::numeric,longitude=(f->>'longitude')::numeric,address=f->>'address',reference=f->>'reference' where store_id=l.store_id and is_primary and deleted_at is null;
   else insert into public.store_locations(store_id,latitude,longitude,address,reference,is_primary) values(l.store_id,(f->>'latitude')::numeric,(f->>'longitude')::numeric,f->>'address',f->>'reference',true);end if;
  end if;
  update sync_private.denue_leads set payload=ev where operator_id=op and business_id=bid;result=jsonb_set(result,'{onboardings}',coalesce(result->'onboardings','{}')||jsonb_build_object(bid,ev));
  if mode='interest' then result=jsonb_set(result,'{contacts}',coalesce(result->'contacts','[]')||jsonb_build_array(jsonb_build_object('id',bid,'outcome','interested','note',f->>'notes','followUp',dt,'at',at_time,'actor',auth.uid(),'eventId',gen_random_uuid())));end if;
 else raise exception 'Operación no disponible.' using errcode='22023';end if;
 result=result||jsonb_build_object('version',(p.payload->>'version')::int+1);update sync_private.denue_plans set payload=result where id=plan_id;return result;
end$$;

create function public.denue_workspace(p_operator uuid) returns jsonb language sql security invoker set search_path='' as $$select sync_private.denue_workspace(p_operator)$$;
create function public.denue_action(p_operator uuid,p_action text,p_input jsonb) returns jsonb language sql security invoker set search_path='' as $$select sync_private.denue_action(p_operator,p_action,p_input)$$;
revoke all on function sync_private.denue_actor(uuid),sync_private.denue_norm(text),sync_private.denue_distance(float8,float8,float8,float8),sync_private.denue_matches(uuid,jsonb,uuid,text),sync_private.denue_reconcile(uuid,text),sync_private.denue_workspace(uuid),sync_private.denue_action(uuid,text,jsonb),public.denue_workspace(uuid),public.denue_action(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function sync_private.denue_workspace(uuid),sync_private.denue_action(uuid,text,jsonb),public.denue_workspace(uuid),public.denue_action(uuid,text,jsonb) to authenticated;
create or replace function sync_private.guard_additional_journey_visit() returns trigger language plpgsql security definer set search_path='' as $$
declare j public.seller_journeys%rowtype;
begin
 -- A lost acknowledgement may replay an already completed trial after its calendar moved forward.
 -- Only an exact replay (apart from the sync timestamp) bypasses the new-visit eligibility checks.
 if tg_op='UPDATE' and to_jsonb(new)-'updated_at' = to_jsonb(old)-'updated_at' then return new; end if;
 -- A separate, explicitly assigned DENUE plan authorizes only its own first-sale staging store.
 if new.route_id is null and new.seller_id=auth.uid() and sync_private.is_member(new.operator_id) and sync_private.has_role(array['Prospector','Vendedor']) and exists(
  select 1 from sync_private.denue_leads l join sync_private.denue_plans p on p.id=l.plan_id
  where l.operator_id=new.operator_id and l.store_id=new.store_id and l.owner_id=auth.uid() and p.assignee=auth.uid()
  and (p.payload->>'date')::date<=(clock_timestamp() at time zone 'America/Mexico_City')::date
  and new.idempotency_key='denue-first-sale:'||l.business_id||':'||new.id::text
  and (l.payload->>'status'='sale_pending' or exists(select 1 from public.sales s where s.id=(l.payload->>'firstSaleId')::uuid and s.visit_id=new.id and s.seller_id=auth.uid() and s.store_id=l.store_id))) then return new;end if;
 select * into j from public.seller_journeys where seller_id=new.seller_id and status='active' and deleted_at is null and additional_request_id is not null order by started_at desc limit 1;
 if not found or coalesce(new.arrival_at,new.created_at)<j.started_at then return new; end if;
 if new.route_id is distinct from j.route_id or new.operator_id is distinct from j.operator_id then raise exception 'La jornada adicional solo permite el recorrido autorizado.' using errcode='42501'; end if;
 if exists(select 1 from public.visits v where v.id<>new.id and v.seller_id=new.seller_id and v.store_id=new.store_id and v.deleted_at is null
  and v.status in ('cerrada','completada','FINALIZADA') and coalesce(v.arrival_at,v.created_at)<j.started_at
  and (coalesce(v.arrival_at,v.created_at) at time zone 'America/Mexico_City')::date=(j.started_at at time zone 'America/Mexico_City')::date)
  and not (coalesce(new.idempotency_key,'') like 'admin-extra-visit:%' and (sync_private.can_supervise(j.operator_id) or tg_op='UPDATE' and old.idempotency_key=new.idempotency_key)) then
  raise exception 'Esta tienda ya fue atendida hoy. La jornada adicional conserva solo las pendientes.' using errcode='PT409'; end if;
 if not exists(select 1 from sync_private.prospector_day_stores(j.route_id,j.seller_id,(j.started_at at time zone 'America/Mexico_City')::date) d where d.store_id=new.store_id) then raise exception 'La tienda no pertenece a las visitas pendientes del recorrido autorizado.' using errcode='PT409'; end if;
 return new;
end $$;
commit;
