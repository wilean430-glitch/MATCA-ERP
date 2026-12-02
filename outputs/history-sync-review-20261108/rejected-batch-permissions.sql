begin;
set local lock_timeout = '3s';
-- Equivalent EXISTS -> IN sets. All inner tables still use invoker RLS.
-- COALESCE preserves the original FALSE result for NULL foreign keys.
-- Commands, roles, restrictive boundaries and write checks are retained.
do $historical_sets$
declare p record;
begin
  select * into p from pg_policies where schemaname='public' and tablename='sale_items' and policyname='sync_sale_items_read';
  if not found or p.cmd<>'SELECT' or p.roles<>array['authenticated']::name[] or p.permissive<>'PERMISSIVE'
    or regexp_replace(p.qual,'\s+','','g') is distinct from regexp_replace('(EXISTS ( SELECT 1
   FROM sales s
  WHERE (s.id = sale_items.sale_id)))','\s+','','g')
    or regexp_replace(p.with_check,'\s+','','g') is distinct from regexp_replace(null,'\s+','','g') then
    raise exception 'historical permission policy drift: sync_sale_items_read';
  end if;
  select * into p from pg_policies where schemaname='public' and tablename='sale_items' and policyname='sync_sale_items_write';
  if not found or p.cmd<>'ALL' or p.roles<>array['authenticated']::name[] or p.permissive<>'PERMISSIVE'
    or regexp_replace(p.qual,'\s+','','g') is distinct from regexp_replace('(EXISTS ( SELECT 1
   FROM (sales s
     JOIN visits v ON ((v.id = s.visit_id)))
  WHERE ((s.id = sale_items.sale_id) AND sync_private.can_sell(v.operator_id, v.seller_id))))','\s+','','g')
    or regexp_replace(p.with_check,'\s+','','g') is distinct from regexp_replace('(EXISTS ( SELECT 1
   FROM (sales s
     JOIN visits v ON ((v.id = s.visit_id)))
  WHERE ((s.id = sale_items.sale_id) AND sync_private.can_sell(v.operator_id, v.seller_id))))','\s+','','g') then
    raise exception 'historical permission policy drift: sync_sale_items_write';
  end if;
  select * into p from pg_policies where schemaname='public' and tablename='sales' and policyname='sync_sales_read';
  if not found or p.cmd<>'SELECT' or p.roles<>array['authenticated']::name[] or p.permissive<>'PERMISSIVE'
    or regexp_replace(p.qual,'\s+','','g') is distinct from regexp_replace('(EXISTS ( SELECT 1
   FROM visits v
  WHERE (v.id = sales.visit_id)))','\s+','','g')
    or regexp_replace(p.with_check,'\s+','','g') is distinct from regexp_replace(null,'\s+','','g') then
    raise exception 'historical permission policy drift: sync_sales_read';
  end if;
end;
$historical_sets$;
alter policy sync_sale_items_read on public.sale_items using (coalesce(sale_id in (select s.id from public.sales s),false));
alter policy sync_sale_items_write on public.sale_items using (coalesce(sale_id in (select s.id from public.sales s join public.visits v on v.id=s.visit_id where sync_private.can_sell(v.operator_id,v.seller_id)),false)) with check (coalesce(sale_id in (select s.id from public.sales s join public.visits v on v.id=s.visit_id where sync_private.can_sell(v.operator_id,v.seller_id)),false));
alter policy sync_sales_read on public.sales using (coalesce(visit_id in (select v.id from public.visits v),false));
commit;

