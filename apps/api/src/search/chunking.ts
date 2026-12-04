// Derived search passages use normalized visible text; scripts and attributes stay out. A task's
// passages come from its title and description, then from each person's comment on its own
// (a passage never mixes two comments), numbered on from the description's.
import { createHash } from 'node:crypto';
import { visibleDescriptionText } from './excerpt.js';

export type SearchChunk = {
  number: number;
  content: string;
  contentHash: string;
  /** The comment the passage comes from; null for the title and description. */
  commentId: string | null;
};
export type SearchComment = { id: string; body: string };

const PASSAGE_WORDS = 220;
const PASSAGE_STEP = 180; // 40 words of overlap between neighbouring passages

function passages(text: string, firstNumber: number, commentId: string | null): SearchChunk[] {
  const words = text.normalize('NFC').trim().split(/\s+/u).filter(Boolean);
  const chunks: SearchChunk[] = [];
  for (let start = 0; start < words.length; start += PASSAGE_STEP) {
    const content = words.slice(start, start + PASSAGE_WORDS).join(' ');
    chunks.push({
      number: firstNumber + chunks.length,
      content,
      contentHash: createHash('sha256').update(content).digest('hex'),
      commentId,
    });
    if (start + PASSAGE_WORDS >= words.length) break;
  }
  return chunks;
}

export function taskSearchChunks(
  title: string,
  description: string | null,
  comments: SearchComment[] = [],
): SearchChunk[] {
  const chunks = passages(`${title} ${visibleDescriptionText(description)}`, 0, null);
  for (const comment of comments) {
    chunks.push(...passages(visibleDescriptionText(comment.body), chunks.length, comment.id));
  }
  return chunks;
}
