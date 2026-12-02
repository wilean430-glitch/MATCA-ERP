begin;
set local lock_timeout='3s';
create or replace function sync_private.guard_additional_journey_visit() returns trigger language plpgsql security definer set search_path='' as $$
declare j public.seller_journeys%rowtype;
begin
 -- A lost acknowledgement may replay an already completed trial after its calendar moved forward.
 -- Only an exact replay (apart from the sync timestamp) bypasses the new-visit eligibility checks.
 if tg_op='UPDATE' and to_jsonb(new)-'updated_at' = to_jsonb(old)-'updated_at' then return new; end if;
 select * into j from public.seller_journeys where seller_id=new.seller_id and status='active' and deleted_at is null and additional_request_id is not null order by started_at desc limit 1;
 if not found or coalesce(new.arrival_at,new.created_at)<j.started_at then return new; end if;
 if new.route_id is distinct from j.route_id or new.operator_id is distinct from j.operator_id then raise exception 'La jornada adicional solo permite el recorrido autorizado.' using errcode='42501'; end if;
 if exists(select 1 from public.visits v where v.id<>new.id and v.seller_id=new.seller_id and v.store_id=new.store_id and v.deleted_at is null
  and v.status in ('cerrada','completada','FINALIZADA') and coalesce(v.arrival_at,v.created_at)<j.started_at
  and (coalesce(v.arrival_at,v.created_at) at time zone 'America/Mexico_City')::date=(j.started_at at time zone 'America/Mexico_City')::date)
  and not (coalesce(new.idempotency_key,'') like 'admin-extra-visit:%' and (sync_private.can_supervise(j.operator_id) or tg_op='UPDATE' and old.idempotency_key=new.idempotency_key)) then
  raise exception 'Esta tienda ya fue atendida hoy. La jornada adicional conserva solo las pendientes.' using errcode='PT409'; end if;
 if not exists(select 1 from sync_private.prospector_day_stores(j.route_id,j.seller_id,(j.started_at at time zone 'America/Mexico_City')::date) d where d.store_id=new.store_id) then raise exception 'La tienda no pertenece a las visitas pendientes del recorrido autorizado.' using errcode='PT409'; end if;
 return new;
end $$;
commit;
