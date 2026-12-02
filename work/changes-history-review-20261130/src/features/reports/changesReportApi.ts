import { supabase } from '@/lib/supabase/client';
import { readRemotePages } from '@/lib/offline/readRemotePages';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import { reportDayStart } from './reportDateRange';
import type { ReportRow } from './salesReportModel';
import type { ChangesSource } from './changesReportModel';

// Read-only history. Never run Sync, update a visit or project stock from a report.
export async function readChangesHistory(from: string, to: string, signal?: AbortSignal): Promise<ChangesSource> {
  const identity = getSyncIdentity();
  if (!identity.userId) throw new Error('Inicia sesión para consultar los cambios.');
  if (!navigator.onLine) throw new Error('Conéctate para consultar los cambios guardados. No se borró ningún registro.');
  const start = reportDayStart(from);
  const nextDay = new Date(Date.parse(to + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10);
  const end = reportDayStart(nextDay);
  if (from > to) throw new Error('Revisa las fechas del historial.');
  const read = (table: string, fields: string, parent?: string, ids?: string[]) => readRemotePages<ReportRow>((first, last) => {
    let query = supabase.from(table).select(fields).order('id');
    if (parent && ids) query = query.in(parent, ids);
    if (table === 'change_headers') query = query.gte('created_at', start).lt('created_at', end);
    if (signal) query = query.abortSignal(signal);
    return query.range(first, last).returns<ReportRow[]>();
  });
  async function related(table: string, fields: string, parent: string, input: unknown[]) {
    const ids = [...new Set(input.filter(Boolean).map(String))], rows: ReportRow[] = [];
    for (let offset = 0; offset < ids.length; offset += 100) {
      assertSyncIdentity(identity); rows.push(...await read(table, fields, parent, ids.slice(offset, offset + 100)));
    }
    return rows;
  }
  const headers = await read('change_headers', '*');
  const available = headers.filter(row => !row.deleted_at && !row.superseded_by);
  const [items, stores, profiles] = await Promise.all([
    related('change_items', '*', 'change_id', available.map(row => row.id)),
    related('stores', 'id,name,commercial_name', 'id', available.map(row => row.store_id)),
    related('user_profiles', 'id,user_id,full_name,display_name', 'user_id', available.map(row => row.seller_id)),
  ]);
  const products = await related('products', 'id,name', 'id', items.map(row => row.product_id));
  assertSyncIdentity(identity);
  return { headers, items, stores, products, profiles, fetchedAt: new Date().toISOString() };
}
