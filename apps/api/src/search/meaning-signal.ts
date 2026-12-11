// HNSW retrieves a bounded candidate window; hybrid search performs the final visibility read.
import type { Db } from '@rr/db';
import { checkEmbedding, indexVersion, type Embedder } from './embedding.js';
import { embedInSmallCalls } from './embedding-batches.js';

/** Sentences compared with the question in one call to the model (embedding-batches.ts). */
const SENTENCES_PER_CALL = 2;

export type MeaningCandidate = { taskId: string; content: string; distance: number };
export interface MeaningSource {
  candidates(companyId: string, query: string): Promise<MeaningCandidate[]>;
  /** How close in meaning each passage is to the query: cosine similarity, higher is closer. */
  closeness(query: string, passages: string[]): Promise<number[]>;
}
export function createMeaningSource(db: Db, embedder: Embedder): MeaningSource {
  // Query-vector cache only: never cache candidate IDs, permissions, task text or excerpts.
  const cache = new Map<string, Promise<number[]>>();
  const queryVector = (query: string) => {
    let pending = cache.get(query);
    if (!pending) {
      pending = embedder.embed([query], 'query').then((rows) => checkEmbedding(rows[0]!));
      cache.set(query, pending);
      if (cache.size > 256) cache.delete(cache.keys().next().value!);
      pending.catch(() => cache.delete(query));
    }
    return pending;
  };
  return {
    async closeness(query, passages) {
      if (!passages.length) return [];
      const [question, rows] = await Promise.all([
        queryVector(query),
        embedInSmallCalls(embedder, passages, SENTENCES_PER_CALL),
      ]);
      // The model's vectors are unit length, so the dot product is the cosine similarity.
      return rows.map((row) => {
        const vector = checkEmbedding(row);
        return vector.reduce((sum, value, index) => sum + value * question[index]!, 0);
      });
    },
    async candidates(companyId, query) {
      const vector = JSON.stringify(await queryVector(query));
      const { rows } = await db.$client.query<{
        task_id: string;
        content: string;
        distance: number;
      }>(
        `SELECT task_id,content,embedding <=> $1::vector AS distance FROM task_search_chunks WHERE company_id=$2 AND model_name=$3 AND model_version=$4 AND embedding IS NOT NULL ORDER BY embedding <=> $1::vector LIMIT 400`,
        [vector, companyId, embedder.model.name, indexVersion(embedder.model)],
      );
      const seen = new Set<string>();
      return rows.flatMap((row) => {
        if (seen.has(row.task_id) || row.distance > 0.25) return [];
        seen.add(row.task_id);
        return [{ taskId: row.task_id, content: row.content, distance: row.distance }];
      });
    },
  };
}
