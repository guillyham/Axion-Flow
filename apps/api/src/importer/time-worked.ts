// Imports the time worked on each task in Runrun.it (spec §10; owner decisions 2026-12-08).
//
// Runrun.it sends time only as totals, in seconds: the task's `time_worked`, and each assignment's
// own `time_worked`. They come from the same GET /tasks pages as the tasks, so this step reads the
// saved answers and asks Runrun.it nothing new.
//
// The owner's rule: a task's time here equals Runrun.it's (`#64210` shows the same hours in
// both). So each person gets an `imported` time entry with their own seconds, and what their
// numbers leave out of the task's total goes to the first assignee. Older Runrun.it tasks kept
// a lone assignee's time only on the task, so that person gets it all. A task with nobody
// assigned gets no time, since it would belong to nobody.
//
// The entry is dated on the day the task closed in Runrun.it, or started, or was created, in the
// company's time zone: Runrun.it does not say which days the time was worked. A total longer
// than a day comes in whole (only time typed by hand is capped at 24 h).
//
// An entry is written once: a later run leaves it as it is, even if Runrun.it's total moved on
// (owner, 2026-12-08: the saved totals are the ones to keep).
import { timeEntries, type Tx } from '@rr/db';
import { localDate, newId } from '@rr/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand, type CommandContext, type CommandIO } from '../commands/bus.js';
import { companyTimeZone } from '../commands/company-time-zone.js';
import { ourPeople, type NamedPerson } from './former-people.js';
import {
  externalIdsOf,
  importedIds,
  noCounts,
  skip,
  toDate,
  type ImportCounts,
} from './imported-rows.js';

/** One task as GET /tasks returns it, with only the fields the time needs. */
export const runrunitTimeWorked = z.object({
  id: z.number().int().positive(),
  time_worked: z.number().nullable().optional(),
  close_date: z.string().nullable().optional(),
  start_date: z.string().nullable().optional(),
  created_at: z.string().nullable().optional(),
  assignments: z
    .array(
      z.object({
        assignee_id: z.string().nullable().optional(),
        assignee_name: z.string().nullable().optional(),
        time_worked: z.number().nullable().optional(),
      }),
    )
    .nullable()
    .optional(),
});

type RunrunitTimeWorked = z.output<typeof runrunitTimeWorked>;

const wholeSeconds = (seconds: number | null | undefined) => Math.max(0, Math.round(seconds ?? 0));

/** The task's assignees, each once, in Runrun.it's order, with their own seconds. */
function assigneesOf(task: RunrunitTimeWorked): { person: NamedPerson; seconds: number }[] {
  const seen = new Set<string>();
  const assignees: { person: NamedPerson; seconds: number }[] = [];
  for (const assignment of task.assignments ?? []) {
    const runrunitId = assignment.assignee_id;
    if (!runrunitId || seen.has(runrunitId)) continue;
    seen.add(runrunitId);
    assignees.push({
      person: { runrunitId, name: assignment.assignee_name },
      seconds: wholeSeconds(assignment.time_worked),
    });
  }
  return assignees;
}

/**
 * Each assignee's seconds, by Runrun.it person id, adding up to the task's total: what their own
 * numbers leave out goes to the first. Nobody with zero seconds is listed.
 */
export function secondsByPerson(task: RunrunitTimeWorked): Map<string, number> {
  const assignees = assigneesOf(task);
  const total = wholeSeconds(task.time_worked);
  const counted = assignees.reduce((sum, assignee) => sum + assignee.seconds, 0);
  const seconds = new Map(assignees.map((a) => [a.person.runrunitId, a.seconds]));
  const first = assignees[0];
  if (first && total > counted) {
    seconds.set(first.person.runrunitId, first.seconds + total - counted);
  }
  for (const [runrunitId, value] of seconds) {
    if (value === 0) seconds.delete(runrunitId);
  }
  return seconds;
}

