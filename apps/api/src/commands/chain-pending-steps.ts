// The round of a main task's chain being worked and its steps still to be created: reading them
// locked, and writing new ones. Shared by the steps a person changes on one task (chain-steps.ts)
// and those its board's rule gives (chain-rule-follow.ts). Steps created already are a record: they
// keep their place, first, since a round is created in order (followups.ts).
import { taskFollowups, type Tx } from '@rr/db';
import { newId } from '@rr/shared';
import { asc, desc, eq, inArray } from 'drizzle-orm';
import type { PendingStep } from './chain-rule-merge.js';
import type { ChainItemRow } from './chain.js';

/** Positions are moved out of the way here first, so no two steps ever share one meanwhile. */
const PARKED_POSITION_OFFSET = 1000;

/** The main task's latest round and its items in order, locked as creating a follow-up locks them. */
export async function latestRoundOf(tx: Tx, mainId: string) {
  const items = await tx
    .select()
    .from(taskFollowups)
    .where(eq(taskFollowups.taskId, mainId))
    .orderBy(desc(taskFollowups.round), asc(taskFollowups.position))
    .for('update');
  const number = items[0]?.round ?? 1;
  return { number, items: items.filter((item) => item.round === number) };
}

/**
 * Replaces the pending steps with the wanted ones: removed steps are deleted, kept ones move to
 * their new place (keeping their title and person), new ones are added. Returns the new pending items, in
 * order.
 */
export async function writePendingSteps(
  tx: Tx,
  main: { id: string; companyId: string },
  round: number,
  pending: ChainItemRow[],
  wanted: readonly PendingStep[],
  options: { firstPosition: number; now: Date },
): Promise<ChainItemRow[]> {
  const pendingByType = new Map(pending.map((item) => [item.typeId.toUpperCase(), item]));
  const keptIds = new Set(
    wanted.flatMap((step) => pendingByType.get(step.typeId.toUpperCase())?.id ?? []),
  );
  const removedIds = pending.filter((item) => !keptIds.has(item.id)).map((item) => item.id);
  if (removedIds.length > 0) {
    await tx.delete(taskFollowups).where(inArray(taskFollowups.id, removedIds));
  }
  for (const item of pending.filter((each) => keptIds.has(each.id))) {
    await tx
      .update(taskFollowups)
      .set({ position: item.position + PARKED_POSITION_OFFSET })
      .where(eq(taskFollowups.id, item.id));
  }

  const result: ChainItemRow[] = [];
  for (const [index, step] of wanted.entries()) {
    const position = options.firstPosition + index;
    const kept = pendingByType.get(step.typeId.toUpperCase());
    if (kept) {
      const { isOngoing, maxDurationMinutes } = step;
      const changes = { position, isOngoing, maxDurationMinutes };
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
      maxDurationMinutes: step.maxDurationMinutes,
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
