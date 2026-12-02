import { safePrintText } from '../../formatters/text.formatter';

export function buildSafePdfFileName(folio: unknown, prefix = 'remision') {
  const normalized = safePrintText(folio)
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/\.+/g, '.')
    .replace(/^-+|-+$/g, '');

  return normalized ? `${prefix}-${normalized}.pdf` : `${prefix}.pdf`;
}

export function hasPdfValue(value: unknown) {
  return safePrintText(value).length > 0;
}

export function normalizePdfText(value: unknown) {
  return safePrintText(value).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

export function splitTextForWidth(text: unknown, maxWidth: number, fontSize: number) {
  const averageCharWidth = fontSize * 0.52;
  const maxChars = Math.max(1, Math.floor(maxWidth / averageCharWidth));
  return normalizePdfText(text).split('\n').flatMap((line) => wrapLine(line, maxChars));
}

function wrapLine(text: string, maxChars: number) {
  if (!text) return [''];
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const chunks = splitLongWord(word, maxChars);
    for (const chunk of chunks) {
      const next = current ? `${current} ${chunk}` : chunk;
      if (Array.from(next).length > maxChars) {
        if (current) lines.push(current);
        current = chunk;
      } else {
        current = next;
      }
    }
  }

  if (current) lines.push(current);
  return lines.length > 0 ? lines : [''];
}

function splitLongWord(word: string, maxChars: number) {
  const chars = Array.from(word);
  if (chars.length <= maxChars) return [word];

  const chunks: string[] = [];
  for (let index = 0; index < chars.length; index += maxChars) {
    chunks.push(chars.slice(index, index + maxChars).join(''));
  }
  return chunks;
}
