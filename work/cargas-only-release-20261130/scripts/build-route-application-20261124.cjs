const fs=require('fs'),assert=require('assert/strict');
const p=JSON.parse(fs.readFileSync('outputs/route-organization-20261124/application-plan.json')),review=JSON.parse(fs.readFileSync('outputs/route-organization-20261123/map/review-plan.json'));
const data=p.routes.map(r=>({...r,additions:r.additions.map(s=>({...s,preferredWeek:s.preferredWeeks[0]??'A'}))}));
const quote=(obj,tag)=>{const text=JSON.stringify(obj);assert(!text.includes('$'+tag+'$'));return '$'+tag+'$'+text+'$'+tag+'$::jsonb';};
const input={routes:data.map(r=>({id:r.id,max:r.capacityAfter,expected:r.originalStops.length,members:r.members})),original:p.routes.flatMap(r=>r.originalStops.map(s=>({id:s.id,route_id:r.id,store_id:s.storeId,anchor:s.anchor}))),additions:data.flatMap(r=>r.additions.map(s=>({route_id:r.id,store_id:s.storeId,day:r.day,frequency:s.frequency??'Quincenal',phase:s.preferredWeek}))),frequency:p.unknownFrequency.map(s=>({store_id:s.storeId,phase:s.preferredWeeks[0]??'A',route_id:p.routes.find(r=>r.members.includes(s.storeId)).id})),retire:['21ad885d-fb81-9575-b8a8-d1cf5eb0f6ad','741cdedb-98dd-1ffa-ea19-10e777b18b6f']};
assert.equal(input.additions.length,64);assert.equal(input.original.length,57);assert.equal(input.frequency.length,60);
const sql=`begin;
select set_config('request.jwt.claim.sub','d098f850-9555-4012-8c57-be46a7ee9f6e',true),set_config('request.jwt.claims','{"sub":"d098f850-9555-4012-8c57-be46a7ee9f6e","role":"authenticated"}',true);
select pg_advisory_xact_lock(hashtextextended('matca-route-organization-20261124',0));
create temp table route_application_input on commit drop as select ${quote(input,'matca_route_plan')} as value;
create temp table route_application_routes on commit drop as select * from jsonb_to_recordset((select value->'routes' from route_application_input)) as x(id uuid,max integer,expected integer,members jsonb);
create temp table route_application_original on commit drop as select * from jsonb_to_recordset((select value->'original' from route_application_input)) as x(id uuid,route_id uuid,store_id uuid,anchor date);
create temp table route_application_new on commit drop as select * from jsonb_to_recordset((select value->'additions' from route_application_input)) as x(route_id uuid,store_id uuid,day text,frequency text,phase text);
create temp table route_application_frequency on commit drop as select * from jsonb_to_recordset((select value->'frequency' from route_application_input)) as x(store_id uuid,phase text,route_id uuid);
do $$
declare x record; chosen date; earliest date; last_visit date; n integer; today date:=(clock_timestamp() at time zone 'America/Mexico_City')::date; weekday integer;
begin
 if not coalesce(sync_private.has_role(array['Administrador']) and sync_private.is_member('9eb71413-8d16-4f6a-84cc-19dd6588f7bc'),false) then raise exception 'Administrator and operator required'; end if;
 perform 1 from public.routes r join route_application_routes p on p.id=r.id for update of r;
 if exists(select 1 from seller_journeys j join route_application_routes p on p.id=j.route_id where j.status='active' and j.deleted_at is null) or exists(select 1 from route_executions e join route_application_routes p on p.id=e.route_id where e.status='active' and e.deleted_at is null) then raise exception 'A planned route has active work; no changes applied';end if;
 if (select count(*)from routes r join route_application_routes p on p.id=r.id where r.owner_operator_id='9eb71413-8d16-4f6a-84cc-19dd6588f7bc' and r.is_active and r.deleted_at is null)<>9 then raise exception 'Reviewed routes changed';end if;
 if exists(select 1 from route_application_original p left join route_stores rs on rs.id=p.id where rs.id is null or rs.route_id<>p.route_id or rs.store_id<>p.store_id or not rs.is_active or rs.deleted_at is not null or rs.visit_cycle_start_date is distinct from p.anchor) then raise exception 'Original memberships changed';end if;
 if exists(select 1 from route_application_routes p where (select count(*)from route_stores rs where rs.route_id=p.id and rs.is_active and rs.deleted_at is null)<>p.expected) then raise exception 'Route membership counts changed';end if;
 if exists(select 1 from route_application_new p join route_stores rs on rs.store_id=p.store_id join routes r on r.id=rs.route_id where rs.is_active and rs.deleted_at is null and r.is_active and r.deleted_at is null) then raise exception 'A new shop already acquired a route';end if;
 if (select count(*)from route_application_frequency p join stores s on s.id=p.store_id where nullif(btrim(s.visit_frequency),'') is null and s.deleted_at is null)<>60 then raise exception 'Reviewed missing frequencies changed';end if;
 if exists(select 1 from route_application_new p left join stores s on s.id=p.store_id where s.id is null or s.deleted_at is not null or s.owner_operator_id<>'9eb71413-8d16-4f6a-84cc-19dd6588f7bc' or coalesce(s.visit_frequency,'Quincenal')<>p.frequency) then raise exception 'New shop identity or frequency changed';end if;
 update public.routes r set max_stores=greatest(coalesce(r.max_stores,0),p.max),default_seller_id=null,seller_id=null,supervisor_id=null from route_application_routes p where r.id=p.id;
 update public.route_assignments a set is_active=false from route_application_routes p where a.route_id=p.id and a.is_active;
 for x in select p.*,r.visit_day as route_day,s.visit_cycle_start_date as stored_anchor from route_application_frequency p join routes r on r.id=p.route_id join stores s on s.id=p.store_id loop
   weekday:=sync_private.prospect_weekday(x.route_day);
   chosen:='2026-11-23'::date+((weekday+6)%7)+case when x.phase='B' then 7 else 0 end;
   select max((v.arrival_at at time zone 'America/Mexico_City')::date) into last_visit from visits v where v.store_id=x.store_id and v.deleted_at is null and v.departure_at is not null and v.status in('cerrada','completada','completed','closed') and (v.arrival_at at time zone 'America/Mexico_City')::date<=today;
   earliest:=greatest(today,last_visit+14);while chosen<earliest loop chosen:=chosen+14;end loop;
   update stores set visit_frequency='Quincenal',visit_day=x.route_day,visit_cycle_start_date=coalesce(x.stored_anchor,chosen) where id=x.store_id;
   -- The existing unconfigured store also receives its explicit stop calendar.
   if not exists(select 1 from route_application_new a where a.store_id=x.store_id) then update route_stores set visit_cycle_start_date=chosen where route_id=x.route_id and store_id=x.store_id and is_active;end if;
 end loop;
 for x in select a.*,r.visit_day as route_day from route_application_new a join routes r on r.id=a.route_id order by a.route_id,a.store_id loop
   weekday:=sync_private.prospect_weekday(x.route_day);
   chosen:='2026-11-23'::date+((weekday+6)%7)+case when x.phase='B' then 7 else 0 end;
   if x.frequency='Semanal' then chosen:=sync_private.next_route_date(x.route_day,today);else
     select max((v.arrival_at at time zone 'America/Mexico_City')::date) into last_visit from visits v where v.store_id=x.store_id and v.deleted_at is null and v.departure_at is not null and v.status in('cerrada','completada','completed','closed') and (v.arrival_at at time zone 'America/Mexico_City')::date<=today;
     earliest:=greatest(today,case when x.frequency='Quincenal' then last_visit+14 else today end);while chosen<earliest loop chosen:=chosen+14;end loop;
   end if;
   update stores set route_id=x.route_id,visit_day=x.route_day where id=x.store_id;
   insert into route_stores(route_id,store_id,sequence,is_active,visit_cycle_start_date)
     select x.route_id,x.store_id,coalesce(max(sequence),0)+1,true,chosen from route_stores where route_id=x.route_id
     on conflict(route_id,store_id) do update set is_active=true,deleted_at=null,visit_cycle_start_date=excluded.visit_cycle_start_date;
 end loop;
 if exists(select 1 from route_application_routes p where (select count(*)from route_stores rs where rs.route_id=p.id and rs.is_active and rs.deleted_at is null)<>jsonb_array_length(p.members)) then raise exception 'Final route count mismatch';end if;
 if (select count(distinct rs.store_id)from route_stores rs join route_application_routes p on p.id=rs.route_id where rs.is_active and rs.deleted_at is null)<>121 then raise exception 'Expected121 distinct shops';end if;
 if exists(select 1 from route_application_original p join route_stores rs on rs.id=p.id where rs.route_id<>p.route_id or rs.store_id<>p.store_id or not rs.is_active) then raise exception 'Original memberships were not preserved';end if;
 if exists(select 1 from routes r join route_application_routes p on p.id=r.id where r.default_seller_id is not null or r.seller_id is not null or r.supervisor_id is not null) or exists(select 1 from route_assignments a join route_application_routes p on p.id=a.route_id where a.is_active) then raise exception 'A responsible remains';end if;
 -- Retire only the two expired temporary portfolios, retaining all historical rows.
 update routes r set is_active=false,default_seller_id=null,seller_id=null,supervisor_id=null,deleted_at=now() where r.owner_operator_id='9eb71413-8d16-4f6a-84cc-19dd6588f7bc' and r.id in(select value::uuid from jsonb_array_elements_text((select value->'retire' from route_application_input))) and r.deleted_at is null and not exists(select 1 from route_stores rs where rs.route_id=r.id and rs.is_active and rs.deleted_at is null);
 get diagnostics n=row_count;if n<>2 then raise exception 'Expected two reviewed expired routes';end if;
end $$;
__END_TRANSACTION__
`;
fs.writeFileSync('scripts/apply-route-organization-20261124.sql',sql.replace('__END_TRANSACTION__','commit;'));
fs.writeFileSync('scripts/dry-run-route-organization-20261124.sql',sql.replace('__END_TRANSACTION__','rollback;'));
console.log('Prepared atomic application:9routes,64new memberships,60quincenal defaults,all free,2historical routes retired.');
