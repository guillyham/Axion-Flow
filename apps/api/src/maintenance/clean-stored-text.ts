// Cleans the free text already in the database the way new text is cleaned on the way in
// (@rr/shared text.ts): Unicode NFC, no control characters, no lone surrogates, no zero-width
// characters at the ends, single-line text trimmed. Text saved before that cleaning existed, or
// brought in by an earlier Runrun.it import, may still hold any of those.
//
// Every change goes through a command (`executeCommand`) that writes the entity's usual
// `*.updated` event (`comment.edited`, `board.stage_updated`…) in the same transaction, as the
// system actor, so the history and the `report_*` views show what changed ("Sistema" did it).
// Safe to run again: a row that is already clean is left alone and writes no event. Rows are
// read 500 at a time in id order, each batch in its own transaction.
//
// A row whose required text would end up empty (a name that was only invisible characters), or
// whose cleaned name already belongs to another row of the company (unique names), is left as
// it is and reported, for a person to fix by hand.
import { isDuplicateEntryError, type Db, type Tx } from '@rr/db';
import { cleanMultilineText, cleanText, type EventType } from '@rr/shared';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand, executeCommand, type CommandIO } from '../commands/bus.js';
import { systemActor } from '../commands/companies.js';

/** How many rows one command reads and cleans. */
export const CLEANING_BATCH_SIZE = 500;

type TextField = {
  /** The column, as in the database. */
  column: string;
  /** The field's name in the event payload. */
  field: string;
  clean: (text: string) => string;
  /** Whether the column may be null; a required field never becomes empty. */
  isOptional?: boolean;
};

/** One kind of row with free text, and the event that records a change to it. */
type TextTarget = {
  table: string;
  /** The column holding the company id (`id` for the companies themselves). */
  companyColumn: string;
  eventType: EventType;
  fields: TextField[];
  /**
   * The event's entity and its extra payload fields, when the row is not the entity itself: a
   * stage belongs to its board, a comment and a file name their task.
   */
  eventOf?: { entityColumn?: string; extra: Record<string, string> };
};

const singleLine = (column: string, field: string): TextField => ({
  column,
  field,
  clean: cleanText,
});

/** Every free-text column people type into or the import fills, by table. */
export const TEXT_TARGETS: readonly TextTarget[] = [
  {
    table: 'companies',
    companyColumn: 'id',
    eventType: 'company.updated',
    fields: [singleLine('name', 'name')],
  },
  {
    table: 'users',
    companyColumn: 'company_id',
    eventType: 'user.updated',
    fields: [singleLine('name', 'name')],
  },
  {
    table: 'teams',
    companyColumn: 'company_id',
    eventType: 'team.updated',
    fields: [singleLine('name', 'name')],
  },
  {
    table: 'clients',
    companyColumn: 'company_id',
    eventType: 'client.updated',
    fields: [singleLine('name', 'name')],
  },
  {
    table: 'projects',
    companyColumn: 'company_id',
    eventType: 'project.updated',
    fields: [singleLine('name', 'name')],
  },
  {
    table: 'boards',
    companyColumn: 'company_id',
    eventType: 'board.updated',
    fields: [singleLine('name', 'name')],
  },
  {
    table: 'board_stages',
    companyColumn: 'company_id',
    eventType: 'board.stage_updated',
    fields: [singleLine('name', 'name')],
    eventOf: { entityColumn: 'board_id', extra: { stageId: 'id' } },
  },
  {
    table: 'task_types',
    companyColumn: 'company_id',
    eventType: 'task_type.updated',
    fields: [
      singleLine('name', 'name'),
      { ...singleLine('short_name', 'shortName'), isOptional: true },
    ],
  },
  {
    table: 'tags',
    companyColumn: 'company_id',
    eventType: 'tag.updated',
    fields: [singleLine('name', 'name')],
  },
  {
    table: 'permission_profiles',
    companyColumn: 'company_id',
    eventType: 'permission_profile.updated',
    fields: [
      singleLine('name', 'name'),
      { ...singleLine('description', 'description'), isOptional: true },
    ],
  },
  {
    table: 'tasks',
    companyColumn: 'company_id',
    eventType: 'task.updated',
    fields: [
      singleLine('title', 'title'),
      // Sanitized HTML: its markup is plain ASCII, so cleaning the whole string cleans its text.
      { column: 'description', field: 'description', clean: cleanMultilineText, isOptional: true },
    ],
  },
  {
    table: 'task_comments',
    companyColumn: 'company_id',
    eventType: 'comment.edited',
    fields: [{ column: 'body', field: 'body', clean: cleanMultilineText }],
    eventOf: { extra: { taskId: 'task_id' } },
  },
  {
    table: 'attachments',
    companyColumn: 'company_id',
    eventType: 'attachment.updated',
    fields: [singleLine('file_name', 'fileName')],
    eventOf: { extra: { taskId: 'task_id' } },
  },
];

type StoredRow = Record<string, string | null>;

export type CleaningBatch = {
  /** The last id read; the next batch starts after it. Null when there was nothing left. */
  lastId: string | null;
  cleaned: number;
  problems: string[];
};

