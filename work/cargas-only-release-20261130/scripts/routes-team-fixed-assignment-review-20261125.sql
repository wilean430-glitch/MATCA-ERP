-- REVIEW ONLY. Run against a local database for tests. Not applied to production.
begin;
create or replace function public.save_fixed_route(p_route_id uuid, p_user_id uuid, p_changes jsonb default null)
returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare r public.routes; saved public.routes; today date := (now() at time zone 'America/Mexico_City')::date;
begin
  if auth.uid() is null or not sync_private.has_role(array['Administrador','Supervisor']) then raise insufficient_privilege using message='No tienes permiso para editar rutas.'; end if;
  select * into r from public.routes where id=p_route_id and deleted_at is null for update;
  if not found or not sync_private.can_supervise(r.owner_operator_id) then raise insufficient_privilege using message='La ruta no está disponible para este operador.'; end if;
  if p_user_id is not null and not exists(
    select 1 from public.user_profiles u join public.user_operator_memberships m on m.user_id=u.user_id
    where u.user_id=p_user_id and u.is_active and u.deleted_at is null and m.active and m.operator_id=r.owner_operator_id
    and exists(select 1 from public.user_roles ur join public.roles rr on rr.id=ur.role_id where ur.user_id=u.user_id and ur.deleted_at is null and rr.name in('Vendedor','Prospector'))
  ) then raise check_violation using message='El vendedor debe estar activo y vinculado al operador de la ruta.'; end if;
  if p_changes is not null then
    if jsonb_typeof(p_changes)<>'object' or exists(select 1 from jsonb_object_keys(p_changes) k where k not in('code','name','visit_day','max_stores')) then raise check_violation using message='Los cambios de ruta no son válidos.'; end if;
    if p_changes ? 'code' and nullif(btrim(p_changes->>'code'),'') is null or p_changes ? 'name' and nullif(btrim(p_changes->>'name'),'') is null then raise check_violation using message='Completa código y nombre.'; end if;
    if p_changes ? 'max_stores' and p_changes->>'max_stores' is not null and (p_changes->>'max_stores')::integer <= 0 then raise check_violation using message='La capacidad debe ser positiva.'; end if;
    if p_changes ? 'visit_day' and p_changes->>'visit_day' is not null and translate(lower(p_changes->>'visit_day'),'áéíóú','aeiou') not in('lunes','martes','miercoles','jueves','viernes','sabado','domingo') then raise check_violation using message='El día de visita no es válido.'; end if;
  end if;
  update public.routes set default_seller_id=p_user_id,
    code=case when p_changes ? 'code' then btrim(p_changes->>'code') else r.code end,
    name=case when p_changes ? 'name' then btrim(p_changes->>'name') else r.name end,
    visit_day=case when p_changes ? 'visit_day' then p_changes->>'visit_day' else r.visit_day end,
    max_stores=case when p_changes ? 'max_stores' then (p_changes->>'max_stores')::integer else r.max_stores end
    where id=p_route_id returning * into saved;
  if not found then raise insufficient_privilege using message='No se confirmó la actualización de la ruta.'; end if;
  if r.default_seller_id is distinct from p_user_id then
    update public.route_assignments a set is_active=false where a.route_id=p_route_id and a.is_active and a.assigned_date>=today
      and a.user_id is distinct from p_user_id
      and not exists(select 1 from public.route_executions e where e.route_assignment_id=a.id and e.status='active' and e.deleted_at is null);
  end if;
  return to_jsonb(saved);
end $$;
revoke all on function public.save_fixed_route(uuid,uuid,jsonb) from public, anon;
grant execute on function public.save_fixed_route(uuid,uuid,jsonb) to authenticated;

create or replace function public.assign_fixed_route_to_user(p_route_id uuid,p_user_id uuid,p_assigned_date date default current_date)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare r public.routes; assignment public.route_assignments; expected text;
begin
  if p_user_id is null or p_assigned_date is null then raise check_violation using message='Selecciona responsable y fecha.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('route-day:'||p_user_id::text||':'||p_assigned_date::text,0));
  perform public.save_fixed_route(p_route_id,p_user_id,null);
  select * into r from public.routes where id=p_route_id;
  expected := (array['lunes','martes','miercoles','jueves','viernes','sabado','domingo'])[extract(isodow from p_assigned_date)::integer];
  if translate(lower(coalesce(r.visit_day,'')),'áéíóú','aeiou')<>expected then raise check_violation using message='La fecha no corresponde al día de visita de esta ruta.'; end if;
  if exists(select 1 from public.route_assignments a join public.route_executions e on e.route_assignment_id=a.id
    where (a.route_id=p_route_id or a.user_id=p_user_id) and a.assigned_date=p_assigned_date and a.is_active
    and (a.route_id<>p_route_id or a.user_id<>p_user_id) and e.status='active' and e.deleted_at is null)
    then raise check_violation using message='Ya hay un recorrido iniciado. Conserva su avance antes de preparar otra ruta.'; end if;
  update public.route_assignments a set is_active=false where (a.route_id=p_route_id or a.user_id=p_user_id)
    and a.assigned_date=p_assigned_date and a.is_active and (a.route_id<>p_route_id or a.user_id<>p_user_id);
  select * into assignment from public.route_assignments where route_id=p_route_id and user_id=p_user_id and assigned_date=p_assigned_date and is_active limit 1;
  if not found then insert into public.route_assignments(route_id,user_id,assigned_date,is_active)values(p_route_id,p_user_id,p_assigned_date,true)returning * into assignment; end if;
  return to_jsonb(assignment);
end $$;
revoke all on function public.assign_fixed_route_to_user(uuid,uuid,date) from public,anon;
grant execute on function public.assign_fixed_route_to_user(uuid,uuid,date) to authenticated;
commit;
