CREATE OR REPLACE FUNCTION sync_private.guard_road_geometry()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
 if new.road_geometry is null then return new; end if;
 if octet_length(new.road_geometry::text)>1000000
  or new.road_geometry->>'provider' is distinct from 'openrouteservice'
  or new.road_geometry->>'routeId' is distinct from new.route_id::text
  or new.road_geometry->>'sellerId' is distinct from new.seller_id::text
  or new.road_geometry->>'operatorId' is distinct from new.operator_id::text
  or new.road_geometry->>'workDate' is distinct from new.work_date::text
  or new.road_geometry->>'mode' is distinct from 'prospector'
  or new.road_geometry->'storeIds' is distinct from to_jsonb(new.store_ids)
  or jsonb_typeof(new.road_geometry->'segments') is distinct from 'array' then
  raise exception 'El trazado no coincide con el recorrido confirmado.' using errcode='23514'; end if;
 if exists(select 1 from jsonb_array_elements(new.road_geometry->'segments') s
  where s->>'fromStoreId' is null or not (s->>'fromStoreId')=any(new.store_ids::text[])
    or not (s->>'toStoreId')=any(new.store_ids::text[])) then
  raise exception 'No se comparte el GPS de salida ni tramos ajenos a la ruta.' using errcode='23514'; end if;
 return new;
end $function$

