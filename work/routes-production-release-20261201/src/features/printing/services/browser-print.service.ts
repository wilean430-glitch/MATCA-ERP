import { renderHtmlPrintDocument } from '../renderers/html-print.renderer';
import type { HtmlPrintOutput } from '../templates/template.types';

export type BrowserPrintResult = {
  ok: boolean;
  reason?: string;
};

export function openPrintPreview(output: HtmlPrintOutput): BrowserPrintResult {
  if (typeof window === 'undefined') return { ok: false, reason: 'La vista previa solo esta disponible en navegador.' };

  const preview = window.open('', '_blank', 'noopener,noreferrer,width=420,height=720');
  if (!preview) return { ok: false, reason: 'El navegador bloqueo la ventana de vista previa.' };

  preview.document.open();
  preview.document.write(renderHtmlPrintDocument(output));
  preview.document.close();
  preview.focus();

  return { ok: true };
}

export async function printHtmlDocument(output: HtmlPrintOutput): Promise<BrowserPrintResult> {
  if (typeof window === 'undefined') return { ok: false, reason: 'La impresion solo esta disponible en navegador.' };

  const frame = window.document.createElement('iframe');
  frame.style.position = 'fixed';
  frame.style.right = '0';
  frame.style.bottom = '0';
  frame.style.width = '0';
  frame.style.height = '0';
  frame.style.border = '0';
  frame.setAttribute('title', output.title ?? 'Documento de impresion');
  window.document.body.appendChild(frame);

  const frameWindow = frame.contentWindow;
  const frameDocument = frame.contentDocument;
  if (!frameWindow || !frameDocument) {
    frame.remove();
    return { ok: false, reason: 'No fue posible preparar el documento de impresion.' };
  }

  frameDocument.open();
  frameDocument.write(renderHtmlPrintDocument(output));
  frameDocument.close();

  await waitForDocumentReady(frameDocument);
  frameWindow.focus();
  frameWindow.print();
  window.setTimeout(() => frame.remove(), 1000);

  return { ok: true };
}

function waitForDocumentReady(documentRef: Document) {
  if (documentRef.readyState === 'complete') return Promise.resolve();

  return new Promise<void>((resolve) => {
    documentRef.addEventListener('readystatechange', () => {
      if (documentRef.readyState === 'complete') resolve();
    }, { once: true });
    window.setTimeout(resolve, 300);
  });
}
