// Repair for tasks imported from Runrun.it (owner, 2026-12-15): the import brought no Tarefas
// encadeadas, so a review open in the Backlog of a sprint, whose development task is delivered, is
// tied to nothing, and delivering it offers no test.
//
// For each such review whose main task is certain (imported-chain-match.ts) it writes what a chain
// made by the app has: the main task's steps in `task_followups`, the review as the task of the
// first one, and the main task on the review. Delivering the review then offers the next step. A
// test that exists already becomes its step too. No task is created, moved, assigned or dated, and
// no one is notified: a step appears when someone delivers the review and says so, as always.
//
// Each link is one command run by the system, with `task.chain_set` on the main task (when its
// steps change) and `task.chain_linked` on each task linked. Not `followup.created`: the chain did not
// make these tasks, and the history and the description repair (fill-rule-created-descriptions.ts)
// rely on that event meaning so. Safe to run again: a linked review is no longer looked at.
import { boards, taskFollowups, tasks, type Db, type Tx } from '@rr/db';
import { AppError, idInput } from '@rr/shared';
import { and, asc, eq, inArray, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { holdChainRules } from '../commands/board-lock.js';
import { defineCommand, executeCommand, type Emit } from '../commands/bus.js';
import { latestRoundOf, writePendingSteps } from '../commands/chain-pending-steps.js';
import { isPending } from '../commands/chain-rule-follow.js';
import { chainItemOfEvent } from '../commands/chain.js';
import { systemActor } from '../commands/companies.js';
import {
  matchReview,
  reviewByNumber,
  reviewsInBacklog,
  type ChainLink,
  type MatchScope,
  type NotLinkedReason,
} from './imported-chain-match.js';

/** Every chain has its first round as round 1, and a main task with a later one is never linked. */
const ROUND = 1;

export type LinkReport = {
  /** The reviews linked, or that `apply` would link, by number. */
  links: {
    reviewNumber: number;
    mainNumber: number;
    /** The steps after the review; `existingTaskNumber` is a task made already, linked too. */
    stepsAfter: { typeName: string; existingTaskNumber: number | null }[];
  }[];
  /** The reviews left as they are, and why. */
  needsPerson: { number: number; reason: NotLinkedReason }[];
  /** Reviews in the Backlog that already were steps of a chain. */
  alreadyLinked: number;
};

type LinkResult = { link: ChainLink } | { reason: NotLinkedReason | 'already_linked' };

/**
 * Links one review to its main task's chain. Input: `{ taskId, boardId }` and which reviews count
 * (`MatchScope`). Only the system runs it. Returns what it linked, or why it left the review as it
 * was.
 */
export const linkImportedReview = defineCommand({
  name: 'tasks.linkImportedReview',
  input: z.strictObject({
    taskId: idInput,
    boardId: idInput,
    includesMadeHere: z.boolean(),
    includesStarted: z.boolean(),
  }),
  async run(tx, ctx, input, io): Promise<LinkResult> {
    const { actor, now } = ctx;
    if (actor.kind !== 'system') throw new AppError('forbidden', 403);
    const ofCompany = eq(tasks.companyId, actor.companyId);

    await holdChainRules(tx, input.boardId);
    const seen = await matchReview(tx, input.boardId, input.taskId, input);
    const existingIds =
      typeof seen === 'string' ? [] : seen.steps.flatMap((step) => step.task?.id ?? []);
    const mainIds = typeof seen === 'string' ? [] : [seen.main.id];
    const lockedIds = [...new Set([input.taskId, ...mainIds, ...existingIds])];
    const locked = await tx
      .select({ id: tasks.id, mainTaskId: tasks.mainTaskId })
      .from(tasks)
      .where(and(inArray(tasks.id, lockedIds), ofCompany))
      .orderBy(asc(tasks.id))
      .for('update');
    const review = locked.find((task) => task.id === input.taskId);
    if (!review) throw new AppError('not_found', 404);
    if (review.mainTaskId !== null) return { reason: 'already_linked' };
    if (typeof seen === 'string') return { reason: seen };
    await latestRoundOf(tx, seen.main.id);

    // Matched again now that nothing it found can change: the first look was only to know what to
    // lock. One that names other tasks by now is left for the next run.
    const link = await matchReview(tx, input.boardId, input.taskId, input);
    if (typeof link === 'string') return { reason: link };
    const neededIds = [link.main.id, ...link.steps.flatMap((step) => step.task?.id ?? [])];
    if (neededIds.some((id) => !lockedIds.includes(id))) {
      throw new AppError('conflict', 409, undefined, 'The tasks changed meanwhile: run it again');
    }
    await writeLink(tx, io.emit, link, actor.companyId, now);
    return { link };
  },
});

async function writeLink(
  tx: Tx,
  emit: Emit,
  link: ChainLink,
  companyId: string,
  now: Date,
): Promise<void> {
  const main = { id: link.main.id, companyId };
  const itemIds = await itemsOfLink(tx, emit, main, link, now);
  for (const [position, step] of link.steps.entries()) {
    if (step.task === null) continue;
    const followupId = itemIds[position]!;
    await tx
      .update(taskFollowups)
      .set({ createdTaskId: step.task.id })
      .where(eq(taskFollowups.id, followupId));
    // `updated_at` is kept (the schema would move it to now): nothing people edit changed, and
    // someone with the task open would be told it did.
    await tx
      .update(tasks)
      .set({ mainTaskId: main.id, updatedAt: sql`${tasks.updatedAt}` })
      .where(eq(tasks.id, step.task.id));
    emit({
      type: 'task.chain_linked',
      entityType: 'task',
      entityId: step.task.id,
      payload: { followupId, mainTaskId: main.id, round: ROUND, position, typeId: step.type.id },
    });
  }
}

/**
 * The ids of the main task's chain items, in order, once they are the steps of the link: added when
 * it has none, brought in line when they are of an older rule.
 */
async function itemsOfLink(
  tx: Tx,
  emit: Emit,
  main: { id: string; companyId: string },
  link: ChainLink,
  now: Date,
): Promise<string[]> {
  const { items } = await latestRoundOf(tx, main.id);
  const wanted = link.steps.map(({ type, maxDurationMinutes, isOngoing }) => ({
    typeId: type.id,
    maxDurationMinutes,
    isOngoing,
  }));
  if (isPending(items, wanted)) return items.map((item) => item.id);
  const after = await writePendingSteps(tx, main, ROUND, items, wanted, { firstPosition: 0, now });
  emit({
    type: 'task.chain_set',
    entityType: 'task',
    entityId: main.id,
    payload: { before: items.map(chainItemOfEvent), after: after.map(chainItemOfEvent) },
  });
  return after.map((item) => item.id);
}

/** The one board with this id or name; a name two boards have needs the id. */
export async function findBoard(
  db: Db,
  nameOrId: string,
): Promise<{ id: string; companyId: string; name: string }> {
  const found = await db
    .select({ id: boards.id, companyId: boards.companyId, name: boards.name })
    .from(boards)
    .where(or(eq(boards.id, nameOrId), eq(boards.name, nameOrId)));
  if (found.length === 0) throw new Error(`No board "${nameOrId}"`);
  if (found.length > 1) {
    const ids = found.map((board) => board.id).join(', ');
    throw new Error(`Several boards are called "${nameOrId}"; give one's id: ${ids}`);
  }
  return found[0]!;
}

/**
 * Goes through the reviews open in the board's Backlog and, with `apply`, links each one whose main
 * task is certain, one transaction per review. Without `apply` it only reads. With `reviewNumber`,
 * only that review, in whatever open stage it is.
 */
export async function linkImportedChains(
  db: Db,
  board: { id: string; companyId: string },
  options: { apply: boolean; includesMadeHere: boolean; reviewNumber?: number },
): Promise<LinkReport> {
  const { includesMadeHere, reviewNumber } = options;
  const scope = { includesMadeHere, includesStarted: reviewNumber !== undefined };
  const reviews =
    reviewNumber === undefined
      ? await reviewsInBacklog(db, board.id)
      : await reviewByNumber(db, board.id, reviewNumber);
  const report: LinkReport = { links: [], needsPerson: [], alreadyLinked: reviews.linked };
  for (const review of reviews.unlinked) {
    const result = options.apply
      ? await applyLink(db, board, review.id, scope)
      : await planLink(db, board, review.id, scope);
    if ('link' in result) report.links.push(linkOfReport(result.link));
    else if (result.reason === 'already_linked') report.alreadyLinked += 1;
    else report.needsPerson.push({ number: review.number, reason: result.reason });
  }
  return report;
}

async function planLink(
  db: Db,
  board: { id: string },
  taskId: string,
  scope: MatchScope,
): Promise<LinkResult> {
  const match = await matchReview(db, board.id, taskId, scope);
  return typeof match === 'string' ? { reason: match } : { link: match };
}

async function applyLink(
  db: Db,
  board: { id: string; companyId: string },
  taskId: string,
  scope: MatchScope,
): Promise<LinkResult> {
  const context = { actor: systemActor(board.companyId), now: new Date() };
  const input = { taskId, boardId: board.id, ...scope };
  return (await executeCommand(db, context, linkImportedReview, input)).result;
}

function linkOfReport({ review, main, steps }: ChainLink): LinkReport['links'][number] {
  return {
    reviewNumber: review.number,
    mainNumber: main.number,
    stepsAfter: steps.slice(1).map((step) => ({
      typeName: step.type.name,
      existingTaskNumber: step.task?.number ?? null,
    })),
  };
}
