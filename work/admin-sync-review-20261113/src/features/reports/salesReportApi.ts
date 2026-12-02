import { supabase } from '@/lib/supabase/client';
import { readRemotePages } from '@/lib/offline/readRemotePages';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import type { ReportRow, SalesSource } from './salesReportModel';
import { salesDateFilter, type SalesDateRange } from './reportDateRange';

/** Read-only archive. No outbox projection, writes or privileged credentials. RLS remains authoritative. */
export async function readSalesArchive(dates: SalesDateRange = {}, signal?: AbortSignal): Promise<SalesSource> {
  const identity = getSyncIdentity();
  if (!identity.userId) throw new Error('Inicia sesión para consultar el historial.');
  if (!navigator.onLine) throw new Error('Conéctate para consultar las ventas guardadas en el servidor.');
  const dateFilter = salesDateFilter(dates);
  const read = (table: string, fields: string, parent?: string, ids?: string[]) => readRemotePages<ReportRow>((from, to) => {
    let query = supabase.from(table).select(fields).order('id');
    if (parent && ids) query = query.in(parent, ids);
    if (table === 'sales' && !parent && dateFilter) query = query.or(dateFilter);
    if (signal) query = query.abortSignal(signal);
    return query.range(from, to).returns<ReportRow[]>();
  });
  async function related(table: string, fields: string, parent: string, input: unknown[]) {
    const ids = [...new Set(input.filter(Boolean).map(String))], result: ReportRow[] = [];
    for (let offset = 0; offset < ids.length; offset += 100) { assertSyncIdentity(identity); result.push(...await read(table, fields, parent, ids.slice(offset, offset + 100))); }
    return result;
  }
  const sales = await read('sales', 'id,client_uuid,visit_id,store_id,seller_id,sale_number,sale_type,status,subtotal,discount_total,total,sold_at,created_at,deleted_at,superseded_by');
  const available = sales.filter(s => !s.deleted_at && !s.superseded_by);
  const [items, payments, stores, profiles, contextSales] = await Promise.all([
    related('sale_items', 'id,sale_id,product_id,quantity,unit_price,discount_amount,subtotal,deleted_at,superseded_by', 'sale_id', available.map(s => s.id)),
    related('payments', 'id,visit_id,seller_id,amount,status,paid_at,created_at,deleted_at,reference,seller_payment_method', 'visit_id', available.map(s => s.visit_id)),
    related('stores', 'id,name,commercial_name', 'id', available.map(s => s.store_id)),
    related('user_profiles', 'id,user_id,full_name,display_name', 'user_id', available.map(s => s.seller_id)),
    // A payment tied to a visit stays ambiguous if another live sale exists
    // outside the chosen dates. Headers suffice; do not fetch its old detail.
    dateFilter ? related('sales', 'id,visit_id,status,deleted_at,superseded_by', 'visit_id', available.map(s => s.visit_id)) : Promise.resolve([]),
  ]);
  const products = await related('products', 'id,name', 'id', items.map(i => i.product_id));
  assertSyncIdentity(identity);
  return { sales, items, payments, stores, products, profiles, contextSales, fetchedAt: new Date().toISOString() };
}

