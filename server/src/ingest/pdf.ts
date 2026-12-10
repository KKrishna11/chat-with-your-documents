import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);

export type ExtractedPage = { pageNumber: number; text: string };

type TextItem = {
  str: string;
  transform: number[];
  width: number;
  height: number;
  hasEOL?: boolean;
};

const isTextItem = (item: unknown): item is TextItem =>
  typeof item === 'object' && item !== null && typeof (item as TextItem).str === 'string';

/**
 * Rebuild a page's text from positioned glyph runs instead of pdf.js's default
 * "just append" order. Lines are grouped by baseline (y), sorted by x, and a
 * column separator is inserted wherever the horizontal gap is wide enough to be
 * a table column. That is what makes a table-heavy PDF survive into chunks as
 * rows you can still read, rather than one word per line.
 */
function pageTextFromItems(items: TextItem[]): string {
  type Line = { y: number; parts: { x: number; end: number; str: string; size: number }[] };
  const lines: Line[] = [];

  for (const item of items) {
    if (!item.str || item.str.trim() === '') continue;
    const x = item.transform[4];
    const y = item.transform[5];
    const size = Math.abs(item.transform[3]) || item.height || 10;
    const tolerance = Math.max(2, size * 0.35);
    let line = lines.find((l) => Math.abs(l.y - y) <= tolerance);
    if (!line) {
      line = { y, parts: [] };
      lines.push(line);
    }
    line.parts.push({ x, end: x + (item.width || 0), str: item.str, size });
  }

  lines.sort((a, b) => b.y - a.y);

  return lines
    .map((line) => {
      line.parts.sort((a, b) => a.x - b.x);
      let out = '';
      let prevEnd: number | null = null;
      let prevSize = line.parts[0]?.size ?? 10;
      for (const part of line.parts) {
        const text = part.str.replace(/\s+/g, ' ');
        if (prevEnd === null) {
          out = text;
        } else {
          const gap = part.x - prevEnd;
          if (gap > prevSize * 1.6) {
            out += ' | ' + text;
          } else if (gap > prevSize * 0.25) {
            out += ' ' + text;
          } else {
            out += text;
          }
        }
        prevEnd = part.end;
        prevSize = part.size;
      }
      return out.replace(/\s+\|\s*$/, '').trimEnd();
    })
    .filter((line) => line.length > 0)
    .join('\n');
}

export async function extractPdfPages(
  buffer: Buffer,
  maxPages: number,
): Promise<{ pages: ExtractedPage[]; truncated: boolean }> {
  // The legacy build is the one that runs on plain Node without a DOM.
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const standardFontDataUrl = path.join(
    path.dirname(require.resolve('pdfjs-dist/package.json')),
    'standard_fonts/',
  );

  const doc = await pdfjs.getDocument({
    data: new Uint8Array(buffer),
    standardFontDataUrl,
    isEvalSupported: false,
    useSystemFonts: false,
    verbosity: 0,
  }).promise;

  const total = doc.numPages;
  const limit = Math.min(total, maxPages);
  const pages: ExtractedPage[] = [];

  for (let n = 1; n <= limit; n += 1) {
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    const items = (content.items as unknown[]).filter(isTextItem);
    pages.push({ pageNumber: n, text: pageTextFromItems(items) });
    page.cleanup();
  }

  await doc.destroy();
  return { pages, truncated: total > limit };
}
