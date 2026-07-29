import { defaultPrintConfig } from '../../config/default-print-config';
import { formatCurrencyMXN } from '../../formatters/currency.formatter';
import { formatPrintDate } from '../../formatters/date.formatter';
import { formatPrintQuantity, safePrintText } from '../../formatters/text.formatter';
import type { PrintableRemissionData } from '../../types/printable-document.types';
import type { HtmlPrintOutput, PrintableDocumentData, PrintTemplate } from '../template.types';
import { buildThermal58mmStyles } from './thermal-58mm.styles';
import { escapeHtml, hasPrintableValue, htmlLineBreaks } from './thermal-58mm.utils';

export const thermal58mmRemissionTemplate: PrintTemplate<HtmlPrintOutput> = {
  id: 'remission-thermal-58mm',
  name: 'Remisión ticket térmico 58 mm',
  format: 'thermal-58mm',
  render(data) {
    const title = `${getDocumentLabel(data)} ${safePrintText(data.folio, 'sin folio')}`;
    const html = buildThermal58mmHtml(data, title);

    return {
      type: 'html',
      templateId: thermal58mmRemissionTemplate.id,
      format: thermal58mmRemissionTemplate.format,
      title,
      html,
      content: html,
    };
  },
};

function buildThermal58mmHtml(data: PrintableDocumentData, title: string) {
  return `<!doctype html>
<html lang="es-MX">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escapeHtml(title)}</title>
    <style>${buildThermal58mmStyles()}</style>
  </head>
  <body>
    <main class="ticket" aria-label="Ticket de remision">
      ${renderHeader(data)}
      ${renderRemissionInfo(data)}
      ${renderProducts(data)}
      ${renderChanges(data)}
      ${renderTotals(data)}
      ${renderObservations(data)}
      ${renderFooter(data)}
    </main>
  </body>
</html>`;
}

function renderHeader(data: PrintableDocumentData) {
  return `
    <header class="center">
      <div class="company">${escapeHtml(data.company.name)}</div>
      ${renderOptionalText(data.company.slogan, 'div', 'muted')}
      ${renderOptionalText(data.company.legalName, 'div', 'muted')}
      ${renderOptionalText(data.company.address, 'div', 'muted')}
      ${renderOptionalText(data.company.phone, 'div', 'muted')}
      ${renderOptionalText(defaultPrintConfig.headerText, 'div', 'muted')}
      <div class="document-title">${escapeHtml(getDocumentLabel(data))}</div>
    </header>`;
}

function renderRemissionInfo(data: PrintableDocumentData) {
  const rows = [
    ['Folio', data.folio],
    data.documentType === 'payment-receipt' ? ['Remision', data.remissionFolio] : null,
    ['Operacion', data.operationFolio],
    ['Fecha', formatPrintDate(data.issueDate)],
    ['Cliente', data.customer.name],
    ['Encargado', data.customer.managerName],
    ['Vendedor', defaultPrintConfig.showSeller ? data.seller.name : undefined],
    ['Venta', data.saleId],
    ['Visita', data.visitId],
  ];

  return renderSection('', rows.map(renderInfoRow).filter(Boolean).join(''));
}

function renderProducts(data: PrintableDocumentData) {
  const products = data.products.map((product) => `
    <article class="product">
      <div class="product-name">${escapeHtml(product.name)}</div>
      <div class="product-amount">
        <span>${escapeHtml(formatPrintQuantity(product.quantity))} x ${escapeHtml(formatCurrencyMXN(product.unitPrice))}</span>
        <strong>${escapeHtml(formatCurrencyMXN(product.amount))}</strong>
      </div>
      ${product.discount > 0 ? `<div class="row muted"><span>Desc.</span><span>${escapeHtml(formatCurrencyMXN(product.discount))}</span></div>` : ''}
    </article>`).join('');

  return renderSection('Productos', products || '<div class="muted center">Sin productos.</div>');
}

function renderChanges(data: PrintableDocumentData) {
  if (!isRemissionData(data)) return '';
  if (data.changes.length === 0) return '';

  const groups = data.changes.map((group) => `
    <section class="product">
      <div class="product-name">Motivo: ${escapeHtml(group.reason)}</div>
      ${renderChangeItems('Recibidos', group.receivedItems)}
      ${renderChangeItems('Entregados', group.deliveredItems)}
    </section>`).join('');

  return renderSection('Cambios', groups);
}

