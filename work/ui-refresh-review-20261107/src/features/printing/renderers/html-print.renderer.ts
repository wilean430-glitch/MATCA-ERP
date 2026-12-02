import type { HtmlPrintOutput } from '../templates/template.types';

export function renderHtmlPrintDocument(output: HtmlPrintOutput) {
  return output.html;
}
