import { safePrintText } from '../formatters/text.formatter';

export function normalizeLineBreaks(text: unknown) {
  return safePrintText(text).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

export function wrapText(text: unknown, width: number) {
  const safeWidth = Math.max(1, Math.floor(width));
  const paragraphs = normalizeLineBreaks(text).split('\n');
  return paragraphs.flatMap((paragraph) => wrapParagraph(paragraph, safeWidth));
}

export function alignLeft(text: unknown, width: number) {
  return fitAndPad(text, width, 'left');
}

export function alignRight(text: unknown, width: number) {
  return fitAndPad(text, width, 'right');
}

export function alignCenter(text: unknown, width: number) {
  return fitAndPad(text, width, 'center');
}

export function joinColumns(left: unknown, right: unknown, width: number) {
  const safeWidth = Math.max(1, Math.floor(width));
  const leftText = safePrintText(left);
  const rightText = safePrintText(right);
  const leftLength = charLength(leftText);
  const rightLength = charLength(rightText);

  if (leftLength + rightLength + 1 > safeWidth) {
    return [
      ...wrapText(leftText, safeWidth),
      ...wrapText(rightText, safeWidth).map((line) => alignRight(line, safeWidth)),
    ].join('\n');
  }

  return `${leftText}${' '.repeat(safeWidth - leftLength - rightLength)}${rightText}`;
}

export function createSeparator(width: number, character = '-') {
  const safeWidth = Math.max(1, Math.floor(width));
  const glyph = Array.from(safePrintText(character, '-'))[0] ?? '-';
  return glyph.repeat(safeWidth);
}

function wrapParagraph(text: string, width: number) {
  if (!text) return [''];
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const chunks = splitLongWord(word, width);
    for (const chunk of chunks) {
      const next = current ? `${current} ${chunk}` : chunk;
      if (charLength(next) > width) {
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

function splitLongWord(word: string, width: number) {
  const chars = Array.from(word);
  if (chars.length <= width) return [word];

  const chunks: string[] = [];
  for (let index = 0; index < chars.length; index += width) {
    chunks.push(chars.slice(index, index + width).join(''));
  }
  return chunks;
}

function fitAndPad(text: unknown, width: number, align: 'left' | 'right' | 'center') {
  const safeWidth = Math.max(1, Math.floor(width));
  const value = safePrintText(text);
  const lines = wrapText(value, safeWidth);
  const line = lines[0] ?? '';
  const length = charLength(line);
  if (length >= safeWidth) return line;

  const spaces = safeWidth - length;
  if (align === 'right') return `${' '.repeat(spaces)}${line}`;
  if (align === 'center') {
    const left = Math.floor(spaces / 2);
    return `${' '.repeat(left)}${line}${' '.repeat(spaces - left)}`;
  }
  return `${line}${' '.repeat(spaces)}`;
}

function charLength(text: string) {
  return Array.from(text).length;
}