function renderChangeItems(label: string, items: PrintableRemissionData['changes'][number]['receivedItems']) {
  if (items.length === 0) return '';
  return `
    <div class="muted">${escapeHtml(label)}</div>
    ${items.map((item) => `
      <div class="row">
        <span>${escapeHtml(formatPrintQuantity(item.quantity))} ${escapeHtml(item.name)}</span>
      </div>`).join('')}`;
}

function renderTotals(data: PrintableDocumentData) {
  const remissionPaymentRows = isRemissionData(data) ? [
    data.payment?.advanceAmount ? ['Anticipo', formatCurrencyMXN(data.payment.advanceAmount)] : null,
    data.payment?.paidAmount ? ['Pagado', formatCurrencyMXN(data.payment.paidAmount)] : null,
    typeof data.payment?.balance === 'number' ? ['Saldo', formatCurrencyMXN(data.payment.balance)] : null,
  ] : [
    ['Metodo', data.payment.method],
    ['Recibido', formatCurrencyMXN(data.payment.received)],
    ['Cambio', formatCurrencyMXN(data.payment.change)],
  ];
  const rows = [
    ['Piezas', formatPrintQuantity(data.totals.totalPieces)],
    ['Subtotal', formatCurrencyMXN(data.totals.subtotal)],
    data.totals.discountTotal > 0 || defaultPrintConfig.thermal.showZeroDiscount
      ? ['Descuento', formatCurrencyMXN(data.totals.discountTotal)]
      : null,
    ...remissionPaymentRows,
  ].filter((row): row is [string, string] => Boolean(row));

  return renderSection('Totales', `
    ${rows.map(renderInfoRow).filter(Boolean).join('')}
    <div class="row total">
      <span>Total</span>
      <span>${escapeHtml(formatCurrencyMXN(data.totals.total))}</span>
    </div>`);
}

function renderObservations(data: PrintableDocumentData) {
  if (!defaultPrintConfig.showObservations || !hasPrintableValue(data.observations)) return '';
  return renderSection('Observaciones', `<div class="observations">${htmlLineBreaks(data.observations)}</div>`);
}

function renderFooter(data: PrintableDocumentData) {
  const printedAt = isRemissionData(data) ? data.print.printedAt : undefined;
  const contact = [data.company.whatsapp, data.company.facebook, data.company.website].filter(Boolean).join(' | ');
  return `
    <footer class="center">
      <div class="separator"></div>
      ${renderOptionalText(defaultPrintConfig.footerText, 'div')}
      ${renderOptionalText(data.company.footerLegend, 'div', 'muted')}
      ${renderOptionalText(contact, 'div', 'muted')}
      ${renderOptionalText(printedAt ? `Impreso: ${formatPrintDate(printedAt)}` : undefined, 'div', 'muted')}
      <div class="muted">Documento de control de mercancia</div>
    </footer>`;
}

function getDocumentLabel(data: PrintableDocumentData) {
  return data.documentType === 'payment-receipt' ? 'RECIBO DE COBRO' : 'REMISION';
}

function isRemissionData(data: PrintableDocumentData): data is PrintableRemissionData {
  return data.documentType === 'remission';
}

function renderSection(title: string, content: string) {
  return `
    <div class="separator"></div>
    <section>
      ${title ? `<div class="section-title">${escapeHtml(title)}</div>` : ''}
      ${content}
    </section>`;
}

function renderInfoRow(row: Array<string | number | undefined | null> | null) {
  if (!row) return '';
  const [label, value] = row;
  if (!hasPrintableValue(value)) return '';
  return `
    <div class="row">
      <span class="label">${escapeHtml(label)}</span>
      <span class="value">${escapeHtml(value)}</span>
    </div>`;
}

function renderOptionalText(value: unknown, tagName: 'div' | 'p', className = '') {
  if (!hasPrintableValue(value)) return '';
  return `<${tagName}${className ? ` class="${escapeHtml(className)}"` : ''}>${escapeHtml(value)}</${tagName}>`;
}
