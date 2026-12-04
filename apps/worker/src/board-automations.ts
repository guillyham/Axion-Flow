// Board automations "Criar em outro quadro", after commit (docs/design/automations/
// cross-board-chain.md): the worker reads each event in which a task enters a column (moved into
// it, or created in it), finds the board's switched-on rules for that column, and runs each one as
// the person who last saved it (`boardAutomations.apply`), caused by that event.
//
// Unlike personal rules, board rules may react to events another rule wrote: that is what lets the
// task a rule created follow its new board's rules. The apply command stops a rule that would run
// for an event it caused itself, directly or through other rules, and any chain past 3 rules
// (§6). Only people's actions start rules (a rule's events are its saver's); the system, tokens and
// the importer never do. A saver who left the company or became a bot leaves the rule idle.
import { applyBoardAutomation } from '@rr/api/src/commands/board-automation-apply.js';
import { executeCommand } from '@rr/api/src/commands/bus.js';
import { userActor } from '@rr/api/src/commands/users.js';
import { boardAutomations, users, type Db } from '@rr/db';
import type { EventPayload, StoredEvent } from '@rr/shared';
import { and, asc, eq } from 'drizzle-orm';
import type { EventHandler } from './outbox.js';

/** The task and the column it entered, or null for an event where no task enters one. */
function enteredColumn(event: StoredEvent): { taskId: string; stageId: string } | null {
  if (event.type === 'task.created') {
    const { after } = event.payload as EventPayload<'task.created'>;
    return { taskId: event.entityId, stageId: after.stageId };
  }
  if (event.type === 'task.moved') {
    const { fromStageId, toStageId } = event.payload as EventPayload<'task.moved'>;
    if (fromStageId === toStageId) return null;
    return { taskId: event.entityId, stageId: toStageId };
  }
  return null;
}

/** The person a rule acts as, while they are an active person of the company. */
async function activeSaver(db: Db, companyId: string, userId: string) {
  const [saver] = await db
    .select({ id: users.id, companyId: users.companyId, role: users.role })
    .from(users)
    .where(
      and(
        eq(users.id, userId),
        eq(users.companyId, companyId),
        eq(users.isActive, true),
        eq(users.isBot, false),
      ),
    );
  return saver ?? null;
}

export function createBoardAutomationHandler(deps: { db: Db; now?: () => Date }): EventHandler {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());
  return {
    name: 'board-automations',
    async handle(event) {
      if (event.actorType !== 'user') return;
      const entered = enteredColumn(event);
      if (entered === null) return;
      const rules = await db
        .select({ id: boardAutomations.id, savedBy: boardAutomations.savedBy })
        .from(boardAutomations)
        .where(
          and(
            eq(boardAutomations.companyId, event.companyId),
            eq(boardAutomations.triggerStageId, entered.stageId),
            eq(boardAutomations.isEnabled, true),
          ),
        )
        .orderBy(asc(boardAutomations.createdAt), asc(boardAutomations.id));
      // Oldest rules first, as the list shows them; each run is its own transaction.
      for (const rule of rules) {
        const saver = await activeSaver(db, event.companyId, rule.savedBy);
        if (saver === null) continue;
        await executeCommand(
          db,
          { actor: userActor(saver), now: now(), causationId: event.id, automationId: rule.id },
          applyBoardAutomation,
          { automationId: rule.id, taskId: entered.taskId, triggerEventId: event.id },
        );
      }
    },
  };
}
