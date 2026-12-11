// The command bus: the only way a domain table changes.
//
// A command validates its input, changes rows and emits events; `executeCommand` writes those
// events to the `events` table (the outbox) in the same transaction, so a change and its history
// commit together or not at all.
//
// Rules for commands:
// - A command that changes an existing entity locks it first (`SELECT … FOR UPDATE`, in Drizzle
//   `.for('update')`). Two changes to one entity then run one after the other, and their events
//   get `seq` values in that same order.
// - Every check-then-write is protected: the row checked is locked until commit, or a unique key
//   refuses the second write (and the rerun below turns that into the right answer).
// - Nothing outside the database happens inside a command: no network, no files, no clock but
//   `ctx.now`. A rolled-back command has then left nothing behind, and a rerun is always safe.
//   Files are written before (the upload route) or removed after commit (the worker).
// - Use `ctx.now` for every timestamp, never `new Date()`.
// - A command with a `guardPoint` calls `io.guard(subject)` once the subject is fully known.
//
// Lock order (spec §28). Every command takes its locks in this order, skipping what it does not
// need, so two commands never wait for each other in a circle:
//   1. board              (boards.*, chain rules: update; task creation, and a task that follows
//                         its board's chain rule: share)
//   2. stage              (the stage a task goes into, or the stage being changed)
//   3. task               (the task the command is about), then its main task (shared), then
//                         other tasks it changes (a delete cutting links)
//   4. chain item         (task_followups)
//   5. comment, attachment
//   6. company number counter (task creation)
//   7. tags, teams, users, notifications and other rows not under a task
// `followups.create` starts at 4 with the item it was asked for, then takes 1, 2 and 6, which is
// safe because nothing holds a board or stage while waiting for a chain item. Where two commands
// can still meet in opposite order (two related tasks deleted at once), PostgreSQL breaks the deadlock
// and the loser is run again.
//
// Isolation: READ COMMITTED, set on every command transaction. A read after taking a lock then
// sees what the previous holder of that lock committed; under REPEATABLE READ it
// would see the snapshot from the transaction's first read, older than the lock, and decide on
// stale rows (an assignee list, a comment count). Nothing here relies on REPEATABLE READ's gap
// locks: a missing row that must stay missing is guarded by a parent row lock or a unique key.
import { events, type Db, type Tx } from '@rr/db';
import {
  AppError,
  eventPayloads,
  isEventType,
  newId,
  type Actor,
  type EventType,
} from '@rr/shared';
import type { ZodType } from 'zod';
import type { GuardFlag, GuardRegistry } from './guards.js';
import { isLostRace } from './lost-race.js';

export type CommandContext = {
  actor: Actor;
  /** The moment of the command: `occurred_at` of its events and every timestamp it writes. */
  now: Date;
  /** The id of the event that caused this command (a rule reacting to it), if any. */
  causationId?: string;
  /**
   * The personal automation running this command, if any. Its events carry it
   * (`events.automation_id`), and rules never react to such events, so rules cannot loop.
   */
  automationId?: string;
};

/**
 * Queues an event; it is validated and written when `run` returns. `payload` must match
 * `eventPayloads[type]` from `@rr/shared` (see the rules at the top of that file).
 */
export type Emit = (e: {
  type: EventType;
  entityType: string;
  entityId: string;
  payload: unknown;
}) => void;

export type CommandIO = {
  emit: Emit;
  /**
   * Runs the guards registered at the command's `guardPoint` on `subject`. Flags are collected
   * and returned by `executeCommand`; a block throws `AppError('blocked', 422, { ruleId, message })`.
   */
  guard(subject: unknown): Promise<void>;
};

export interface CommandDef<I, O> {
  /** For logs and error messages, e.g. `tasks.move`. */
  name: string;
  input: ZodType<I>;
  /** Where guard rules attach, e.g. `task.create`. Set it only if `run` calls `io.guard`. */
  guardPoint?: string;
  /**
   * The command calls `io.guard` only on some runs: play (`time.start`) guards the stage moves
   * it makes, and a play that moves nothing has nothing to guard.
   */
  guardsOnlySometimes?: boolean;
  run(tx: Tx, ctx: CommandContext, input: I, io: CommandIO): Promise<O>;
}

/** Declares a command with `I` and `O` inferred from `input` and `run`. */
export function defineCommand<I, O>(def: CommandDef<I, O>): CommandDef<I, O> {
  return def;
}

type PendingEvent = Parameters<Emit>[0];

/** How many times a command that lost a race (`isLostRace`) is run again. */
const RETRIES = 3;

/** Events written per INSERT statement (11 parameters each, under PostgreSQL's 65 535). */
const EVENTS_PER_INSERT = 1000;

/** See "Isolation" at the top of this file. */
const TRANSACTION_CONFIG = { isolationLevel: 'read committed' } as const;

