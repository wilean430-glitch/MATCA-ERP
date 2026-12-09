begin;
set local lock_timeout='3s';
set local statement_timeout='30s';

-- Historical administrative acknowledgement only. Normal sale completion is unchanged.
create function sync_private.visit_historical_review(v public.visits) returns jsonb
language plpgsql security definer set search_path='' as $$
declare probe public.visits%rowtype; problem text; sale public.sales%rowtype; paid numeric; missing_stock boolean; direct_stock boolean; recorded_items numeric; item_count bigint;
begin
 if v.operator_id is null then return jsonb_build_object('code','missing_operator');end if;
 if not exists(select 1 from public.sales s where s.visit_id=v.id and s.deleted_at is null and s.superseded_by is null and s.status<>'cancelada') then
  return jsonb_build_object('code','none');end if;
 probe:=v;probe.final_outcome:='VENTA_REALIZADA';
 begin
  perform sync_private.validate_visit_completion(probe,null);
  return jsonb_build_object('code','none');
 exception when check_violation then get stacked diagnostics problem=message_text;
 end;
 if problem='Completed visit sale movements do not match product quantities' then
  if sync_private.visit_stock_review(v)->>'code'='missing_sale_movements' then return jsonb_build_object('code','stock_only');end if;
  return jsonb_build_object('code','blocked');
 end if;
 -- Explicitly approved legacy case: header exceeds otherwise valid recorded
 -- detail, with no payments, movements or changes. Preserve the discrepancy;
 -- never fill in products or present this as a completed/cobrada sale.
 if problem='Completed visit requires complete valid sale items' then
  select * into sale from public.sales s where s.visit_id=v.id and s.deleted_at is null and s.superseded_by is null;
  if sale.status is distinct from 'capturada' or sale.sale_type is distinct from 'contado' or sale.discount_total is distinct from 0
   or exists(select 1 from public.payments p where p.visit_id=v.id and p.deleted_at is null)
   or exists(select 1 from public.movements m where m.visit_id=v.id)
   or exists(select 1 from public.change_headers h where h.visit_id=v.id) then return jsonb_build_object('code','blocked');end if;
  select count(*),coalesce(sum(i.quantity*i.unit_price),0) into item_count,recorded_items from public.sale_items i where i.sale_id=sale.id and i.deleted_at is null and i.superseded_by is null;
  if item_count not between 1 and 500 or recorded_items<=0 or recorded_items>=sale.subtotal
   or exists(select 1 from public.sale_items i where i.sale_id=sale.id and i.deleted_at is null and i.superseded_by is null
     and (i.product_id is null or i.quantity is null or i.quantity<=0 or i.unit_price is null or i.unit_price not between 0 and 9999999999.99
       or coalesce(i.discount_amount,0)<>0 or i.subtotal is distinct from i.quantity*i.unit_price))
   or exists(select 1 from public.sale_items i where i.sale_id=sale.id and i.deleted_at is null and i.superseded_by is null group by i.product_id having count(*)>1)
   then return jsonb_build_object('code','blocked');end if;
  return jsonb_build_object('code','historical_gaps','sale_total',sale.total,'recorded_payment',0,'missing_payment',sale.total,
   'recorded_items_total',recorded_items,'missing_sale_items_amount',sale.subtotal-recorded_items,'missing_sale_movements',true,
   'message','El importe y el detalle antiguo no coinciden. El cierre solo documenta esa diferencia; no corrige importes ni confirma pago o entrega.');
 end if;
 -- Earlier checks in the unchanged validator must already have accepted identity,
 -- exactly one sale, complete items, valid amounts, and payment identities/statuses.
 if problem<>'Completed cash sale requires confirmed payments matching its total' then return jsonb_build_object('code','blocked');end if;
 select * into sale from public.sales s where s.visit_id=v.id and s.deleted_at is null and s.superseded_by is null;
 select coalesce(sum(p.amount),0) into paid from public.payments p where p.visit_id=v.id and p.deleted_at is null and p.status in('capturado','registrado','confirmado');
 if sale.sale_type is distinct from 'contado' or paid<0 or paid>=sale.total then return jsonb_build_object('code','blocked');end if;
 direct_stock:=exists(select 1 from public.movements m where m.visit_id=v.id and m.reason='SALIDA_VENTA_DIRECTA');
 if direct_stock then
  if exists(select 1 from public.movements m where m.visit_id=v.id and m.reason='SALIDA_VENTA_VENDEDOR')
   or exists(select 1 from public.movements m where m.visit_id=v.id and m.reason='SALIDA_VENTA_DIRECTA' and sync_private.valid_direct_sale_movement(m,v) is not true) then return jsonb_build_object('code','blocked');end if;
 elsif exists(select 1 from public.movements m where m.visit_id=v.id and m.reason='SALIDA_VENTA_VENDEDOR'
  and (m.seller_id is distinct from v.seller_id or m.store_id is distinct from v.store_id or m.product_id is null or m.quantity is null or m.quantity>=0)) then
  return jsonb_build_object('code','blocked');end if;
 if exists(select 1 from public.movements m where m.visit_id=v.id and m.reason=case when direct_stock then 'SALIDA_VENTA_DIRECTA' else 'SALIDA_VENTA_VENDEDOR' end
  group by m.product_id having -sum(m.quantity)>coalesce((select sum(i.quantity) from public.sale_items i where i.sale_id=sale.id and i.product_id=m.product_id and i.deleted_at is null and i.superseded_by is null),0)) then
  return jsonb_build_object('code','blocked');end if;
 select exists(select 1 from public.sale_items i where i.sale_id=sale.id and i.deleted_at is null and i.superseded_by is null
  group by i.product_id having sum(i.quantity)>coalesce((select -sum(m.quantity) from public.movements m where m.visit_id=v.id and m.product_id=i.product_id
    and m.reason=case when direct_stock then 'SALIDA_VENTA_DIRECTA' else 'SALIDA_VENTA_VENDEDOR' end),0)) into missing_stock;
 return jsonb_build_object('code','historical_gaps','sale_total',sale.total,'recorded_payment',paid,'missing_payment',sale.total-paid,
  'missing_sale_movements',missing_stock,'message','Faltan cobros registrados y posiblemente salidas de producto. El cierre conservará esos pendientes; no confirma pago, entrega ni inventario conciliado.');
