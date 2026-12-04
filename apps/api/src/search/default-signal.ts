// Native Windows PostgreSQL has no pgvector; the same indexed text path remains available there.
import type { Db } from '@rr/db';
import { createFullTextSignal } from './full-text-signal.js';
import { createHybridSignal } from './hybrid-signal.js';
import { createMeaningSource } from './meaning-signal.js';
import { createLocalEmbedder } from './embedding.js';
import { hasTaskVectors, searchDatabase } from './index-store.js';
import type { TaskSearchSignal } from './task-search-signal.js';
export async function createDefaultSignal(
  db: Db,
): Promise<{ signal: TaskSearchSignal; close(): Promise<void> }> {
  if (!(await hasTaskVectors(searchDatabase(db))))
    return { signal: createFullTextSignal(db), close: async () => {} };
  const embedder = createLocalEmbedder();
  return {
    signal: createHybridSignal(db, createMeaningSource(db, embedder)),
    close: async () => embedder.close?.(),
  };
}
