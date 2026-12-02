import { defaultPrintConfig } from '../config/default-print-config';
import { safePrintText } from '../formatters/text.formatter';
import type {
  PrintableCompanyData,
  PrintablePartyData,
  PrintablePaymentReceiptData,
  PrintableRemissionProduct,
  PrintableRemissionTotals,
  PrintableSellerData,
} from '../types/printable-document.types';

export type PaymentReceiptPrintFolios = {
  operationFolio?: string;
  remissionFolio?: string;
  receiptFolio?: string;
};

export type MapPaymentReceiptToPrintableDataInput = {
  folios?: PaymentReceiptPrintFolios;
  issuedAt: string;
  saleId?: string;
  visitId?: string;
  customer?: Partial<PrintablePartyData>;
  seller?: Partial<PrintableSellerData>;
  company?: Partial<PrintableCompanyData>;
  products: PrintableRemissionProduct[];
  totals: PrintableRemissionTotals;
  payment: PrintablePaymentReceiptData['payment'];
  observations?: string;
  metadata?: PrintablePaymentReceiptData['metadata'];
};

export function mapPaymentReceiptToPrintableData(input: MapPaymentReceiptToPrintableDataInput): PrintablePaymentReceiptData {
  return {
    documentType: 'payment-receipt',
    folio: safePrintText(input.folios?.receiptFolio, 'RC-PENDIENTE'),
    operationFolio: input.folios?.operationFolio,
    remissionFolio: input.folios?.remissionFolio,
    issueDate: input.issuedAt,
    saleId: input.saleId,
    visitId: input.visitId,
    company: {
      ...defaultPrintConfig.company,
      ...input.company,
      name: safePrintText(input.company?.name, defaultPrintConfig.company.name),
    },
    customer: {
      id: input.customer?.id,
      name: safePrintText(input.customer?.name, 'Cliente sin nombre'),
      managerName: input.customer?.managerName,
      address: input.customer?.address,
    },
    seller: {
      id: input.seller?.id,
      name: safePrintText(input.seller?.name, 'Vendedor'),
    },
    products: input.products.map((product) => ({ ...product })),
    totals: { ...input.totals },
    payment: { ...input.payment },
    observations: input.observations,
    metadata: input.metadata,
  };
}
