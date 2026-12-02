export { defaultPrintConfig } from './config/default-print-config';
export { PrintCenterDialog } from './components/PrintCenterDialog';
export { formatCurrencyMXN } from './formatters/currency.formatter';
export { formatPrintDate } from './formatters/date.formatter';
export { formatPrintQuantity, safePrintText } from './formatters/text.formatter';
export { mapPaymentReceiptToPrintableData } from './mappers/payment-receipt-print.mapper';
export { mapRemissionToPrintableData } from './mappers/remission-print.mapper';
export { createRawBtUri, dispatchToRawBt } from './adapters/rawbt.adapter';
export { openPrintPreview, printHtmlDocument } from './services/browser-print.service';
export { downloadPdfDocument, openPdfPreview } from './services/pdf-document.service';
export { printWithRawBt } from './services/rawbt-print.service';
export { renderThermal58mmText } from './renderers/thermal-text.renderer';
export { renderHtmlPrintDocument } from './renderers/html-print.renderer';
export { isAndroidDevice } from './utils/device-detection.utils';
export { buildCommercialDocumentFolios, buildCommercialDocumentSeed } from './utils/folio.utils';
export {
  getPrintTemplate,
  getPrintTemplateById,
  listPrintTemplates,
  requirePrintTemplate,
} from './templates/template-registry';
export type {
  MapPaymentReceiptToPrintableDataInput,
  PaymentReceiptPrintFolios,
} from './mappers/payment-receipt-print.mapper';
export type {
  MapRemissionToPrintableDataInput,
  RemissionPrintFolios,
} from './mappers/remission-print.mapper';
export type {
  AnyPrintTemplate,
  HtmlPrintOutput,
  PrintFormat,
  PrintableDocumentData,
  PrintTemplate,
  PrintTemplateOutputMap,
  TemplateRenderOutput,
} from './templates/template.types';
export type { BrowserPrintResult } from './services/browser-print.service';
export type { PdfActionResult, PdfActionStatus, PdfPrintOutput } from './types/pdf-output.types';
export type {
  PrintCenterActionId,
  PrintCenterOption,
  PrintCenterStatusKind,
  PrintCenterStatusMessage,
} from './types/print-center.types';
export type { ThermalTextOutput } from './renderers/thermal-text.renderer';
export type {
  RawBtDispatchMode,
  RawBtDispatchOptions,
  RawBtDispatchResult,
  RawBtDispatchStatus,
} from './types/rawbt.types';
export type {
  CommercialDocumentFolios,
} from './utils/folio.utils';
export type {
  PrintableCompanyData,
  PrintablePaymentReceiptData,
  PrintablePaymentSummary,
  PrintableRemissionChangeGroup,
  PrintableRemissionData,
  PrintableRemissionProduct,
  PrintableSellerData,
  PrintDocumentType,
  PrintState,
} from './types/printable-document.types';
