// `time_entries.reimport`: one batch of tasks gets the imported entries Runrun.it says it should
// have (design: time reimport, section 6).
//
// Per task, its `imported` entries are locked and compared with the wanted ones. Equal: nothing is
// written, so a second run (or a resumed one) changes nothing. Otherwise each is removed with a
// `time_entry.deleted` that keeps all it was, and each wanted one is added with a
// `time_entry.added`. Every query is on `source = 'imported'`: time registered in Axion Flow
// (timer or typed by hand), running timers included, is never read for writing nor touched.
import { timeEntries, type Tx } from '@rr/db';
import { newId } from '@rr/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand, type CommandContext, type CommandIO } from '../../commands/bus.js';
import { sortEntries, type WantedEntry } from './reconcile.js';

const ulid = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/);
const isoTime = z.iso.datetime().nullable();

const wantedEntry = z.strictObject({
  userId: ulid,
  workedOn: z.iso.date(),
  // Negative: time typed off in Runrun.it (its Timesheet lists it so).
  durationSeconds: z.number().int(),
  startedAt: isoTime,
  endedAt: isoTime,
  stageId: ulid.nullable(),
  note: z.string().max(500).nullable(),
});

type ImportedRow = typeof timeEntries.$inferSelect;

/** A stored imported entry in the shape of a wanted one, to compare the two. */
function asWanted(row: ImportedRow): WantedEntry {
  return {
    userId: row.userId,
    workedOn: row.workedOn,
    durationSeconds: row.durationSeconds,
    startedAt: row.startedAt?.toISOString() ?? null,
    endedAt: row.endedAt?.toISOString() ?? null,
    stageId: row.stageId,
    note: row.note,
  };
}

/** Whether the stored imported entries are already the wanted ones. */
export const sameEntries = (stored: ImportedRow[], wanted: WantedEntry[]) =>
  JSON.stringify(sortEntries(stored.map(asWanted))) === JSON.stringify(sortEntries(wanted));

function removeEntry(io: CommandIO, row: ImportedRow) {
  io.emit({
    type: 'time_entry.deleted',
    entityType: 'time_entry',
    entityId: row.id,
    payload: {
      taskId: row.taskId,
      userId: row.userId,
      source: 'imported',
      before: {
        workedOn: row.workedOn,
        durationSeconds: row.durationSeconds,
        startedAt: row.startedAt?.toISOString() ?? null,
        endedAt: row.endedAt?.toISOString() ?? null,
        stageId: row.stageId,
        note: row.note,
      },
    },
  });
}

async function addEntry(
  tx: Tx,
  ctx: CommandContext,
  io: CommandIO,
  taskId: string,
  entry: WantedEntry,
) {
  const id = newId();
  await tx.insert(timeEntries).values({
    id,
    companyId: ctx.actor.companyId,
    taskId,
    userId: entry.userId,
    source: 'imported',
    workedOn: entry.workedOn,
    durationSeconds: entry.durationSeconds,
    startedAt: entry.startedAt === null ? null : new Date(entry.startedAt),
    endedAt: entry.endedAt === null ? null : new Date(entry.endedAt),
    stageId: entry.stageId,
    note: entry.note,
    createdAt: ctx.now,
    updatedAt: ctx.now,
  });
  io.emit({
    type: 'time_entry.added',
    entityType: 'time_entry',
    entityId: id,
    payload: { after: { taskId, source: 'imported', ...entry } },
  });
}

/** Replaces the imported entries of a batch of tasks. Input `{ tasks: [{ taskId, wanted }] }`. */
export const reimportTimeCommand = defineCommand({
  name: 'time_entries.reimport',
  input: z.strictObject({
    tasks: z.array(z.strictObject({ taskId: ulid, wanted: z.array(wantedEntry) })),
  }),
  async run(tx, ctx, input, io) {
    const counts = { unchanged: 0, replaced: 0, removedEntries: 0, addedEntries: 0 };
    // Tasks in id order, so two runs on overlapping batches lock in the same order.
    const tasks = [...input.tasks].sort((a, b) => a.taskId.localeCompare(b.taskId));
    for (const { taskId, wanted } of tasks) {
      const stored = await tx
        .select()
        .from(timeEntries)
        .where(and(eq(timeEntries.taskId, taskId), eq(timeEntries.source, 'imported')))
        .for('update');
      if (sameEntries(stored, wanted)) {
        counts.unchanged += 1;
        continue;
      }
      if (stored.length > 0) {
        await tx.delete(timeEntries).where(
          and(
            eq(timeEntries.source, 'imported'),
            inArray(
              timeEntries.id,
              stored.map((row) => row.id),
            ),
          ),
        );
      }
      for (const row of stored) removeEntry(io, row);
      for (const entry of wanted) await addEntry(tx, ctx, io, taskId, entry);
      counts.replaced += 1;
      counts.removedEntries += stored.length;
      counts.addedEntries += wanted.length;
    }
    return counts;
  },
});
