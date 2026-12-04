// Excerpts come only from indexed passages, never tasks.description at query time.
import type { Db } from '@rr/db';
import { type Actor, type AskExcerpt } from '@rr/shared';
import { descriptionExcerpt } from './excerpt.js';
import { bestIndexedPassages } from './indexed-passages.js';
export async function indexedExcerpts(
  db: Db,
  actor: Actor,
  numbers: number[],
  words: string[],
): Promise<Map<number, AskExcerpt>> {
  const passages = await bestIndexedPassages(db, actor, numbers, words);
  // Passage content is plain text. Escape angle brackets before the shared HTML-safe excerpt helper.
  return new Map(
    [...passages].map(([number, passage]) => [number, plainTextExcerpt(passage.content, words)]),
  );
}
export function plainTextExcerpt(text: string, words: string[]): AskExcerpt {
  return descriptionExcerpt(
    text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;'),
    words,
  );
}
