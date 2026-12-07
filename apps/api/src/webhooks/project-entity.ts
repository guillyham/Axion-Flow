// Webhooks reuse public API routes/DTO builders and central visibility, with the bot's current identity.
import {
  assertCanSee,
  attachments,
  canSeeDeletedTaskNotice,
  taskComments,
  tasks,
  userApiCredentials,
  users,
  type Db,
} from '@rr/db';
import { AppError, type Config, type StoredEvent } from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { findProfileApiUser } from '../auth/profile-credentials.js';
import { userActor } from '../commands/users.js';
import { attachmentResponses } from '../routes/attachments.js';
import { commentResponses } from '../routes/comments.js';
import { decryptSecret, secretContext } from '../secrets.js';

export type WebhookProjection = { entity: unknown; deleted?: true };
export type WebhookProject = (
  event: StoredEvent,
  botUserId: string,
) => Promise<WebhookProjection | null>;

export function createWebhookProjector(deps: { db: Db; config: Config; now?: () => Date }) {
  let api: Promise<FastifyInstance> | undefined;
  const getApi = () =>
    (api ??= buildApp(deps).catch((error) => {
      api = undefined;
      throw error;
    }));
  const read: WebhookProject = async (event, botUserId) => {
    const [owner] = await deps.db
      .select({
        id: users.id,
        appKey: userApiCredentials.appKey,
        encrypted: userApiCredentials.userTokenEncrypted,
      })
      .from(users)
      .innerJoin(userApiCredentials, eq(userApiCredentials.userId, users.id))
      .where(
        and(
          eq(users.id, botUserId),
          eq(users.companyId, event.companyId),
          eq(users.isBot, true),
          eq(users.isActive, true),
        ),
      );
    if (!owner) return null;
    if (!deps.config.secretsKey) throw new Error('Webhook credentials are unavailable');
    const token = decryptSecret(
      owner.encrypted,
      deps.config.secretsKey,
      secretContext.profileUserToken(botUserId),
      deps.config.previousSecretsKeys,
    );
    const identity = await findProfileApiUser(deps.db, owner.appKey, token);
    if (!identity || identity.id !== botUserId) return null;
    const actor = userActor(identity);
    const payload =
      event.payload && typeof event.payload === 'object'
        ? (event.payload as Record<string, unknown>)
        : {};
    try {
      if (event.entityType === 'comment' || event.entityType === 'attachment') {
        const kind = event.entityType;
        const table = kind === 'comment' ? taskComments : attachments;
        const [row] = await deps.db
          .select()
          .from(table)
          .where(and(eq(table.id, event.entityId), eq(table.companyId, event.companyId)));
        if (!row) {
          if (event.type.endsWith('.deleted') && typeof payload.taskId === 'string') {
            await assertCanSee('task', deps.db, actor, payload.taskId);
            return { entity: null, deleted: true };
          }
          return null;
        }
        await assertCanSee(kind, deps.db, actor, event.entityId);
        if (kind === 'comment') {
          const [comment] = await deps.db
            .select()
            .from(taskComments)
            .where(eq(taskComments.id, row.id));
          return comment ? { entity: (await commentResponses(deps.db, [comment]))[0] } : null;
        }
        const [file] = await deps.db.select().from(attachments).where(eq(attachments.id, row.id));
        return file ? { entity: (await attachmentResponses(deps.db, [file]))[0] } : null;
      }
      let path: string;
      if (event.entityType === 'task') {
        const [task] = await deps.db
          .select({ number: tasks.number })
          .from(tasks)
          .where(and(eq(tasks.id, event.entityId), eq(tasks.companyId, event.companyId)));
        if (!task) {
          const boardId = typeof payload.boardId === 'string' ? payload.boardId : undefined;
          return event.type === 'task.deleted' &&
            (await canSeeDeletedTaskNotice(deps.db, actor, event.companyId, boardId))
            ? { entity: null, deleted: true }
            : null;
        }
        path = `/api/v1/tasks/${task.number}`;
      } else {
        const collection = { board: 'boards', project: 'projects', client: 'clients' }[
          event.entityType as 'board' | 'project' | 'client'
        ];
        if (!collection) return null;
        path = `/api/v1/${collection}/${event.entityId}`;
      }
      const response = await (
        await getApi()
      ).inject({
        method: 'GET',
        url: path,
        headers: { 'app-key': owner.appKey, 'user-token': token },
      });
      if ([401, 403, 404].includes(response.statusCode)) return null;
      if (response.statusCode !== 200)
        throw new Error('Webhook API projection is temporarily unavailable');
      return { entity: response.json() };
    } catch (error) {
      if (error instanceof AppError && error.status === 404) return null;
      throw error;
    }
  };
  return {
    read,
    async close() {
      if (api) await (await api).close();
    },
  };
}
