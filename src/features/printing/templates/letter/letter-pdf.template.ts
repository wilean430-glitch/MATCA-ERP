import { defaultPrintConfig } from '../../config/default-print-config';
import { formatCurrencyMXN } from '../../formatters/currency.formatter';
import { formatPrintDate } from '../../formatters/date.formatter';
import { formatPrintQuantity, safePrintText } from '../../formatters/text.formatter';
import { createPdfDocument, type PdfDrawContext } from '../../renderers/pdf-document.renderer';
import type { PdfPrintOutput } from '../../types/pdf-output.types';
import type { PrintableRemissionData } from '../../types/printable-document.types';
import type { PrintableDocumentData, PrintTemplate } from '../template.types';
import { createLetterPdfLayout, type LetterPdfLayout } from './letter-pdf.layout';
import { letterPdfStyles } from './letter-pdf.styles';
import { buildSafePdfFileName, hasPdfValue, normalizePdfText, splitTextForWidth } from './letter-pdf.utils';

type PdfCursor = {
  pageIndex: number;
  y: number;
};

type ProductColumn = {
  key: 'quantity' | 'description' | 'unitPrice' | 'discount' | 'amount';
  label: string;
  x: number;
  width: number;
  align: 'left' | 'right';
};

export const letterPdfRemissionTemplate: PrintTemplate<PdfPrintOutput> = {
  id: 'remission-letter-pdf',
  name: 'Remision PDF carta',
  format: 'letter-pdf',
  render(data) {
    return renderLetterPdf(data);
  },
};

function renderLetterPdf(data: PrintableDocumentData): PdfPrintOutput {
  const layout = createLetterPdfLayout(defaultPrintConfig.letter);
  const pdf = createPdfDocument(layout.pageWidth, layout.pageHeight);
  const cursor: PdfCursor = { pageIndex: 0, y: layout.pageHeight - layout.marginTop };
  const showDiscount = defaultPrintConfig.letter.showZeroDiscount || data.totals.discountTotal > 0 || data.products.some((product) => product.discount > 0);
  const columns = createProductColumns(layout, showDiscount);

  renderDocumentHeader(pdf, cursor, layout, data);
  renderGeneralInfo(pdf, cursor, layout, data);
  renderProductTable(pdf, cursor, layout, data, columns);
  if (isRemissionData(data)) renderChanges(pdf, cursor, layout, data);
  renderTotals(pdf, cursor, layout, data);
  renderObservations(pdf, cursor, layout, data);
  renderPageFooters(pdf, layout);

  const bytes = pdf.output();
  const blob = new Blob([bytes as unknown as BlobPart], { type: 'application/pdf' });

  const documentTitle = getDocumentTitle(data);
  const filePrefix = data.documentType === 'payment-receipt' ? 'recibo-cobro' : 'remision';
  return {
    type: 'pdf',
    title: `${documentTitle} ${safePrintText(data.folio, 'sin folio')}`,
    fileName: buildSafePdfFileName(data.folio, filePrefix),
    blob,
    mimeType: 'application/pdf',
    pageCount: pdf.getPageCount(),
  };
}

function renderDocumentHeader(pdf: PdfDrawContext, cursor: PdfCursor, layout: LetterPdfLayout, data: PrintableDocumentData) {
  const left = layout.marginLeft;
  const right = layout.pageWidth - layout.marginRight;
  pdf.text(cursor.pageIndex, data.company.name, left, cursor.y, { size: 18, bold: true, color: letterPdfStyles.colors.accent });
  cursor.y -= 15;
  drawOptionalLine(pdf, cursor, left, data.company.slogan, letterPdfStyles.fontSize.small);
  drawOptionalLine(pdf, cursor, left, data.company.legalName, letterPdfStyles.fontSize.small);
  drawOptionalLine(pdf, cursor, left, data.company.address, letterPdfStyles.fontSize.small);
  drawOptionalLine(pdf, cursor, left, data.company.phone, letterPdfStyles.fontSize.small);
  drawOptionalLine(pdf, cursor, left, defaultPrintConfig.headerText, letterPdfStyles.fontSize.small);

  pdf.text(cursor.pageIndex, getDocumentTitle(data), right, layout.pageHeight - layout.marginTop, { size: 18, bold: true, align: 'right' });
  pdf.text(cursor.pageIndex, data.folio, right, layout.pageHeight - layout.marginTop - 17, { size: 11, bold: true, align: 'right' });
  pdf.text(cursor.pageIndex, formatPrintDate(data.issueDate), right, layout.pageHeight - layout.marginTop - 31, { size: 9, color: letterPdfStyles.colors.muted, align: 'right' });
  cursor.y -= 10;
  pdf.line(cursor.pageIndex, left, cursor.y, right, cursor.y, letterPdfStyles.colors.line);
  cursor.y -= 18;
}

