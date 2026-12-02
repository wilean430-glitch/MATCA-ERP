import type { PrintablePaymentReceiptData, PrintableRemissionData } from '../types/printable-document.types';
import type { PdfPrintOutput } from '../types/pdf-output.types';

export type PrintFormat = 'thermal-58mm' | 'letter-pdf';
export type PrintableDocumentData = PrintableRemissionData | PrintablePaymentReceiptData;

export type TemplateRenderOutput = {
  templateId: string;
  format: PrintFormat;
  content: string;
};

export type HtmlPrintOutput = TemplateRenderOutput & {
  type: 'html';
  html: string;
  title?: string;
};

export interface PrintTemplate<TOutput = TemplateRenderOutput> {
  id: string;
  name: string;
  format: PrintFormat;
  render(data: PrintableDocumentData): TOutput;
}

export type PrintTemplateOutputMap = {
  'thermal-58mm': HtmlPrintOutput;
  'letter-pdf': PdfPrintOutput;
};

export type AnyPrintTemplate = PrintTemplate<PrintTemplateOutputMap[PrintFormat]>;
