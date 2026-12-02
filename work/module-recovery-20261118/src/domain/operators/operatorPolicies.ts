import type { AgreementRuleType, OperatorInventoryStock } from '@/domain/operators/types';

export function assertPositiveQuantity(quantity: number) {
  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new Error('La cantidad debe ser mayor a cero.');
  }
}

export function assertStockAvailable(stock: OperatorInventoryStock | null | undefined, quantity: number, productName = 'producto') {
  assertPositiveQuantity(quantity);
  const available = Number(stock?.quantity ?? 0);
  if (available < quantity) {
    throw new Error(`No hay inventario suficiente para ${productName}. Disponible: ${available}, solicitado: ${quantity}.`);
  }
}

export function calculateSellerCommission(input: {
  ruleType: AgreementRuleType;
  ruleValue: number;
  quantity: number;
  saleAmount: number;
}) {
  const quantity = Number(input.quantity);
  const saleAmount = Number(input.saleAmount);
  const ruleValue = Number(input.ruleValue);

  if (input.ruleType === 'FIXED_PER_UNIT') return quantity * ruleValue;
  if (input.ruleType === 'PERCENTAGE') return saleAmount * (ruleValue / 100);
  if (input.ruleType === 'FIXED_MARGIN') return quantity * ruleValue;
  return 0;
}
