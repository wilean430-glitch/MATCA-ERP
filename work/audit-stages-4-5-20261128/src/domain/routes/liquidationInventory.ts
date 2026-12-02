import type { RegisterRouteReceptionItemInput } from '@/domain/routes/routeReceptionTypes';

export type LiquidationStock = { productId: string; quantity: number };

export function validateLiquidationCounts(expected: LiquidationStock[], items: RegisterRouteReceptionItemInput[]) {
  const source = new Map(expected.map(row => [row.productId, row.quantity]));
  if (source.size !== expected.length || expected.some(row => !Number.isSafeInteger(row.quantity) || row.quantity < 0)) {
    throw new Error('La existencia esperada contiene cantidades no validas o productos repetidos.');
  }
  const seen = new Set<string>();
  for (const item of items) {
    if (seen.has(item.product_id)) throw new Error('Un producto esta repetido en la recepcion.');
    seen.add(item.product_id);
    if (![item.expected_quantity, item.received_quantity].every(value => Number.isSafeInteger(value) && value >= 0)) {
      throw new Error('El conteo debe tener piezas enteras, sin negativos ni campos vacios.');
    }
    if (!source.has(item.product_id) || source.get(item.product_id) !== item.expected_quantity) {
      throw new Error('El inventario esperado cambio o contiene otro producto. Sincroniza y revisa el conteo antes de cerrar.');
    }
  }
  if (source.size !== seen.size) throw new Error('Faltan productos por contar. Registra tambien los productos con cero piezas.');
}
