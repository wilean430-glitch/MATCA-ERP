-- REVIEW ONLY. NO AUTHORIZATION TO EXECUTE. Future execution requires fresh explicit approval.
-- Exact two reviewed journeys. No public write endpoint, no actor impersonation in this packet.
begin isolation level serializable;
set local lock_timeout='5s';
set local statement_timeout='45s';
lock table public.sales,public.sale_items,public.payments,public.movements,public.warehouse_movements,public.operator_inventory_movements,public.products,public.seller_loads,public.seller_load_items,public.route_closures,public.route_closure_items,public.route_receptions,public.route_reception_items,public.change_headers,public.change_items,public.liquidation_historical_reconciliations,public.seller_journeys,public.visits,public.route_executions in share mode;
do $recover$
declare before_state jsonb;after_state jsonb;
begin
select jsonb_build_object('sales',(select md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.sales t),
'sale_items',(select md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.sale_items t),
'payments',(select md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.payments t),
'movements',(select md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.movements t),
'warehouse_movements',(select md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.warehouse_movements t),
'operator_inventory_movements',(select md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.operator_inventory_movements t),
'products',(select md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.products t),
'seller_loads',(select md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.seller_loads t),
'seller_load_items',(select md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.seller_load_items t),
'route_closures',(select md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.route_closures t),
'route_closure_items',(select md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.route_closure_items t),
'route_receptions',(select md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.route_receptions t),
'route_reception_items',(select md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.route_reception_items t),
'change_headers',(select md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.change_headers t),
'change_items',(select md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.change_items t),
'liquidation_historical_reconciliations',(select md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by closure_id),'')) from public.liquidation_historical_reconciliations t),
'journeys',(select md5(coalesce(string_agg(md5((case when j.id='6c7f99c8-6f75-44aa-af84-58514dfd25b7' then to_jsonb(j)-array['status','finished_at','updated_at'] else to_jsonb(j) end)::text),'' order by j.id),'')) from public.seller_journeys j),
'visits',(select md5(coalesce(string_agg(md5((case when v.id='73c3ca7a-f146-4041-9647-853634ea1e9f' then to_jsonb(v)-array['status','domain_state','deleted_at','updated_at'] else to_jsonb(v) end)::text),'' order by v.id),'')) from public.visits v)) into before_state;
perform sync_private.recover_journey_without_closure('b782e3d9-3617-43b7-bfeb-96b1942dafd0','bbdecaaac5f02bc01b7c55c2c0f421d3','cicero-two-journeys-20261130','Administración confirma que estas jornadas ya terminaron, las entregas fueron recibidas y revisadas y no hay operaciones pendientes de sincronizar en el celular. Se recupera únicamente la documentación, conservando ventas, cobros, cambios e inventario. No se conoce el conteo físico final ni la hora real de término de la jornada del 25; el cierre administrativo se registrará al aplicar.','73c3ca7a-f146-4041-9647-853634ea1e9f','1561d5b3-663b-44b2-a543-f9589005e992');
perform sync_private.recover_journey_without_closure('6c7f99c8-6f75-44aa-af84-58514dfd25b7','016ce3d30f085eeb16e1c3c635c9f239','cicero-two-journeys-20261130','Administración confirma que estas jornadas ya terminaron, las entregas fueron recibidas y revisadas y no hay operaciones pendientes de sincronizar en el celular. Se recupera únicamente la documentación, conservando ventas, cobros, cambios e inventario. No se conoce el conteo físico final ni la hora real de término de la jornada del 25; el cierre administrativo se registrará al aplicar.',null,null);
select jsonb_build_object('sales',(select md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.sales t),
'sale_items',(select md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.sale_items t),
'payments',(select md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.payments t),
'movements',(select md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.movements t),
'warehouse_movements',(select md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.warehouse_movements t),
'operator_inventory_movements',(select md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.operator_inventory_movements t),
'products',(select md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.products t),
'seller_loads',(select md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.seller_loads t),
'seller_load_items',(select md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.seller_load_items t),
'route_closures',(select md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.route_closures t),
'route_closure_items',(select md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.route_closure_items t),
'route_receptions',(select md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.route_receptions t),
'route_reception_items',(select md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.route_reception_items t),
'change_headers',(select md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.change_headers t),
'change_items',(select md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.change_items t),
'liquidation_historical_reconciliations',(select md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by closure_id),'')) from public.liquidation_historical_reconciliations t),
'journeys',(select md5(coalesce(string_agg(md5((case when j.id='6c7f99c8-6f75-44aa-af84-58514dfd25b7' then to_jsonb(j)-array['status','finished_at','updated_at'] else to_jsonb(j) end)::text),'' order by j.id),'')) from public.seller_journeys j),
'visits',(select md5(coalesce(string_agg(md5((case when v.id='73c3ca7a-f146-4041-9647-853634ea1e9f' then to_jsonb(v)-array['status','domain_state','deleted_at','updated_at'] else to_jsonb(v) end)::text),'' order by v.id),'')) from public.visits v)) into after_state;
if before_state is distinct from after_state then raise exception 'Protected data changed outside approved administrative fields; rollback';end if;
if (select count(*) from public.journey_historical_recoveries where batch_id='cicero-two-journeys-20261130')<>2 then raise exception 'Expected exactly two recovered summaries';end if;
if not exists(select 1 from public.visits where id='73c3ca7a-f146-4041-9647-853634ea1e9f' and status='cancelada' and deleted_at is not null and final_outcome is null and domain_state is null) then raise exception 'Empty visit administrative archive incomplete';end if;
if not exists(select 1 from public.seller_journeys where id='6c7f99c8-6f75-44aa-af84-58514dfd25b7' and status='completed' and finished_at is not null) then raise exception 'Administrative journey finish incomplete';end if;
end $recover$;
commit;

