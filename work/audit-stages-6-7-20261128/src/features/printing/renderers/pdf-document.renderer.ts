type PdfTextOptions = {
  size?: number;
  color?: string;
  bold?: boolean;
  align?: 'left' | 'right' | 'center';
};

type PdfPage = {
  commands: string[];
};

export type PdfDrawContext = {
  width: number;
  height: number;
  addPage(): number;
  getPageCount(): number;
  text(pageIndex: number, text: string, x: number, y: number, options?: PdfTextOptions): void;
  line(pageIndex: number, x1: number, y1: number, x2: number, y2: number, color?: string): void;
  rect(pageIndex: number, x: number, y: number, width: number, height: number, options?: { fill?: string; stroke?: string }): void;
  output(): Uint8Array;
};

export function createPdfDocument(width: number, height: number): PdfDrawContext {
  const pages: PdfPage[] = [];
  const addPage = () => {
    pages.push({ commands: [] });
    return pages.length - 1;
  };

  addPage();

  return {
    width,
    height,
    addPage,
    getPageCount: () => pages.length,
    text(pageIndex, value, x, y, options = {}) {
      const size = options.size ?? 10;
      const textWidth = estimateTextWidth(value, size);
      const adjustedX = options.align === 'right'
        ? x - textWidth
        : options.align === 'center'
          ? x - textWidth / 2
          : x;
      const font = options.bold ? 'F2' : 'F1';
      pages[pageIndex]?.commands.push(
        `BT /${font} ${fmt(size)} Tf ${rgb(options.color ?? '1f2937')} ${fmt(adjustedX)} ${fmt(y)} Td ${encodeWinAnsiText(value)} Tj ET`,
      );
    },
    line(pageIndex, x1, y1, x2, y2, color = 'cbd5e1') {
      pages[pageIndex]?.commands.push(`${rgbStroke(color)} ${fmt(x1)} ${fmt(y1)} m ${fmt(x2)} ${fmt(y2)} l S`);
    },
    rect(pageIndex, x, y, rectWidth, rectHeight, options = {}) {
      const fill = options.fill ? `${rgb(options.fill)} ${fmt(x)} ${fmt(y)} ${fmt(rectWidth)} ${fmt(rectHeight)} re f` : '';
      const stroke = options.stroke ? `${rgbStroke(options.stroke)} ${fmt(x)} ${fmt(y)} ${fmt(rectWidth)} ${fmt(rectHeight)} re S` : '';
      pages[pageIndex]?.commands.push(fill, stroke);
    },
    output() {
      return buildPdf(pages, width, height);
    },
  };
}

export function estimateTextWidth(text: string, size: number) {
  return Array.from(text).length * size * 0.52;
}

function buildPdf(pages: PdfPage[], width: number, height: number) {
  const objects: string[] = [];
  const catalogId = reserve(objects);
  const pagesId = reserve(objects);
  const fontRegularId = reserve(objects);
  const fontBoldId = reserve(objects);
  const pageIds: number[] = [];

  for (const page of pages) {
    const pageId = reserve(objects);
    const contentId = reserve(objects);
    pageIds.push(pageId);
    const content = page.commands.filter(Boolean).join('\n');
    objects[contentId - 1] = `<< /Length ${byteLength(content)} >>\nstream\n${content}\nendstream`;
    objects[pageId - 1] = `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${fmt(width)} ${fmt(height)}] /Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R >> >> /Contents ${contentId} 0 R >>`;
  }

  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;
  objects[fontRegularId - 1] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objects[fontBoldId - 1] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xrefOffset = byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  offsets.slice(1).forEach((offset) => {
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  });
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;

  return new TextEncoder().encode(pdf);
}

function reserve(objects: string[]) {
  objects.push('');
  return objects.length;
}

function encodeWinAnsiText(text: string) {
  const bytes = Array.from(text).map(toWinAnsiByte);
  return `<${bytes.map((byte) => byte.toString(16).padStart(2, '0')).join('')}>`;
}

function toWinAnsiByte(char: string) {
  const code = char.codePointAt(0) ?? 63;
  if (code >= 32 && code <= 126) return code;
  if (code >= 160 && code <= 255) return code;
  return 63;
}

function rgb(hex: string) {
  const [r, g, b] = parseHex(hex);
  return `${fmt(r)} ${fmt(g)} ${fmt(b)} rg`;
}

function rgbStroke(hex: string) {
  const [r, g, b] = parseHex(hex);
  return `${fmt(r)} ${fmt(g)} ${fmt(b)} RG`;
}

function parseHex(hex: string) {
  const clean = hex.replace('#', '');
  return [0, 2, 4].map((index) => Number.parseInt(clean.slice(index, index + 2), 16) / 255);
}

function fmt(value: number) {
  return Number(value.toFixed(2)).toString();
}

function byteLength(value: string) {
  return new TextEncoder().encode(value).length;
}