function renderGeneralInfo(pdf: PdfDrawContext, cursor: PdfCursor, layout: LetterPdfLayout, data: PrintableDocumentData) {
  const rawRows: Array<[string, unknown] | null> = [
    ['Cliente', data.customer.name],
    ['Encargado', data.customer.managerName],
    ['Direccion', data.customer.address],
    ['Vendedor', defaultPrintConfig.letter.showSeller ? data.seller.name : undefined],
    data.documentType === 'payment-receipt' ? ['Remision', data.remissionFolio] : null,
    ['Operacion', data.operationFolio],
    ['Venta', data.saleId],
    ['Visita', data.visitId],
  ];
  const rows = rawRows.filter((row): row is [string, unknown] => row !== null && hasPdfValue(row[1]));

  if (rows.length === 0) return;
  ensureSpace(pdf, cursor, layout, rows.length * 13 + 22);
  pdf.text(cursor.pageIndex, 'Informacion general', layout.marginLeft, cursor.y, { size: 11, bold: true });
  cursor.y -= 14;

  const columnWidth = layout.contentWidth / 2;
  rows.forEach((row, index) => {
    const x = layout.marginLeft + (index % 2) * columnWidth;
    if (index > 0 && index % 2 === 0) cursor.y -= 13;
    pdf.text(cursor.pageIndex, `${row[0]}:`, x, cursor.y, { size: 8, color: letterPdfStyles.colors.muted });
    pdf.text(cursor.pageIndex, safePrintText(row[1]), x + 58, cursor.y, { size: 8 });
  });
  cursor.y -= 22;
}

function renderProductTable(
  pdf: PdfDrawContext,
  cursor: PdfCursor,
  layout: LetterPdfLayout,
  data: PrintableDocumentData,
  columns: ProductColumn[],
) {
  ensureSpace(pdf, cursor, layout, 42);
  pdf.text(cursor.pageIndex, 'Productos', layout.marginLeft, cursor.y, { size: 11, bold: true });
  cursor.y -= 16;
  renderProductTableHeader(pdf, cursor, layout, columns);

  for (const product of data.products) {
    const descriptionLines = splitTextForWidth(product.name, getColumn(columns, 'description').width, letterPdfStyles.fontSize.body);
    const rowHeight = Math.max(20, descriptionLines.length * letterPdfStyles.lineHeight.body + 8);
    ensureSpace(pdf, cursor, layout, rowHeight + 8, () => renderProductTableHeader(pdf, cursor, layout, columns));

    const rowTop = cursor.y;
    pdf.line(cursor.pageIndex, layout.marginLeft, rowTop + 5, layout.pageWidth - layout.marginRight, rowTop + 5, letterPdfStyles.colors.softLine);
    drawCell(pdf, cursor.pageIndex, columns, 'quantity', formatPrintQuantity(product.quantity), rowTop, true);
    drawWrappedCell(pdf, cursor.pageIndex, getColumn(columns, 'description'), descriptionLines, rowTop);
    drawCell(pdf, cursor.pageIndex, columns, 'unitPrice', formatCurrencyMXN(product.unitPrice), rowTop, true);
    if (columns.some((column) => column.key === 'discount')) {
      drawCell(pdf, cursor.pageIndex, columns, 'discount', product.discount > 0 ? formatCurrencyMXN(product.discount) : '', rowTop, true);
    }
    drawCell(pdf, cursor.pageIndex, columns, 'amount', formatCurrencyMXN(product.amount), rowTop, true);
    cursor.y -= rowHeight;
  }

  if (data.products.length === 0) {
    pdf.text(cursor.pageIndex, 'Sin productos registrados.', layout.marginLeft, cursor.y, { size: 9, color: letterPdfStyles.colors.muted });
    cursor.y -= 18;
  }

  cursor.y -= 8;
}

