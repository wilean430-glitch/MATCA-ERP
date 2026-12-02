-- Temporary combined itinerary explicitly requested by the administrator.
begin;
set local lock_timeout='3s';
set local statement_timeout='20s';
lock table public.routes,public.route_stores,public.route_assignments in share row exclusive mode;
select set_config('request.jwt.claims','{"sub":"d098f850-9555-4012-8c57-be46a7ee9f6e","role":"authenticated"}',true);
do $combine$
declare extra uuid:=md5('one-day-cocos-serapio-20261117')::uuid; original jsonb; after_original jsonb; n integer;
begin
 if (clock_timestamp() at time zone 'America/Mexico_City')::date<>'2026-11-17'::date then raise exception 'La combinación corresponde al 17 de noviembre.';end if;
 if to_regclass('cron.job') is null then raise exception 'Falta el retiro automático.';end if;
 if exists(select 1 from public.routes where id=extra) then
  if (select count(*) from public.route_stores where route_id=extra and is_active and deleted_at is null)<>26 then raise exception 'La combinación existente cambió.';end if;return;
 end if;
 if exists(select 1 from public.seller_journeys where seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c' and status='active' and deleted_at is null) then raise exception 'Cicero ya inició jornada; hay que conservar su recorrido activo.';end if;
 if (select count(*) from public.routes where id in('623f9ed6-6aee-4cc8-b7c8-3f2990423997','8d7c419e-665a-422f-b2fb-1949b69afa7a') and deleted_at is null and is_active and default_seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c' and owner_operator_id='9eb71413-8d16-4f6a-84cc-19dd6588f7bc')<>2 then raise exception 'Cambió la asignación original.';end if;
 select jsonb_build_object('routes',(select jsonb_agg(to_jsonb(r) order by id) from public.routes r where id in('623f9ed6-6aee-4cc8-b7c8-3f2990423997','8d7c419e-665a-422f-b2fb-1949b69afa7a')),'stops',(select jsonb_agg(to_jsonb(s) order by id) from public.route_stores s where route_id in('623f9ed6-6aee-4cc8-b7c8-3f2990423997','8d7c419e-665a-422f-b2fb-1949b69afa7a'))) into original;
 execute 'set local role authenticated';
 insert into public.routes(id,code,name,visit_day,max_stores,owner_operator_id,first_visit_date,default_seller_id,is_active)
 values(extra,'EXTRA-20261117-CS','Los Cocos + Serapio-Kukulcán · 17/11','Martes',30,'9eb71413-8d16-4f6a-84cc-19dd6588f7bc','2026-11-17',null,true);
 insert into public.route_assignments(id,route_id,user_id,assigned_date,is_active)
 values(md5('assignment:one-day-cocos-serapio-20261117')::uuid,extra,'b414788b-c1a5-456a-8e85-ed1cff616d9c','2026-11-17',true);
 insert into public.route_stores(id,route_id,store_id,sequence,is_active,visit_cycle_start_date)
 select md5('stop:one-day-cocos-serapio-20261117:'||s.store_id::text)::uuid,extra,s.store_id,row_number() over(order by s.route_order,s.sequence,s.id),true,'2026-11-17'::date
 from(select distinct on(rs.store_id) rs.store_id,rs.id,rs.sequence,case when rs.route_id='623f9ed6-6aee-4cc8-b7c8-3f2990423997' then 0 else 1 end route_order
 from public.route_stores rs join public.stores st on st.id=rs.store_id where rs.route_id in('623f9ed6-6aee-4cc8-b7c8-3f2990423997','8d7c419e-665a-422f-b2fb-1949b69afa7a') and rs.is_active and rs.deleted_at is null and st.deleted_at is null and coalesce(st.operative_status,'activa')<>'inactiva' and st.owner_operator_id='9eb71413-8d16-4f6a-84cc-19dd6588f7bc'
 order by rs.store_id,route_order,rs.sequence,rs.id)s;
 get diagnostics n=row_count;if n<>26 then raise exception 'Se esperaban 26 tiendas, se encontraron %.',n;end if;
 execute 'reset role';
 select count(*) into n from sync_private.prospector_day_stores(extra,'b414788b-c1a5-456a-8e85-ed1cff616d9c','2026-11-17');if n<>26 then raise exception 'El calendario muestra % tiendas en lugar de 26.',n;end if;
 select jsonb_build_object('routes',(select jsonb_agg(to_jsonb(r) order by id) from public.routes r where id in('623f9ed6-6aee-4cc8-b7c8-3f2990423997','8d7c419e-665a-422f-b2fb-1949b69afa7a')),'stops',(select jsonb_agg(to_jsonb(s) order by id) from public.route_stores s where route_id in('623f9ed6-6aee-4cc8-b7c8-3f2990423997','8d7c419e-665a-422f-b2fb-1949b69afa7a'))) into after_original;
 if original is distinct from after_original then raise exception 'Cambió una ruta original.';end if;
end $combine$;
select cron.schedule('retire-cocos-serapio-20261117','*/5 * * * *',$job$
do $retire$
declare extra uuid:=md5('one-day-cocos-serapio-20261117')::uuid;
begin
 if (clock_timestamp() at time zone 'America/Mexico_City')::date<='2026-11-17'::date then return;end if;
 if exists(select 1 from public.seller_journeys where route_id=extra and status='active' and deleted_at is null) or exists(select 1 from public.route_executions where route_id=extra and status='active' and deleted_at is null) then return;end if;
 perform set_config('request.jwt.claims','{"sub":"d098f850-9555-4012-8c57-be46a7ee9f6e","role":"authenticated"}',true);
 update public.route_assignments set is_active=false where id=md5('assignment:one-day-cocos-serapio-20261117')::uuid and route_id=extra;
 update public.route_stores set is_active=false where route_id=extra;
 update public.routes set is_active=false where id=extra and code='EXTRA-20261117-CS' and default_seller_id is null;
 perform cron.unschedule('retire-cocos-serapio-20261117');
end $retire$;
$job$);
commit;
