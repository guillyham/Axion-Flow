// Motivos de justificativa: people with `lists.justification_reasons` create, rename, archive,
// restore and order the reasons everyone picks from in Eu › Ajustar › Justificar o dia. A reason is
// never deleted (spec §24): archived, it is no longer offered. A saved justification keeps its own
// copy of the text (commands/time-justifications.ts), so nothing here touches the days already
// justified.
import { isDuplicateEntryError, justificationReasons, type Tx } from '@rr/db';
import {
  AppError,
  createJustificationReasonBody,
  idInput,
  justificationReasonOrderBody,
  newId,
  updateJustificationReasonBody,
} from '@rr/shared';
import { and, asc, eq, max } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from './bus.js';
import { changedFields } from './changes.js';
import { assertCan } from './permissions.js';

export type JustificationReasonRow = typeof justificationReasons.$inferSelect;

const NAME_TAKEN = 'A justification reason with this name already exists';
const ORDER_IS_STALE = 'The order must hold exactly the active justification reasons';

/** Runs a write that may hit the unique reason name, turning that into a `conflict`. */
async function withUniqueName(write: () => Promise<unknown>): Promise<void> {
  try {
    await write();
  } catch (error) {
    if (isDuplicateEntryError(error)) throw new AppError('conflict', 409, undefined, NAME_TAKEN);
    throw error;
  }
}

const activeReasonsOf = (companyId: string) =>
  and(eq(justificationReasons.companyId, companyId), eq(justificationReasons.isArchived, false));

/** The place after the company's last active reason. */
async function endOfList(tx: Tx, companyId: string): Promise<number> {
  const [last] = await tx
    .select({ position: max(justificationReasons.position) })
    .from(justificationReasons)
    .where(activeReasonsOf(companyId));
  return (last?.position ?? 0) + 1;
}

/**
 * Creates a reason at the end of the list. Input: `{ name }`. A name the company already has,
 * archived or not, ignoring accents and capitals → `conflict`. Emits
 * `justification_reason.created`.
 */
export const createJustificationReason = defineCommand({
  name: 'justificationReasons.create',
  input: createJustificationReasonBody,
  async run(tx, ctx, input, io) {
    await assertCan(tx, ctx.actor, 'lists.justification_reasons');
    const fields = {
      name: input.name,
      position: await endOfList(tx, ctx.actor.companyId),
      isArchived: false,
    };
    const reason: JustificationReasonRow = {
      id: newId(),
      companyId: ctx.actor.companyId,
      ...fields,
      createdAt: ctx.now,
      updatedAt: ctx.now,
    };
    await withUniqueName(() => tx.insert(justificationReasons).values(reason));
    io.emit({
      type: 'justification_reason.created',
      entityType: 'justification_reason',
      entityId: reason.id,
      payload: { after: fields },
    });
    return reason;
  },
});

/**
 * Renames, archives or restores a reason; a restored one goes to the end of the list. Input:
 * `{ id, changes: { name?, isArchived? } }`. A reason of another company or none → `not_found`; a
 * name another reason has → `conflict`. Emits `justification_reason.updated` with only what
 * changed; nothing changed emits nothing.
 */
export const updateJustificationReason = defineCommand({
  name: 'justificationReasons.update',
  input: z.strictObject({ id: idInput, changes: updateJustificationReasonBody }),
  async run(tx, ctx, input, io) {
    await assertCan(tx, ctx.actor, 'lists.justification_reasons');
    const { companyId } = ctx.actor;
    const [reason] = await tx
      .select()
      .from(justificationReasons)
      .where(
        and(eq(justificationReasons.id, input.id), eq(justificationReasons.companyId, companyId)),
      )
      .for('update');
    if (!reason) throw new AppError('not_found', 404);

    const isRestored = reason.isArchived && input.changes.isArchived === false;
    const position = isRestored ? await endOfList(tx, companyId) : reason.position;
    const { before, after, changed } = changedFields(reason, { ...input.changes, position });
    if (!changed) return reason;

    await withUniqueName(() =>
      tx
        .update(justificationReasons)
        .set({ ...after, updatedAt: ctx.now })
        .where(eq(justificationReasons.id, reason.id)),
    );
    io.emit({
      type: 'justification_reason.updated',
      entityType: 'justification_reason',
      entityId: reason.id,
      payload: { before, after },
    });
    return { ...reason, ...after, updatedAt: ctx.now };
  },
});

/**
 * Puts the active reasons in a new order. Input: `{ reasonIds }`, every active reason once, the
 * first one offered first. Any other set of ids → `conflict`: the list changed since the person
 * saw it, so their order may no longer be what they meant. Emits `justification_reason.updated`
 * for each reason whose place changed.
 */
export const orderJustificationReasons = defineCommand({
  name: 'justificationReasons.reorder',
  input: justificationReasonOrderBody,
  async run(tx, ctx, input, io) {
    await assertCan(tx, ctx.actor, 'lists.justification_reasons');
    const active = await tx
      .select()
      .from(justificationReasons)
      .where(activeReasonsOf(ctx.actor.companyId))
      .orderBy(asc(justificationReasons.id))
      .for('update');
    const reasonById = new Map(active.map((reason) => [reason.id, reason]));
    const ordered = input.reasonIds.flatMap((id) => reasonById.get(id) ?? []);
    const isWholeList =
      ordered.length === input.reasonIds.length && ordered.length === active.length;
    if (!isWholeList) throw new AppError('conflict', 409, undefined, ORDER_IS_STALE);

    const result: JustificationReasonRow[] = [];
    for (const [index, reason] of ordered.entries()) {
      const position = index + 1;
      if (reason.position === position) {
        result.push(reason);
        continue;
      }
      const moved = { position, updatedAt: ctx.now };
      await tx
        .update(justificationReasons)
        .set(moved)
        .where(eq(justificationReasons.id, reason.id));
      io.emit({
        type: 'justification_reason.updated',
        entityType: 'justification_reason',
        entityId: reason.id,
        payload: { before: { position: reason.position }, after: { position } },
      });
      result.push({ ...reason, ...moved });
    }
    return result;
  },
});
