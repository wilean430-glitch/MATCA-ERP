import { safePrintText } from '../../formatters/text.formatter';

export function escapeHtml(value: unknown) {
  return safePrintText(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function htmlLineBreaks(value: unknown) {
  return escapeHtml(value).replace(/\r?\n/g, '<br>');
}

export function hasPrintableValue(value: unknown) {
  return safePrintText(value).length > 0;
}