function renderChanges(pdf: PdfDrawContext, cursor: PdfCursor, layout: LetterPdfLayout, data: PrintableRemissionData) {
  if (data.changes.length === 0) return;
  ensureSpace(pdf, cursor, layout, 34);
  pdf.text(cursor.pageIndex, 'Cambios', layout.marginLeft, cursor.y, { size: 11, bold: true });
  cursor.y -= 14;

  for (const group of data.changes) {
    const lines = [
      `Motivo: ${group.reason}`,
      ...group.receivedItems.map((item) => `Recibido: ${formatPrintQuantity(item.quantity)} ${item.name}`),
      ...group.deliveredItems.map((item) => `Entregado: ${formatPrintQuantity(item.quantity)} ${item.name}`),
    ].flatMap((line) => splitTextForWidth(line, layout.contentWidth, letterPdfStyles.fontSize.body));
    ensureSpace(pdf, cursor, layout, lines.length * 11 + 8);
    lines.forEach((line) => {
      pdf.text(cursor.pageIndex, line, layout.marginLeft, cursor.y, { size: 8 });
      cursor.y -= 11;
    });
    cursor.y -= 4;
  }
}

function renderTotals(pdf: PdfDrawContext, cursor: PdfCursor, layout: LetterPdfLayout, data: PrintableDocumentData) {
  const paymentRows = isRemissionData(data) ? [
    typeof data.payment?.advanceAmount === 'number' ? ['Anticipo', formatCurrencyMXN(data.payment.advanceAmount)] : null,
    typeof data.payment?.paidAmount === 'number' ? ['Pagado', formatCurrencyMXN(data.payment.paidAmount)] : null,
    typeof data.payment?.balance === 'number' ? ['Saldo', formatCurrencyMXN(data.payment.balance)] : null,
  ] : [
    ['Metodo', data.payment.method],
    ['Recibido', formatCurrencyMXN(data.payment.received)],
    ['Cambio', formatCurrencyMXN(data.payment.change)],
  ];
  const rows = [
    ['Piezas', formatPrintQuantity(data.totals.totalPieces)],
    ['Subtotal', formatCurrencyMXN(data.totals.subtotal)],
    data.totals.discountTotal > 0 || defaultPrintConfig.letter.showZeroDiscount ? ['Descuento', formatCurrencyMXN(data.totals.discountTotal)] : null,
    ...paymentRows,
  ].filter((row): row is [string, string] => Boolean(row));

  ensureSpace(pdf, cursor, layout, rows.length * 14 + 38);
  const boxWidth = 210;
  const x = layout.pageWidth - layout.marginRight - boxWidth;
  const boxHeight = rows.length * 14 + 32;
  pdf.rect(cursor.pageIndex, x, cursor.y - boxHeight + 10, boxWidth, boxHeight, { fill: letterPdfStyles.colors.totalBackground, stroke: letterPdfStyles.colors.line });
  let rowY = cursor.y - 8;
  rows.forEach(([label, value]) => {
    pdf.text(cursor.pageIndex, label, x + 12, rowY, { size: 9, color: letterPdfStyles.colors.muted });
    pdf.text(cursor.pageIndex, value, x + boxWidth - 12, rowY, { size: 9, align: 'right' });
    rowY -= 14;
  });
  pdf.line(cursor.pageIndex, x + 12, rowY + 4, x + boxWidth - 12, rowY + 4, letterPdfStyles.colors.line);
  pdf.text(cursor.pageIndex, 'TOTAL', x + 12, rowY - 10, { size: 12, bold: true });
  pdf.text(cursor.pageIndex, formatCurrencyMXN(data.totals.total), x + boxWidth - 12, rowY - 10, { size: 12, bold: true, align: 'right' });
  cursor.y -= boxHeight + 8;
}

function renderObservations(pdf: PdfDrawContext, cursor: PdfCursor, layout: LetterPdfLayout, data: PrintableDocumentData) {
  if (!defaultPrintConfig.letter.showObservations || !hasPdfValue(data.observations)) return;
  const lines = splitTextForWidth(normalizePdfText(data.observations), layout.contentWidth, letterPdfStyles.fontSize.body);
  ensureSpace(pdf, cursor, layout, lines.length * 11 + 28);
  pdf.text(cursor.pageIndex, 'Observaciones', layout.marginLeft, cursor.y, { size: 11, bold: true });
  cursor.y -= 14;
  lines.forEach((line) => {
    pdf.text(cursor.pageIndex, line, layout.marginLeft, cursor.y, { size: 8 });
    cursor.y -= 11;
  });
}

