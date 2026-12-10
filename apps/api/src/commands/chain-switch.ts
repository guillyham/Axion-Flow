// Tarefas encadeadas on or off, per task (owner, 2026-12-10: "a toggle to enable or disable the
// generation of the nested tasks in 1 command, default is on, when off = doesn't create the chain
// tasks"). The switch is the main task's: off, delivering it or its follow-ups offers no next step
// (chain.ts `nextFollowupAfter`), a delivery after a reopen starts no new round, and a "Criar em
// outro quadro" rule creates nothing from it (board-automation-apply.ts). Nothing else changes:
// the steps stay as they were, so turning it on again loses nothing.
import { tasks } from '@rr/db';
import { AppError, chainEnabledBody } from '@rr/shared';
import { eq } from 'drizzle-orm';
import { defineCommand } from './bus.js';
import { lockVisibleTask, numberInput } from './tasks.js';

/**
 * Turns the main task's chain on or off. Input: `{ number, isEnabled }`. For whoever may edit the
 * task (as its Estimativa); a hidden task → `not_found`, a follower or guest → `forbidden`. A
 * follow-up task → `conflict` (409): the chain is its main task's. Emits
 * `task.chain_enabled_set`; nothing when the switch already is so.
 */
export const setChainEnabled = defineCommand({
  name: 'tasks.setChainEnabled',
  input: chainEnabledBody.extend({ number: numberInput }),
  async run(tx, ctx, input, io): Promise<{ changed: boolean }> {
    const main = await lockVisibleTask(tx, ctx.actor, input.number);
    if (main.mainTaskId !== null) {
      throw new AppError('conflict', 409, undefined, "The chain is its main task's");
    }
    if (main.isChainEnabled === input.isEnabled) return { changed: false };

    await tx
      .update(tasks)
      .set({ isChainEnabled: input.isEnabled, updatedAt: ctx.now })
      .where(eq(tasks.id, main.id));
    io.emit({
      type: 'task.chain_enabled_set',
      entityType: 'task',
      entityId: main.id,
      payload: { isEnabled: input.isEnabled },
    });
    return { changed: true };
  },
});
