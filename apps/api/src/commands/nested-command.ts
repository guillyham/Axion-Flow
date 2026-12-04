// Runs one command inside another command's transaction, in a savepoint (plan 2026-12-03,
// batch 1). A personal automation's actions are the app's own commands (tasks.move, tags,
// comments…), so they keep every check and write the same events; the savepoint lets one refused
// action be undone alone while the others stand.
import type { Tx } from '@rr/db';
import type { CommandContext, CommandDef, Emit } from './bus.js';

type PendingEvent = Parameters<Emit>[0];

/**
 * Parses `rawInput` and runs `def` in a savepoint of `tx`. Returns the events it emitted, which the
 * caller passes on to its own `emit` (the outer command writes them with the rest). If it throws,
 * its writes are rolled back to the savepoint and the error is rethrown; its events are dropped.
 *
 * Guards: none are registered yet (spec §7's guard rules are not built), so `io.guard` allows
 * everything, as `executeCommand` does without a registry. When guard rules arrive, pass the
 * registry through here.
 */
export async function runNestedCommand<I, O>(
  tx: Tx,
  ctx: CommandContext,
  def: CommandDef<I, O>,
  rawInput: unknown,
): Promise<PendingEvent[]> {
  return (await runNestedCommandForResult(tx, ctx, def, rawInput)).events;
}

/** `runNestedCommand`, also returning what the command returned (the task a board rule made). */
export async function runNestedCommandForResult<I, O>(
  tx: Tx,
  ctx: CommandContext,
  def: CommandDef<I, O>,
  rawInput: unknown,
): Promise<{ result: O; events: PendingEvent[] }> {
  const input = await def.input.parseAsync(rawInput);
  return tx.transaction(async (savepoint) => {
    const emitted: PendingEvent[] = [];
    const result = await def.run(savepoint, ctx, input, {
      emit: (event) => emitted.push(event),
      guard: async () => {},
    });
    return { result, events: emitted };
  });
}
