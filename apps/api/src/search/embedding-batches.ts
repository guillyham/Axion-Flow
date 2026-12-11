// How passages are grouped into calls to the model, to bound the memory inference takes.
//
// The model pads every passage of a call to the longest one, and its working memory grows with
// passages × padded length (attention, more than that). ONNX Runtime then keeps the largest
// working memory it ever needed for the rest of the process. Measured on the pinned E5 model
// (2026-12-09, Node 24, two inference threads): 16 passages of 220 words took the process from
// 490 MB after loading to 1,000 MB, more than the worker container's 1 GiB with the rest of the
// worker, and ran at 11 passages/s; 4 of them peaked at 630 MB and ran at 13 passages/s. Short
// passages are cheap: 16 of 40 words peaked at 570 MB and ran at 64 passages/s.
//
// So a call takes passages while their count × the longest of them stays within a word budget:
// four full passages, or up to sixteen short comments.

import type { Embedder } from './embedding.js';

/** At most this many passages × the longest passage's words in one call. */
export const MAX_PADDED_WORDS = 1024;
/** At most this many passages in one call, however short. */
export const MAX_PASSAGES_PER_CALL = 16;

function wordCount(text: string): number {
  return text.split(/\s+/u).filter(Boolean).length;
}

/**
 * The items, in their order, cut into calls that stay within the budget; `textOf` is what the model
 * reads of each. Sort them by length first so that each call pads little. A text longer than the
 * budget goes alone.
 */
export function embeddingBatches<T>(items: T[], textOf: (item: T) => string): T[][] {
  const batches: T[][] = [];
  let current: T[] = [];
  let longest = 0;
  for (const item of items) {
    const words = wordCount(textOf(item));
    const paddedIfAdded = (current.length + 1) * Math.max(longest, words);
    if (
      current.length > 0 &&
      (current.length === MAX_PASSAGES_PER_CALL || paddedIfAdded > MAX_PADDED_WORDS)
    ) {
      batches.push(current);
      current = [];
      longest = 0;
    }
    current.push(item);
    longest = Math.max(longest, words);
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

/**
 * The passages' vectors, read `perCall` at a time, shortest first, with a pause between calls for
 * whatever else waits for this process, such as the search box's words. Small calls of similar
 * lengths pad less: 12 sentences took 72 ms two at a time and 92 ms in one call (2026-12-11).
 */
export async function embedInSmallCalls(
  embedder: Embedder,
  passages: string[],
  perCall: number,
): Promise<number[][]> {
  const byLength = passages
    .map((text, index) => ({ text, index }))
    .sort((first, second) => first.text.length - second.text.length);
  const vectors: number[][] = [];
  for (let from = 0; from < byLength.length; from += perCall) {
    if (from > 0) await new Promise((resume) => setImmediate(resume));
    const call = byLength.slice(from, from + perCall);
    const answers = await embedder.embed(
      call.map((passage) => passage.text),
      'passage',
    );
    call.forEach((passage, position) => {
      vectors[passage.index] = answers[position]!;
    });
  }
  return vectors;
}
