// Reciprocal-rank query expansion finds feature terms across title/description without an LLM.
import type { Actor, SearchTerms } from '@rr/shared';
import { hyphenVariants } from './question-intent.js';
import { synonymsOf } from './synonyms.js';
import type { TaskSearchHit, TaskSearchSignal } from './task-search-signal.js';
export async function questionCandidates(
  signal: TaskSearchSignal,
  actor: Actor,
  terms: SearchTerms,
): Promise<TaskSearchHit[]> {
  if (!terms.words.length) return [];
  const queries = [
    terms.words,
    ...(terms.words.length > 1 ? terms.words.map((word) => [word]) : []),
    // "nfse" also looks for "nfs-e": the text index keeps the two spellings apart.
    ...terms.words.flatMap(hyphenVariants).map((variant) => [variant]),
    // "bugs" also looks for "erro" and "falha" (synonyms.ts).
    ...terms.words.flatMap(synonymsOf).map((synonym) => [synonym]),
  ];
  const pages = await Promise.all(
    queries.map((words) => signal.search(actor, { taskNumber: null, words }, { limit: 20 })),
  );
  const scores = new Map<number, { hit: TaskSearchHit; score: number }>();
  for (const [queryIndex, page] of pages.entries()) {
    for (const [rank, hit] of page.items.entries()) {
      const previous = scores.get(hit.number);
      const score = (previous?.score ?? 0) + (queryIndex === 0 ? 4 : 1) / (60 + rank + 1);
      scores.set(hit.number, { hit: previous?.hit ?? hit, score });
    }
  }
  return [...scores.values()]
    .sort((first, second) => second.score - first.score)
    .slice(0, 60)
    .map((item) => item.hit);
}
