import type { PdfActionResult, PdfPrintOutput } from '../types/pdf-output.types';

export function downloadPdfDocument(output: PdfPrintOutput): PdfActionResult {
  if (typeof window === 'undefined' || typeof URL === 'undefined') {
    return { status: 'browser-unavailable', message: 'La descarga de PDF solo esta disponible en navegador.' };
  }
  if (!output.blob || output.blob.size === 0) {
    return { status: 'empty-document', message: 'No fue posible generar el PDF.' };
  }

  try {
    const url = URL.createObjectURL(output.blob);
    const anchor = window.document.createElement('a');
    anchor.href = url;
    anchor.download = output.fileName;
    anchor.rel = 'noopener';
    window.document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);

    return { status: 'downloaded', message: 'El documento se descargo en formato PDF.' };
  } catch {
    return { status: 'failed', message: 'No fue posible descargar el PDF.' };
  }
}

export function openPdfPreview(output: PdfPrintOutput): PdfActionResult {
  if (typeof window === 'undefined' || typeof URL === 'undefined') {
    return { status: 'browser-unavailable', message: 'La vista previa del PDF solo esta disponible en navegador.' };
  }
  if (!output.blob || output.blob.size === 0) {
    return { status: 'empty-document', message: 'No fue posible generar el PDF.' };
  }

  try {
    const url = URL.createObjectURL(output.blob);
    const preview = window.open(url, '_blank', 'noopener,noreferrer');
    if (!preview) {
      URL.revokeObjectURL(url);
      return { status: 'blocked', message: 'El navegador bloqueo la vista previa del PDF. Puedes utilizar la descarga directa.' };
    }

    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return { status: 'preview-opened', message: 'Vista previa del PDF abierta.' };
  } catch {
    return { status: 'failed', message: 'No fue posible abrir la vista previa del PDF.' };
  }
}
