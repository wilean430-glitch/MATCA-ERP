import { supabase } from '@/lib/supabase/client';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import { rebuildSellerInventoryFromMovements } from '@/lib/offline/initialDataSync';
import { getProducts } from '@/domain/products/productsApi';
import { invalidateSharedRefresh } from '@/lib/offline/sharedRefresh';
import { cacheDeliveryRows } from './deliveryCache';

export type DeliveryItem = { id: string; product_id: string; name: string; expected_quantity: number };
export type Delivery = {
  id: string; seller_id: string; operator_id: string; created_at: string; received_at: string | null;
  status: string; items: DeliveryItem[];
  vehicle_settlement_id?: string | null;
  delivery_review: null | { revision: number; state: 'pending' | 'difference' | 'received'; note?: string;
    receiver?: string; receiptKind?: string; receivedAt?: string;
    events: Array<{ action: string; actor: string; at: string; note?: string }> };
};
export type DeliveryLine = { productId: string; quantity: number };
export function validateDeliveryLines(lines: DeliveryLine[]) {
  const positive = lines.filter(line => line.quantity !== 0);
  if (!positive.length || positive.some(line => !line.productId || !Number.isSafeInteger(line.quantity) || line.quantity < 1)
    || new Set(positive.map(line => line.productId)).size !== positive.length) {
    throw new Error('Indica cantidades enteras mayores a cero, sin repetir productos.');
  }
  return positive;
}

export async function deliveryAction(action: string, input: Record<string, unknown>): Promise<Delivery[]> {
  if (!navigator.onLine) throw new Error('Necesitas conexión para confirmar la entrega con bodega. No se ha movido mercancía.');
  const identity = getSyncIdentity();
  const { data, error } = await supabase.rpc('load_delivery_workspace', { p_action: action, p_input: input });
  assertSyncIdentity(identity);
  if (error) throw new Error(error.code === 'PGRST202'
    ? 'El cambio de Cargas está pendiente de habilitarse en el servidor. No se ha movido mercancía.'
    : error.message);
  if (!data || !Array.isArray(data.deliveries)) throw new Error('No llegó la confirmación. Actualiza para revisar el resultado antes de intentarlo de nuevo.');
  const deliveries = data.deliveries as Delivery[];
  // Cache the confirmed headers for Ruta, without enqueueing a second receipt
  // or overwriting unrelated offline work. The server remains authoritative.
  let cacheFresh = true;
  try {
    await cacheDeliveryRows(deliveries);
    assertSyncIdentity(identity);
  } catch { assertSyncIdentity(identity); cacheFresh = false; }
  if (action !== 'list') invalidateSharedRefresh();
  if (action === 'receive' || action === 'exception') {
    // The server has already committed. A cache refresh failure must never be
    // described as a failed receipt or cause a second local inventory debit.
    const refreshed = await Promise.allSettled([rebuildSellerInventoryFromMovements(), getProducts()]);
    assertSyncIdentity(identity);
    window.dispatchEvent(new CustomEvent('delivery-inventory-confirmed', { detail: { cacheFresh: cacheFresh && refreshed.every(r => r.status === 'fulfilled') } }));
  }
  return deliveries;
}

export function prepareDeliveryRequest(sellerId: string, operatorId: string, lines: DeliveryLine[]) {
  return { id: crypto.randomUUID(), sellerId, operatorId,
    items: validateDeliveryLines(lines).map(line => ({ ...line, id: crypto.randomUUID() })) };
}
