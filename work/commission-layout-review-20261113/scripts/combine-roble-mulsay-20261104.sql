-- Authorized one-day itinerary, 4 November 2026, America/Mexico_City.
-- Leaves both original routes and all their stops unchanged.
begin;
set local lock_timeout='3s';
set local statement_timeout='20s';
lock table public.routes,public.route_stores,public.route_assignments,public.prospects in share row exclusive mode;
select set_config('request.jwt.claims','{"sub":"d098f850-9555-4012-8c57-be46a7ee9f6e","role":"authenticated"}',true);
do $combine$
declare extra uuid:=md5('one-day-roble-mulsay-20261104')::uuid; original jsonb; after_original jsonb; n integer;
begin
 if (clock_timestamp() at time zone 'America/Mexico_City')::date<>'2026-11-04'::date then raise exception 'This operation is only for 2026-11-04'; end if;
 if to_regclass('cron.job') is null then raise exception 'Automatic retirement must be available first'; end if;
 if exists(select 1 from public.routes where id=extra) then
   if (select count(*) from public.route_stores where route_id=extra and is_active)<>12 then raise exception 'Existing batch differs'; end if;
   return;
 end if;
 if (select count(*) from public.routes where id in ('e98566fe-64af-4a98-b0e7-abe0466732f0','77345469-246a-4f32-a793-081a2956b235')
   and deleted_at is null and is_active and default_seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c' and owner_operator_id='9eb71413-8d16-4f6a-84cc-19dd6588f7bc')<>2 then raise exception 'Source route assignment changed'; end if;
 select jsonb_build_object('routes',(select jsonb_agg(to_jsonb(r) order by id) from public.routes r where id in ('e98566fe-64af-4a98-b0e7-abe0466732f0','77345469-246a-4f32-a793-081a2956b235')),
   'stops',(select jsonb_agg(to_jsonb(s) order by id) from public.route_stores s where route_id in ('e98566fe-64af-4a98-b0e7-abe0466732f0','77345469-246a-4f32-a793-081a2956b235'))) into original;
 if (select count(distinct rs.store_id) from public.route_stores rs join public.stores s on s.id=rs.store_id
   where rs.route_id in ('e98566fe-64af-4a98-b0e7-abe0466732f0','77345469-246a-4f32-a793-081a2956b235') and rs.is_active and rs.deleted_at is null and s.deleted_at is null and s.operative_status<>'inactiva')<>12 then raise exception 'Source stores changed'; end if;
 if (select count(*) from public.prospects where id in ('d450900d-fa1a-4eae-b1d2-ee4a80ec7d98','5980731b-fddf-4b4f-87cf-bee2309715dc','99c78204-bf79-493a-8f90-5d005518a2ab')
   and prospectist_user_id='b414788b-c1a5-456a-8e85-ed1cff616d9c' and deleted_at is null and status='EN_PRUEBA' and trial_decision is null
   and suggested_route_id in ('e98566fe-64af-4a98-b0e7-abe0466732f0','77345469-246a-4f32-a793-081a2956b235'))<>3 then raise exception 'Trial ownership/status changed'; end if;
 execute 'set local role authenticated';
 insert into public.routes(id,code,name,visit_day,max_stores,owner_operator_id,first_visit_date,default_seller_id,is_active)
 values(extra,'EXTRA-20261104-RM','Roble + Mulsay · Solo 04/11/2026','Miercoles',20,'9eb71413-8d16-4f6a-84cc-19dd6588f7bc','2026-11-04',null,true);
 insert into public.route_assignments(id,route_id,user_id,assigned_date,is_active)
 values(md5('assignment:one-day-roble-mulsay-20261104')::uuid,extra,'b414788b-c1a5-456a-8e85-ed1cff616d9c','2026-11-04',true);
 insert into public.route_stores(id,route_id,store_id,sequence,is_active,visit_cycle_start_date)
 select md5('stop:one-day-roble-mulsay-20261104:'||rs.store_id::text)::uuid,extra,rs.store_id,
   row_number() over(order by case when rs.route_id='e98566fe-64af-4a98-b0e7-abe0466732f0' then 0 else 1 end,rs.sequence,rs.id),true,'2026-11-04'::date
 from public.route_stores rs join public.stores s on s.id=rs.store_id where rs.route_id in ('e98566fe-64af-4a98-b0e7-abe0466732f0','77345469-246a-4f32-a793-081a2956b235')
   and rs.is_active and rs.deleted_at is null and s.deleted_at is null and s.operative_status<>'inactiva';
 update public.prospects set suggested_route_id=extra where id in ('d450900d-fa1a-4eae-b1d2-ee4a80ec7d98','5980731b-fddf-4b4f-87cf-bee2309715dc','99c78204-bf79-493a-8f90-5d005518a2ab');
 get diagnostics n=row_count; if n<>3 then raise exception 'Missing trial updates'; end if;
 execute 'reset role';
 select count(*) into n from sync_private.prospector_day_stores(extra,'b414788b-c1a5-456a-8e85-ed1cff616d9c','2026-11-04');
 if n<>15 then raise exception 'Combined calendar expected 15 stops, got %',n; end if;
 select jsonb_build_object('routes',(select jsonb_agg(to_jsonb(r) order by id) from public.routes r where id in ('e98566fe-64af-4a98-b0e7-abe0466732f0','77345469-246a-4f32-a793-081a2956b235')),
   'stops',(select jsonb_agg(to_jsonb(s) order by id) from public.route_stores s where route_id in ('e98566fe-64af-4a98-b0e7-abe0466732f0','77345469-246a-4f32-a793-081a2956b235'))) into after_original;
 if original is distinct from after_original then raise exception 'An original route or stop changed'; end if;
end $combine$;

-- The job checks the business date; runs every five minutes and removes itself
-- after a successful retirement. A failure rolls back and retries automatically.
select cron.schedule('retire-roble-mulsay-20261104','*/5 * * * *',$job$
do $retire$
declare extra uuid:=md5('one-day-roble-mulsay-20261104')::uuid;
begin
 if (clock_timestamp() at time zone 'America/Mexico_City')::date<='2026-11-04'::date then return; end if;
 perform set_config('request.jwt.claims','{"sub":"d098f850-9555-4012-8c57-be46a7ee9f6e","role":"authenticated"}',true);
 update public.prospects p set suggested_route_id=original.route_id from (values
   ('d450900d-fa1a-4eae-b1d2-ee4a80ec7d98'::uuid,'77345469-246a-4f32-a793-081a2956b235'::uuid),
   ('5980731b-fddf-4b4f-87cf-bee2309715dc'::uuid,'e98566fe-64af-4a98-b0e7-abe0466732f0'::uuid),
   ('99c78204-bf79-493a-8f90-5d005518a2ab'::uuid,'e98566fe-64af-4a98-b0e7-abe0466732f0'::uuid)
 ) original(id,route_id) where p.id=original.id and p.suggested_route_id=extra;
 update public.route_assignments set is_active=false where id=md5('assignment:one-day-roble-mulsay-20261104')::uuid and route_id=extra and assigned_date='2026-11-04';
 update public.route_stores set is_active=false where route_id=extra;
 update public.routes set is_active=false where id=extra and code='EXTRA-20261104-RM' and default_seller_id is null;
 perform cron.unschedule('retire-roble-mulsay-20261104');
end $retire$;
$job$);
commit;
