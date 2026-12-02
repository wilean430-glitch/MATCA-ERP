-- Keep Cicero's active journey identity; append only the six Los Cocos stores for today.
begin;
set local lock_timeout='3s';
set local statement_timeout='20s';
lock table public.routes,public.route_stores,public.route_assignments in share row exclusive mode;
select set_config('request.jwt.claims','{"sub":"d098f850-9555-4012-8c57-be46a7ee9f6e","role":"authenticated"}',true);
do $attach$
declare source uuid:='623f9ed6-6aee-4cc8-b7c8-3f2990423997'; target uuid:='8d7c419e-665a-422f-b2fb-1949b69afa7a'; old_extra uuid:=md5('one-day-cocos-serapio-20261117')::uuid; n int; old_stops jsonb; after_stops jsonb; source_before jsonb; source_after jsonb;
begin
 if (clock_timestamp() at time zone 'America/Mexico_City')::date<>'2026-11-17' then raise exception 'La extensión corresponde solo al 17 de noviembre.';end if;
 if exists(select 1 from public.route_stores where route_id=target and id=md5('active-tuesday-cocos-20261117:747e5625-3fac-4ea6-b311-07c40c3cd703')::uuid) then raise exception 'Revisar antes de repetir.';end if;
 if exists(select 1 from public.seller_journeys where seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c' and status='active' and deleted_at is null and route_id<>target) then raise exception 'Cambió el recorrido activo.';end if;
 if not exists(select 1 from public.routes where id=target and name='Ruta Martes Serapio-Kukulcan' and max_stores=40 and default_seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c' and owner_operator_id='9eb71413-8d16-4f6a-84cc-19dd6588f7bc') then raise exception 'Cambió la ruta original.';end if;
 select coalesce(jsonb_agg(to_jsonb(s) order by id),'[]') into old_stops from public.route_stores s where route_id=target;
 select jsonb_build_object('route',(select to_jsonb(r) from public.routes r where id=source),'stops',(select jsonb_agg(to_jsonb(s) order by id) from public.route_stores s where route_id=source)) into source_before;
 execute 'set local role authenticated';
 insert into public.route_stores(id,route_id,store_id,sequence,is_active,visit_cycle_start_date)
 select md5('active-tuesday-cocos-20261117:'||s.store_id::text)::uuid,target,s.store_id,20+row_number() over(order by s.sequence,s.id),true,'2026-11-17' from public.route_stores s join public.stores st on st.id=s.store_id where s.route_id=source and s.is_active and s.deleted_at is null and st.deleted_at is null and coalesce(st.operative_status,'activa')<>'inactiva' and st.owner_operator_id='9eb71413-8d16-4f6a-84cc-19dd6588f7bc' and not exists(select 1 from public.route_stores t where t.route_id=target and t.store_id=s.store_id and t.is_active and t.deleted_at is null);
 get diagnostics n=row_count;if n<>6 then raise exception 'Se esperaban seis tiendas nuevas, aparecieron %.',n;end if;
 update public.routes set name='Los Cocos + Serapio-Kukulcán · Hoy 17/11',updated_at=statement_timestamp() where id=target;
 update public.route_assignments set is_active=false where route_id=old_extra and user_id='b414788b-c1a5-456a-8e85-ed1cff616d9c' and assigned_date='2026-11-17';
 update public.route_stores set is_active=false where route_id=old_extra;
 update public.routes set is_active=false,updated_at=statement_timestamp() where id=old_extra and default_seller_id is null;
 execute 'reset role';
 select coalesce(jsonb_agg(to_jsonb(s) order by id),'[]') into after_stops from public.route_stores s where route_id=target and not exists(select 1 from public.route_stores c where c.route_id=source and s.id=md5('active-tuesday-cocos-20261117:'||c.store_id::text)::uuid);
 select jsonb_build_object('route',(select to_jsonb(r) from public.routes r where id=source),'stops',(select jsonb_agg(to_jsonb(s) order by id) from public.route_stores s where route_id=source)) into source_after;
 if old_stops is distinct from after_stops or source_before is distinct from source_after then raise exception 'Se alteraron paradas originales.';end if;
 if (select count(*) from public.route_stores where route_id=target and is_active and deleted_at is null)<>26 then raise exception 'Faltan tiendas en la combinación.';end if;
 if (select count(*) from sync_private.prospector_day_stores(target,'b414788b-c1a5-456a-8e85-ed1cff616d9c','2026-11-17') d join public.route_stores c on c.route_id=source and c.store_id=d.store_id and c.is_active and c.deleted_at is null)<>6 then raise exception 'Los Cocos no aparece en el recorrido del día.';end if;
end $attach$;
select cron.schedule('restore-active-tuesday-cocos-20261117','*/5 * * * *',$job$
do $restore$
declare target uuid:='8d7c419e-665a-422f-b2fb-1949b69afa7a';
begin
 if (clock_timestamp() at time zone 'America/Mexico_City')::date<='2026-11-17' then return;end if;
 if exists(select 1 from public.seller_journeys where route_id=target and status='active' and deleted_at is null) or exists(select 1 from public.route_executions where route_id=target and status='active' and deleted_at is null) then return;end if;
 perform set_config('request.jwt.claims','{"sub":"d098f850-9555-4012-8c57-be46a7ee9f6e","role":"authenticated"}',true);
 update public.route_stores t set is_active=false where t.route_id=target and exists(select 1 from public.route_stores c where c.route_id='623f9ed6-6aee-4cc8-b7c8-3f2990423997' and t.id=md5('active-tuesday-cocos-20261117:'||c.store_id::text)::uuid);
 update public.routes set name='Ruta Martes Serapio-Kukulcan',updated_at=statement_timestamp() where id=target and name='Los Cocos + Serapio-Kukulcán · Hoy 17/11';
 perform cron.unschedule('restore-active-tuesday-cocos-20261117');
end $restore$;
$job$);
commit;
