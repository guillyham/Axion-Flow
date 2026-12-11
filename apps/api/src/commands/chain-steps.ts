// Changing one task's own chain in Tarefas encadeadas (owner, 2026-12-10: "a per task option, set a
// stage ongoing and remove/add stage"). The task screen sends the steps of the main task's latest
// round still to be created, in order: a step left out is removed, a new type is added, the order
// is the order sent, and each step says whether it is Contínua. The task type and the board's
// chain rule stay as they are, and so does every step already created: those are a record and
// stay first, since a round is created in order (followups.ts).
//
// A step kept keeps what was planned for it (its title, its maximum duration, its person). A
// Contínua step's task is created as Contínua, with no estimate, so the step has no maximum
// duration. Any type of the company may be added, as a board's chain rule may name any type
// (chain-rules.ts), not only those the new-task form offers.
import { taskFollowups, taskTypes, type Tx } from '@rr/db';
import { AppError, chainStepsBody, MAX_TASK_FOLLOWUPS, newId } from '@rr/shared';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { defineCommand } from './bus.js';
import { chainItemOfEvent, type ChainItemRow } from './chain.js';
import { assertMayAssign, lockVisibleTask, numberInput } from './tasks.js';

/** Positions are moved out of the way here first, so no two steps ever share one meanwhile. */
const PARKED_POSITION_OFFSET = 1000;

type WantedStep = { typeId: string; isOngoing: boolean };

/**
 * Sets the steps still to be created of the main task's latest round (round 1 on a task without a
 * chain). Input: `{ number, steps: { typeId, isOngoing }[] }`. For whoever may edit the task (as
 * its Estimativa); a hidden task → `not_found`, a follower or guest → `forbidden`. A follow-up
 * task → `conflict` (409): the chain is its main task's. A type of another company, or one the
 * round already created → `invalid_followup` (422); more steps than a chain may have →
 * `validation` (400); removing a step planned for somebody beyond Atribuir tarefas' reach →
 * `forbidden` (403). Emits `task.chain_set` with the round's items before and after; nothing when
 * they are the same.
 */
export const setChainSteps = defineCommand({
  name: 'tasks.setChainSteps',
  input: chainStepsBody.extend({ number: numberInput }),
  async run(tx, ctx, input, io): Promise<{ changed: boolean }> {
    const { actor } = ctx;
    const main = await lockVisibleTask(tx, actor, input.number);
    if (main.mainTaskId !== null) {
      throw new AppError('conflict', 409, undefined, "The chain is its main task's");
    }
    await assertTypesOfCompany(tx, actor.companyId, input.steps);

    const round = await latestRoundOf(tx, main.id);
    const created = round.items.filter((item) => item.createdTaskId !== null);
    const pending = round.items.filter((item) => item.createdTaskId === null);
    const createdTypes = new Set(created.map((item) => item.typeId.toUpperCase()));
    if (input.steps.some((step) => createdTypes.has(step.typeId.toUpperCase()))) {
      throw new AppError('invalid_followup', 422);
    }
    if (created.length + input.steps.length > MAX_TASK_FOLLOWUPS) {
      throw new AppError('validation', 400, undefined, 'Too many steps in one chain');
    }
    if (isSameSteps(pending, input.steps)) return { changed: false };
    // Removing a step takes off the person planned for it, as clearing their name would (Atribuir).
    await assertMayAssign(tx, actor, peoplePlannedIn(stepsLeftOut(pending, input.steps)));

    const firstPosition = Math.max(-1, ...created.map((item) => item.position)) + 1;
    const after = await writePendingSteps(tx, main, round.number, pending, input.steps, {
      firstPosition,
      now: ctx.now,
    });
    io.emit({
      type: 'task.chain_set',
      entityType: 'task',
      entityId: main.id,
      payload: {
        before: round.items.map(chainItemOfEvent),
        after: [...created, ...after].map(chainItemOfEvent),
        round: round.number,
      },
    });
    return { changed: true };
  },
});

