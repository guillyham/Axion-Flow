import { ciVarchar as varchar } from './columns.js';
import { pgTable, unique } from 'drizzle-orm/pg-core';
import { id, timestamps, ulid } from './columns.js';
import { companyId } from './org.js';

/** Maps an object in another system (for example a Runrun.it task id) to our row. */
export const externalRefs = pgTable(
  'external_refs',
  {
    id: id(),
    companyId: companyId(),
    source: varchar('source', { length: 64 }).notNull(),
    entityType: varchar('entity_type', { length: 64 }).notNull(),
    externalId: varchar('external_id', { length: 191 }).notNull(),
    internalId: ulid('internal_id').notNull(),
    ...timestamps(),
  },
  (t) => [
    unique('external_refs_source_unique').on(t.companyId, t.source, t.entityType, t.externalId),
  ],
);
