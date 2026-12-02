import { letterPdfRemissionTemplate } from './letter/letter-pdf.template';
import { thermal58mmRemissionTemplate } from './thermal/thermal-58mm.template';
import type { AnyPrintTemplate, PrintFormat, PrintTemplate, PrintTemplateOutputMap } from './template.types';

const templates: { [Format in PrintFormat]: PrintTemplate<PrintTemplateOutputMap[Format]> } = {
  'thermal-58mm': thermal58mmRemissionTemplate,
  'letter-pdf': letterPdfRemissionTemplate,
};

const templateList: AnyPrintTemplate[] = [
  thermal58mmRemissionTemplate,
  letterPdfRemissionTemplate,
];

export function getPrintTemplate<Format extends PrintFormat>(format: Format) {
  return templates[format];
}

export function getPrintTemplateById(templateId: string) {
  return templateList.find((template) => template.id === templateId);
}

export function requirePrintTemplate<Format extends PrintFormat>(format: Format) {
  const template = getPrintTemplate(format);
  if (!template) throw new Error(`No existe una plantilla de impresion para el formato: ${format}`);
  return template;
}

export function listPrintTemplates() {
  return [...templateList];
}
