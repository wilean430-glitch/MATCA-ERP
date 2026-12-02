export type CommercialDocumentFolios = {
  operationFolio: string;
  remissionFolio: string;
  receiptFolio: string;
};

export function buildCommercialDocumentFolios(seed: string): CommercialDocumentFolios {
  const number = String(hashToDocumentNumber(seed)).padStart(6, '0');
  return {
    operationFolio: `OP-${number}`,
    remissionFolio: `RM-${number}`,
    receiptFolio: `RC-${number}`,
  };
}

export function buildCommercialDocumentSeed(input: {
  visitId?: string | null;
  saleId?: string | null;
  storeId?: string | null;
}) {
  return [input.visitId, input.saleId, input.storeId].filter(Boolean).join(':') || 'seller-operation';
}

function hashToDocumentNumber(seed: string) {
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) % 999999;
  }
  return hash + 1;
}
