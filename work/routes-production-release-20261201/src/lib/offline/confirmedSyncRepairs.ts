import { offlineDb } from '@/lib/offline/db';
import { supabase } from '@/lib/supabase/client';
import { getSyncRecordOwner } from '@/lib/offline/sync-engine';
import { getSyncIdentity, assertSyncIdentity } from '@/lib/offline/syncIdentity';
const tables = new Set(['sales','saleItems','payments','visits','warehouseMovements','products']);
function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.entries(value).filter(([,v]) => v !== undefined)
    .sort(([a],[b]) => a.localeCompare(b)).map(([k,v]) => JSON.stringify(k) + ':' + canonical(v)).join(',') + '}';
  return JSON.stringify(value) ?? 'null';
}
function snapshot(value: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(value).filter(([key]) => !['sync_status','sync_error','server_updated_at',
    'sync_source_user_id','sync_source_scope','sync_unavailable_at'].includes(key)));
}
function sameConfirmedRow(current: Record<string, unknown>, confirmed: Record<string, unknown>) {
  const version = (value: unknown) => value == null ? '' : Number.isFinite(Date.parse(String(value))) ? new Date(String(value)).toISOString() : String(value);
  if (current.sync_status !== 'synced' || current.remote_id !== confirmed.remote_id
    || version(current.server_updated_at) !== version(confirmed.server_updated_at)) return false;
  const fields = ['visit_id','seller_id','store_id','status','sale_type','sold_at','arrival_at','departure_at',
    'operator_id','seller_operator_id','domain_state','final_outcome','subtotal','discount_total','total',
    'amount','product_id','quantity','unit_price','discount_amount','delta','batch_id','actor_user_id','current_stock','sku','name'];
  return fields.every(key => canonical(current[key] ?? null) === canonical(confirmed[key] ?? null));
}
type RepairPacket = { intents: Array<{ entityName: string; localId: string; payload: Record<string, unknown>; revision: number; confirmedPayload: Record<string, unknown> }>;
 rows: Array<{ table: string; localId: string; expected: Record<string, unknown> | null; confirmed: Record<string, unknown> }> };
export async function applyConfirmedSyncRepairs(assertSession: () => void) {
  const identity = getSyncIdentity();
  if (!identity.userId) return 0;
  const pending = (await offlineDb.syncQueue.toArray()).filter(row => row.status !== 'synced');
  if (!pending.some(row => row.actorUserId === identity.userId)) return 0;
  const { data, error } = await supabase.from('sync_repair_receipts').select('id,actor_user_id,packet')
    .eq('actor_user_id', identity.userId).order('created_at', { ascending: false }).limit(100);
  assertSyncIdentity(identity); assertSession();
  if (error) throw new Error('No se pudo consultar la conciliacion confirmada. Tus movimientos siguen guardados; reintenta Sync.');
  let repaired = 0;
  for (const receipt of data ?? []) {
    if (receipt.actor_user_id !== identity.userId) continue;
    const packet = receipt.packet as RepairPacket;
    if (!Array.isArray(packet?.intents) || !Array.isArray(packet.rows) || !packet.rows.length
      || packet.rows.some(row => !tables.has(row.table) || row.confirmed?.local_id !== row.localId)) continue;
    repaired += await offlineDb.transaction('rw', offlineDb.tables, async () => {
      assertSyncIdentity(identity); assertSession();
      const key = `matca:confirmed-sync-repair:${identity.userId}:${receipt.id}`;
      if (await offlineDb.recoverySnapshots.get(key)) return 0;
      const queue = await offlineDb.syncQueue.toArray();
      const matches = [];
      for (const intent of packet.intents) {
        const candidates = queue.filter(row => row.entityName === intent.entityName && row.localId === intent.localId && row.status !== 'synced');
        if (candidates.length !== 1) return 0;
        const row = candidates[0];
        if ((row.revision ?? 0) !== intent.revision || canonical(row.payload) !== canonical(intent.payload)
          || await getSyncRecordOwner(row) !== identity.userId) return 0;
        matches.push(row);
      }
      const before = [];
      for (const row of packet.rows) {
        const current = await offlineDb.table(row.table).get(row.localId) as Record<string, unknown> | undefined;
        if (row.expected ? !current || (canonical(snapshot(current)) !== canonical(snapshot(row.expected)) && !sameConfirmedRow(current, row.confirmed))
          : current && (!sameConfirmedRow(current, row.confirmed) || queue.some(intent => intent.localId === row.localId && intent.status !== 'synced'))) return 0;
        before.push({ table: row.table, localId: row.localId, value: current ?? null });
      }
      await offlineDb.recoverySnapshots.put({ key, userId: identity.userId!, value: JSON.stringify({ receiptId: receipt.id,
        appliedAt: new Date().toISOString(), rows: before, queue: matches }) });
      for (const row of packet.rows) await offlineDb.table(row.table).put({ ...row.confirmed, sync_status: 'synced', sync_error: null });
      for (let index = 0; index < matches.length; index++) await offlineDb.syncQueue.update(matches[index].id!, {
        status: 'synced', errorMessage: null, nextAttemptAt: null, payload: packet.intents[index].confirmedPayload,
        updatedAt: new Date().toISOString() });
      assertSyncIdentity(identity); assertSession(); return matches.length;
    });
  }
  return repaired;
}
