/**
 * What of a task may change, beyond who may see it (visibility.ts). Every editability rule of a
 * task lives here; the commands refuse with it and the task response tells the web from it.
 *
 * A finished task (in a `done` stage: delivered or aborted) keeps its content as it was delivered:
 * the title, description, type, project, estimate and dates are locked until someone reopens it
 * by moving it to a stage that is not `done`. That is what was delivered and what reports count,
 * so a change has to go through a reopening, which is recorded with its reason (`task.reopened`).
 *
 * What stays open, and why: comments (the conversation goes on after a delivery), followers (who
 * wants to hear about it), tags (how people sort and find their work, not what was delivered),
 * assignees (fixing who gets credit for it), attachments, time adjustments and moves.
 *
 * Urgency is half open: a finished task can lose its urgency but never gain it, since urgent means
 * work still to do (owner, 2026-12-03).
 */
import { and, eq, inArray } from 'drizzle-orm';
import type { Db, Tx } from './client.js';
import { boardStages } from './schema/boards.js';

type Queryable = Db | Tx;

/** The task fields a finished task refuses to change. */
export const fieldsLockedWhenFinished = [
  'title',
  'description',
  'typeId',
  'projectId',
  'estimateMinutes',
  'isOngoing',
  'desiredStartAt',
  'desiredDueAt',
] as const;
export type FieldLockedWhenFinished = (typeof fieldsLockedWhenFinished)[number];

/**
 * The fields a finished task refuses among these changes (new values by field name): the locked
 * fields, and `isUrgent` when the change would make the task urgent.
 */
export function lockedChangesAmong(
  changes: Readonly<Record<string, unknown>>,
): (FieldLockedWhenFinished | 'isUrgent')[] {
  const locked: (FieldLockedWhenFinished | 'isUrgent')[] = lockedFieldsAmong(Object.keys(changes));
  if (changes.isUrgent === true) locked.push('isUrgent');
  return locked;
}

/** Whether a task in this stage is finished: any `done` stage, an aborted one too. */
export function isFinishedStage(stage: { timeBehaviour: string }): boolean {
  return stage.timeBehaviour === 'done';
}

/** The fields among `changedFields` that a finished task refuses to change. */
export function lockedFieldsAmong(changedFields: readonly string[]): FieldLockedWhenFinished[] {
  const locked = new Set<string>(fieldsLockedWhenFinished);
  return changedFields.filter((field): field is FieldLockedWhenFinished => locked.has(field));
}

/** The ids, among these stages, of those that finish a task. */
export async function finishedStageIds(
  db: Queryable,
  stageIds: readonly string[],
): Promise<Set<string>> {
  if (stageIds.length === 0) return new Set();
  const rows = await db
    .select({ id: boardStages.id })
    .from(boardStages)
    .where(and(inArray(boardStages.id, [...stageIds]), eq(boardStages.timeBehaviour, 'done')));
  return new Set(rows.map((row) => row.id));
}

/** Whether a task in this stage is finished (see `isFinishedStage`). */
export async function isInFinishedStage(db: Queryable, stageId: string): Promise<boolean> {
  return (await finishedStageIds(db, [stageId])).has(stageId);
}
