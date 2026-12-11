// Native Windows PostgreSQL has no pgvector; the same indexed text path remains available there.
import type { Db } from '@rr/db';
import { createFullTextSignal } from './full-text-signal.js';
import { createHybridSignal } from './hybrid-signal.js';
import { createMeaningSource } from './meaning-signal.js';
import type { Embedder } from './embedding.js';
import { hasTaskVectors, searchDatabase } from './index-store.js';
import type { TaskSearchSignal } from './task-search-signal.js';

/** Search by words and meaning where the database holds vectors, else by words alone. */
export async function createDefaultSignal(
  db: Db,
  embedder: Embedder,
): Promise<{ signal: TaskSearchSignal }> {
  if (!(await hasTaskVectors(searchDatabase(db)))) return { signal: createFullTextSignal(db) };
  return { signal: createHybridSignal(db, createMeaningSource(db, embedder)) };
}
