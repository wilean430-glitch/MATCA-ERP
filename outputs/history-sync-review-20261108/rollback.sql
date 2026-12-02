begin;
set local lock_timeout = '3s';
alter policy sync_sale_items_read on public.sale_items using ((EXISTS ( SELECT 1
   FROM sales s
  WHERE (s.id = sale_items.sale_id))));
alter policy sync_sale_items_write on public.sale_items using ((EXISTS ( SELECT 1
   FROM (sales s
     JOIN visits v ON ((v.id = s.visit_id)))
  WHERE ((s.id = sale_items.sale_id) AND sync_private.can_sell(v.operator_id, v.seller_id))))) with check ((EXISTS ( SELECT 1
   FROM (sales s
     JOIN visits v ON ((v.id = s.visit_id)))
  WHERE ((s.id = sale_items.sale_id) AND sync_private.can_sell(v.operator_id, v.seller_id)))));
alter policy sync_sales_read on public.sales using ((EXISTS ( SELECT 1
   FROM visits v
  WHERE (v.id = sales.visit_id))));
commit;

