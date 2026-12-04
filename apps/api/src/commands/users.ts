import { assertCanSee, duplicateEntryKey, users } from '@rr/db';
import {
  actorRoles,
  AppError,
  cleanText,
  idInput,
  nameInput,
  newId,
  normalisePreferences,
  updatePreferencesBody,
  usernameInput,
  type Actor,
  type UserPreferences,
} from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { hashPassword, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../auth/passwords.js';
import { defineCommand } from './bus.js';
import { profileForNewPerson } from './permission-profiles.js';
import { assertCan } from './permissions.js';

type Role = (typeof actorRoles)[number];

/** The actor a logged-in user (or their personal API token) acts as. */
export function userActor(user: { id: string; companyId: string; role: Role }): Actor {
  return {
    kind: 'user',
    id: user.id,
    companyId: user.companyId,
    userId: user.id,
    role: user.role,
  };
}

/**
 * Creates a user in the actor's company. For people with `people.invite`, and for the system
 * (the seed script creates the first admin that way).
 *
 * Input: `{ username, email?, name, role, profileId?, password?, isActive?, locale? }`. The
 * username is what the person logs in with (`usernameInput`); the email is optional, since
 * there is no email login (decided 2026-11-28). Both are trimmed and lower-cased. Without
 * `profileId` the person gets the built-in profile of their role; choosing another also needs
 * `people.bind_profiles`. Without a password the user exists but cannot log in. The password is
 * hashed while the input is parsed, before the transaction opens; only the hash goes any
 * further. A username taken in any company, or an email taken in this one →
 * `AppError('conflict', 409)` saying which.
 */
export const createUser = defineCommand({
  name: 'users.create',
  input: z
    .strictObject({
      username: usernameInput,
      email: z.string().overwrite(cleanText).toLowerCase().pipe(z.email().max(255)).optional(),
      name: nameInput,
      role: z.enum(actorRoles),
      profileId: idInput.optional(),
      password: z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH).optional(),
      isActive: z.boolean().default(true),
      locale: z.string().min(1).max(16).default('pt-BR'),
    })
    .transform(async ({ password, email, ...rest }) => ({
      ...rest,
      email: email ?? null,
      passwordHash: password === undefined ? null : await hashPassword(password),
    })),
  async run(tx, ctx, input, io) {
    const { actor } = ctx;
    // People invite people; the system creates the first admin (seed script).
    if (actor.kind !== 'system' && actor.kind !== 'user') throw new AppError('forbidden', 403);
    await assertCan(tx, actor, 'people.invite');
    if (input.profileId !== undefined) await assertCan(tx, actor, 'people.bind_profiles');

    const { passwordHash, profileId: chosenProfileId, ...rest } = input;
    const profileId = await profileForNewPerson(tx, actor, rest.role, chosenProfileId);
    const fields = { ...rest, profileId };
    const user = { id: newId(), companyId: actor.companyId, ...fields };
    try {
      await tx
        .insert(users)
        .values({ ...user, passwordHash, createdAt: ctx.now, updatedAt: ctx.now });
    } catch (error) {
      const takenKey = duplicateEntryKey(error);
      if (takenKey !== null) throw takenError(takenKey);
      throw error;
    }
    io.emit({
      type: 'user.created',
      entityType: 'user',
      entityId: user.id,
      payload: { after: fields },
    });
    return user;
  },
});

/**
 * Sets a person's password, so they can log in (people imported from Runrun.it come without one).
 * Allowed for admins of the person's company, and for the system (`pnpm dev:test-logins`).
 * Input: `{ userId, password }`; the password is hashed while the input is parsed, and the
 * `user.password_set` event holds neither it nor the hash. A person of another company →
 * `not_found`.
 */
export const setPassword = defineCommand({
  name: 'users.setPassword',
  input: z
    .strictObject({
      userId: idInput,
      password: z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH),
    })
    .transform(async ({ userId, password }) => ({
      userId,
      passwordHash: await hashPassword(password),
    })),
  async run(tx, ctx, input, io): Promise<void> {
    const { actor } = ctx;
    const allowed = actor.kind === 'system' || (actor.kind === 'user' && actor.role === 'admin');
    if (!allowed) throw new AppError('forbidden', 403);

    const [row] = await tx
      .select({ id: users.id, isBot: users.isBot })
      .from(users)
      .where(and(eq(users.id, input.userId), eq(users.companyId, actor.companyId)))
      .for('update');
    if (!row) throw new AppError('not_found', 404);
    if (row.isBot) throw new AppError('forbidden', 403, undefined, 'Bots cannot have passwords');

    await tx
      .update(users)
      .set({ passwordHash: input.passwordHash, updatedAt: ctx.now })
      .where(eq(users.id, row.id));
    io.emit({ type: 'user.password_set', entityType: 'user', entityId: row.id, payload: {} });
  },
});

/**
 * Changes the actor's own settings (theme, board tab, task tabs). Only a user actor, and only
 * its own row: there is no user id in the input. Input: `{ changes: { theme?, boardId?,
 * taskTabs? } }`; the changes are merged into the stored value and the result normalised
 * (`normalisePreferences`: duplicate task tabs dropped, at most `MAX_TASK_TABS`).
 *
 * A `boardId` the actor cannot see → `not_found`. Task tabs are not checked here: they are only
 * numbers, and whoever reads them filters out the ones the person cannot see.
 * Returns the stored value. Nothing changed → nothing written, no event.
 */
export const updatePreferences = defineCommand({
  name: 'users.updatePreferences',
  input: z.strictObject({ changes: updatePreferencesBody }),
  async run(tx, ctx, input, io): Promise<UserPreferences> {
    const { actor } = ctx;
    if (actor.kind !== 'user' || actor.userId === null) throw new AppError('forbidden', 403);
    const { changes } = input;
    if (changes.boardId != null) await assertCanSee('board', tx, actor, changes.boardId);

    const [row] = await tx
      .select({ id: users.id, preferences: users.preferences })
      .from(users)
      .where(and(eq(users.id, actor.userId), eq(users.companyId, actor.companyId)))
      .for('update');
    if (!row) throw new AppError('not_found', 404);

    const current = normalisePreferences(row.preferences);
    const next = normalisePreferences({ ...current, ...stripUndefined(changes) });

    const before: Partial<UserPreferences> = {};
    const after: Partial<UserPreferences> = {};
    for (const key of Object.keys(next) as (keyof UserPreferences)[]) {
      if (JSON.stringify(current[key]) === JSON.stringify(next[key])) continue;
      Object.assign(before, { [key]: current[key] });
      Object.assign(after, { [key]: next[key] });
    }
    if (Object.keys(after).length === 0) return current;

    await tx
      .update(users)
      .set({ preferences: next, updatedAt: ctx.now })
      .where(eq(users.id, row.id));
    io.emit({
      type: 'user.preferences_updated',
      entityType: 'user',
      entityId: row.id,
      payload: { before, after },
    });
    return next;
  },
});

/**
 * The 409 for a write `uniqueKey` (the username's or the email's) refused, with `details.field`
 * naming which, so Configurações › Usuários can say it in Portuguese.
 */
export function takenError(uniqueKey: string): AppError {
  if (uniqueKey === 'users_username_unique') {
    return new AppError(
      'conflict',
      409,
      { field: 'username' },
      'A user with this username already exists',
    );
  }
  return new AppError('conflict', 409, { field: 'email' }, 'A user with this email already exists');
}

function stripUndefined<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Partial<T>;
}
