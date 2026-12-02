type Movement = { id?: unknown; product_id?: unknown; seller_id?: unknown; quantity?: unknown; created_at?: unknown; notes?: unknown };
type Load = { id?: unknown; seller_id?: unknown; received_at?: unknown; seller_load_items?: Array<{ product_id?: unknown; received_quantity?: unknown }> };

type ReturnedInventory = { seller_id: string; closed_through_at: string; product_ids: string[] };

export function rebuildReceivedInventory(movements: Movement[], loads: Load[], returns: ReturnedInventory[] = []) {
  const totals = new Map<string, { product_id: string; seller_id: string; quantity: number; updated_at: string }>();
  const returnedThrough = new Map<string, number>();
  for (const receipt of returns) {
    const cutoff = Date.parse(receipt.closed_through_at);
    if (!Number.isFinite(cutoff)) continue;
    for (const product of receipt.product_ids) {
      const key = `${product}:${receipt.seller_id}`;
      returnedThrough.set(key, Math.max(returnedThrough.get(key) ?? -Infinity, cutoff));
      totals.set(key, { product_id: product, seller_id: receipt.seller_id, quantity: 0, updated_at: receipt.closed_through_at });
    }
  }
  const firstReceipt = new Map<string, number>();
  for (const load of loads) {
    const receipt = Date.parse(String(load.received_at ?? ''));
    if (!Number.isFinite(receipt)) continue;
    const seller = String(load.seller_id ?? '');
    firstReceipt.set(seller, Math.min(firstReceipt.get(seller) ?? Infinity, receipt));
    for (const item of load.seller_load_items ?? []) {
      if (receipt <= (returnedThrough.get(`${item.product_id}:${seller}`) ?? -Infinity)) continue;
      const quantity = Number(item.received_quantity ?? 0);
      if (!item.product_id || quantity <= 0 || !Number.isFinite(quantity)) continue;
      const duplicate = movements.some(m => m.product_id === item.product_id && m.seller_id === load.seller_id
        && Number(m.quantity) > 0 && String(m.notes ?? '').includes(`carga_id=${load.id}`));
      if (duplicate) continue;
      const key = `${item.product_id}:${seller}`;
      totals.set(key, { product_id: String(item.product_id), seller_id: seller,
        quantity: (totals.get(key)?.quantity ?? 0) + quantity, updated_at: String(load.received_at) });
    }
  }
  for (const movement of movements) {
    const product = String(movement.product_id ?? ''), seller = String(movement.seller_id ?? '');
    const quantity = Number(movement.quantity ?? 0);
    if (!product || !seller || !Number.isFinite(quantity)) continue;
    // A confirmed physical return closes the old period, never a later load.
    if (Date.parse(String(movement.created_at ?? '')) <= (returnedThrough.get(`${product}:${seller}`) ?? -Infinity)) continue;
    // Received physical loads open this seller's inventory ledger. Older
    // movements remain in history but cannot consume a new opening load.
    if (Date.parse(String(movement.created_at ?? '')) < (firstReceipt.get(seller) ?? -Infinity)) continue;
    const key = `${product}:${seller}`;
    totals.set(key, {product_id: product, seller_id: seller,
      quantity: (totals.get(key)?.quantity ?? 0) + quantity, updated_at: String(movement.created_at ?? '')});
  }
  return [...totals.values()];
}