end $$;
revoke all on function sync_private.visit_historical_review(public.visits) from public,anon,authenticated;

do $patch$ declare body text;needle text;replacement text;begin
 body:=replace(pg_get_functiondef('public.visit_review_command(text,jsonb)'::regprocedure),chr(13)||chr(10),chr(10));
 needle:='''stock_review'',sync_private.visit_stock_review(x)';
 if (length(body)-length(replace(body,needle,'')))/length(needle)<>1 then raise exception 'Cambió la lectura de revisión; revisar antes de aplicar.';end if;
 body:=replace(body,needle,needle||', ''historical_review'',sync_private.visit_historical_review(x)');
 needle:=$n$if sync_private.visit_stock_review(v)->>'code'='missing_sale_movements' then$n$;
 if (length(body)-length(replace(body,needle,'')))/length(needle)<>1 then raise exception 'Cambió el cierre auditado; revisar antes de aplicar.';end if;
 replacement:=$r$if sync_private.visit_historical_review(v)->>'code'='historical_gaps' then
   if p_body->'historical_gap_confirmed' is distinct from 'true'::jsonb then raise exception 'Confirma los cobros registrados faltantes y sus pendientes antes de cerrar administrativamente. No se crearán cobros ni movimientos.' using errcode='PT409';end if;
   e:=e||jsonb_build_object('historical_review',sync_private.visit_historical_review(v),'historical_gap_confirmed',true);
  elsif sync_private.visit_stock_review(v)->>'code'='missing_sale_movements' then$r$;
 execute replace(body,needle,replacement);
end $patch$;
notify pgrst,'reload schema';
commit;
