// Bringing a board's existing tasks in line with its Tarefas seguintes rules after they are saved
// (owner, 2026-12-11; chain-rule-follow.ts has what changes on one task). Saving a rule only notes
// the board in `board_chain_rule_updates`, in the same transaction; the worker then goes through its
// tasks (apps/worker/src/chain-rule-updates.ts), one short transaction each, so a board with
// thousands of them holds no locks and nobody waits for a save. A pass cut short, by a restart or
// an error, starts again: the tasks already in line are not written twice.
import { boardChainRuleUpdates, boardStages, taskFollowups, tasks, type Db, type Tx } from '@rr/db';
import { idInput, newId, type Actor } from '@rr/shared';
import { and, asc, desc, eq, exists, inArray, isNull, ne, or } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { holdChainRules } from './board-lock.js';
import { defineCommand } from './bus.js';
import { followChainRule, isOfEarlierDelivery, isPending } from './chain-rule-follow.js';
import { chainRulesOfBoard } from './chain-rule-history.js';
import { stepsUnderRule, type RoundStep } from './chain-rule-merge.js';

/** Notes that the board's rules were saved, for the worker to bring its tasks in line. */
export async function requestChainRuleUpdate(
  tx: Tx,
  board: { id: string; companyId: string },
  savedBy: Actor,
  now: Date,
): Promise<void> {
  const request = { requestId: newId(), requestedBy: savedBy.userId, requestedAt: now };
  await tx
    .insert(boardChainRuleUpdates)
    .values({ boardId: board.id, companyId: board.companyId, ...request })
    .onConflictDoUpdate({ target: boardChainRuleUpdates.boardId, set: request });
}

/**
 * Brings one task in line with its board's rule for its type, as the person who saved the rule.
 * Input: `{ taskId }`. A board that never had a rule for the type changes nothing. Emits
 * `task.chain_set` (`isRuleUpdate`); nothing when the task is already in line, keeps steps of its
 * own or is gone.
 */
export const updateTaskToChainRule = defineCommand({
  name: 'tasks.updateToChainRule',
  input: z.strictObject({ taskId: idInput }),
  async run(tx, ctx, input, io): Promise<{ changed: boolean }> {
    const isTask = and(eq(tasks.id, input.taskId), eq(tasks.companyId, ctx.actor.companyId));
    const [seen] = await tx.select({ boardId: tasks.boardId }).from(tasks).where(isTask);
    if (!seen) return { changed: false };
    await holdChainRules(tx, seen.boardId);
    const [main] = await tx.select().from(tasks).where(isTask).for('update');
    if (!main || main.typeId === null) return { changed: false };
    // Moved meanwhile: the move made it follow its new board's rule.
    if (main.boardId !== seen.boardId) return { changed: false };
    const rule = (await chainRulesOfBoard(tx, main.boardId)).get(main.typeId);
    if (!rule) return { changed: false };
    const changed = await followChainRule(tx, io.emit, main, rule, ctx.now, { isRuleUpdate: true });
    return { changed };
  },
});

/**
 * The board's tasks whose steps its rules would change now, oldest first. Reads the whole board in
 * two queries, so a pass opens a transaction only for these, and a save can say how many there are.
 */
export async function tasksOffTheirChainRule(db: Db | Tx, boardId: string): Promise<string[]> {
  const rules = await chainRulesOfBoard(db, boardId);
  if (rules.size === 0) return [];
  const followup = alias(tasks, 'followup_task');
  const followupStage = alias(boardStages, 'followup_stage');
  const hasOpenFollowup = exists(
    db
      .select({ id: followup.id })
      .from(followup)
      .innerJoin(followupStage, eq(followupStage.id, followup.stageId))
      .where(and(eq(followup.mainTaskId, tasks.id), ne(followupStage.timeBehaviour, 'done'))),
  );
  const mains = await db
    .select({ id: tasks.id, typeId: tasks.typeId, timeBehaviour: boardStages.timeBehaviour })
    .from(tasks)
    .innerJoin(boardStages, eq(boardStages.id, tasks.stageId))
    .where(
      and(
        eq(tasks.boardId, boardId),
        isNull(tasks.mainTaskId),
        eq(tasks.followsBoardChainRule, true),
        inArray(tasks.typeId, [...rules.keys()]),
        or(ne(boardStages.timeBehaviour, 'done'), hasOpenFollowup),
      ),
    )
    .orderBy(asc(tasks.number));
  const rounds = await latestRounds(db, boardId);

  const taskIds: string[] = [];
  for (const main of mains) {
    const round = rounds.get(main.id) ?? [];
    if (isPending(round, stepsUnderRule(round, rules.get(main.typeId!)!))) continue;
    const isRunning = round.some((step) => step.isTaskOpen);
    if (!isRunning && main.timeBehaviour === 'done') continue;
    if (!isRunning && (await isOfEarlierDelivery(db, main.id, round))) continue;
    taskIds.push(main.id);
  }
  return taskIds;
}

type RoundStepWithState = RoundStep & { isTaskOpen: boolean };

/** The latest round of each main task on the board, its steps in order. */
async function latestRounds(
  db: Db | Tx,
  boardId: string,
): Promise<Map<string, RoundStepWithState[]>> {
  const main = alias(tasks, 'main_task');
  const items = await db
    .select({ item: taskFollowups, timeBehaviour: boardStages.timeBehaviour })
    .from(taskFollowups)
    .innerJoin(main, eq(main.id, taskFollowups.taskId))
    .leftJoin(tasks, eq(tasks.id, taskFollowups.createdTaskId))
    .leftJoin(boardStages, eq(boardStages.id, tasks.stageId))
    .where(eq(main.boardId, boardId))
    .orderBy(asc(taskFollowups.taskId), desc(taskFollowups.round), asc(taskFollowups.position));
  const latestRoundOf = new Map<string, number>();
  const rounds = new Map<string, RoundStepWithState[]>();
  for (const { item, timeBehaviour } of items) {
    if (!latestRoundOf.has(item.taskId)) latestRoundOf.set(item.taskId, item.round);
    if (item.round !== latestRoundOf.get(item.taskId)) continue;
    const isTaskOpen = timeBehaviour !== null && timeBehaviour !== 'done';
    rounds.set(item.taskId, [...(rounds.get(item.taskId) ?? []), { ...item, isTaskOpen }]);
  }
  return rounds;
}