/**
 * Runs a command in one transaction: parse `rawInput`, `def.run`, then validate and insert the
 * emitted events (in emit order). Anything thrown rolls everything back, events included, and is
 * rethrown as is. A command that lost a race to another transaction (a deadlock, or a unique key
 * somebody else filled first) is already rolled back and is run again from the start, on fresh
 * data, up to three more times.
 *
 * Throws `AppError('validation', 400, { issues: { path, message }[] })` for bad input,
 * `AppError('blocked', 422, { ruleId, message })` when a guard blocks, and a plain `Error`
 * (a bug in the command) for an event that does not match the catalogue.
 * Without `guards`, `io.guard` allows everything.
 */
export async function executeCommand<I, O>(
  db: Db,
  ctx: CommandContext,
  def: CommandDef<I, O>,
  rawInput: unknown,
  guards?: GuardRegistry,
): Promise<{ result: O; flags: GuardFlag[] }> {
  // Parsed before the transaction opens, so bad input never takes a connection.
  const parsed = await def.input.safeParseAsync(rawInput);
  if (!parsed.success) {
    throw new AppError(
      'validation',
      400,
      {
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.map(String).join('.'),
          message: issue.message,
        })),
      },
      `Invalid input for ${def.name}`,
    );
  }
  const input = parsed.data;

  for (let attempt = 0; ; attempt++) {
    try {
      return await runInTransaction(db, ctx, def, input, guards);
    } catch (error) {
      if (attempt >= RETRIES || !isLostRace(error)) throw error;
    }
  }
}

/** One attempt of `executeCommand`, on input already parsed. */
async function runInTransaction<I, O>(
  db: Db,
  ctx: CommandContext,
  def: CommandDef<I, O>,
  input: I,
  guards: GuardRegistry | undefined,
): Promise<{ result: O; flags: GuardFlag[] }> {
  return db.transaction(async (tx) => {
    const pending: PendingEvent[] = [];
    const flags: GuardFlag[] = [];
    let finished = false;
    let guardCalled = false;
    let blocked: AppError | undefined;

    const io: CommandIO = {
      emit(event) {
        if (finished) {
          throw new Error(`Command ${def.name} already finished; "${event.type}" was not written`);
        }
        pending.push(event);
      },
      async guard(subject) {
        if (def.guardPoint === undefined) {
          throw new Error(`Command ${def.name} called io.guard but has no guardPoint`);
        }
        guardCalled = true;
        if (!guards) return;
        for (const outcome of await guards.evaluate(def.guardPoint, tx, ctx, subject)) {
          if (outcome.kind === 'allow') continue;
          const { ruleId, message } = outcome;
          if (outcome.kind === 'flag') {
            flags.push({ ruleId, message });
          } else {
            blocked ??= new AppError('blocked', 422, { ruleId, message }, message);
          }
        }
        if (blocked) throw blocked;
      },
    };

    const result = await def.run(tx, ctx, input, io);
    finished = true;

    // Thrown again here in case `run` caught it: a block is never the command's to overrule.
    if (blocked) throw blocked;
    if (def.guardPoint !== undefined && !def.guardsOnlySometimes && !guardCalled) {
      throw new Error(
        `Command ${def.name} has guard point "${def.guardPoint}" but never called io.guard`,
      );
    }

    // A few hundred rows per INSERT: one statement for all would go over PostgreSQL's 65 535
    // parameters past ~5 950 events (pnpm time:reimport replaces long-lived tasks whole).
    for (let start = 0; start < pending.length; start += EVENTS_PER_INSERT) {
      await tx.insert(events).values(
        pending.slice(start, start + EVENTS_PER_INSERT).map((event) => ({
          id: newId(),
          companyId: ctx.actor.companyId,
          type: event.type,
          entityType: event.entityType,
          entityId: event.entityId,
          actorType: ctx.actor.kind,
          actorId: ctx.actor.id,
          causationId: ctx.causationId ?? null,
          automationId: ctx.automationId ?? null,
          payload: checkedPayload(def.name, event),
          occurredAt: ctx.now,
        })),
      );
    }

    return { result, flags };
  }, TRANSACTION_CONFIG);
}

function checkedPayload(commandName: string, event: PendingEvent): unknown {
  if (!isEventType(event.type)) {
    throw new Error(`Command ${commandName} emitted unknown event type "${String(event.type)}"`);
  }
  const parsed = eventPayloads[event.type].safeParse(event.payload);
  if (!parsed.success) {
    const problems = parsed.error.issues
      .map((issue) => `${issue.path.map(String).join('.') || '(payload)'}: ${issue.message}`)
      .join('; ');
    throw new Error(
      `Command ${commandName} emitted "${event.type}" with an invalid payload: ${problems}`,
    );
  }
  return parsed.data;
}
