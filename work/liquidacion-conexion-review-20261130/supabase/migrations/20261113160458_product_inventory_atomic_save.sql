begin;
create function public.save_product_with_inventory(p_product jsonb,p_expected_version timestamptz default null)
-- Legacy inventory triggers use public table names without qualification.
-- Pin their lookup to trusted schemas, with pg_temp explicitly last.
returns jsonb language plpgsql security invoker set search_path='pg_catalog','public','pg_temp' set lock_timeout='3s' as $$
declare old public.products; saved public.products; op uuid; target numeric; balance numeric; delta numeric;
 fields text; vals text; assignments text; packet jsonb; allowed text[]:=array['id','sku','name','description','category_id','flavor','presentation','size_grams','is_sellable','is_active','minimum_stock','sale_price','internal_code','barcode','category','brand','unit','weight','cost_price','iva_percent','photo_path','stock_max','is_production','is_raw_material','item_type','owner_operator_id'];
begin
 if auth.uid() is null or jsonb_typeof(p_product) is distinct from 'object' or p_product->>'id' is null then raise exception 'Product and session required' using errcode='23514';end if;
 select * into old from public.products where id=(p_product->>'id')::uuid for update;
 op:=coalesce(old.owner_operator_id,(p_product->>'owner_operator_id')::uuid,(select id from public.operators where code='MATCA' limit 1));
 if not coalesce(sync_private.can_supervise(op),false) then raise exception 'Only warehouse administrators or supervisors may reconcile stock' using errcode='42501';end if;
 if old.id is not null and (p_expected_version is null or old.updated_at is distinct from p_expected_version) then raise exception 'Product changed; refresh before saving' using errcode='PT409';end if;
 if old.id is null and p_expected_version is not null then raise exception 'Product not found' using errcode='PT409';end if;
 if old.id is not null and p_product->>'owner_operator_id' is not null and (p_product->>'owner_operator_id')::uuid<>op then raise exception 'Product ownership is immutable' using errcode='23514';end if;
 target:=(p_product->>'current_stock')::numeric;
 if target is null or target<0 or target>999999999 or target<>trunc(target) then raise exception 'Physical stock must be a nonnegative integer' using errcode='23514';end if;
 packet:=(p_product-array['current_stock','created_at','updated_at'])||jsonb_build_object('owner_operator_id',op);
 if exists(select 1 from jsonb_object_keys(packet) k where not k=any(allowed)) then raise exception 'Unsupported product field' using errcode='23514';end if;
 if old.id is null then
  select string_agg(format('%I',k),','),string_agg(format('(jsonb_populate_record(null::public.products,$1)).%I',k),',') into fields,vals from jsonb_object_keys(packet) k;
  execute format('insert into public.products(%s,current_stock) select %s,0 returning *',fields,vals) into saved using packet;
 else
  select string_agg(format('%I=(jsonb_populate_record(null::public.products,$1)).%I',k,k),',') into assignments from jsonb_object_keys(packet) k where k<>'id';
  execute format('update public.products set %s where id=$2 returning *',assignments) into saved using packet,old.id;
 end if;
 select quantity into balance from public.operator_inventory_stock where product_id=saved.id and owner_operator_id=op and custodian_operator_id=op for update;
 balance:=coalesce(balance,0);delta:=target-balance;
 if delta<>0 then
  insert into public.operator_inventory_movements(id,product_id,owner_operator_id,custodian_operator_id,quantity,direction,movement_type,reference_type,reference_id,actor_user_id,notes)
   values(gen_random_uuid(),saved.id,op,op,abs(delta),case when delta>0 then 'IN' else 'OUT' end,'AUTHORIZED_ADJUSTMENT','product_physical_count',saved.id,auth.uid(),format('Conteo fisico desde Productos: libro anterior %s; catalogo anterior %s; conteo nuevo %s. No es compra ni produccion.',balance,old.current_stock,target));
 end if;
 update public.products set current_stock=target where id=saved.id returning * into saved;
 return to_jsonb(saved);
end $$;
revoke all on function public.save_product_with_inventory(jsonb,timestamptz) from public,anon;
grant execute on function public.save_product_with_inventory(jsonb,timestamptz) to authenticated;
notify pgrst,'reload schema';
commit;
