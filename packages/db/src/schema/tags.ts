import { ciVarchar as varchar } from './columns.js';
// Tags (spec §20): company-wide labels set by hand on tasks, usable as a board filter. Managed in
// the company's Configurações panel. A tag that is no longer wanted is archived, never deleted
// (spec §24, admin-managed lists): it leaves the pickers but stays on the tasks that carry it.
import { boolean, index, pgTable, primaryKey, unique } from 'drizzle-orm/pg-core';
import { at, id, timestamps, ulid } from './columns.js';
import { companyId } from './org.js';
import { tasks } from './tasks.js';

export const tags = pgTable(
  'tags',
  {
    id: id(),
    companyId: companyId(),
    /** Unique per company under the table collation, so "Urgente" and "urgente" are one tag. */
    name: varchar('name', { length: 255 }).notNull(),
    /** A CSS colour (`#7C3AED`) for the chip; null when the tag has none. */
    color: varchar('color', { length: 32 }),
    /** Archived: hidden from pickers, kept on the tasks that already carry it. */
    isArchived: boolean('is_archived').notNull().default(false),
    ...timestamps(),
  },
  (t) => [unique('tags_company_name_unique').on(t.companyId, t.name)],
);

/** The tags on a task. A task carries each tag at most once. */
export const taskTags = pgTable(
  'task_tags',
  {
    taskId: ulid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    tagId: ulid('tag_id')
      .notNull()
      .references(() => tags.id),
    createdAt: at('created_at')
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.tagId] }), index('task_tags_tag_id_idx').on(t.tagId)],
);
