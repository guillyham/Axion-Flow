// Chained follow-ups (spec §22): a task's chain, what comes next in it, and what a follow-up is
// called. Helpers shared by `tasks.create`, `tasks.clone`, `tasks.move` (the delivery prompt),
// `followups.create` and the chain rules.
//
// Rounds: a main task's chain items belong to a round, 1 being the chain it got. A main task
// delivered again (after a reopen) once its latest round's first follow-up exists starts a new
// round with the same steps, or the board's rule's as it is now (`startRoundIfDue`); within a round the chain stays sequential, and an
// older round's items stay offered from its own follow-ups' deliveries. A follow-up created by hand
// before the delivery serves that delivery: it starts no round.
import { boardStages, events, taskFollowups, tasks, taskTypes, type Db, type Tx } from '@rr/db';
import {
  AppError,
  followupBaseTitle,
  followupTag,
  newId,
  type NextFollowupResponse,
} from '@rr/shared';
import { and, asc, desc, eq, gt, lt, sql } from 'drizzle-orm';
import type { Emit } from './bus.js';

const TITLE_MAX = 500;

/** What a stage is, for the delivery prompt. */
export type StageKind = { timeBehaviour: string; isAborted: boolean };

/**
 * Whether a move from `from` to `to` offers the task's next follow-up: it enters a `done` stage
 * from one that is not, and that stage is not aborted (spec §22: dropped work never asks for the
 * next step; its chain stays pending). `from` is undefined when that stage is gone.
 */
export function offersNextFollowup(from: StageKind | undefined, to: StageKind): boolean {
  return to.timeBehaviour === 'done' && !to.isAborted && from?.timeBehaviour !== 'done';
}

/** One step of a chain: the follow-up's type and the most it should take (null: no limit). */
export type ChainStep = {
  typeId: string;
  maxDurationMinutes: number | null;
  plannedTitle?: string | null;
  /** Who the step's task goes to when created (Planejamento's person); null or absent: nobody. */
  plannedAssigneeId?: string | null;
  /** Contínua: its task is created as Contínua, with no estimate (owner, 2026-12-10). */
  isOngoing?: boolean;
};

/** Only the selected chain's steps may receive per-task titles and durations. */
export function withFollowupDetails(
  steps: ChainStep[],
  details: {
    typeId: string;
    title?: string;
    maxDurationMinutes: number | null;
    plannedAssigneeId?: string;
    isOngoing?: boolean;
  }[] = [],
): ChainStep[] {
  const byType = new Map(details.map((item) => [item.typeId.toUpperCase(), item]));
  const typeIds = new Set(steps.map((step) => step.typeId.toUpperCase()));
  if (byType.size !== details.length || [...byType.keys()].some((id) => !typeIds.has(id))) {
    throw new AppError('invalid_followup', 422);
  }
  return steps.map((step) => {
    const detail = byType.get(step.typeId.toUpperCase());
    if (!detail) return step;
    // No title: the generated one (`followupTitle`) is used when the follow-up is offered.
    return {
      ...step,
      plannedTitle: detail.title ?? null,
      maxDurationMinutes: detail.isOngoing === true ? null : detail.maxDurationMinutes,
      plannedAssigneeId: detail.plannedAssigneeId ?? null,
      isOngoing: detail.isOngoing ?? false,
    };
  });
}

export type ChainItemRow = typeof taskFollowups.$inferSelect;

/** The steps of a task's chain, in order: those of its first round (every round has the same). */
export async function chainStepsOf(tx: Tx, taskId: string): Promise<ChainStep[]> {
  return tx
    .select({
      typeId: taskFollowups.typeId,
      maxDurationMinutes: taskFollowups.maxDurationMinutes,
      plannedTitle: taskFollowups.plannedTitle,
      plannedAssigneeId: taskFollowups.plannedAssigneeId,
      isOngoing: taskFollowups.isOngoing,
    })
    .from(taskFollowups)
    .where(and(eq(taskFollowups.taskId, taskId), eq(taskFollowups.round, 1)))
    .orderBy(asc(taskFollowups.position));
}

/**
 * Gives the task a round of its chain made of `steps`, in order, every item still to be created.
 * Round 1 on a task that has no chain items (a new one, or one whose items were just removed).
 */
