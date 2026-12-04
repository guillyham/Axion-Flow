import { assertCanSee, clients } from '@rr/db';
import { AppError, createClientBody, idInput, newId, updateClientBody } from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from './bus.js';
import { changedFields } from './changes.js';
import { assertCan } from './permissions.js';

/** Creates a client in the actor's company. Input: `{ name, isActive? = true }`. */
export const createClient = defineCommand({
  name: 'clients.create',
  input: createClientBody,
  async run(tx, ctx, input, io) {
    await assertCan(tx, ctx.actor, 'lists.clients_and_projects');

    const fields = { name: input.name, isActive: input.isActive };
    const client = {
      id: newId(),
      companyId: ctx.actor.companyId,
      ...fields,
      // Only Runrun.it's clients have a code (the importer keeps it).
      code: null,
      createdAt: ctx.now,
      updatedAt: ctx.now,
    };
    await tx.insert(clients).values(client);
    io.emit({
      type: 'client.created',
      entityType: 'client',
      entityId: client.id,
      payload: { after: fields },
    });
    return client;
  },
});

/**
 * Changes a client. Input: `{ id, changes: { name?, isActive? } }`. A client the actor cannot
 * see → `not_found`. Fields sent with the value they already have are not changes: when nothing
 * is left, nothing is written and no event is emitted.
 */
export const updateClient = defineCommand({
  name: 'clients.update',
  input: z.strictObject({ id: idInput, changes: updateClientBody }),
  async run(tx, ctx, input, io) {
    await assertCan(tx, ctx.actor, 'lists.clients_and_projects');
    await assertCanSee('client', tx, ctx.actor, input.id);

    const [row] = await tx
      .select()
      .from(clients)
      .where(and(eq(clients.id, input.id), eq(clients.companyId, ctx.actor.companyId)))
      .for('update');
    if (!row) throw new AppError('not_found', 404);

    const { before, after, changed } = changedFields(row, input.changes);
    if (!changed) return row;

    await tx
      .update(clients)
      .set({ ...after, updatedAt: ctx.now })
      .where(eq(clients.id, row.id));
    io.emit({
      type: 'client.updated',
      entityType: 'client',
      entityId: row.id,
      payload: { before, after },
    });
    return { ...row, ...after, updatedAt: ctx.now };
  },
});