/** The columns a batch reads: the id, the text, and whatever the event needs. */
function columnsOf(target: TextTarget): string[] {
  const eventColumns = [
    target.eventOf?.entityColumn,
    ...Object.values(target.eventOf?.extra ?? {}),
  ].filter((column): column is string => column !== undefined);
  return [...new Set(['id', ...target.fields.map((field) => field.column), ...eventColumns])];
}

async function readBatch(
  tx: Tx,
  target: TextTarget,
  companyId: string,
  afterId: string,
): Promise<StoredRow[]> {
  const columns = sql.join(
    columnsOf(target).map((column) => sql.identifier(column)),
    sql`, `,
  );
  const { rows: rows } = await tx.execute(
    sql`SELECT ${columns} FROM ${sql.identifier(target.table)}
         WHERE ${sql.identifier(target.companyColumn)} = ${companyId} AND id > ${afterId}
         ORDER BY id LIMIT ${CLEANING_BATCH_SIZE} FOR UPDATE`,
  );
  return rows as unknown as StoredRow[];
}

/** The fields whose cleaned text differs, as `before` and `after`; why it cannot be cleaned. */
function changesOf(target: TextTarget, row: StoredRow) {
  const before: Record<string, string | null> = {};
  const after: Record<string, string | null> = {};
  for (const field of target.fields) {
    const stored = row[field.column] ?? null;
    if (stored === null) continue;
    const clean = field.clean(stored);
    if (clean === stored) continue;
    if (clean === '' && !field.isOptional) {
      return { problem: `${target.table} ${row.id}: ${field.column} would be empty` };
    }
    before[field.field] = stored;
    after[field.field] = clean === '' ? null : clean;
  }
  return { before, after };
}

async function saveRow(
  tx: Tx,
  io: CommandIO,
  target: TextTarget,
  row: StoredRow,
  changes: { before: StoredRow; after: StoredRow },
): Promise<void> {
  const assignments = target.fields
    .filter((field) => field.field in changes.after)
    .map((field) => sql`${sql.identifier(field.column)} = ${changes.after[field.field]}`);
  await tx.execute(
    sql`UPDATE ${sql.identifier(target.table)} SET ${sql.join(assignments, sql`, `)}
         WHERE id = ${row.id}`,
  );
  const extra = Object.fromEntries(
    Object.entries(target.eventOf?.extra ?? {}).map(([field, column]) => [field, row[column]]),
  );
  const entityColumn = target.eventOf?.entityColumn ?? 'id';
  io.emit({
    type: target.eventType,
    entityType: target.eventType.split('.')[0]!,
    entityId: row[entityColumn]!,
    payload: { ...extra, ...changes },
  } as Parameters<CommandIO['emit']>[0]);
}

/**
 * One batch of one table of the actor's company: up to `CLEANING_BATCH_SIZE` rows after
 * `afterId`, each changed row saved with its event.
 */
export const cleanStoredTextBatch = defineCommand({
  name: 'maintenance.clean_stored_text',
  input: z.strictObject({
    table: z.enum(TEXT_TARGETS.map((target) => target.table) as [string, ...string[]]),
    /** '' for the first batch. */
    afterId: z.string().max(64),
  }),
  async run(tx, ctx, input, io): Promise<CleaningBatch> {
    const target = TEXT_TARGETS.find((candidate) => candidate.table === input.table)!;
    const rows = await readBatch(tx, target, ctx.actor.companyId, input.afterId);
    const batch: CleaningBatch = { lastId: rows.at(-1)?.id ?? null, cleaned: 0, problems: [] };
    for (const row of rows) {
      const changes = changesOf(target, row);
      if ('problem' in changes) {
        batch.problems.push(changes.problem!);
        continue;
      }
      if (Object.keys(changes.after).length === 0) continue;
      try {
        await tx.transaction((savepoint) => saveRow(savepoint, io, target, row, changes));
        batch.cleaned += 1;
      } catch (error) {
        if (!isDuplicateEntryError(error)) throw error;
        // PostgreSQL aborts a failed statement’s transaction; the savepoint keeps this batch usable.
        batch.problems.push(`${target.table} ${row.id}: the cleaned text is taken by another row`);
      }
    }
    return batch;
  },
});

export type CleaningReport = Record<string, { cleaned: number; problems: string[] }>;

/** Cleans every free-text column of one company, table by table, batch by batch. */
export async function cleanStoredText(
  db: Db,
  companyId: string,
  now = new Date(),
): Promise<CleaningReport> {
  const report: CleaningReport = {};
  const ctx = { actor: systemActor(companyId), now };
  for (const target of TEXT_TARGETS) {
    const totals = { cleaned: 0, problems: [] as string[] };
    let afterId = '';
    for (;;) {
      const { result } = await executeCommand(db, ctx, cleanStoredTextBatch, {
        table: target.table,
        afterId,
      });
      totals.cleaned += result.cleaned;
      totals.problems.push(...result.problems);
      if (result.lastId === null) break;
      afterId = result.lastId;
    }
    report[target.table] = totals;
  }
  return report;
}
