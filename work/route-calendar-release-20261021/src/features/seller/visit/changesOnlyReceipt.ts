import type { HtmlPrintOutput } from '@/features/printing';
import type { ChangeDraft } from '@/features/seller/visit/sellerCommercialFlow';
import { safePrintText } from '@/features/printing/formatters/text.formatter';
import { wrapText } from '@/features/printing/utils/thermal-line.utils';

export function buildChangesOnlyReceipt(input: {visitId: string; storeName: string; sellerName: string; finishedAt: string; changes: ChangeDraft[]}) {
  const lines = ['MATCA', 'COMPROBANTE DE CAMBIOS', 'Sin venta ni cobro', input.storeName,
    `Visita: ${input.visitId}`, `Atendio: ${input.sellerName}`, new Date(input.finishedAt).toLocaleString('es-MX')];
  const reasons: Record<string, string> = {CAMBIO_SABOR: 'Cambio de sabor', PRODUCTO_DANADO: 'Producto danado', PRODUCTO_VENCIDO: 'Producto vencido'};
  for (const change of input.changes) {
    lines.push('', reasons[String(change.reason)] ?? 'Cambio');
    for (const [label, items] of [['Recibidos', change.receivedItems], ['Entregados', change.deliveredItems]] as const) {
      lines.push(label);
      for (const item of items) lines.push(`${item.quantity} pzas - ${item.productName}`);
    }
  }
  const text = lines.flatMap(line => wrapText(safePrintText(line).replace(/[\x00-\x1f\x7f]/g, ' '), 32)).join('\n');
  const escaped = text.replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]!));
  const html = `<!doctype html><html lang="es"><meta charset="utf-8"><title>Comprobante de cambios</title><style>body{font:12px monospace;max-width:58mm;margin:0 auto;padding:8px}pre{white-space:pre-wrap;overflow-wrap:anywhere}@page{size:58mm auto;margin:3mm}</style><body><pre>${escaped}</pre></body></html>`;
  const output: HtmlPrintOutput = {type:'html', templateId:'changes-only-58mm', format:'thermal-58mm', content:html, html, title:'Comprobante de cambios'};
  return {text, output};
}
