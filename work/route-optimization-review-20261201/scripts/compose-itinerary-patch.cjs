const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const audit=path.resolve('../route-optimization-audit-20261201'),file='supabase/patches/itinerary_process_review.sql';
let patch=fs.readFileSync(file,'utf8');const marker='-- The existing guards and rate limits are composed below, not removed.';patch=patch.slice(0,patch.indexOf(marker)+marker.length)+'\n';
let road=fs.readFileSync(path.join(audit,'road_route_context.sql'),'utf8');
road=road.replace('declare canonical uuid[];','declare state jsonb; canonical uuid[];');
const start=road.indexOf('  select pinned_store_ids into pins'),end=road.indexOf('\n end if;',start);assert(start>0&&end>start);
road=road.slice(0,start)+`  state:=sync_private.itinerary_day_state(p_route,p_seller,p_operator,p_day);
  if not (state->'control'->>'can_optimize')::boolean then raise exception 'Administración desactivó la optimización de una ruta incluida.' using errcode='42501'; end if;
  select array_agg(x::uuid) into pins from jsonb_array_elements_text(state->'control'->'pinned_store_ids') x;
  select array_agg((x->>'storeId')::uuid order by n) into canonical from jsonb_array_elements(state->'stops') with ordinality t(x,n);`+road.slice(end);
const ps=road.indexOf(' select coalesce(jsonb_agg('),pe=road.indexOf('\n if jsonb_array_length(payload)',ps);assert(ps>0&&pe>ps);
road=road.slice(0,ps)+` if p_mode='prospector' then
  select coalesce(jsonb_agg(s order by i.n),'[]') into payload from unnest(p_stores) with ordinality i(id,n)
   join lateral(select x s from jsonb_array_elements(state->'stops') x where x->>'storeId'=i.id::text) d on true;
 else\n`+road.slice(ps,pe)+'\n end if;'+road.slice(pe);
road=road.replace("return jsonb_build_object('stops',payload);","return jsonb_build_object('stops',payload,'contextFingerprint',state->'contextFingerprint');");
let guard=fs.readFileSync(path.join(audit,'guard_prospector_itinerary.sql'),'utf8').replace('declare canonical uuid[];','declare state jsonb; canonical uuid[];');
const cs=guard.indexOf('  select pinned_store_ids into pins'),ce=guard.indexOf("  if new.work_date",cs);assert(cs>0&&ce>cs);
guard=guard.slice(0,cs)+`  state:=sync_private.itinerary_day_state(new.route_id,new.seller_id,new.operator_id,new.work_date);
  if not (state->'control'->>'can_optimize')::boolean then raise exception 'Administración desactivó la optimización de una ruta incluida.' using errcode='42501'; end if;
  select array_agg(x::uuid) into pins from jsonb_array_elements_text(state->'control'->'pinned_store_ids') x;
`+guard.slice(ce);
const oldCanonical='  select array_agg(d.store_id order by d.ordinal) into canonical from sync_private.prospector_day_stores(new.route_id,new.seller_id,new.work_date) d;';assert(guard.includes(oldCanonical));guard=guard.replace(oldCanonical,"  select array_agg((x->>'storeId')::uuid order by n) into canonical from jsonb_array_elements(state->'stops') with ordinality t(x,n);");
const ls=guard.indexOf('  for item in select distinct'),le=guard.indexOf('    previous_rank:=',ls);assert(ls>0&&le>ls);guard=guard.slice(0,ls)+`  for item in select (x->>'storeId')::uuid id from jsonb_array_elements(state->'stops') x where x->>'locked' is not null
  loop
`+guard.slice(le);
fs.writeFileSync(file,patch+'\n'+road.trimEnd().replace(/;$/,'')+';\n'+guard.trimEnd().replace(/;$/,'')+";\nnotify pgrst,'reload schema';\ncommit;\n");console.log('Prepared patch with the captured production guards; no hosted operations.');
