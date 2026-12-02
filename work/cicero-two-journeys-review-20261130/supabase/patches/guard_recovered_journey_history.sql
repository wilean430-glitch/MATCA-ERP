-- REVIEW ONLY. Install after recover_journeys_without_closure.sql, only after approval.
-- Add the two recovered periods to the existing guard; retain exact sync replays.
begin;
do $patch$
declare definition text;marker text;addition text;
begin
 definition:=pg_get_functiondef('sync_private.guard_sealed_journey_write()'::regprocedure);
 if position('RECOVERED_JOURNEY_HISTORY' in definition)>0 then return;end if;
 marker:='elsif tg_table_name=''sale_items'' then';
 if position(marker in definition)=0 then raise exception 'Cambio la clasificacion original de movimientos; revisar.';end if;
 definition:=replace(definition,marker,
  'elsif tg_table_name=''movements'' then seller:=(row_data->>''seller_id'')::uuid; occurred:=(row_data->>''created_at'')::timestamptz; linked_visit:=(row_data->>''visit_id'')::uuid; '||marker);
 marker:='if exists(select 1 from public.route_closures c where c.seller_id=seller and c.daily_closure_status=''closed''';
 if position(marker in definition)=0 then raise exception 'La proteccion original cambio; revisar antes de instalar.';end if;
 addition:='-- RECOVERED_JOURNEY_HISTORY: never rewrite an administrative recovery with a stale client packet.
    if exists(select 1 from public.journey_historical_recoveries r where r.seller_id=seller
      and occurred between (r.summary->>''startedAt'')::timestamptz and coalesce(r.original_finished_at,r.administrative_finished_at)) then
      raise exception ''Esta jornada tiene recuperacion historica. Sus registros requieren revision; no se modificaron.'' using errcode=''PT409'';
    end if;
    ';
 execute replace(definition,marker,addition||marker);
end $patch$;
create index journey_recovery_seller on public.journey_historical_recoveries(seller_id);
commit;
