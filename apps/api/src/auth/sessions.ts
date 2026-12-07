// Browser sessions: the `rr_session` cookie holds a random token; the `sessions` row holds its
// SHA-256. A session lasts 30 days and slides: a request made with fewer than 15 days left pushes
// the end to 30 days from that request.
import { sessions, users, type Db } from '@rr/db';
import { AppError, newId, type Config } from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand, executeCommand } from '../commands/bus.js';
import { isAdministrator } from '../commands/permissions.js';
import { userActor } from '../commands/users.js';
import { hashToken, randomToken } from './secrets.js';

export const SESSION_COOKIE = 'rr_session';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** A session with less than this left is extended by the request that uses it. */
export const SESSION_RENEW_BELOW_MS = 15 * 24 * 60 * 60 * 1000;

/** Options for `reply.setCookie(SESSION_COOKIE, token, …)`. */
export function sessionCookieOptions(config: Config) {
  return {
    path: '/',
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: config.nodeEnv === 'production',
    maxAge: SESSION_TTL_MS / 1000,
  };
}

const id = z.string().min(1).max(64);

/**
 * `sessions.create`: a login. Runs as the user who logs in. Returns the cookie token, the only
 * time it exists in plain text. Emits `session.created`.
 */
export const createSessionCommand = defineCommand({
  name: 'sessions.create',
  input: z.strictObject({ userId: id }),
  async run(tx, ctx, input, io) {
    const { actor } = ctx;
    if (actor.kind !== 'user' || actor.userId !== input.userId) {
      throw new AppError('forbidden', 403);
    }
    const [user] = await tx
      .select({ isActive: users.isActive, isBot: users.isBot })
      .from(users)
      .where(and(eq(users.id, input.userId), eq(users.companyId, actor.companyId)));
    if (!user?.isActive || user.isBot) throw new AppError('unauthenticated', 401);

    const token = randomToken();
    const session = {
      id: newId(),
      companyId: actor.companyId,
      userId: input.userId,
      expiresAt: new Date(ctx.now.getTime() + SESSION_TTL_MS),
    };
    await tx
      .insert(sessions)
      .values({ ...session, tokenHash: hashToken(token), createdAt: ctx.now, updatedAt: ctx.now });
    io.emit({
      type: 'session.created',
      entityType: 'session',
      entityId: session.id,
      payload: { after: { userId: session.userId, expiresAt: session.expiresAt.toISOString() } },
    });
    return { id: session.id, token, expiresAt: session.expiresAt };
  },
});

/**
 * `sessions.extend`: the sliding expiry. Runs as the session's user. Moves `expiresAt` to 30 days
 * from now and emits `session.updated`, but only when fewer than 15 days are left; otherwise it
 * changes nothing and emits nothing. A missing, revoked or expired session → `not_found`.
 */
export const extendSession = defineCommand({
  name: 'sessions.extend',
  input: z.strictObject({ sessionId: id }),
  async run(tx, ctx, input, io) {
    const [session] = await tx
      .select()
      .from(sessions)
      .where(and(eq(sessions.id, input.sessionId), eq(sessions.companyId, ctx.actor.companyId)))
      .for('update');
    if (
      !session ||
      session.userId !== ctx.actor.userId ||
      session.revokedAt !== null ||
      session.expiresAt.getTime() <= ctx.now.getTime()
    ) {
      throw new AppError('not_found', 404);
    }
    if (session.expiresAt.getTime() - ctx.now.getTime() >= SESSION_RENEW_BELOW_MS) {
      return { expiresAt: session.expiresAt, extended: false };
    }

    const expiresAt = new Date(ctx.now.getTime() + SESSION_TTL_MS);
    await tx
      .update(sessions)
      .set({ expiresAt, updatedAt: ctx.now })
      .where(eq(sessions.id, session.id));
    io.emit({
      type: 'session.updated',
      entityType: 'session',
      entityId: session.id,
      payload: {
        before: { expiresAt: session.expiresAt.toISOString() },
        after: { expiresAt: expiresAt.toISOString() },
      },
    });
    return { expiresAt, extended: true };
  },
});

/**
 * `sessions.revoke`: a logout. Allowed for the session's own user and for an admin of the same
 * company; anyone else gets `not_found`. Emits `session.revoked` (entity: the session). Revoking
 * a session that is already revoked changes nothing and emits nothing.
 */
export const revokeSession = defineCommand({
  name: 'sessions.revoke',
  input: z.strictObject({ sessionId: id }),
  async run(tx, ctx, input, io) {
    const { actor } = ctx;
    const [session] = await tx
      .select()
      .from(sessions)
      .where(and(eq(sessions.id, input.sessionId), eq(sessions.companyId, actor.companyId)))
      .for('update');
    const allowed =
      session !== undefined &&
      actor.kind === 'user' &&
      (session.userId === actor.userId || (await isAdministrator(tx, actor)));
    if (!allowed) throw new AppError('not_found', 404);
    if (session.revokedAt !== null) return;

    await tx
      .update(sessions)
      .set({ revokedAt: ctx.now, updatedAt: ctx.now })
      .where(eq(sessions.id, session.id));
    io.emit({
      type: 'session.revoked',
      entityType: 'session',
      entityId: session.id,
      payload: { userId: session.userId },
    });
  },
});

/**
 * Opens a session for a user (through `sessions.create`) and returns the token for the
 * `rr_session` cookie. The caller has already checked who the user is (the password).
 * An unknown or inactive user → `AppError('unauthenticated', 401)`.
 */
export async function createSession(
  db: Db,
  userId: string,
  now: Date = new Date(),
): Promise<{ id: string; token: string; expiresAt: Date }> {
  const [user] = await db
    .select({ id: users.id, companyId: users.companyId, role: users.role })
    .from(users)
    .where(eq(users.id, userId));
  if (!user) throw new AppError('unauthenticated', 401);

  const { result } = await executeCommand(
    db,
    { actor: userActor(user), now },
    createSessionCommand,
    {
      userId,
    },
  );
  return result;
}

export type LiveSession = {
  id: string;
  expiresAt: Date;
  user: { id: string; companyId: string; role: 'admin' | 'manager' | 'member' | 'guest' };
  /** The installer's `admin`: only the people routes answer it (auth/setup-account.ts). */
  isSetupAccount: boolean;
};

/** The session a cookie token belongs to, if it is not revoked, not expired and its user is active. */
export async function findLiveSession(
  db: Db,
  token: string,
  now: Date,
): Promise<LiveSession | null> {
  const [row] = await db
    .select({
      id: sessions.id,
      expiresAt: sessions.expiresAt,
      revokedAt: sessions.revokedAt,
      userId: users.id,
      companyId: users.companyId,
      role: users.role,
      isActive: users.isActive,
      isBot: users.isBot,
      isSetupAccount: users.isSetupAccount,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.tokenHash, hashToken(token)));
  if (
    !row ||
    row.revokedAt !== null ||
    !row.isActive ||
    row.isBot ||
    row.expiresAt.getTime() <= now.getTime()
  ) {
    return null;
  }
  return {
    id: row.id,
    expiresAt: row.expiresAt,
    user: { id: row.userId, companyId: row.companyId, role: row.role },
    isSetupAccount: row.isSetupAccount,
  };
}
