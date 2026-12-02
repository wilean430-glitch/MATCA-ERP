export type PrintDocumentType = 'remission' | 'payment-receipt';
export type PrintState = 'not-printed' | 'printed' | 'outdated';

export type PrintableCompanyData = {
  name: string;
  slogan?: string;
  legalName?: string;
  address?: string;
  phone?: string;
  whatsapp?: string;
  facebook?: string;
  instagram?: string;
  email?: string;
  website?: string;
  footerLegend?: string;
  accentColor?: string;
};

export type PrintablePartyData = {
  id?: string;
  name: string;
  managerName?: string;
  address?: string;
};

export type PrintableSellerData = {
  id?: string;
  name: string;
};

export type PrintableRemissionProduct = {
  productId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  discount: number;
  amount: number;
};

export type PrintableRemissionChangeItem = {
  productId: string;
  name: string;
  quantity: number;
};

export type PrintableRemissionChangeGroup = {
  reason: string;
  receivedItems: PrintableRemissionChangeItem[];
  deliveredItems: PrintableRemissionChangeItem[];
};

export type PrintablePaymentSummary = {
  paidAmount?: number;
  advanceAmount?: number;
  balance?: number;
};

export type PrintableRemissionTotals = {
  subtotal: number;
  discountTotal: number;
  total: number;
  totalPieces: number;
  changedReceivedPieces: number;
  changedDeliveredPieces: number;
};

export type PrintableRemissionPrintInfo = {
  state: PrintState;
  versionHash?: string;
  printedAt?: string;
};

export type PrintableRemissionData = {
  documentType: 'remission';
  folio: string;
  operationFolio?: string;
  receiptFolio?: string;
  issueDate: string;
  saleId?: string;
  visitId?: string;
  company: PrintableCompanyData;
  customer: PrintablePartyData;
  seller: PrintableSellerData;
  products: PrintableRemissionProduct[];
  changes: PrintableRemissionChangeGroup[];
  totals: PrintableRemissionTotals;
  payment?: PrintablePaymentSummary;
  observations?: string;
  print: PrintableRemissionPrintInfo;
  metadata?: Record<string, string | number | boolean | null>;
};

export type PrintablePaymentReceiptData = {
  documentType: 'payment-receipt';
  folio: string;
  operationFolio?: string;
  remissionFolio?: string;
  issueDate: string;
  saleId?: string;
  visitId?: string;
  company: PrintableCompanyData;
  customer: PrintablePartyData;
  seller: PrintableSellerData;
  products: PrintableRemissionProduct[];
  totals: PrintableRemissionTotals;
  payment: {
    method: string;
    total: number;
    received: number;
    change: number;
  };
  observations?: string;
  metadata?: Record<string, string | number | boolean | null>;
};
