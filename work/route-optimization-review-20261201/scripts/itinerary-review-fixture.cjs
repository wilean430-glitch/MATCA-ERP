const fs=require('node:fs'),path=require('node:path');
module.exports=async()=>{const fixture=await require('./combination-db-fixture.cjs')();const {db}=fixture;
try{
await db.exec('alter table route_stores add column deleted_at timestamptz;alter table prospects add column latitude numeric;alter table prospects add column longitude numeric;alter table prospector_day_itineraries add column road_geometry jsonb;create table sync_private.road_route_usage(actor_id uuid,work_date date,requests integer,last_requested_at timestamptz,primary key(actor_id,work_date));');
for(const name of ['guard_prospector_itinerary','guard_road_geometry','audit_prospector_itinerary','road_route_context'])await db.exec(fs.readFileSync(path.join('../route-optimization-audit-20261201',name+'.sql'),'utf8'));
await db.exec("create trigger guard_road_geometry before insert or update on prospector_day_itineraries for each row execute function sync_private.guard_road_geometry();create function public.road_route_context(p_route uuid,p_seller uuid,p_operator uuid,p_day date,p_mode text,p_stores uuid[]) returns jsonb language sql security invoker set search_path='' as $$select sync_private.road_route_context(p_route,p_seller,p_operator,p_day,p_mode,p_stores)$$;");
await db.exec(fs.readFileSync('../route-combination-review-20261201/supabase/patches/combined_prospect_gps_snapshot.sql','utf8'));
await db.exec(fs.readFileSync('supabase/patches/itinerary_process_review.sql','utf8'));
return fixture;
}catch(e){await db.close();throw e}};
