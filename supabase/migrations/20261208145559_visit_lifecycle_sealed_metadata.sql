begin;
set local lock_timeout='3s';
set local statement_timeout='30s';

-- Sealed business fields and their original journey manifest remain unchanged.
alter table public.visits drop constraint visits_administrative_close_complete;
alter table public.visits add constraint visits_administrative_close_complete check (
 administrative_closed_at is null and administrative_closed_by is null and administrative_close_reason is null
 or administrative_closed_at is not null and administrative_closed_by is not null and administrative_close_reason is not null
 and length(btrim(administrative_close_reason)) between 10 and 500);

create function sync_private.visit_history_is_sealed(v public.visits) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.journey_historical_recoveries r where r.seller_id=v.seller_id
  and coalesce(v.arrival_at,v.created_at) between (r.summary->>'startedAt')::timestamptz and coalesce(r.original_finished_at,r.administrative_finished_at))
 or exists(select 1 from public.route_closures c where c.seller_id=v.seller_id and c.daily_closure_status='closed'
  and c.daily_closure_snapshot->'serverSeal'->>'contract'='journey-v1'
  and coalesce(v.arrival_at,v.created_at) between c.started_at and c.closed_at)
$$;
revoke all on function sync_private.visit_history_is_sealed(public.visits) from public,anon,authenticated;

do $patch$ declare body text;needle text:='v.status:=''cerrada'';v.domain_state:=''FINALIZADA'';';begin
 body:=pg_get_functiondef('public.visit_review_command(text,jsonb)'::regprocedure);
 if (length(body)-length(replace(body,needle,'')))/length(needle)<>1 then raise exception 'Cambió el contrato del cierre antiguo; revisar compatibilidad.';end if;
 execute replace(body,needle,'if not sync_private.visit_history_is_sealed(v) then '||needle||' end if;');
end $patch$;

-- Only an audited metadata-only update authorized by a manager is exempt.
-- Every original financial and journey seal check stays in place.
do $patch$ declare body text;needle text:='  -- Lock both identities in deterministic order for reassignment attempts.';replacement text:=$branch$
  if tg_table_schema='public' and tg_table_name='visits' and tg_op='UPDATE' then
    if old.administrative_closed_at is null and new.administrative_closed_at is not null
      and auth.uid() is not null and new.administrative_closed_by=auth.uid()
      and sync_private.has_role(array['Administrador','Supervisor']) and sync_private.can_supervise(new.operator_id)
      and to_jsonb(new)-array['administrative_closed_at','administrative_closed_by','administrative_close_reason','updated_at']
        =to_jsonb(old)-array['administrative_closed_at','administrative_closed_by','administrative_close_reason','updated_at']
      and exists(select 1 from public.visit_administrative_closures a where a.visit_id=new.id
        and a.closed_by=auth.uid() and a.closed_at=new.administrative_closed_at and a.reason=new.administrative_close_reason
        and a.origin_device_confirmed and a.before_visit=to_jsonb(old)
        and a.after_visit-array['updated_at']=to_jsonb(new)-array['updated_at']) then return new;end if;
  end if;
$branch$;begin
 body:=pg_get_functiondef('sync_private.guard_sealed_journey_write()'::regprocedure);
 if (length(body)-length(replace(body,needle,'')))/length(needle)<>1 then raise exception 'Cambió el sello histórico; revisar antes de aplicar.';end if;
 execute replace(body,needle,replacement||needle);
end $patch$;
commit;
