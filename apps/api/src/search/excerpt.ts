// Pick a bounded visible-text passage; React renders it as text with separate highlight ranges.
import { foldForSearch, highlightRanges, type AskExcerpt } from '@rr/shared';
import sanitizeHtml from 'sanitize-html';
import { htmlToText } from '../importer/html-text.js';
const PASSAGE_LENGTH = 420;
export function visibleDescriptionText(description: string | null): string {
  const safe = sanitizeHtml(description ?? '', {
    allowedTags: [
      'p',
      'div',
      'br',
      'li',
      'ul',
      'ol',
      'h1',
      'h2',
      'h3',
      'h4',
      'h5',
      'h6',
      'blockquote',
      'pre',
      'tr',
    ],
    allowedAttributes: {},
  });
  return htmlToText(safe);
}
export function descriptionExcerpt(description: string | null, words: string[]): AskExcerpt {
  const text = visibleDescriptionText(description);
  const ranges = highlightRanges(text, words);
  let start = 0;
  let bestScore = -1;
  // Sample long repetitive descriptions instead of scoring tens of thousands of identical windows.
  const stride = Math.max(1, Math.ceil(ranges.length / 100));
  for (let index = 0; index < ranges.length; index += stride) {
    const candidate = Math.max(
      0,
      Math.min(ranges[index]!.start - 100, text.length - PASSAGE_LENGTH),
    );
    const passage = foldForSearch(text.slice(candidate, candidate + PASSAGE_LENGTH));
    const score = words.filter((word) => passage.includes(foldForSearch(word))).length;
    if (score > bestScore) {
      bestScore = score;
      start = candidate;
    }
  }
  const end = Math.min(text.length, start + PASSAGE_LENGTH);
  const excerpt = `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
  return { text: excerpt, highlights: highlightRanges(excerpt, words) };
}
