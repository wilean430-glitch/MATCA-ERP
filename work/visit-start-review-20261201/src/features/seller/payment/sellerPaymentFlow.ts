import { evaluatePaymentRegistration, type Cobro, type DomainValidationResult, type Venta } from '@/domain/seller-operation';

export type SellerPaymentMethod = 'EFECTIVO' | 'TRANSFERENCIA' | 'TARJETA' | 'PAGO_MIXTO' | 'CREDITO';

export type SellerPaymentMethodOption = {
  id: SellerPaymentMethod;
  label: string;
  enabled: boolean;
  description?: string;
};

export type CashPaymentDraft = {
  method: SellerPaymentMethod | null;
  total: number;
  received: number;
};

export const sellerPaymentMethods: SellerPaymentMethodOption[] = [
  { id: 'EFECTIVO', label: 'Efectivo', enabled: true },
  { id: 'TRANSFERENCIA', label: 'Transferencia', enabled: false, description: 'Disponible proximamente.' },
  { id: 'TARJETA', label: 'Tarjeta', enabled: false, description: 'Disponible proximamente.' },
  { id: 'PAGO_MIXTO', label: 'Pago mixto', enabled: false, description: 'Disponible proximamente.' },
  { id: 'CREDITO', label: 'Credito', enabled: false, description: 'Disponible proximamente.' },
];

export function calculateCashChange(input: CashPaymentDraft) {
  return Math.max(0, roundMoney(input.received - input.total));
}

export function validateCashPaymentDraft(input: CashPaymentDraft): DomainValidationResult {
  if (!input.method) {
    return reject('PAYMENT_METHOD_REQUIRED', 'Selecciona una forma de pago.');
  }

  if (input.method !== 'EFECTIVO') {
    return reject('PAYMENT_METHOD_NOT_AVAILABLE', 'Esta forma de pago aun no esta disponible.');
  }

  if (!Number.isFinite(input.received) || input.received < input.total) {
    return reject('CASH_RECEIVED_INSUFFICIENT', 'El monto recibido debe ser igual o mayor al total a cobrar.');
  }

  return { allowed: true, code: 'CASH_PAYMENT_VALID', message: 'Cobro en efectivo valido.', blocking: false };
}

export function buildCashPayment(input: {
  paymentId: string;
  visitId: string;
  sellerId: string;
  storeId: string;
  total: number;
  paidAt: string;
}): Cobro {
  return {
    id: input.paymentId,
    visitId: input.visitId,
    sellerId: input.sellerId,
    storeId: input.storeId,
    state: 'PENDIENTE',
    method: 'EFECTIVO',
    amount: roundMoney(input.total),
    paidAt: input.paidAt,
  };
}

export function validatePaymentCanBeRegistered(input: {
  payment: Cobro;
  sale: Venta;
  saldoPendiente: number;
}): DomainValidationResult {
  const decision = evaluatePaymentRegistration('Vendedor', input.payment, input.sale, input.saldoPendiente);
  return decision.validations.find((validation) => !validation.allowed) ?? {
    allowed: true,
    code: 'PAYMENT_REGISTRABLE',
    message: 'El cobro puede registrarse.',
    blocking: false,
  };
}

function roundMoney(value: number) {
  return Math.round(value * 100) / 100;
}

function reject(code: string, message: string): DomainValidationResult {
  return { allowed: false, code, message, blocking: true };
}
