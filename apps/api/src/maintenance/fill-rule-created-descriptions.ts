// Repair for bug 2026-12-10 (owner report from production): from the first board rule "Criar em
// outro quadro" (project_rr e2c84f3b, 2026-12-03) until the fix, the task a rule created on
// another board copied its source's title but not its description, so it came out empty.
//
// It finds the tasks a rule created (`board_automation_runs.created_task_id`) on or after a day,
// whose description is still empty while their source's is not, and that nobody has given a
// description since (no `task.updated` event touching it: one written and then erased is left
// alone too). Tasks made by hand with "Criar a partir desta" are not looked at: that form brings
// the description along, so an empty one there was someone's choice.
//
// Each fill is a command run by the system, writing `task.updated` (description from nothing to
// the source's) so the task's Registro shows it, and `attachment.created` for each inline image,
// which becomes the task's own copy of the file as in a new task. The task is locked and checked
// again before writing, so a description written meanwhile is never overwritten; one open in
// someone's editor is skipped, to run again later. Safe to run again: a filled task is no longer
// found. Finished tasks are filled too: the text was missing from the start, not changed later.
import { boardAutomationRuns, events, tasks, type Db } from '@rr/db';
import { AppError, idInput } from '@rr/shared';
import { and, asc, eq, gte, isNotNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { defineCommand, executeCommand } from '../commands/bus.js';
import { systemActor } from '../commands/companies.js';
import { storedDescription } from '../commands/description.js';
import { activeDescriptionEdit } from '../commands/description-edit.js';
import {
  materializeDescriptionImages,
  withoutUnopenableImages,
} from '../commands/description-images.js';

/** The day the first board rule shipped: no task a rule made before it can have the bug. */
export const FIRST_AFFECTED_DAY = new Date('2026-12-03T00:00:00-03:00');

export type FillSkipReason = 'being_edited' | 'no_longer_empty' | 'source_now_empty';

export type FillReport = {
  /** Numbers of the tasks found, in number order. */
  found: number[];
  /** Those filled (only with `apply`). */
  filled: number[];
  /** Those found but left as they were when it came to writing, and why. */
  skipped: { number: number; reason: FillSkipReason }[];
};

/** Whether a stored description shows nothing: none, or only empty paragraphs and spaces. */
function isEmptyDescription(description: string | null): boolean {
  return storedDescription(description) === null;
}

/** Whether anyone (or anything) has set this task's description since it was created. */
const descriptionEditedSince = sql`exists (
  select 1 from ${events}
  where ${events.entityType} = 'task'
    and ${events.entityId} = ${tasks.id}
    and ${events.type} = 'task.updated'
    and (${events.payload}::jsonb -> 'after') ? 'description'
)`;

/** The tasks of the company a board rule created since `since` that the bug left empty. */
async function findEmptyRuleCreatedTasks(
  db: Db,
  companyId: string,
  since: Date,
): Promise<{ id: string; number: number }[]> {
  const source = alias(tasks, 'source');
  const rows = await db
    .selectDistinct({
      id: tasks.id,
      number: tasks.number,
      description: tasks.description,
      sourceDescription: source.description,
    })
    .from(boardAutomationRuns)
    .innerJoin(tasks, eq(tasks.id, boardAutomationRuns.createdTaskId))
    .innerJoin(source, eq(source.id, tasks.createdFromTaskId))
    .where(
      and(
        eq(boardAutomationRuns.companyId, companyId),
        isNotNull(boardAutomationRuns.createdTaskId),
        gte(tasks.createdAt, since),
        isNotNull(source.description),
        sql`not ${descriptionEditedSince}`,
      ),
    )
    .orderBy(asc(tasks.number));
  return rows
    .filter((row) => isEmptyDescription(row.description))
    .filter((row) => !isEmptyDescription(row.sourceDescription))
    .map(({ id, number }) => ({ id, number }));
}

/**
 * Fills one rule-created task's empty description from its source. Input: `{ taskId }`. Only the
 * system runs it. Returns `filled`, or why the task was left as it was.
 */
export const fillDescriptionFromSource = defineCommand({
  name: 'tasks.fillDescriptionFromSource',
  input: z.strictObject({ taskId: idInput }),
  async run(tx, ctx, input, io): Promise<'filled' | FillSkipReason> {
    if (ctx.actor.kind !== 'system') throw new AppError('forbidden', 403);
    const [task] = await tx
      .select()
      .from(tasks)
      .where(and(eq(tasks.id, input.taskId), eq(tasks.companyId, ctx.actor.companyId)))
      .for('update');
    if (!task || task.createdFromTaskId === null) throw new AppError('not_found', 404);
    const [edited] = await tx
      .select({ edited: descriptionEditedSince })
      .from(tasks)
      .where(eq(tasks.id, task.id));
    if (!isEmptyDescription(task.description) || edited?.edited) return 'no_longer_empty';
    if (await activeDescriptionEdit(tx, task.id, ctx.now)) return 'being_edited';
    const [source] = await tx
      .select({ description: tasks.description })
      .from(tasks)
      .where(eq(tasks.id, task.createdFromTaskId));
    const sourceDescription = await withoutUnopenableImages(
      tx,
      ctx.actor,
      source?.description ?? null,
    );
    if (isEmptyDescription(sourceDescription)) return 'source_now_empty';

    const description = await materializeDescriptionImages(
      tx,
      ctx,
      task.id,
      sourceDescription,
      io.emit,
    );
    await tx.update(tasks).set({ description, updatedAt: ctx.now }).where(eq(tasks.id, task.id));
    io.emit({
      type: 'task.updated',
      entityType: 'task',
      entityId: task.id,
      payload: { before: { description: task.description }, after: { description } },
    });
    return 'filled';
  },
});

/**
 * Finds the company's rule-created tasks left empty since `since` and, with `apply`, fills each
 * from its source, one transaction per task. Without `apply` it only reads.
 */
export async function fillRuleCreatedDescriptions(
  db: Db,
  companyId: string,
  options: { since: Date; apply: boolean },
): Promise<FillReport> {
  const found = await findEmptyRuleCreatedTasks(db, companyId, options.since);
  const report: FillReport = { found: found.map((task) => task.number), filled: [], skipped: [] };
  if (!options.apply) return report;
  for (const task of found) {
    const { result } = await executeCommand(
      db,
      { actor: systemActor(companyId), now: new Date() },
      fillDescriptionFromSource,
      { taskId: task.id },
    );
    if (result === 'filled') report.filled.push(task.number);
    else report.skipped.push({ number: task.number, reason: result });
  }
  return report;
}
