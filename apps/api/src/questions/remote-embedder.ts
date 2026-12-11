// The search model for an API that does not load it: the questions program (RR_QUESTIONS_URL)
// turns the search box's words into a vector. The model computes on the thread that calls it, so
// in the API it would hold up everyone's requests. When the program is down or busy the search
// goes on by words alone (hybrid-signal.ts).
import { E5_MODEL, type Embedder } from '../search/embedding.js';

/** Someone is looking at the search box: past this, the results by words are better than waiting. */
const VECTOR_LIMIT_MS = 1_500;
export const QUERY_VECTOR_PATH = '/query-vector';

export function createRemoteEmbedder(questionsUrl: string): Embedder {
  const url = new URL(QUERY_VECTOR_PATH, questionsUrl);
  async function queryVector(text: string): Promise<number[]> {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(VECTOR_LIMIT_MS),
    });
    if (!response.ok) throw new Error(`The questions program answered ${response.status}`);
    const { vector } = (await response.json()) as { vector: number[] };
    return vector;
  }
  return {
    model: E5_MODEL,
    embed(texts, kind) {
      if (kind !== 'query') throw new Error('Only search words are sent to the questions program');
      return Promise.all(texts.map(queryVector));
    },
  };
}
