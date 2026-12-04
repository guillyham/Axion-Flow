import type { Tx } from '@rr/db';
import type { CommandContext } from './bus.js';

/** What one guard says about the change a command is about to make. */
export type GuardOutcome =
  { kind: 'allow' } | { kind: 'flag' | 'block'; ruleId: string; message: string };

/** A warning from a guard that let the change through. `message` is shown to the user. */
export type GuardFlag = { ruleId: string; message: string };

/**
 * A guard runs inside the command's transaction, before commit: it must be fast, only read
 * (through `tx`, so it sees what the command has written so far) and never call anything external.
 * `subject` is whatever the command passes to `io.guard` at that point (for `task.create`,
 * the whole new task).
 */
export type GuardFn = (tx: Tx, ctx: CommandContext, subject: unknown) => Promise<GuardOutcome>;

/**
 * The guards to run at each guard point (`task.create`, `task.move`, …). The automation engine
 * registers one function per point that evaluates the stored board and company rules.
 */
export class GuardRegistry {
  readonly #guards = new Map<string, GuardFn[]>();

  register(point: string, fn: GuardFn): void {
    const guards = this.#guards.get(point);
    if (guards) guards.push(fn);
    else this.#guards.set(point, [fn]);
  }

  /**
   * Runs every guard registered at `point`, one after the other in registration order, and
   * returns all their outcomes in that order. A guard that throws aborts the command.
   */
  async evaluate(
    point: string,
    tx: Tx,
    ctx: CommandContext,
    subject: unknown,
  ): Promise<GuardOutcome[]> {
    const outcomes: GuardOutcome[] = [];
    for (const guard of this.#guards.get(point) ?? []) {
      outcomes.push(await guard(tx, ctx, subject));
    }
    return outcomes;
  }
}
