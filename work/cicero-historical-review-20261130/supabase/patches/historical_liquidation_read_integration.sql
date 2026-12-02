-- REVIEW ONLY. Apply AFTER historical_liquidation_reconciliation.sql.
-- Keep all original evidence/ledger rules; only explicitly reconciled pending
-- closures cease blocking later closures. NO product frontier reset.
begin;
do $patch$
declare definition text; old_clause text; new_clause text;
begin
 definition:=pg_get_functiondef('sync_private.liquidation_evidence(uuid)'::regprocedure);
 if position('HISTORICALLY_RECONCILED' in definition)>0 then return; end if;
 old_clause:='and x.closed_at>coalesce(frontier,''-infinity''::timestamptz)';
 new_clause:=old_clause||' and not exists(select 1 from public.liquidation_historical_reconciliations h where h.closure_id=x.id)';
 if position(old_clause in definition)=0 then raise exception 'La función cambió; revisar antes de instalar.'; end if;
 definition:=replace(definition,old_clause,new_clause);
 old_clause:='if confirmed is true then';
 new_clause:='if exists(select 1 from public.liquidation_historical_reconciliations h where h.closure_id=c.id) then
   issues:=issues||jsonb_build_array(jsonb_build_object(''code'',''HISTORICALLY_RECONCILED'',''message'',''Entrega histórica conciliada por Administración. No registrar otra recepción ni devolución.''));
 end if;
 if confirmed is true then';
 if position(old_clause in definition)=0 then raise exception 'Falta el guardado esperado de confirmación.'; end if;
 definition:=replace(definition,old_clause,new_clause);
 execute definition;
end $patch$;
commit;