export async function insertChainItems(
  tx: Tx,
  task: { id: string; companyId: string },
  steps: ChainStep[],
  now: Date,
  round = 1,
): Promise<ChainItemRow[]> {
  const items = steps.map((step, position) => ({
    id: newId(),
    companyId: task.companyId,
    taskId: task.id,
    round,
    position,
    typeId: step.typeId,
    maxDurationMinutes: step.maxDurationMinutes,
    plannedTitle: step.plannedTitle ?? null,
    plannedAssigneeId: step.plannedAssigneeId ?? null,
    isOngoing: step.isOngoing ?? false,
    createdTaskId: null,
    createdAt: now,
  }));
  if (items.length > 0) await tx.insert(taskFollowups).values(items);
  return items;
}

/** A chain item as the events name it (`task.created`, `task.chain_set`, new rounds). */
export function chainItemOfEvent(item: {
  id: string;
  typeId: string;
  maxDurationMinutes: number | null;
  plannedTitle?: string | null;
  plannedAssigneeId?: string | null;
  isOngoing?: boolean;
}) {
  return {
    id: item.id,
    typeId: item.typeId,
    maxDurationMinutes: item.maxDurationMinutes,
    ...(item.plannedTitle == null ? {} : { title: item.plannedTitle }),
    ...(item.plannedAssigneeId == null ? {} : { plannedAssigneeId: item.plannedAssigneeId }),
    ...(item.isOngoing === true ? { isOngoing: true as const } : {}),
  };
}

/**
 * A follow-up's title: `[TAG] <main number> - <main title>`, the tag in capitals: the type's short
 * name, else [REVISÃO] or [TESTE] for its kind of work, else its name (`followupTag`). Cut to the
 * 500 characters a title may have.
 */
export function followupTitle(
  type: Parameters<typeof followupTag>[0],
  main: { number: number; title: string },
): string {
  return `[${followupTag(type)}] ${main.number} - ${followupBaseTitle(main.title)}`.slice(
    0,
    TITLE_MAX,
  );
}

/**
 * Whether `followupTaskId` was there when the task was last reopened after a delivery, so that it
 * belongs to that earlier delivery. False for a task never delivered before, and for a follow-up
 * created by hand since the reopen. Leaving an aborted stage is no such reopen: dropped work was
 * not delivered.
 */
export async function servedEarlierDelivery(
  tx: Db | Tx,
  taskId: string,
  followupTaskId: string,
): Promise<boolean> {
  const [lastReopen] = await tx
    .select({ seq: events.seq })
    .from(events)
    .leftJoin(boardStages, eq(boardStages.id, sql`${events.payload} ->> 'fromStageId'`))
    .where(
      and(
        eq(events.entityId, taskId),
        eq(events.type, 'task.reopened'),
        // No stage: it was removed from the board since.
        sql`${boardStages.isAborted} is not true`,
      ),
    )
    .orderBy(desc(events.seq))
    .limit(1);
  if (!lastReopen) return false;
  // The order of the history, not the clock: both can happen in the same millisecond.
  const [olderThanReopen] = await tx
    .select({ id: events.id })
    .from(events)
    .where(and(eq(events.entityId, followupTaskId), lt(events.seq, lastReopen.seq)))
    .limit(1);
  return olderThanReopen !== undefined;
}

/**
 * On the delivery of a main task: starts a new round of its chain when its latest round's first
 * follow-up came from an earlier delivery (the task was reopened since). The new round has the same
 * steps, as the board's rule has them now when the task follows it (`stepsUnderRuleNow`,
 * chain-rule-follow.ts), every item still to be created; nothing else changes. Emits `task.chain_round_started`.
 * Does nothing for a follow-up task, a task without a chain or with its chain switched off
 * (chain-switch.ts), while the latest round's first step is still to be created (that one is
 * offered again instead), or when that step was created by hand before this delivery (owner,
 * 2026-12-11).
 */