/** The day the time is filed under: Runrun.it's close, start or creation day, in `timeZone`. */
function workedOnOf(task: RunrunitTimeWorked, timeZone: string, now: Date): string {
  const at = toDate(task.close_date) ?? toDate(task.start_date) ?? toDate(task.created_at) ?? now;
  return localDate(at, timeZone);
}

/** Who already has imported time on these tasks, as `taskId userId`. */
async function importedEntries(tx: Tx, taskIds: string[]): Promise<Set<string>> {
  if (taskIds.length === 0) return new Set();
  const rows = await tx
    .select({ taskId: timeEntries.taskId, userId: timeEntries.userId })
    .from(timeEntries)
    .where(and(inArray(timeEntries.taskId, taskIds), eq(timeEntries.source, 'imported')))
    .for('update');
  return new Set(rows.map((row) => `${row.taskId} ${row.userId}`));
}

type WantedEntry = { taskId: string; userId: string; seconds: number; workedOn: string };

async function createEntry(tx: Tx, ctx: CommandContext, io: CommandIO, wanted: WantedEntry) {
  const id = newId();
  await tx.insert(timeEntries).values({
    id,
    companyId: ctx.actor.companyId,
    taskId: wanted.taskId,
    userId: wanted.userId,
    source: 'imported',
    workedOn: wanted.workedOn,
    durationSeconds: wanted.seconds,
  });
  io.emit({
    type: 'time_entry.added',
    entityType: 'time_entry',
    entityId: id,
    payload: {
      after: {
        taskId: wanted.taskId,
        userId: wanted.userId,
        source: 'imported',
        workedOn: wanted.workedOn,
        durationSeconds: wanted.seconds,
        note: null,
        stageId: null,
      },
    },
  });
}

/**
 * Writes the time worked of one GET /tasks page: per task and person, one `imported` entry with
 * its `time_entry.added`, unless that person already has one there. Input: `{ records }`. Counts
 * one per entry; a task that was not imported, or has time but nobody assigned, is skipped with a
 * note. A task without time is passed over silently.
 */
export const importTimeWorkedCommand = defineCommand({
  name: 'time_entries.import',
  input: z.strictObject({ records: z.array(runrunitTimeWorked) }),
  async run(tx, ctx, input, io): Promise<ImportCounts> {
    const counts = noCounts();
    const companyId = ctx.actor.companyId;
    const withTime = input.records.filter((task) => wholeSeconds(task.time_worked) > 0);
    const ourTaskIds = await importedIds(tx, companyId, 'task', externalIdsOf(withTime));
    // Only the people of imported tasks, so nobody comes in for a task that does not.
    const onImportedTasks = withTime.filter((task) => ourTaskIds.has(String(task.id)));
    const people = await ourPeople(
      tx,
      ctx,
      io,
      counts,
      onImportedTasks.flatMap((task) => assigneesOf(task).map((assignee) => assignee.person)),
    );
    const existing = await importedEntries(tx, [...ourTaskIds.values()]);
    const timeZone = await companyTimeZone(tx, companyId);

    for (const task of withTime) {
      const taskId = ourTaskIds.get(String(task.id));
      if (!taskId) {
        skip(counts, `task ${task.id}: not imported, so neither is its time`);
        continue;
      }
      const seconds = secondsByPerson(task);
      if (seconds.size === 0) {
        skip(counts, `task ${task.id}: ${task.time_worked} seconds worked, but nobody assigned`);
        continue;
      }
      const workedOn = workedOnOf(task, timeZone, ctx.now);
      for (const [runrunitId, value] of seconds) {
        const userId = people.get(runrunitId);
        if (!userId) {
          skip(
            counts,
            `task ${task.id}: person ${runrunitId} not imported, so neither is their time`,
          );
          continue;
        }
        if (existing.has(`${taskId} ${userId}`)) {
          counts.unchanged += 1;
          continue;
        }
        await createEntry(tx, ctx, io, { taskId, userId, seconds: value, workedOn });
        counts.created += 1;
      }
    }
    return counts;
  },
});
