import { assertCanSee, clients, projects, type Tx } from '@rr/db';
import {
  AppError,
  createProjectBody,
  idInput,
  newId,
  updateProjectBody,
  type Actor,
} from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from './bus.js';
import { changedFields } from './changes.js';
import { storedDescription } from './description.js';
import { assertCan } from './permissions.js';
import { viewerChanges, writeViewerChanges } from './project-viewers.js';

/**
 * The id of a client the actor can see, as the database has it (ids compare without regard to
 * case there, and the stored spelling is the one that goes into rows and events).
 * A client that is hidden, of another company or missing → `not_found`.
 */
async function clientIdFor(tx: Tx, actor: Actor, clientId: string): Promise<string> {
  await assertCanSee('client', tx, actor, clientId);
  const [client] = await tx
    .select({ id: clients.id })
    .from(clients)
    .where(and(eq(clients.id, clientId), eq(clients.companyId, actor.companyId)));
  if (!client) throw new AppError('not_found', 404);
  return client.id;
}

/**
 * Creates a project under a client. Input: `{ clientId, name, isClosed? = false, description?,
 * startsOn?, desiredDueOn? }`. The description is stored sanitized, like a task's.
 */
export const createProject = defineCommand({
  name: 'projects.create',
  input: createProjectBody,
  async run(tx, ctx, input, io) {
    await assertCan(tx, ctx.actor, 'lists.clients_and_projects');

    const fields = {
      clientId: await clientIdFor(tx, ctx.actor, input.clientId),
      name: input.name,
      isClosed: input.isClosed,
      description: storedDescription(input.description),
      startsOn: input.startsOn,
      desiredDueOn: input.desiredDueOn,
      isVisibleToEveryone: true,
    };
    const closedAt = input.isClosed ? ctx.now : null;
    const project = {
      id: newId(),
      companyId: ctx.actor.companyId,
      ...fields,
      closedAt,
      createdAt: ctx.now,
      updatedAt: ctx.now,
    };
    await tx.insert(projects).values(project);
    io.emit({
      type: 'project.created',
      entityType: 'project',
      entityId: project.id,
      payload: { after: { ...fields, closedAt: closedAt?.toISOString() ?? null } },
    });
    return project;
  },
});

/**
 * When the project was closed, after a change of `isClosed`: now when it closes, none when it
 * opens again, as it was otherwise. As an ISO string, the way the event keeps it.
 */
function closedAtAfter(row: { isClosed: boolean; closedAt: Date | null }, isClosed?: boolean) {
  if (isClosed === undefined || isClosed === row.isClosed) return undefined;
  return isClosed ? 'now' : null;
}

/**
 * Changes a project. Input: `{ id, changes: { clientId?, name?, isClosed?, description?,
 * startsOn?, desiredDueOn?, isVisibleToEveryone?, viewerUserIds?, viewerTeamIds? } }`. Closing it
 * dates it (`closedAt`); opening it again clears that. The two lists replace the people and teams
 * chosen to see it while it is not visible to everyone (Configurações › Visibilidade).
 * A project the actor cannot see, or a new client, person or team it cannot see → `not_found`;
 * a guest chosen → `validation`. Fields sent with the value they already have are not changes:
 * when nothing is left, nothing is written or emitted.
 */
export const updateProject = defineCommand({
  name: 'projects.update',
  input: z.strictObject({ id: idInput, changes: updateProjectBody }),
  async run(tx, ctx, input, io) {
    // Not seeing the project comes first: someone a restricted project is hidden from gets a 404,
    // never a 403 that would tell them it exists (CLAUDE.md, visibility.ts).
    await assertCanSee('project', tx, ctx.actor, input.id);
    await assertCan(tx, ctx.actor, 'lists.clients_and_projects');

    const [row] = await tx
      .select()
      .from(projects)
      .where(and(eq(projects.id, input.id), eq(projects.companyId, ctx.actor.companyId)))
      .for('update');
    if (!row) throw new AppError('not_found', 404);

    const { clientId, description, viewerUserIds, viewerTeamIds, ...rest } = input.changes;
    const { before, after, changed } = changedFields(row, {
      ...rest,
      clientId: clientId === undefined ? undefined : await clientIdFor(tx, ctx.actor, clientId),
      description: description === undefined ? undefined : storedDescription(description),
    });
    const viewers = await viewerChanges(tx, ctx.actor, row.id, { viewerUserIds, viewerTeamIds });
    if (!changed && !viewers.changed) return row;

    const closing = closedAtAfter(row, after.isClosed);
    const closedAt = closing === undefined ? row.closedAt : closing === 'now' ? ctx.now : null;
    const closedAtChange =
      closing === undefined
        ? {}
        : {
            before: { closedAt: row.closedAt?.toISOString() ?? null },
            after: { closedAt: closedAt?.toISOString() ?? null },
          };
    await tx
      .update(projects)
      .set({ ...after, closedAt, updatedAt: ctx.now })
      .where(eq(projects.id, row.id));
    await writeViewerChanges(tx, row, viewers, ctx.now);
    io.emit({
      type: 'project.updated',
      entityType: 'project',
      entityId: row.id,
      payload: {
        before: { ...before, ...closedAtChange.before, ...viewers.before },
        after: { ...after, ...closedAtChange.after, ...viewers.after },
      },
    });
    return { ...row, ...after, closedAt, updatedAt: ctx.now };
  },
});
