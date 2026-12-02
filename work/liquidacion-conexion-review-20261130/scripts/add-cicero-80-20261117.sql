-- Authorized addition, never replacement: 20+20 platanitos, 10 of each papa.
begin;
set local lock_timeout='3s';
set local statement_timeout='20s';
lock table public.movements in share row exclusive mode;
select set_config('request.jwt.claims','{"sub":"d098f850-9555-4012-8c57-be46a7ee9f6e","role":"authenticated"}',true);
do $add$
declare n integer; total numeric;
begin
 perform pg_advisory_xact_lock(hashtextextended('b414788b-c1a5-456a-8e85-ed1cff616d9c',471));
 if exists(select 1 from public.movements where notes like '%batch=cicero-add-80-20261117-after-liquidation%') then raise exception 'Esta adición ya fue registrada; no se repetirá.';end if;
 execute 'set local role authenticated';
 insert into public.movements(id,seller_id,product_id,quantity,reason,notes,store_id,visit_id)
 select md5('cicero-add-80-20261117-after-liquidation:'||p.sku)::uuid,'b414788b-c1a5-456a-8e85-ed1cff616d9c',p.id,t.amount,'AJUSTE_SALDO_VENDEDOR',
 format('batch=cicero-add-80-20261117-after-liquidation | Adición autorizada en chat: SUMAR %s piezas de %s al saldo actual de Cicero. Conservar todo el inventario existente, precios y movimientos históricos. No es reemplazo ni venta; no registrar descuento de bodega.',t.amount,p.sku),null,null
 from public.products p join(values('PLA-NAT-65',20),('PLA-CHL-65',20),('PAP-JAL-50',10),('PAP-QUE-50',10),('PAP-PIC-50',10),('PAP-NAT-50',10)) t(sku,amount) on t.sku=p.sku
 where p.owner_operator_id='9eb71413-8d16-4f6a-84cc-19dd6588f7bc' and p.deleted_at is null and p.is_active and p.is_sellable;
 get diagnostics n=row_count;if n<>6 then raise exception 'Se esperaban seis productos, se encontraron %.',n;end if;
 execute 'reset role';
 select sum(quantity) into total from public.movements where notes like '%batch=cicero-add-80-20261117-after-liquidation%' and seller_id='b414788b-c1a5-456a-8e85-ed1cff616d9c';
 if total<>80 then raise exception 'La suma del ajuste no es de 80 piezas.';end if;
end $add$;
commit;