function renderPageFooters(pdf: PdfDrawContext, layout: LetterPdfLayout) {
  const pageCount = pdf.getPageCount();
  for (let pageIndex = 0; pageIndex < pageCount; pageIndex += 1) {
    const left = layout.marginLeft;
    const right = layout.pageWidth - layout.marginRight;
    pdf.line(pageIndex, left, layout.marginBottom - 2, right, layout.marginBottom - 2, letterPdfStyles.colors.softLine);
    pdf.text(pageIndex, defaultPrintConfig.footerText, left, layout.footerY, { size: 8, color: letterPdfStyles.colors.muted });
    if (defaultPrintConfig.letter.showPageNumber) {
      pdf.text(pageIndex, `Pagina ${pageIndex + 1} de ${pageCount}`, right, layout.footerY, { size: 8, color: letterPdfStyles.colors.muted, align: 'right' });
    }
  }
}

function getDocumentTitle(data: PrintableDocumentData) {
  return data.documentType === 'payment-receipt' ? 'RECIBO DE COBRO' : 'REMISION';
}

function isRemissionData(data: PrintableDocumentData): data is PrintableRemissionData {
  return data.documentType === 'remission';
}

function renderProductTableHeader(pdf: PdfDrawContext, cursor: PdfCursor, layout: LetterPdfLayout, columns: ProductColumn[]) {
  pdf.rect(cursor.pageIndex, layout.marginLeft, cursor.y - 13, layout.contentWidth, 18, { fill: letterPdfStyles.colors.tableHeader });
  columns.forEach((column) => {
    pdf.text(cursor.pageIndex, column.label, column.align === 'right' ? column.x + column.width : column.x, cursor.y - 7, {
      size: 8,
      bold: true,
      align: column.align,
      color: letterPdfStyles.colors.accent,
    });
  });
  cursor.y -= 22;
}

function createProductColumns(layout: LetterPdfLayout, showDiscount: boolean): ProductColumn[] {
  const quantity = 44;
  const unitPrice = 72;
  const discount = showDiscount ? 62 : 0;
  const amount = 72;
  const description = layout.contentWidth - quantity - unitPrice - discount - amount - 18;
  let x = layout.marginLeft;
  const columns: ProductColumn[] = [
    { key: 'quantity', label: 'Cant.', x, width: quantity, align: 'right' },
  ];
  x += quantity + 6;
  columns.push({ key: 'description', label: 'Descripcion', x, width: description, align: 'left' });
  x += description + 6;
  columns.push({ key: 'unitPrice', label: 'P. Unit.', x, width: unitPrice, align: 'right' });
  x += unitPrice + 6;
  if (showDiscount) {
    columns.push({ key: 'discount', label: 'Desc.', x, width: discount, align: 'right' });
    x += discount + 6;
  }
  columns.push({ key: 'amount', label: 'Importe', x, width: amount, align: 'right' });
  return columns;
}

function ensureSpace(
  pdf: PdfDrawContext,
  cursor: PdfCursor,
  layout: LetterPdfLayout,
  requiredHeight: number,
  afterPageBreak?: () => void,
) {
  if (cursor.y - requiredHeight > layout.marginBottom + 28) return;
  cursor.pageIndex = pdf.addPage();
  cursor.y = layout.pageHeight - layout.marginTop;
  afterPageBreak?.();
}

function drawOptionalLine(pdf: PdfDrawContext, cursor: PdfCursor, x: number, value: unknown, size: number) {
  if (!hasPdfValue(value)) return;
  pdf.text(cursor.pageIndex, safePrintText(value), x, cursor.y, { size, color: letterPdfStyles.colors.muted });
  cursor.y -= size + 3;
}

function drawCell(pdf: PdfDrawContext, pageIndex: number, columns: ProductColumn[], key: ProductColumn['key'], value: string, y: number, muted = false) {
  const column = getColumn(columns, key);
  if (!hasPdfValue(value)) return;
  pdf.text(pageIndex, value, column.align === 'right' ? column.x + column.width : column.x, y - 9, {
    size: 8,
    align: column.align,
    color: muted ? letterPdfStyles.colors.text : letterPdfStyles.colors.muted,
  });
}

function drawWrappedCell(pdf: PdfDrawContext, pageIndex: number, column: ProductColumn, lines: string[], y: number) {
  lines.forEach((line, index) => {
    pdf.text(pageIndex, line, column.x, y - 9 - index * letterPdfStyles.lineHeight.body, { size: 8 });
  });
}

function getColumn(columns: ProductColumn[], key: ProductColumn['key']) {
  const column = columns.find((item) => item.key === key);
  if (!column) throw new Error(`No existe la columna PDF: ${key}`);
  return column;
}
