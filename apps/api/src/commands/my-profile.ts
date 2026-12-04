// Meu perfil (user request 2026-11-29): the commands a person runs on their own row — the profile
// fields, the photo and the password. There is no user id in any input: the actor is the person,
// so nobody reaches someone else's profile this way (admins edit colleagues through users.update).
import { duplicateEntryKey, sessions, users, type Tx } from '@rr/db';
import {
  AppError,
  changePasswordBody,
  PHOTO_CONTENT_TYPES,
  updateMyProfileBody,
  type Actor,
} from '@rr/shared';
import { and, eq, isNull, ne } from 'drizzle-orm';
import { z } from 'zod';
import { hashPassword, verifyPassword } from '../auth/passwords.js';
import { defineCommand, type CommandIO } from './bus.js';
import { changedFields } from './changes.js';
import { pickProfileFields, profileFieldsOf, type ProfileFields } from './profile-fields.js';
import { takenError } from './users.js';

/** The actor's own user id; anything but a logged-in person → 403. */
function ownUserId(actor: Actor): string {
  if (actor.kind !== 'user' || actor.userId === null) throw new AppError('forbidden', 403);
  return actor.userId;
}

/** Locks the actor's own row and returns what Meu perfil edits, in the API's shape. */
async function lockOwnProfile(tx: Tx, actor: Actor, userId: string) {
  const [row] = await tx
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      locale: users.locale,
      timeZone: users.timeZone,
      avatarFileKey: users.avatarFileKey,
      passwordHash: users.passwordHash,
    })
    .from(users)
    .where(and(eq(users.id, userId), eq(users.companyId, actor.companyId)))
    .for('update');
  if (!row) throw new AppError('not_found', 404);
  return row;
}

/**
 * Changes the actor's own name, email, language and profile fields (`updateMyProfileBody`).
 * One `user.updated` with what changed, or nothing when nothing did. An email another person of
 * the company has → `conflict` naming `email`.
 */
export const updateOwnProfile = defineCommand({
  name: 'users.updateOwnProfile',
  input: z.strictObject({ changes: updateMyProfileBody }),
  async run(tx, ctx, input, io): Promise<void> {
    const userId = ownUserId(ctx.actor);
    const row = await lockOwnProfile(tx, ctx.actor, userId);
    const current = {
      name: row.name,
      email: row.email,
      locale: row.locale,
      ...profileFieldsOf(row),
    };
    const { name, email, locale } = input.changes;
    const wanted: Partial<typeof current> = {
      name,
      email,
      locale,
      ...pickProfileFields(input.changes as Partial<ProfileFields>),
    };
    const { before, after, changed } = changedFields(current, wanted);
    if (!changed) return;

    try {
      await tx
        .update(users)
        .set({ ...after, updatedAt: ctx.now })
        .where(eq(users.id, userId));
    } catch (error) {
      const takenKey = duplicateEntryKey(error);
      if (takenKey !== null) throw takenError(takenKey);
      throw error;
    }
    io.emit({
      type: 'user.updated',
      entityType: 'user',
      entityId: userId,
      payload: { before, after },
    });
  },
});

/**
 * Puts a new photo on the actor's profile (`photo`: the stored file's key and its type, already
 * checked by the route), or takes it off (`photo: null`). Emits `user.photo_changed` with the old
 * and the new key; the worker then removes the old file (apps/worker/src/files.ts). Returns the
 * key that was there before, so a failed request can tell what is safe to remove.
 */
export const setOwnPhoto = defineCommand({
  name: 'users.setOwnPhoto',
  input: z.strictObject({
    photo: z
      .strictObject({
        fileKey: z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/),
        contentType: z.enum(PHOTO_CONTENT_TYPES),
      })
      .nullable(),
  }),
  async run(tx, ctx, input, io): Promise<void> {
    const userId = ownUserId(ctx.actor);
    const row = await lockOwnProfile(tx, ctx.actor, userId);
    const fileKey = input.photo?.fileKey ?? null;
    if (fileKey === row.avatarFileKey) return;

    await tx
      .update(users)
      .set({
        avatarFileKey: fileKey,
        avatarContentType: input.photo?.contentType ?? null,
        updatedAt: ctx.now,
      })
      .where(eq(users.id, userId));
    io.emit({
      type: 'user.photo_changed',
      entityType: 'user',
      entityId: userId,
      payload: { before: { fileKey: row.avatarFileKey }, after: { fileKey } },
    });
  },
});

/**
 * Redefinir senha: the actor's own password, which needs the current one. A wrong current password
 * → 422 `wrong_current_password`. The person's other sessions end (someone who learnt the old
 * password is logged out); `keepSessionId`, the session that asked, stays. Emits
 * `user.password_changed` with nothing in it, and a `session.revoked` per ended session.
 */
export const changeOwnPassword = defineCommand({
  name: 'users.changeOwnPassword',
  input: changePasswordBody
    .extend({ keepSessionId: z.string().nullable() })
    .transform(async ({ currentPassword, newPassword, keepSessionId }) => ({
      currentPassword,
      keepSessionId,
      newPasswordHash: await hashPassword(newPassword),
    })),
  async run(tx, ctx, input, io): Promise<void> {
    const userId = ownUserId(ctx.actor);
    const row = await lockOwnProfile(tx, ctx.actor, userId);
    const isCurrent =
      row.passwordHash !== null && (await verifyPassword(row.passwordHash, input.currentPassword));
    if (!isCurrent) throw new AppError('wrong_current_password', 422);

    await tx
      .update(users)
      .set({ passwordHash: input.newPasswordHash, updatedAt: ctx.now })
      .where(eq(users.id, userId));
    io.emit({ type: 'user.password_changed', entityType: 'user', entityId: userId, payload: {} });
    await endOtherSessions(tx, ctx.now, io, userId, input.keepSessionId);
  },
});

async function endOtherSessions(
  tx: Tx,
  now: Date,
  io: CommandIO,
  userId: string,
  keepSessionId: string | null,
): Promise<void> {
  const open = and(eq(sessions.userId, userId), isNull(sessions.revokedAt));
  const others = keepSessionId === null ? open : and(open, ne(sessions.id, keepSessionId));
  const ended = await tx.select({ id: sessions.id }).from(sessions).where(others).for('update');
  for (const session of ended) {
    await tx
      .update(sessions)
      .set({ revokedAt: now, updatedAt: now })
      .where(eq(sessions.id, session.id));
    io.emit({
      type: 'session.revoked',
      entityType: 'session',
      entityId: session.id,
      payload: { userId },
    });
  }
}
