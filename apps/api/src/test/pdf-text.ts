// Reads back the text lines of a PDF that PDFKit wrote with its standard fonts, for tests: each
// page's content stream is inflated and every text-showing operation decoded (standard fonts
// write WinAnsi bytes, hex encoded). No PDF parser needed for what our exports write.
import { inflateSync } from 'node:zlib';

/** The texts shown on each page, in drawing order. */
export function pdfPageTexts(pdf: Buffer): string[][] {
  const source = pdf.toString('latin1');
  const pages: string[][] = [];
  const streams = /<<([^]*?)>>\s*stream\r?\n([^]*?)\r?\nendstream/g;
  for (const match of source.matchAll(streams)) {
    const [, dictionary, body] = match;
    if (!dictionary!.includes('/FlateDecode')) continue;
    const content = inflateSync(Buffer.from(body!, 'latin1')).toString('latin1');
    if (!/\bBT\b/.test(content)) continue;
    pages.push(textsOf(content));
  }
  return pages;
}

const winAnsi = new TextDecoder('windows-1252');

/** The strings of each `[...] TJ` operation of a content stream. */
function textsOf(content: string): string[] {
  const texts: string[] = [];
  for (const [, array] of content.matchAll(/\[([^\]]*)\]\s*TJ/g)) {
    const pieces = [...array!.matchAll(/<([0-9a-fA-F]*)>/g)].map(([, hex]) =>
      winAnsi.decode(Buffer.from(hex!, 'hex')),
    );
    texts.push(pieces.join(''));
  }
  return texts;
}