/** Every type sent must be one of the company's. */
async function assertTypesOfCompany(tx: Tx, companyId: string, steps: WantedStep[]) {
  if (steps.length === 0) return;
  const found = await tx
    .select({ id: taskTypes.id })
    .from(taskTypes)
    .where(
      and(
        eq(taskTypes.companyId, companyId),
        inArray(
          taskTypes.id,
          steps.map((step) => step.typeId),
        ),
      ),
    );
  if (found.length !== steps.length) throw new AppError('invalid_followup', 422);
}

/** The main task's latest round and its items in order, locked as creating a follow-up locks them. */
async function latestRoundOf(tx: Tx, mainId: string) {
  const items = await tx
    .select()
    .from(taskFollowups)
    .where(eq(taskFollowups.taskId, mainId))
    .orderBy(desc(taskFollowups.round), asc(taskFollowups.position))
    .for('update');
  const number = items[0]?.round ?? 1;
  return { number, items: items.filter((item) => item.round === number) };
}

/** Whether the pending steps already are these, in this order, Contínua alike. */
function isSameSteps(pending: ChainItemRow[], wanted: WantedStep[]): boolean {
  if (pending.length !== wanted.length) return false;
  return pending.every(
    (item, index) =>
      item.typeId.toUpperCase() === wanted[index]!.typeId.toUpperCase() &&
      item.isOngoing === wanted[index]!.isOngoing,
  );
}

/** The pending steps that are not among the wanted ones: saving removes them. */
function stepsLeftOut(pending: ChainItemRow[], wanted: WantedStep[]): ChainItemRow[] {
  const wantedTypes = new Set(wanted.map((step) => step.typeId.toUpperCase()));
  return pending.filter((item) => !wantedTypes.has(item.typeId.toUpperCase()));
}

/** The people planned for these steps. */
function peoplePlannedIn(steps: ChainItemRow[]): string[] {
  return steps.flatMap((step) => step.plannedAssigneeId ?? []);
}

/**
 * Replaces the pending steps with the wanted ones: removed steps are deleted, kept ones move to
 * their new place (keeping their plan), new ones are added. Returns the new pending items, in
 * order.
 */
async function writePendingSteps(
  tx: Tx,
  main: { id: string; companyId: string },
  round: number,
  pending: ChainItemRow[],
  wanted: WantedStep[],
  options: { firstPosition: number; now: Date },
): Promise<ChainItemRow[]> {
  const pendingByType = new Map(pending.map((item) => [item.typeId.toUpperCase(), item]));
  const removedIds = new Set(stepsLeftOut(pending, wanted).map((item) => item.id));
  if (removedIds.size > 0) {
    await tx.delete(taskFollowups).where(inArray(taskFollowups.id, [...removedIds]));
  }
  for (const item of pending.filter((each) => !removedIds.has(each.id))) {
    await tx
      .update(taskFollowups)
      .set({ position: item.position + PARKED_POSITION_OFFSET })
      .where(eq(taskFollowups.id, item.id));
  }

  const result: ChainItemRow[] = [];
  for (const [index, step] of wanted.entries()) {
    const position = options.firstPosition + index;
    const kept = pendingByType.get(step.typeId.toUpperCase());
    const maxDurationMinutes = step.isOngoing ? null : (kept?.maxDurationMinutes ?? null);
    if (kept) {
      const changes = { position, isOngoing: step.isOngoing, maxDurationMinutes };
      await tx.update(taskFollowups).set(changes).where(eq(taskFollowups.id, kept.id));
      result.push({ ...kept, ...changes });
      continue;
    }
    const added: ChainItemRow = {
      id: newId(),
      companyId: main.companyId,
      taskId: main.id,
      round,
      position,
      typeId: step.typeId,
      maxDurationMinutes,
      plannedTitle: null,
      plannedAssigneeId: null,
      isOngoing: step.isOngoing,
      createdTaskId: null,
      createdAt: options.now,
    };
    await tx.insert(taskFollowups).values(added);
    result.push(added);
  }
  return result;
}