export async function startRoundIfDue(
  tx: Tx,
  emit: Emit,
  task: { id: string; companyId: string; mainTaskId: string | null; isChainEnabled: boolean },
  now: Date,
  stepsUnderRuleNow: (steps: ChainStep[]) => Promise<ChainStep[]>,
): Promise<void> {
  if (task.mainTaskId !== null || !task.isChainEnabled) return;
  // Locked, like `followups.create` locks its item: two deliveries at once start one round.
  const items = await tx
    .select()
    .from(taskFollowups)
    .where(eq(taskFollowups.taskId, task.id))
    .orderBy(desc(taskFollowups.round), asc(taskFollowups.position))
    .for('update');
  const latestFirst = items[0];
  if (!latestFirst || latestFirst.createdTaskId === null) return;
  if (!(await servedEarlierDelivery(tx, task.id, latestFirst.createdTaskId))) return;

  const previousSteps = items
    .filter((item) => item.round === latestFirst.round)
    .map((item) => ({
      typeId: item.typeId,
      maxDurationMinutes: item.maxDurationMinutes,
      plannedTitle: item.plannedTitle,
      isOngoing: item.isOngoing,
    }));
  const steps = await stepsUnderRuleNow(previousSteps);
  // The rule was deleted since: there is no next step to offer.
  if (steps.length === 0) return;
  const round = latestFirst.round + 1;
  const added = await insertChainItems(tx, task, steps, now, round);
  emit({
    type: 'task.chain_round_started',
    entityType: 'task',
    entityId: task.id,
    payload: {
      round,
      items: added.map(({ plannedAssigneeId: _person, ...item }) => chainItemOfEvent(item)),
    },
  });
}

const offeredItem = {
  id: taskFollowups.id,
  plannedTitle: taskFollowups.plannedTitle,
  createdTaskId: taskFollowups.createdTaskId,
  typeName: taskTypes.name,
  shortName: taskTypes.shortName,
  workKind: taskTypes.workKind,
};

/** The first item of a main task's latest round. */
async function firstOfLatestRound(db: Db | Tx, mainId: string) {
  const [first] = await db
    .select(offeredItem)
    .from(taskFollowups)
    .innerJoin(taskTypes, eq(taskTypes.id, taskFollowups.typeId))
    .where(eq(taskFollowups.taskId, mainId))
    .orderBy(desc(taskFollowups.round), asc(taskFollowups.position))
    .limit(1);
  return first;
}

/** The item after a follow-up task's own item, in the same round. */
async function nextInOwnRound(db: Db | Tx, mainId: string, followupTaskId: string) {
  const [own] = await db
    .select({ round: taskFollowups.round, position: taskFollowups.position })
    .from(taskFollowups)
    .where(and(eq(taskFollowups.taskId, mainId), eq(taskFollowups.createdTaskId, followupTaskId)));
  if (!own) return undefined;
  const [next] = await db
    .select(offeredItem)
    .from(taskFollowups)
    .innerJoin(taskTypes, eq(taskTypes.id, taskFollowups.typeId))
    .where(
      and(
        eq(taskFollowups.taskId, mainId),
        eq(taskFollowups.round, own.round),
        gt(taskFollowups.position, own.position),
      ),
    )
    .orderBy(asc(taskFollowups.position))
    .limit(1);
  return next;
}

/**
 * The chain item that comes right after `task`, if it is still to be created: for a main task the
 * first follow-up of its latest round, for a follow-up task the next one in its own round (the
 * chain is sequential). Null when the task is in no chain, its main task's chain is switched off
 * (chain-switch.ts), it is the last step, or the next follow-up exists already.
 */
export async function nextFollowupAfter(
  db: Db | Tx,
  task: { id: string; number: number; title: string; mainTaskId: string | null },
): Promise<NextFollowupResponse | null> {
  const mainId = task.mainTaskId ?? task.id;
  if (!(await isChainEnabled(db, mainId))) return null;
  const next =
    task.mainTaskId === null
      ? await firstOfLatestRound(db, mainId)
      : await nextInOwnRound(db, mainId, task.id);
  if (!next || next.createdTaskId !== null) return null;

  let main = { number: task.number, title: task.title };
  if (mainId !== task.id) {
    const [row] = await db
      .select({ number: tasks.number, title: tasks.title })
      .from(tasks)
      .where(eq(tasks.id, mainId));
    if (!row) return null;
    main = row;
  }
  return {
    id: next.id,
    title:
      next.plannedTitle ??
      followupTitle(
        { name: next.typeName, shortName: next.shortName, workKind: next.workKind },
        main,
      ),
    typeName: next.typeName,
  };
}

/** Whether the main task's Tarefas encadeadas are on (owner, 2026-12-10; chain-switch.ts). */
async function isChainEnabled(db: Db | Tx, mainId: string): Promise<boolean> {
  const [main] = await db
    .select({ isChainEnabled: tasks.isChainEnabled })
    .from(tasks)
    .where(eq(tasks.id, mainId));
  return main?.isChainEnabled ?? false;
}
