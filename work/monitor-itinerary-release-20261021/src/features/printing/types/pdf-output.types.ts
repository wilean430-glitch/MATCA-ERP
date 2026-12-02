export type PdfPrintOutput = {
  type: 'pdf';
  title: string;
  fileName: string;
  blob: Blob;
  mimeType: 'application/pdf';
  pageCount: number;
};

export type PdfActionStatus =
  | 'downloaded'
  | 'preview-opened'
  | 'browser-unavailable'
  | 'blocked'
  | 'empty-document'
  | 'failed';

export type PdfActionResult = {
  status: PdfActionStatus;
  message: string;
};
