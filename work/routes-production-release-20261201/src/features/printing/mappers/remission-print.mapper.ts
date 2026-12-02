import type { RemissionDraft } from '@/features/seller/visit/sellerCommercialFlow';
import { defaultPrintConfig } from '../config/default-print-config';
import { safePrintText } from '../formatters/text.formatter';
import type {
  PrintableCompanyData,
  PrintablePartyData,
  PrintableRemissionChangeGroup,
  PrintableRemissionData,
  PrintableRemissionProduct,
  PrintableSellerData,
  PrintState,
} from '../types/printable-document.types';

export type RemissionPrintFolios = {
  operationFolio?: string;
  remissionFolio?: string;
  receiptFolio?: string;
};

export type MapRemissionToPrintableDataInput = {
  remissionDraft: RemissionDraft;
  products?: Record<string, unknown>[];
  folios?: RemissionPrintFolios;
  issuedAt?: string;
  saleId?: string;
  visitId?: string;
  customer?: Partial<PrintablePartyData>;
  seller?: Partial<PrintableSellerData>;
  company?: Partial<PrintableCompanyData>;
  observations?: string;
  printState?: PrintState;
  printedAt?: string;
  metadata?: PrintableRemissionData['metadata'];
};

export function mapRemissionToPrintableData(input: MapRemissionToPrintableDataInput): PrintableRemissionData {
  const remission = input.remissionDraft.remission;
  const sale = input.remissionDraft.sale;

  return {
    documentType: 'remission',
    folio: safePrintText(input.folios?.remissionFolio, safePrintText(remission.id, 'RM-PENDIENTE')),
    operationFolio: input.folios?.operationFolio,
    receiptFolio: input.folios?.receiptFolio,
    issueDate: safePrintText(input.issuedAt ?? remission.generatedAt, new Date().toISOString()),
    saleId: input.saleId ?? sale.id,
    visitId: input.visitId ?? remission.visitId,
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
    products: sale.items.map((item): PrintableRemissionProduct => ({
      productId: item.productId,
      name: getProductName(item.productId, input.products),
      quantity: safeNumber(item.quantity),
      unitPrice: safeNumber(item.unitPrice),
      discount: safeNumber(item.discountAmount),
      amount: safeNumber(item.subtotal),
    })),
    changes: groupChangesByReason(input.remissionDraft, input.products),
    totals: {
      subtotal: safeNumber(sale.subtotal),
      discountTotal: safeNumber(sale.discountTotal),
      total: safeNumber(input.remissionDraft.totals.saleTotal),
      totalPieces: safeNumber(input.remissionDraft.totals.pieces),
      changedReceivedPieces: safeNumber(input.remissionDraft.totals.changedReceived),
      changedDeliveredPieces: safeNumber(input.remissionDraft.totals.changedDelivered),
    },
    observations: input.observations,
    print: {
      state: input.printState ?? 'not-printed',
      versionHash: remission.contentHash ?? undefined,
      printedAt: input.printedAt,
    },
    metadata: input.metadata,
  };
}

function groupChangesByReason(
  remissionDraft: RemissionDraft,
  products: Record<string, unknown>[] | undefined,
): PrintableRemissionChangeGroup[] {
  const groups = new Map<string, PrintableRemissionChangeGroup>();

  for (const change of remissionDraft.changes) {
    const reason = formatChangeReason(change.reason);
    const current = groups.get(reason) ?? { reason, receivedItems: [], deliveredItems: [] };
    current.receivedItems = mergeChangeItems([
      ...current.receivedItems,
      ...change.receivedItems.map((item) => ({
        productId: item.productId,
        name: getProductName(item.productId, products),
        quantity: safeNumber(item.quantity),
      })),
    ]);
    current.deliveredItems = mergeChangeItems([
      ...current.deliveredItems,
      ...change.deliveredItems.map((item) => ({
        productId: item.productId,
        name: getProductName(item.productId, products),
        quantity: safeNumber(item.quantity),
      })),
    ]);
    groups.set(reason, current);
  }

  return [...groups.values()];
}

function mergeChangeItems(items: PrintableRemissionChangeGroup['receivedItems']) {
  const merged = new Map<string, PrintableRemissionChangeGroup['receivedItems'][number]>();
  for (const item of items) {
    const current = merged.get(item.productId);
    merged.set(item.productId, {
      ...item,
      quantity: safeNumber(current?.quantity) + safeNumber(item.quantity),
    });
  }
  return [...merged.values()];
}

function getProductName(productId: string, products: Record<string, unknown>[] | undefined) {
  const product = products?.find((item) => String(item.id ?? item.local_id ?? item.remote_id) === productId);
  return safePrintText(product?.name, productId);
}

function formatChangeReason(reason: unknown) {
  if (reason === 'CAMBIO_SABOR') return 'Cambio de sabor';
  if (reason === 'PRODUCTO_DANADO') return 'Producto danado';
  if (reason === 'PRODUCTO_VENCIDO') return 'Producto vencido';
  return safePrintText(reason, 'Cambio');
}

function safeNumber(value: unknown) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}
