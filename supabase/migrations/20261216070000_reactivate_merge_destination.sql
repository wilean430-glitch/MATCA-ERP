-- Explicit opt-in endpoint. Old clients and partial moves still require two active routes.
create function public.reactivate_and_merge_fixed_stops(
 p_from uuid, p_to uuid, p_move uuid[], p_day text, p_merge boolean,
 p_source uuid[], p_target uuid[], p_old_day text, p_source_day text
) returns integer language plpgsql security definer set search_path='' set lock_timeout='4s' as $$
declare
 op uuid;
begin
 if auth.uid() is null or sync_private.has_role(array['Administrador','Supervisor']) is not true
 then raise exception 'Sin permiso para editar rutas.'; end if;
 if p_merge is not true or p_from is not distinct from p_to then
   raise exception 'Solo puedes reactivar el destino al unir dos rutas.';
 end if;
 perform 1 from public.routes where id in(p_from,p_to) order by id for update;
 select owner_operator_id into op from public.routes
 where id=p_from and deleted_at is null and is_active;
 if op is null or sync_private.is_member(op) is not true or sync_private.can_supervise(op) is not true
 then raise exception 'Revisa que el origen siga activo y tengas permiso sobre su operador.'; end if;
 update public.routes set is_active=true
 where id=p_to and owner_operator_id=op and deleted_at is null and is_active is false;
 if not found then
   raise exception 'El destino debe seguir inactivo, sin archivar y ser del mismo operador. Actualiza las rutas.';
 end if;
 -- Any exception rolls back activation together with every moved stop.
 return public.transfer_fixed_stops(p_from,p_to,p_move,p_day,true,p_source,p_target,p_old_day,p_source_day);
end $$;
revoke all on function public.reactivate_and_merge_fixed_stops(uuid,uuid,uuid[],text,boolean,uuid[],uuid[],text,text) from public,anon;
grant execute on function public.reactivate_and_merge_fixed_stops(uuid,uuid,uuid[],text,boolean,uuid[],uuid[],text,text) to authenticated;
