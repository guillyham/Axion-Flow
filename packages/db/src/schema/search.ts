// Rebuildable task search projection: passages of a task's title, description and people's comments. SQL conditionally adds pgvector on supported deployments.
import { sql } from 'drizzle-orm';
import {
  bigint,
  integer,
  boolean,
  pgTable,
  primaryKey,
  customType,
  index,
  check,
} from 'drizzle-orm/pg-core';
import { at, ulid } from './columns.js';
import { taskComments, tasks } from './tasks.js';
import { companies } from './org.js';
const text = customType<{ data: string }>({ dataType: () => 'text COLLATE "C"' });
const embedding = customType<{ data: number[]; driverData: string }>({
  dataType: () => 'vector(384)',
  toDriver: (value) => JSON.stringify(value),
  fromDriver: (value) => JSON.parse(value) as number[],
});
const tsvector = customType<{ data: string }>({ dataType: () => 'tsvector' });
export const taskSearchChunks = pgTable(
  'task_search_chunks',
  {
    taskId: ulid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    chunkNumber: integer('chunk_number').notNull(),
    companyId: ulid('company_id')
      .notNull()
      .references(() => companies.id),
    /** The comment the passage comes from; null for the title and description (migration 0005). */
    commentId: ulid('comment_id').references(() => taskComments.id, { onDelete: 'cascade' }),
    content: text('content').notNull(),
    /** The content in lower case without accents, for word and trigram matching. */
    contentFolded: text('content_folded').generatedAlwaysAs(sql`rr_fold(content)`),
    contentHash: text('content_hash').notNull(),
    contentSearch: tsvector('content_search').generatedAlwaysAs(sql`to_tsvector('simple',content)`),
    modelName: text('model_name').notNull(),
    modelVersion: text('model_version').notNull(),
    // Absent only in the documented native-Windows text fallback. Use explicit columns there.
    embedding: embedding('embedding'),
  },
  (t) => [
    primaryKey({ name: 'task_search_chunks_pkey', columns: [t.taskId, t.chunkNumber] }),
    check('task_search_chunks_chunk_number_check', sql`${t.chunkNumber} >= 0`),
    index('task_search_company_idx').on(t.companyId),
    index('task_search_chunks_comment_idx')
      .on(t.commentId)
      .where(sql`${t.commentId} IS NOT NULL`),
    index('task_search_chunks_folded_trigram').using('gin', t.contentFolded.op('gin_trgm_ops')),
    index('task_search_embedding_hnsw').using('hnsw', t.embedding.op('vector_cosine_ops')),
  ],
);
export const taskSearchState = pgTable(
  'task_search_state',
  {
    taskId: ulid('task_id')
      .primaryKey()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    requestedSeq: bigint('requested_seq', { mode: 'number' }).notNull().default(0),
    indexedSeq: bigint('indexed_seq', { mode: 'number' }).notNull().default(-1),
    indexVersion: text('index_version').notNull().default(''),
    sourceHash: text('source_hash').notNull().default(''),
    requestedAt: at('requested_at').notNull().defaultNow(),
    indexedAt: at('indexed_at'),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: at('next_attempt_at').notNull().defaultNow(),
  },
  (t) => [
    index('task_search_pending_idx')
      .on(t.requestedAt, t.taskId)
      .where(sql`${t.indexedSeq} < ${t.requestedSeq}`),
  ],
);
export const taskSearchReindex = pgTable('task_search_reindex', {
  indexVersion: text('index_version').primaryKey(),
  lastTaskId: ulid('last_task_id'),
  completed: boolean('completed').notNull().default(false),
  processed: integer('processed').notNull().default(0),
  updatedAt: at('updated_at').notNull().defaultNow(),
});
