-- Single transaction. Lock both parents in stable order before comparing the reviewed lists.
create function public.transfer_fixed_stops(
 p_from uuid, p_to uuid, p_move uuid[], p_day text, p_merge boolean,
 p_source uuid[], p_target uuid[], p_old_day text, p_source_day text
) returns integer language plpgsql security definer set search_path='' set lock_timeout='4s' as $$
declare
 a public.routes; b public.routes; src uuid[]; dst uuid[]; moving uuid[]; affected uuid[];
 t date := (now() at time zone 'America/Mexico_City')::date;
 start_day date; anchor date; next_day date; rec record; blocked text; pos integer;
 change_day boolean; old_ids uuid[];
begin
 if auth.uid() is null or sync_private.has_role(array['Administrador','Supervisor']) is not true
 then raise exception 'Sin permiso para editar rutas.'; end if;
 if p_from=p_to or p_merge is null or p_day is null or sync_private.prospect_weekday(p_day) is null
 then raise exception 'Comprueba las rutas y el día.'; end if;
 perform 1 from public.routes where id in(p_from,p_to) order by id for update;
 select * into a from public.routes where id=p_from and deleted_at is null and is_active;
 select * into b from public.routes where id=p_to and deleted_at is null and is_active;
 if a.id is null or b.id is null or a.owner_operator_id is null or a.owner_operator_id is distinct from b.owner_operator_id
 or sync_private.can_supervise(a.owner_operator_id) is not true or sync_private.is_member(a.owner_operator_id) is not true
 then raise exception 'Elige dos rutas activas del mismo operador autorizado.'; end if;
 change_day := b.visit_day is distinct from p_day;
 if (not p_merge and change_day) or b.visit_day is distinct from p_old_day or a.visit_day is distinct from p_source_day
 then raise exception 'Cambió el día. Actualiza las rutas.'; end if;
 perform 1 from public.route_stores where route_id in(p_from,p_to) order by id for update;
 old_ids:=array(select id from public.route_stores where route_id=p_to and is_active);
 src:=array(select store_id from public.route_stores where route_id=p_from and is_active order by store_id);
 dst:=array(select store_id from public.route_stores where route_id=p_to and is_active order by store_id);
 moving:=array(select distinct unnest(p_move) order by 1);
 if src<>array(select unnest(p_source) order by 1) or dst<>array(select unnest(p_target) order by 1)
 or cardinality(moving)=0 or cardinality(moving)<>cardinality(p_move) or not moving<@src
 or (p_merge and moving<>src) or cardinality(src||dst)<>(select count(distinct x) from unnest(src||dst) x)
 then raise exception 'Las listas cambiaron o hay tiendas repetidas. Actualiza antes de guardar.'; end if;
 if b.max_stores>0 and cardinality(dst||moving)>b.max_stores then raise exception 'La ruta supera su capacidad. Amplíala primero.'; end if;
 affected:=case when p_merge then src||dst else moving end;
 perform 1 from public.stores where id=any(src||dst) and owner_operator_id=a.owner_operator_id and deleted_at is null order by id for update;
 if (select count(*) from public.stores where id=any(src||dst) and owner_operator_id=a.owner_operator_id and deleted_at is null)<>cardinality(src||dst)
 or exists(select from public.route_stores where store_id=any(affected) and is_active and route_id not in(p_from,p_to))
 or exists(select from public.stores where id=any(moving) and route_id is not null and route_id<>p_from)
 or (p_merge and exists(select from public.stores where route_id=p_from and deleted_at is null and not id=any(src)))
 then raise exception 'Hay tiendas con asignaciones incompatibles. Revisa ambas rutas.'; end if;
 select string_agg(coalesce(s.name,s.id::text),', ') into blocked from public.stores s where s.id=any(affected) and (
 exists(select from public.visits v where v.store_id=s.id and v.deleted_at is null and (v.status='en_curso'
 or (coalesce(v.arrival_at,v.created_at) at time zone 'America/Mexico_City')::date=t
 or (v.departure_at at time zone 'America/Mexico_City')::date=t))
 or exists(select from public.sales x where x.store_id=s.id and x.deleted_at is null and (coalesce(x.sold_at,x.created_at) at time zone 'America/Mexico_City')::date=t));
 if blocked is not null then raise exception 'Visita abierta o actividad de hoy en %. Cierra la visita y espera al siguiente día si tuvo actividad hoy.',blocked; end if;
 if exists(select from public.seller_journeys where route_id in(p_from,p_to) and status='active' and deleted_at is null)
 or exists(select from public.route_executions where route_id in(p_from,p_to) and status='active' and deleted_at is null)
 or exists(select from sync_private.route_combinations c where c.status='confirmed' and c.work_date>=t and c.operator_id=a.owner_operator_id
 and (c.primary_route_id in(p_from,p_to) or exists(select from jsonb_array_elements(c.stops) j where (j->>'store_id')::uuid=any(affected))))
 then raise exception 'Hay una jornada o combinación en uso. Revisa los recorridos antes de continuar.'; end if;
 if exists(select from public.prospects where deleted_at is null and status in ('EN_PRUEBA','ESPERA_RUTA')
 and (store_id=any(affected) or (p_merge and suggested_route_id=p_from)))
 then raise exception 'Hay prospectos en seguimiento. Revisa su asignación antes de continuar.'; end if;
 start_day:=sync_private.next_route_date(p_day,greatest(t,b.first_visit_date));
 if change_day then
   update public.route_stores set is_active=false where route_id=p_to and is_active;
   update public.routes set visit_day=p_day,first_visit_date=start_day where id=p_to;
 end if;
 select coalesce(max(sequence),0) into pos from public.route_stores where route_id=p_to;
 for rec in select rs.*,s.visit_frequency,s.visit_cycle_start_date as base_date from public.route_stores rs
 join public.stores s on s.id=rs.store_id
 where (rs.route_id=p_from and rs.is_active and rs.store_id=any(moving))
 or (change_day and rs.route_id=p_to and rs.store_id=any(dst) and rs.id=any(old_ids))
 order by rs.sequence,rs.id loop
   anchor:=coalesce(rec.visit_cycle_start_date,rec.base_date);
   next_day:=sync_private.next_route_date(p_day,greatest(start_day,anchor));
   if lower(trim(rec.visit_frequency))='quincenal' and not sync_private.route_store_due(rec.visit_frequency,anchor,next_day)
   then next_day:=next_day+7; end if;
   if rec.route_id=p_from then
     update public.route_stores set is_active=false where id=rec.id;
     pos:=pos+1;
     update public.route_stores set is_active=true,sequence=pos,visit_cycle_start_date=next_day
       where id=(select id from public.route_stores where route_id=p_to and store_id=rec.store_id order by id limit 1);
     if not found then
       insert into public.route_stores(route_id,store_id,sequence,is_active,visit_cycle_start_date)
       values(p_to,rec.store_id,pos,true,next_day);
     end if;
   else
     update public.route_stores set is_active=true,visit_cycle_start_date=next_day where id=rec.id;
   end if;
   update public.stores set visit_day=p_day,visit_cycle_start_date=next_day,
     route_id=case when route_id=p_from then p_to else route_id end where id=rec.store_id;
 end loop;
 if p_merge then
   update public.route_assignments set is_active=false where is_active and assigned_date>=t
     and (route_id=p_from or (change_day and route_id=p_to and extract(dow from assigned_date)<>sync_private.prospect_weekday(p_day)));
   update public.routes set is_active=false,deleted_at=now(),default_seller_id=null where id=p_from;
 end if;
 if array(select store_id from public.route_stores where route_id=p_to and is_active order by store_id)
    <>array(select unnest(dst||moving) order by 1)
 or array(select store_id from public.route_stores where route_id=p_from and is_active order by store_id)
    <>array(select x from unnest(src) x where not x=any(moving) order by x)
 then raise exception 'Las cantidades no coinciden. Se canceló el cambio.'; end if;
 return cardinality(dst||moving);
end $$;
revoke all on function public.transfer_fixed_stops(uuid,uuid,uuid[],text,boolean,uuid[],uuid[],text,text) from public,anon;
grant execute on function public.transfer_fixed_stops(uuid,uuid,uuid[],text,boolean,uuid[],uuid[],text,text) to authenticated;
