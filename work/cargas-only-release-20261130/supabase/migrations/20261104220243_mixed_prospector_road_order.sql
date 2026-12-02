begin;
set local lock_timeout='3s';
set local statement_timeout='20s';
-- Allow route/prospect interleaving without weakening ownership, calendar,
-- CAS/replay, current/completed/pinned stop or closed-journey protections.
do $patch$
declare definition text:=replace(pg_get_functiondef('sync_private.guard_prospector_itinerary()'::regprocedure),chr(13),'');
 old_group text:=$old$  foreach locked_id in array new.store_ids loop
    select d.kind into expected_kind from sync_private.prospector_day_stores(new.route_id,new.seller_id,new.work_date) d where d.store_id=locked_id;
    if expected_kind='prospect' then seen_prospect:=true;
    elsif seen_prospect then raise exception 'Primero se visita la ruta asignada y despues los prospectos.' using errcode='23514'; end if;
  end loop;
$old$;
 old_order text:=$old$case when d.kind='route' then 0 else 1 end,coalesce(array_position(old.store_ids,x),100000),d.ordinal$old$;
begin
 if position(old_group in definition)=0 or position(old_order in definition)=0 then
   raise exception 'El contrato del recorrido cambió; revisa la migración antes de aplicarla.';
 end if;
 definition:=replace(definition,old_group,'');
 definition:=replace(definition,old_order,'coalesce(array_position(old.store_ids,x),100000),d.ordinal');
 execute definition;
end $patch$;
commit;
