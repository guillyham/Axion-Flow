// Lifts the quotes closest in meaning to the question, using the local embedding model the search
// already runs (no text leaves the server, and nothing is generated). The lift is at most one
// point, as much as one more question word, so the words still decide first; without a model,
// or when it fails, the word scores stand.
import { withinReach, type ScoredSentence } from './answer-sentences.js';

/** Only the best-scoring sentences are embedded: each one costs model time on the CPU. */
const MEANING_CANDIDATES = 12;
/** The most the meaning adds to a sentence's score. */
const MEANING_LIFT = 1;

export type SentenceCloseness = (sentences: string[]) => Promise<number[]>;

export async function withMeaningBonus(
  scored: ScoredSentence[],
  closeness: SentenceCloseness | undefined,
): Promise<ScoredSentence[]> {
  if (!closeness || scored.length < 2) return scored;
  const best = [...withinReach(scored, MEANING_LIFT)].sort(
    (first, second) => second.score - first.score,
  );
  const candidates = best.slice(0, MEANING_CANDIDATES);
  let values: number[];
  try {
    values = await closeness(candidates.map((sentence) => sentence.text));
  } catch {
    return scored;
  }
  if (values.length !== candidates.length) return scored;
  // The model's scale differs between models, so closeness counts relative to these sentences.
  const lowest = Math.min(...values);
  const range = Math.max(...values) - lowest;
  if (range <= 0) return scored;
  const bonus = new Map(
    candidates.map((sentence, index) => [
      sentence,
      MEANING_LIFT * ((values[index]! - lowest) / range),
    ]),
  );
  return scored.map((sentence) => ({
    ...sentence,
    score: sentence.score + (bonus.get(sentence) ?? 0),
  }));
}
