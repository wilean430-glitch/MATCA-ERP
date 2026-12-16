type ProductRow = { id?: unknown; current_stock?: unknown };
type SellerInventoryRow = { product_id?: unknown; quantity?: unknown };

type InventoryRefreshInput<T extends ProductRow> = {
  sellerView: boolean;
  sellerId?: string;
  operatorId?: string | null;
  online: boolean;
  rebuildSellerInventory: () => Promise<unknown>;
  getProducts: () => Promise<T[]>;
  getSellerInventory: (sellerId: string, operatorId?: string | null) => Promise<unknown[]>;
};

export function explainInventoryError(error: unknown) {
  const detail = error instanceof Error ? error.message.trim() : '';
  if (!detail) return 'No se pudo actualizar el inventario.';
  if (/failed to fetch|fetch failed|networkerror|load failed/i.test(detail)) return 'No hubo respuesta de internet.';
  if (/timeout|timed out|tiempo de espera agotado/i.test(detail)) return 'La conexión tardó demasiado en responder.';
  if (/permission denied|sin permiso|no tienes permiso|row.level security|\b42501\b|\b403\b/i.test(detail)) return 'El servidor no permitió leer el inventario.';
  return detail;
}

export async function refreshInventoryView<T extends ProductRow>(input: InventoryRefreshInput<T>) {
  let warning = '';
  if (input.sellerView && input.sellerId && input.online) {
    try {
      await input.rebuildSellerInventory();
    } catch (error) {
      warning = `No se pudo actualizar el inventario con el servidor: ${explainInventoryError(error)} Se conserva lo guardado en este celular.`;
    }
  }

  const inventoryTask: Promise<SellerInventoryRow[]> = input.sellerView && input.sellerId
    ? input.getSellerInventory(input.sellerId, input.operatorId).then(rows => rows as SellerInventoryRow[])
    : Promise.resolve([]);
  const [products, inventory] = await Promise.all([input.getProducts(), inventoryTask]);
  const stockByProduct = new Map(inventory.map(row => [String(row.product_id ?? ''), Number(row.quantity ?? 0)]));
  const visibleProducts = input.sellerView
    ? products.filter(product => stockByProduct.has(String(product.id ?? '')))
      .map(product => ({ ...product, current_stock: stockByProduct.get(String(product.id ?? '')) ?? 0 }))
    : products;
  const inventoryUnconfirmed = input.sellerView && inventory.length === 0;
  if (inventoryUnconfirmed) {
    const emptyNotice = input.online
      ? 'El servidor no devolvió registros del inventario de este vehículo. No podemos confirmar que esté vacío; pulsa Reintentar o revisa Sync.'
      : 'Este celular no tiene un saldo guardado para este vehículo. Conéctate y revisa Sync para confirmarlo.';
    warning = warning ? `${warning} No podemos confirmar que esté vacío.` : emptyNotice;
  }

  return {
    products: visibleProducts,
    warning,
    inventoryUnconfirmed,
  };
}
