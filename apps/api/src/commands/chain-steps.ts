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
//
// A task whose steps were changed here keeps its own: the board's rule no longer changes them
// (owner, 2026-12-11), as with the steps changed for a "Criar em outro quadro" rule. The rule's own
// steps again give the task back to it (chain-rule-follow.ts).
import { tasks, taskTypes, type Tx } from '@rr/db';
import { AppError, chainStepsBody, MAX_TASK_FOLLOWUPS } from '@rr/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { defineCommand } from './bus.js';
import { latestRoundOf, writePendingSteps } from './chain-pending-steps.js';
import type { PendingStep } from './chain-rule-merge.js';
import { chainRuleFor } from './chain-rules.js';
import { chainItemOfEvent, type ChainItemRow } from './chain.js';
import { assertMayAssign, lockVisibleTaskAndRules, numberInput } from './tasks.js';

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
    const main = await lockVisibleTaskAndRules(tx, actor, input.number);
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
    const wanted = withLimitsKept(input.steps, pending);
    const after = await writePendingSteps(tx, main, round.number, pending, wanted, {
      firstPosition,
      now: ctx.now,
    });
    // Only making a step Contínua is not changing which steps there are.
    const followsBoardChainRule = isSameTypes(pending, input.steps)
      ? main.followsBoardChainRule
      : await isStepsOfRule(tx, main, [...created, ...after]);
    await tx.update(tasks).set({ followsBoardChainRule }).where(eq(tasks.id, main.id));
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

/** Whether the pending steps already are of these types, in this order. */
function isSameTypes(pending: ChainItemRow[], wanted: WantedStep[]): boolean {
  if (pending.length !== wanted.length) return false;
  return pending.every(
    (item, index) => item.typeId.toUpperCase() === wanted[index]!.typeId.toUpperCase(),
  );
}

/** Whether the pending steps already are these, in this order, Contínua alike. */
function isSameSteps(pending: ChainItemRow[], wanted: WantedStep[]): boolean {
  return (
    isSameTypes(pending, wanted) &&
    pending.every((item, index) => item.isOngoing === wanted[index]!.isOngoing)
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

/** The steps sent, each kept one with its limit; a Contínua step has none. */
function withLimitsKept(wanted: WantedStep[], pending: ChainItemRow[]): PendingStep[] {
  const limitOf = new Map(
    pending.map((item) => [item.typeId.toUpperCase(), item.maxDurationMinutes]),
  );
  return wanted.map((step) => ({
    ...step,
    maxDurationMinutes: step.isOngoing ? null : (limitOf.get(step.typeId.toUpperCase()) ?? null),
  }));
}

/** Whether the round has the steps the board's rule gives the task's type, in its order. */
async function isStepsOfRule(
  tx: Tx,
  main: { boardId: string; typeId: string | null },
  round: ChainItemRow[],
): Promise<boolean> {
  const rule = (await chainRuleFor(tx, main.boardId, main.typeId)) ?? [];
  const created = new Set(
    round.filter((item) => item.createdTaskId !== null).map((item) => item.typeId.toUpperCase()),
  );
  const stillToCome = (typeIds: string[]) =>
    typeIds.map((typeId) => typeId.toUpperCase()).filter((typeId) => !created.has(typeId));
  const ofTask = stillToCome(round.map((item) => item.typeId));
  const ofRule = stillToCome(rule.map((step) => step.typeId));
  return ofTask.join() === ofRule.join();
}
