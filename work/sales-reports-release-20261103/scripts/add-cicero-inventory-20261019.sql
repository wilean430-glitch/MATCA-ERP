begin;
set local lock_timeout='3s';
set local statement_timeout='15s';
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"d098f850-9555-4012-8c57-be46a7ee9f6e","role":"authenticated"}',true);
do $$
declare
 seller uuid := 'b414788b-c1a5-456a-8e85-ed1cff616d9c';
 packet jsonb := '[{"id":"0d176906-a79b-48fa-863b-54ded28c4f79","product_id":"de4ca29b-9e60-43b4-8f62-d0eaceca2234","quantity":20},{"id":"745d79d2-5d16-461e-9934-c248a6397bac","product_id":"9a301975-de6a-46b6-9484-41ba20885d35","quantity":15}]';
 baseline jsonb := '{}';
 tbl text;
 fingerprint text;
 inserted integer;
 protected_tables text[] := array['products','operator_inventory_stock','operator_inventory_movements','warehouse_movements','sales','sale_items','payments','visits','seller_journeys','route_closures','route_closure_items','route_receptions','route_reception_items','seller_loads','seller_load_items'];
begin
 perform pg_advisory_xact_lock(hashtextextended(seller::text,471));
 if exists(select 1 from public.movements where id in(select (x->>'id')::uuid from jsonb_array_elements(packet) x)) then
  if (select count(*) from public.movements m join jsonb_to_recordset(packet) p(id uuid,product_id uuid,quantity numeric)
      on m.id=p.id and m.product_id=p.product_id and m.quantity=p.quantity and m.seller_id=seller
      where m.reason='AJUSTE_SALDO_VENDEDOR' and m.notes like '%batch=eb375496-7c0c-4c7a-8679-116b8af6406e%') <> 2
  then raise exception 'Incomplete packet or identifier collision'; end if;
  return;
 end if;
 foreach tbl in array protected_tables loop
  execute format('select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,''[]'')) from public.%I t',tbl) into fingerprint;
  baseline := baseline || jsonb_build_object(tbl,fingerprint);
 end loop;
 insert into public.movements(id,seller_id,product_id,quantity,reason,notes,store_id,visit_id)
 select p.id,seller,p.product_id,p.quantity,'AJUSTE_SALDO_VENDEDOR',
 format('batch=eb375496-7c0c-4c7a-8679-116b8af6406e | Adicion autorizada en chat 2026-10-19: sumar %s piezas al saldo existente, NO reemplazar. Sin descontar almacen ni modificar liquidacion anterior.',p.quantity),null,null
 from jsonb_to_recordset(packet) p(id uuid,product_id uuid,quantity integer);
 get diagnostics inserted=row_count;
 if inserted<>2 then raise exception 'Incomplete additive adjustment'; end if;
 foreach tbl in array protected_tables loop
  execute format('select md5(coalesce(jsonb_agg(to_jsonb(t) order by id)::text,''[]'')) from public.%I t',tbl) into fingerprint;
  if fingerprint is distinct from baseline->>tbl then raise exception 'Protected table changed: %',tbl; end if;
 end loop;
end $$;
select id,product_id,quantity,reason,notes from public.movements where id in('0d176906-a79b-48fa-863b-54ded28c4f79','745d79d2-5d16-461e-9934-c248a6397bac');
commit;
