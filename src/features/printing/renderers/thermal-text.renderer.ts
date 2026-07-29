import { defaultPrintConfig } from '../config/default-print-config';
import { formatCurrencyMXN } from '../formatters/currency.formatter';
import { formatPrintDate } from '../formatters/date.formatter';
import { formatPrintQuantity, safePrintText } from '../formatters/text.formatter';
import type { PrintableRemissionData } from '../types/printable-document.types';
import type { PrintableDocumentData } from '../templates/template.types';
import {
  alignCenter,
  createSeparator,
  joinColumns,
  normalizeLineBreaks,
  wrapText,
} from '../utils/thermal-line.utils';

export type ThermalTextOutput = {
  type: 'thermal-text';
  text: string;
  title?: string;
  characterWidth: number;
};

export function renderThermal58mmText(data: PrintableDocumentData): ThermalTextOutput {
  const width = defaultPrintConfig.thermal.characterWidth;
  const lines: string[] = [];
  const documentLabel = getDocumentLabel(data);

  lines.push(alignCenter(data.company.name, width));
  pushOptionalCentered(lines, data.company.slogan, width);
  pushOptionalCentered(lines, data.company.legalName, width);
  pushOptionalCentered(lines, data.company.address, width);
  pushOptionalCentered(lines, data.company.phone, width);
  pushOptionalCentered(lines, defaultPrintConfig.headerText, width);
  lines.push(alignCenter(documentLabel, width));
  lines.push(createSeparator(width, defaultPrintConfig.thermal.separatorCharacter));

  pushInfo(lines, 'Folio', data.folio, width);
  if (data.documentType === 'payment-receipt') pushInfo(lines, 'Remision', data.remissionFolio, width);
  pushInfo(lines, 'Operacion', data.operationFolio, width);
  pushInfo(lines, 'Fecha', formatPrintDate(data.issueDate), width);
  pushInfo(lines, 'Cliente', data.customer.name, width);
  pushInfo(lines, 'Encargado', data.customer.managerName, width);
  if (defaultPrintConfig.showSeller) pushInfo(lines, 'Vendedor', data.seller.name, width);
  pushInfo(lines, 'Venta', data.saleId, width);
  pushInfo(lines, 'Visita', data.visitId, width);
  lines.push(createSeparator(width, defaultPrintConfig.thermal.separatorCharacter));

  if (data.products.length > 0) {
    for (const product of data.products) {
      lines.push(...wrapText(product.name, width));
      const quantityAndPrice = defaultPrintConfig.thermal.showUnitPrice
        ? `${formatPrintQuantity(product.quantity)} x ${formatCurrencyMXN(product.unitPrice)}`
        : `${formatPrintQuantity(product.quantity)} pzas`;
      pushColumnsOrWrapped(lines, quantityAndPrice, formatCurrencyMXN(product.amount), width);
      if (product.discount > 0) pushInfo(lines, 'Desc.', formatCurrencyMXN(product.discount), width);
      lines.push('');
    }
  } else {
    lines.push(alignCenter('Sin productos', width));
  }

  if (isRemissionData(data) && data.changes.length > 0) {
    lines.push(createSeparator(width, defaultPrintConfig.thermal.separatorCharacter));
    lines.push(alignCenter('CAMBIOS', width));
    for (const group of data.changes) {
      lines.push(...wrapText(`Motivo: ${group.reason}`, width));
      pushChangeItems(lines, 'Recibidos', group.receivedItems, width);
      pushChangeItems(lines, 'Entregados', group.deliveredItems, width);
    }
  }

  lines.push(createSeparator(width, defaultPrintConfig.thermal.separatorCharacter));
  pushInfo(lines, 'Piezas', formatPrintQuantity(data.totals.totalPieces), width);
  pushInfo(lines, 'Subtotal', formatCurrencyMXN(data.totals.subtotal), width);
  if (data.totals.discountTotal > 0 || defaultPrintConfig.thermal.showZeroDiscount) {
    pushInfo(lines, 'Descuento', formatCurrencyMXN(data.totals.discountTotal), width);
  }
  if (isRemissionData(data)) {
    if (typeof data.payment?.advanceAmount === 'number') pushInfo(lines, 'Anticipo', formatCurrencyMXN(data.payment.advanceAmount), width);
    if (typeof data.payment?.paidAmount === 'number') pushInfo(lines, 'Pagado', formatCurrencyMXN(data.payment.paidAmount), width);
    if (typeof data.payment?.balance === 'number') pushInfo(lines, 'Saldo', formatCurrencyMXN(data.payment.balance), width);
  } else {
    pushInfo(lines, 'Metodo', data.payment.method, width);
    pushInfo(lines, 'Recibido', formatCurrencyMXN(data.payment.received), width);
    pushInfo(lines, 'Cambio', formatCurrencyMXN(data.payment.change), width);
  }
  lines.push(createSeparator(width, defaultPrintConfig.thermal.doubleSeparatorCharacter));
  pushInfo(lines, 'TOTAL', formatCurrencyMXN(data.totals.total), width);
  lines.push(createSeparator(width, defaultPrintConfig.thermal.doubleSeparatorCharacter));

  if (defaultPrintConfig.showObservations && safePrintText(data.observations)) {
    lines.push('Observaciones:');
    for (const paragraph of normalizeLineBreaks(data.observations).split('\n')) {
      lines.push(...wrapText(paragraph, width));
    }
    lines.push(createSeparator(width, defaultPrintConfig.thermal.separatorCharacter));
  }

  pushOptionalCentered(lines, defaultPrintConfig.footerText, width);
  pushOptionalCentered(lines, data.company.footerLegend, width);
  pushOptionalCentered(lines, [data.company.whatsapp, data.company.facebook, data.company.website].filter(Boolean).join(' | '), width);
  if (isRemissionData(data) && data.print.printedAt) pushOptionalCentered(lines, `Impreso: ${formatPrintDate(data.print.printedAt)}`, width);
  lines.push(alignCenter('Documento de control', width));
  lines.push(...Array.from({ length: defaultPrintConfig.thermal.feedLines }, () => ''));

  return {
    type: 'thermal-text',
    text: lines.join('\n'),
    title: `${documentLabel} ${safePrintText(data.folio, 'sin folio')}`,
    characterWidth: width,
  };
}

function getDocumentLabel(data: PrintableDocumentData) {
  return data.documentType === 'payment-receipt' ? 'RECIBO DE COBRO' : 'REMISION';
}

function isRemissionData(data: PrintableDocumentData): data is PrintableRemissionData {
  return data.documentType === 'remission';
}

function pushOptionalCentered(lines: string[], value: unknown, width: number) {
  const text = safePrintText(value);
  if (text) lines.push(...wrapText(text, width).map((line) => alignCenter(line, width)));
}

function pushInfo(lines: string[], label: string, value: unknown, width: number) {
  const text = safePrintText(value);
  if (!text) return;
  lines.push(joinColumns(`${label}:`, text, width));
}

function pushColumnsOrWrapped(lines: string[], left: string, right: string, width: number) {
  const joined = joinColumns(left, right, width);
  if (Array.from(joined).length <= width && joined.includes(right)) {
    lines.push(joined);
    return;
  }
  lines.push(...wrapText(left, width));
  lines.push(joinColumns('', right, width));
}

function pushChangeItems(
  lines: string[],
  label: string,
  items: PrintableRemissionData['changes'][number]['receivedItems'],
  width: number,
) {
  if (items.length === 0) return;
  lines.push(label);
  for (const item of items) {
    lines.push(...wrapText(`${formatPrintQuantity(item.quantity)} ${item.name}`, width));
  }
}
